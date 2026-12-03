import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";
import { z } from "zod";

import { PublicApiError } from "@/lib/api-errors";
import { buildApplicationDetailsView, type ApplicationDetailRow } from "@/lib/application-details";
import {
  computeApplicationAnswerProposalHash,
  parseCompatibleApplicationAnswerProposal
} from "@/lib/application-runs/answer-packet-domain";
import {
  loadVerifiedCurrentAnswerPacketForLockedRunInTransaction,
  type ApplicationRunAnswerPacketTransaction,
  type LockedAnswerPacketRun,
  type VerifiedCurrentAnswerPacket
} from "@/lib/application-runs/answer-packet-service";
import { assertSafeDocxStructure } from "@/lib/application-runs/docx-structure";
import { assertCurrentApplicationRunEvidenceInTransaction } from "@/lib/application-runs/evidence-authority";
import {
  fillDocumentFileName,
  FILL_DOCUMENT_MAX_BYTES,
  FILL_DOCUMENT_MEDIA_TYPE,
  serializeFillSentDocumentReference,
  type FillDocumentApplicantName,
  type FillDocumentArtifactType,
  type FillDocumentDelivery
} from "@/lib/application-runs/fill-document-delivery";
import { isHostAllowedForExecution, parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { isApplicationAutomationEnabled, type AutomationEnv } from "@/lib/application-runs/policy";
import { renderCanonicalApplicationDocumentV1 } from "@/lib/documents/export-renderer";
import { prisma } from "@/lib/prisma";

// QA-2c: GET /api/application-runs/[id]/fill-attempt/documents/[fieldKey]?attempt=<id>.
// During the run's own live Fill attempt, and only for a document step that attempt acquired,
// the server renders the run's selected résumé or cover letter, checks the file's structure
// (N5), records what it sent in the step's artifactReference, and returns the bytes once.

const inputSchema = z.object({
  userId: z.string().trim().min(1).max(128),
  runId: z.string().cuid(),
  fillAttemptId: z.string().uuid(),
  normalizedFieldKey: z.string().regex(/^[a-f0-9]{64}$/),
  // Who asked, for the issue record (review F2).
  actorKind: z.enum(["SESSION", "EXTENSION"]).default("SESSION"),
  tokenId: z.string().min(1).max(128).nullable().default(null)
}).strict();

const CLOSED_CODES = new Set([
  "FILL_POLICY_DENIED",
  "FILL_STALE",
  "FILL_DOCUMENT_UNAVAILABLE",
  "FILL_INTERNAL"
]);

type DocumentPrismaClient = Pick<typeof prisma, "$transaction">;

export type FillAttemptDocumentServiceDependencies = {
  prismaClient?: DocumentPrismaClient;
  env?: AutomationEnv;
  loadVerifiedCurrentAnswerPacketForLockedRunInTransaction?:
    typeof loadVerifiedCurrentAnswerPacketForLockedRunInTransaction;
  assertCurrentApplicationRunEvidenceInTransaction?: typeof assertCurrentApplicationRunEvidenceInTransaction;
  renderCanonicalApplicationDocumentV1?: typeof renderCanonicalApplicationDocumentV1;
};

type DocumentRun = LockedAnswerPacketRun & { fillAttemptId: string | null; fillLeaseExpiresAt: Date | null };

type LockedStep = {
  stepKey: string;
  action: string;
  status: string;
  attemptNumber: number;
  redactedValueSummary: string | null;
  errorCategory: string | null;
  artifactReference: string | null;
  completedAt: Date | null;
};

function documentError(code: string, status: number, message: string): PublicApiError {
  return new PublicApiError(message, status, { code });
}

function policyDenied(): PublicApiError {
  return documentError("FILL_POLICY_DENIED", 403, "Fill is not allowed by the current automation policy.");
}

function stale(): PublicApiError {
  return documentError("FILL_STALE", 409, "The Fill attempt is no longer current.");
}

function unavailable(): PublicApiError {
  return documentError("FILL_DOCUMENT_UNAVAILABLE", 409, "No approved document can be sent for this field.");
}

function internal(status = 500): PublicApiError {
  return documentError("FILL_INTERNAL", status, "The document is unavailable.");
}

function sanitize(error: unknown): never {
  if (error instanceof PublicApiError && typeof error.details?.code === "string" && CLOSED_CODES.has(error.details.code)) {
    throw error;
  }
  throw internal();
}

function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

async function readDatabaseClock(tx: ApplicationRunAnswerPacketTransaction): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ now: Date }>>`
    SELECT clock_timestamp() AS "now"
  `;
  const now = rows.length === 1 ? rows[0]?.now : null;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw internal();
  return now;
}

async function lockOwnedRun(
  tx: ApplicationRunAnswerPacketTransaction,
  userId: string,
  runId: string
): Promise<DocumentRun> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "ApplicationRun"
    WHERE "id" = ${runId} AND "userId" = ${userId}
    FOR UPDATE
  `;
  if (locked.length !== 1) throw internal(404);
  const run = await tx.applicationRun.findFirst({
    where: { id: runId, userId },
    include: {
      application: { select: { id: true, userId: true, jobPostingId: true } },
      jobPosting: { select: { id: true, userId: true } }
    }
  }) as DocumentRun | null;
  if (
    !run ||
    run.id !== locked[0].id ||
    run.userId !== userId ||
    run.application.id !== run.applicationId ||
    run.application.userId !== userId ||
    run.application.jobPostingId !== run.jobPostingId ||
    run.jobPosting.id !== run.jobPostingId ||
    run.jobPosting.userId !== userId
  ) {
    throw internal(404);
  }
  return run;
}

// The user's own Fill policy and the run's host, as acquisition checks them. The Assisted Fill
// mode is not asked: an extension Fill (QA-5) doesn't need it, and this route serves both.
async function assertPolicyAllowsDocument(tx: ApplicationRunAnswerPacketTransaction, run: DocumentRun): Promise<void> {
  const policy = await tx.applicationAutomationPolicy.findUnique({
    where: { userId: run.userId },
    select: {
      userId: true,
      enabled: true,
      allowedHosts: true,
      blockedHosts: true,
      sensitiveAnswerPolicy: true,
      finalReviewRequired: true
    }
  });
  const target = parseExecutionTargetUrl(run.applyUrlSnapshot);
  if (
    !policy ||
    policy.userId !== run.userId ||
    !policy.enabled ||
    policy.sensitiveAnswerPolicy !== "EXCLUDE" ||
    policy.finalReviewRequired !== true ||
    !target ||
    target.host !== run.applyHost ||
    !isHostAllowedForExecution(target.host, policy)
  ) {
    throw policyDenied();
  }
}

function assertPacketMatchesRun(run: DocumentRun, verified: VerifiedCurrentAnswerPacket | null): VerifiedCurrentAnswerPacket {
  if (
    !verified ||
    verified.inspection.runId !== run.id ||
    verified.inspection.userId !== run.userId ||
    verified.inspection.version !== run.currentFormInspectionVersion ||
    verified.packetRecord.runId !== run.id ||
    verified.packetRecord.userId !== run.userId ||
    verified.packetRecord.version !== run.currentAnswerPacketVersion ||
    verified.packetRecord.formInspectionId !== verified.inspection.id ||
    verified.packet.inspectionVersion !== verified.inspection.version ||
    verified.packet.formFingerprint !== verified.inspection.formFingerprint
  ) {
    throw stale();
  }
  return verified;
}

type ApprovedDocument = Readonly<{
  artifactType: FillDocumentArtifactType;
  documentId: string;
  contentHash: string;
}>;

// The field must be the acquired file upload whose proposal names the run's selected document.
function documentForField(
  run: DocumentRun,
  verified: VerifiedCurrentAnswerPacket,
  normalizedFieldKey: string
): ApprovedDocument {
  const row = verified.answerRows.find((candidate) => candidate.normalizedFieldKey === normalizedFieldKey);
  const answer = verified.packet.answers.find((candidate) => candidate.normalizedFieldKey === normalizedFieldKey);
  const field = verified.fieldsByKey.get(normalizedFieldKey);
  if (!row || !answer || !field) throw unavailable();
  if (
    field.fieldType !== "FILE_UPLOAD" ||
    field.classification !== "DOCUMENT" ||
    field.constraints.multiple ||
    answer.fieldType !== "FILE_UPLOAD" ||
    answer.disposition !== "PROPOSABLE" ||
    answer.proposal === null ||
    answer.proposal.kind !== "DOCUMENT_REFERENCE" ||
    row.status === "REJECTED" ||
    (row.status !== "APPROVED" && row.status !== "PENDING")
  ) {
    throw unavailable();
  }
  if (
    row.runId !== run.id ||
    row.userId !== run.userId ||
    row.answerPacketId !== verified.packetRecord.id ||
    row.fieldType !== answer.fieldType ||
    row.fieldFingerprint !== answer.fieldFingerprint ||
    row.semanticFieldKey !== answer.semanticFieldKey ||
    row.disposition !== "PROPOSABLE" ||
    row.sensitive ||
    row.valueRedacted ||
    row.proposal === null ||
    field.fieldFingerprint !== answer.fieldFingerprint ||
    field.semanticFieldKey !== answer.semanticFieldKey
  ) {
    throw internal();
  }
  let proposal;
  try {
    proposal = parseCompatibleApplicationAnswerProposal(answer.proposal, {
      expectedField: {
        normalizedFieldKey: answer.normalizedFieldKey,
        fieldFingerprint: answer.fieldFingerprint,
        fieldType: answer.fieldType,
        semanticFieldKey: answer.semanticFieldKey
      },
      frozenField: {
        normalizedFieldKey: field.normalizedFieldKey,
        fieldFingerprint: field.fieldFingerprint,
        fieldType: field.fieldType,
        semanticFieldKey: field.semanticFieldKey,
        choices: []
      }
    });
  } catch {
    throw internal();
  }
  const proposalHash = proposal.kind === "DOCUMENT_REFERENCE" ? computeApplicationAnswerProposalHash(proposal) : null;
  // The row's review facts must agree with its status: an approved row carries the user's own
  // approval of exactly this proposal; a pending one (an extension Fill, QA-5) carries none.
  const reviewFactsAgree = row.status === "APPROVED"
    ? row.reviewedByUser && row.reviewedAt !== null && row.finalValueHash === proposalHash &&
      row.reviewHashVersion === "CANONICAL_PROPOSAL_V1"
    : !row.reviewedByUser && row.reviewedAt === null && row.finalValueHash === null;
  if (
    proposal.kind !== "DOCUMENT_REFERENCE" ||
    computeApplicationAnswerProposalHash(row.proposal) !== proposalHash ||
    !reviewFactsAgree
  ) {
    throw internal();
  }

  const artifactType = field.semanticFieldKey === "document.resume"
    ? "RESUME"
    : field.semanticFieldKey === "document.cover_letter"
      ? "COVER_LETTER"
      : null;
  if (
    artifactType === null ||
    proposal.artifactType !== artifactType ||
    answer.sourceType !== (artifactType === "RESUME" ? "TAILORED_RESUME" : "COVER_LETTER") ||
    answer.sourceIds.length !== 1 ||
    answer.sourceIds[0] !== proposal.documentId
  ) {
    throw unavailable();
  }
  const selectedId = artifactType === "RESUME" ? run.resumeVersionId : run.coverLetterVersionId;
  const selectedHash = artifactType === "RESUME" ? run.resumeContentHash : run.coverLetterContentHash;
  if (selectedId === null || selectedHash === null) throw unavailable();
  if (proposal.documentId !== selectedId || proposal.contentHash !== selectedHash) throw stale();

  const accepted = field.constraints.acceptedFileTypes;
  if (accepted.length > 0 && !accepted.includes("DOCX")) throw unavailable();
  return { artifactType, documentId: proposal.documentId, contentHash: proposal.contentHash };
}

async function lockDocumentText(
  tx: ApplicationRunAnswerPacketTransaction,
  run: DocumentRun,
  document: ApprovedDocument
): Promise<string> {
  if (document.artifactType === "RESUME") {
    const rows = await tx.$queryRaw<Array<{ id: string; userId: string; jobPostingId: string | null; fullText: string }>>`
      SELECT "id", "userId", "jobPostingId", "fullText"
      FROM "ResumeVersion"
      WHERE "id" = ${document.documentId}
        AND "userId" = ${run.userId}
        AND "jobPostingId" = ${run.jobPostingId}
      FOR SHARE
    `;
    if (rows.length !== 1 || sha256Hex(rows[0].fullText) !== document.contentHash) throw stale();
    return rows[0].fullText;
  }
  const rows = await tx.$queryRaw<Array<{ id: string; userId: string; jobPostingId: string | null; content: string }>>`
    SELECT "id", "userId", "jobPostingId", "type", "content"
    FROM "GeneratedDocument"
    WHERE "id" = ${document.documentId}
      AND "userId" = ${run.userId}
      AND "jobPostingId" = ${run.jobPostingId}
      AND "type" = 'COVER_LETTER'
    FOR SHARE
  `;
  if (rows.length !== 1 || sha256Hex(rows[0].content) !== document.contentHash) throw stale();
  return rows[0].content;
}

// The applicant's own confirmed name, read the way their application details show it: a name
// counts only when exactly one active, unmasked saved row gives it. It names the file and
// nothing else; with no confirmed name the file is plain "Resume.docx".
const CONTACT_ROW_LIMIT = 256;

async function readConfirmedApplicantName(
  tx: ApplicationRunAnswerPacketTransaction,
  userId: string
): Promise<FillDocumentApplicantName | null> {
  // Only rows that can count: active and unmasked (a masked row stays out of Fill).
  const rows: ApplicationDetailRow[] = await tx.applicationAnswer.findMany({
    where: { userId, category: "CONTACT", isActive: true, sensitive: false },
    select: {
      id: true,
      category: true,
      question: true,
      normalizedQuestion: true,
      answer: true,
      sensitive: true,
      isActive: true,
      updatedAt: true
    },
    orderBy: { id: "asc" },
    take: CONTACT_ROW_LIMIT + 1
  });
  if (!Array.isArray(rows) || rows.length > CONTACT_ROW_LIMIT) return null;
  const view = buildApplicationDetailsView({ contactInfo: null, rows });
  const confirmed = (key: "firstName" | "lastName" | "fullName"): string | null => {
    const field = view.fields.find((candidate) => candidate.key === key);
    return field?.status === "CONFIRMED" && field.value ? field.value : null;
  };
  return { firstName: confirmed("firstName"), lastName: confirmed("lastName"), fullName: confirmed("fullName") };
}

export function createFillAttemptDocumentService(dependencies: FillAttemptDocumentServiceDependencies = {}) {
  const prismaClient = dependencies.prismaClient ?? prisma;
  const env = dependencies.env ?? process.env;
  const loadVerifiedCurrentPacket =
    dependencies.loadVerifiedCurrentAnswerPacketForLockedRunInTransaction ??
    loadVerifiedCurrentAnswerPacketForLockedRunInTransaction;
  const assertCurrentEvidence = dependencies.assertCurrentApplicationRunEvidenceInTransaction ??
    assertCurrentApplicationRunEvidenceInTransaction;
  const renderCanonical = dependencies.renderCanonicalApplicationDocumentV1 ?? renderCanonicalApplicationDocumentV1;

  async function issueFillAttemptDocument(input: unknown): Promise<FillDocumentDelivery> {
    try {
      const parsed = inputSchema.parse(input);
      if (!isApplicationAutomationEnabled(env)) throw policyDenied();
      const stepKey = `fill:${parsed.fillAttemptId}:${parsed.normalizedFieldKey}`;
      return await prismaClient.$transaction(async (untypedTx) => {
        const tx = untypedTx as ApplicationRunAnswerPacketTransaction;
        const run = await lockOwnedRun(tx, parsed.userId, parsed.runId);
        if (run.state !== "FILLING" || run.fillAttemptId !== parsed.fillAttemptId) throw stale();
        if (!(run.fillLeaseExpiresAt instanceof Date) || !Number.isFinite(run.fillLeaseExpiresAt.getTime())) {
          throw internal();
        }
        const databaseNow = await readDatabaseClock(tx);
        if (databaseNow.getTime() >= run.fillLeaseExpiresAt.getTime()) throw stale();
        await assertPolicyAllowsDocument(tx, run);

        const steps = await tx.$queryRaw<LockedStep[]>`
          SELECT "stepKey", "action", "status", "attemptNumber", "redactedValueSummary",
            "errorCategory", "artifactReference", "completedAt"
          FROM "ApplicationRunStep"
          WHERE "runId" = ${run.id}
            AND "userId" = ${parsed.userId}
            AND "stepKey" = ${stepKey}
          FOR UPDATE
        `;
        if (
          steps.length !== 1 ||
          steps[0].stepKey !== stepKey ||
          steps[0].action !== "FILL_FIELD" ||
          steps[0].attemptNumber !== 1 ||
          steps[0].status !== "PENDING" ||
          steps[0].redactedValueSummary !== null ||
          steps[0].errorCategory !== null ||
          steps[0].completedAt !== null ||
          steps[0].artifactReference !== null
        ) {
          throw unavailable();
        }

        try {
          await assertCurrentEvidence(tx, run);
        } catch (error) {
          if (error instanceof PublicApiError && error.details?.code === "RUN_DOCUMENT_EVIDENCE_STALE") throw stale();
          throw error;
        }
        let loaded: VerifiedCurrentAnswerPacket | null;
        try {
          loaded = await loadVerifiedCurrentPacket(tx, { userId: parsed.userId, run });
        } catch {
          throw stale();
        }
        const verified = assertPacketMatchesRun(run, loaded);
        const document = documentForField(run, verified, parsed.normalizedFieldKey);
        const content = await lockDocumentText(tx, run, document);

        let bytes: Buffer;
        try {
          bytes = await renderCanonical({ artifactType: document.artifactType, content });
        } catch {
          throw internal();
        }
        if (!Buffer.isBuffer(bytes) || bytes.length < 1) throw internal();
        if (bytes.length > FILL_DOCUMENT_MAX_BYTES) throw unavailable();
        try {
          assertSafeDocxStructure(bytes);
        } catch {
          throw internal();
        }

        const fileSha256 = sha256Hex(bytes);
        // Named after the applicant, so the employer sees "<First>-<Last>-Resume.docx".
        const fileName = fillDocumentFileName(document.artifactType, await readConfirmedApplicantName(tx, run.userId));
        const artifactReference = serializeFillSentDocumentReference({
          artifactType: document.artifactType,
          documentId: document.documentId,
          contentHash: document.contentHash,
          fileSha256,
          byteLength: bytes.length,
          fileName
        });
        const update = await tx.applicationRunStep.updateMany({
          where: {
            runId: run.id,
            userId: parsed.userId,
            stepKey,
            action: "FILL_FIELD",
            status: "PENDING",
            artifactReference: null,
            completedAt: null
          },
          data: { artifactReference }
        });
        if (update.count !== 1) throw unavailable();

        await tx.auditLog.create({
          data: {
            userId: parsed.userId,
            action: "application-run-fill-attempt.document-issued",
            resource: "ApplicationRun",
            resourceId: run.id,
            metadata: {
              runId: run.id,
              fillAttemptId: parsed.fillAttemptId,
              normalizedFieldKey: parsed.normalizedFieldKey,
              actorKind: parsed.actorKind,
              tokenId: parsed.tokenId,
              artifactType: document.artifactType,
              documentId: document.documentId,
              fileSha256,
              byteLength: bytes.length
            } as Prisma.InputJsonValue
          }
        });

        return Object.freeze({
          artifactType: document.artifactType,
          documentId: document.documentId,
          contentHash: document.contentHash,
          fileName,
          mediaType: FILL_DOCUMENT_MEDIA_TYPE,
          byteLength: bytes.length,
          sha256: fileSha256,
          base64: bytes.toString("base64")
        });
      });
    } catch (error) {
      sanitize(error);
    }
  }

  return { issueFillAttemptDocument };
}

export const issueFillAttemptDocument = createFillAttemptDocumentService().issueFillAttemptDocument;
