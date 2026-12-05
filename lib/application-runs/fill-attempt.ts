import { randomUUID } from "node:crypto";

import { Prisma, type ApplicationRunState } from "@prisma/client";
import { z } from "zod";

import { PublicApiError } from "@/lib/api-errors";
import {
  computeApplicationAnswerProposalHash,
  parseCompatibleApplicationAnswerProposal,
  type ApplicationAnswerProposal
} from "@/lib/application-runs/answer-packet-domain";
import { assertCurrentApplicationRunEvidenceInTransaction } from "@/lib/application-runs/evidence-authority";
import {
  loadVerifiedCurrentAnswerPacketForLockedRunInTransaction,
  type ApplicationRunAnswerPacketTransaction,
  type LockedAnswerPacketRun,
  type VerifiedCurrentAnswerPacket
} from "@/lib/application-runs/answer-packet-service";
import {
  deriveTerminalFillAttemptOutcome,
  FILL_ERROR_CODES,
  FILL_LEASE_MS,
  FILL_STEP_RESULTS,
  isAllowedStepChipCheck,
  isValidEvidenceStaleStopPattern,
  projectVerifiedFillCandidates,
  reconcileFillFinalization,
  STOPPED_EARLY_FILL_ERRORS,
  type FillErrorCode,
  type FillEligibleField,
  type FillStepResult,
  type VerifiedFillCandidate
} from "@/lib/application-runs/fill-attempt-domain";
import {
  FILL_CHIP_CHECKS,
  isFillSentDocumentReference,
  parseFillSentDocumentReference,
  recordFillChipCheck,
  type FillChipCheck
} from "@/lib/application-runs/fill-document-delivery";
import { MAX_FIELDS_TOTAL } from "@/lib/application-runs/form-inspection";
import { isHostAllowedForExecution, parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { isApplicationAutomationEnabled, type AutomationEnv } from "@/lib/application-runs/policy";
import { extensionUnreviewedFillKind, type UnreviewedFillKind } from "@/lib/application-runs/saved-answer-fill";
import {
  assertRunTransition,
  buildAcquireRunFillData,
  buildFinalizeRunFillData,
  buildRecoverExpiredRunFillData
} from "@/lib/application-runs/state-machine";
import { prisma } from "@/lib/prisma";

const serviceUserIdSchema = z.string().trim().min(1).max(128);
const serviceRunIdSchema = z.string().cuid();
// Who asked for the Fill. The route takes it from the caller's credential (run-actor.ts): only the
// extension's APPLICATION_RUN_FILL token is EXTENSION. Omitted means SESSION, the strict path.
const FILL_ACTOR_KINDS = ["SESSION", "EXTENSION"] as const;
type FillActorKind = (typeof FILL_ACTOR_KINDS)[number];
const acquireInputSchema = z.object({
  userId: serviceUserIdSchema,
  runId: serviceRunIdSchema,
  expectedStateVersion: z.number().int().safe().nonnegative(),
  actorKind: z.enum(FILL_ACTOR_KINDS).default("SESSION"),
  // QA-2c: the client can fetch and attach the approved documents. A client that can't (an
  // older extension build) never acquires a file field, so it is never handed one.
  attachDocuments: z.literal(true).optional()
}).strict();
const statusInputSchema = z.object({ userId: serviceUserIdSchema, runId: serviceRunIdSchema }).strict();
const attemptIdSchema = z.string().uuid();
const nonnegativeSafeVersionSchema = z.number().int().safe().nonnegative();
const fillStepKeySchema = z.string().min(1).max(160).superRefine((value, context) => {
  const [prefix, attemptId, normalizedFieldKey, ...rest] = value.split(":");
  if (
    prefix !== "fill" ||
    rest.length > 0 ||
    !attemptIdSchema.safeParse(attemptId).success ||
    !/^[a-f0-9]{64}$/.test(normalizedFieldKey ?? "")
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Fill step keys must bind one UUID attempt to one canonical field key."
    });
  }
});
const finalizeInputSchema = z.object({
  userId: serviceUserIdSchema,
  runId: serviceRunIdSchema,
  fillAttemptId: attemptIdSchema,
  expectedStateVersion: nonnegativeSafeVersionSchema,
  outcome: z.enum(["COMPLETED", "STOPPED_EARLY"]),
  errorCode: z.enum(STOPPED_EARLY_FILL_ERRORS).nullable(),
  steps: z.array(z.object({
    stepKey: fillStepKeySchema,
    result: z.enum(FILL_STEP_RESULTS),
    errorCode: z.enum(FILL_ERROR_CODES).nullable(),
    chipCheck: z.enum(FILL_CHIP_CHECKS).optional()
  }).strict().refine(isAllowedStepChipCheck)).min(1).max(MAX_FIELDS_TOTAL)
}).strict().superRefine((value, context) => {
  if (
    (value.outcome === "COMPLETED" && value.errorCode !== null) ||
    (value.outcome === "STOPPED_EARLY" && value.errorCode === null)
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["errorCode"],
      message: "Fill finalization outcome and error must agree."
    });
  }
  if (
    value.outcome === "STOPPED_EARLY" &&
    value.errorCode === "FILL_STALE" &&
    !isValidEvidenceStaleStopPattern(value.steps)
  ) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["steps"],
      message: "Evidence-stale Fill finalization must preserve a safe prefix and untouched tail."
    });
  }
  const stepKeys = value.steps.map((step) => step.stepKey);
  if (new Set(stepKeys).size !== stepKeys.length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["steps"],
      message: "Fill finalization step keys must not contain duplicates."
    });
  }
  const expectedPrefix = `fill:${value.fillAttemptId}:`;
  value.steps.forEach((step, index) => {
    if (!step.stepKey.startsWith(expectedPrefix)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["steps", index, "stepKey"],
        message: "Fill finalization steps must belong to the asserted attempt."
      });
    }
  });
});
const recoverInputSchema = z.object({
  userId: serviceUserIdSchema,
  runId: serviceRunIdSchema,
  fillAttemptId: attemptIdSchema,
  expectedStateVersion: nonnegativeSafeVersionSchema
}).strict();
const FIELD_KEY_PATTERN = /^[a-f0-9]{64}$/;
const CLOSED_FILL_ERRORS = new Set<string>(FILL_ERROR_CODES);

type ApplicationRunFillAttemptPrismaClient = Pick<typeof prisma, "$transaction">;

export type ApplicationRunFillAttemptServiceDependencies = {
  prismaClient?: ApplicationRunFillAttemptPrismaClient;
  env?: AutomationEnv;
  attemptIdGenerator?: () => string;
  assertTransition?: typeof assertRunTransition;
  loadVerifiedCurrentAnswerPacketForLockedRunInTransaction?:
    typeof loadVerifiedCurrentAnswerPacketForLockedRunInTransaction;
  assertCurrentApplicationRunEvidenceInTransaction?: typeof assertCurrentApplicationRunEvidenceInTransaction;
};

type FillPolicy = {
  id: string;
  userId: string;
  enabled: boolean;
  mode: "PREPARE_ONLY" | "FILL_AND_REVIEW";
  allowedHosts: string[];
  blockedHosts: string[];
  sensitiveAnswerPolicy: "EXCLUDE";
  finalReviewRequired: boolean;
};

type FillRun = LockedAnswerPacketRun & {
  fillAttemptId: string | null;
  fillLeaseExpiresAt: Date | null;
  errorCategory: string | null;
  // The plan's review reasons and their acknowledgement (read for QA-2c's document hold).
  reviewReasons?: unknown;
  reviewAcknowledgedAt?: Date | null;
};

// QA-2c: the plan's truth flags. While any is unacknowledged, an extension Fill leaves the
// tailored document for the user to check instead of attaching it without their OK. Evidence
// gaps and low planner confidence don't hold it: they are on most runs and don't mean the
// document says anything untrue. Unreadable reasons hold it.
const TRUTH_REVIEW_REASONS = new Set([
  "unknown_requirement_ids",
  "unknown_evidence_ids",
  "exaggerated_evidence_removed",
  "invented_numeric_claims"
]);

function truthFlagsUnacknowledged(run: FillRun): boolean {
  if (!Array.isArray(run.reviewReasons)) return true;
  return (run.reviewAcknowledgedAt ?? null) === null &&
    run.reviewReasons.some((reason) => TRUTH_REVIEW_REASONS.has(String(reason)));
}

type StoredFillStep = {
  stepKey: string;
  sequence: number;
  action: string;
  semanticFieldKey: string | null;
  adapter: string | null;
  status: string;
  attemptNumber: number;
  redactedValueSummary: string | null;
  errorCategory: string | null;
  artifactReference: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
};

function fillError(code: FillErrorCode, status: number, message: string): PublicApiError {
  return new PublicApiError(message, status, { code });
}

function policyDenied(): PublicApiError {
  return fillError("FILL_POLICY_DENIED", 403, "Fill is not allowed by the current automation policy.");
}

function reviewRequired(): PublicApiError {
  return fillError("FILL_REVIEW_REQUIRED", 409, "Current reviewed Fill authority is required.");
}

function alreadyInProgress(): PublicApiError {
  return fillError("FILL_ALREADY_IN_PROGRESS", 409, "This application run has already consumed its Fill attempt.");
}

function noEligibleFields(): PublicApiError {
  return fillError("FILL_NO_ELIGIBLE_FIELDS", 409, "The reviewed packet has no eligible Fill fields.");
}

function fillStale(): PublicApiError {
  return fillError("FILL_STALE", 409, "The application run changed before Fill acquisition completed.");
}

function fillInternal(status = 500): PublicApiError {
  return fillError("FILL_INTERNAL", status, "Fill status is unavailable.");
}

function isClosedFillError(error: unknown): error is PublicApiError {
  return error instanceof PublicApiError &&
    typeof error.details?.code === "string" &&
    CLOSED_FILL_ERRORS.has(error.details.code);
}

function sanitizeFillFailure(error: unknown): never {
  if (isClosedFillError(error)) throw error;
  throw fillInternal();
}

// QA-5: for an extension run, installing the extension and pressing Apply is the permission, so
// the account-wide Assisted Fill switch (mode) is not asked. Every other policy and host guard is.
function policyAllowsFill(
  policy: FillPolicy | null,
  env: AutomationEnv,
  run: FillRun,
  actorKind: FillActorKind = "SESSION"
): boolean {
  if (
    !isApplicationAutomationEnabled(env) ||
    policy === null ||
    policy.userId !== run.userId ||
    !policy.enabled ||
    (actorKind === "SESSION" && policy.mode !== "FILL_AND_REVIEW") ||
    policy.sensitiveAnswerPolicy !== "EXCLUDE" ||
    policy.finalReviewRequired !== true
  ) {
    return false;
  }
  const target = parseExecutionTargetUrl(run.applyUrlSnapshot);
  return target !== null && target.host === run.applyHost &&
    isHostAllowedForExecution(target.host, policy);
}

async function readDatabaseClock(tx: ApplicationRunAnswerPacketTransaction): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ now: Date }>>`
    SELECT clock_timestamp() AS "now"
  `;
  const now = rows.length === 1 ? rows[0]?.now : null;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw fillInternal();
  return now;
}

async function lockPolicy(
  tx: ApplicationRunAnswerPacketTransaction,
  userId: string
): Promise<FillPolicy> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "ApplicationAutomationPolicy"
    WHERE "userId" = ${userId}
    FOR UPDATE
  `;
  if (locked.length !== 1) throw policyDenied();
  const policy = await tx.applicationAutomationPolicy.findUnique({
    where: { userId },
    select: {
      id: true,
      userId: true,
      enabled: true,
      mode: true,
      allowedHosts: true,
      blockedHosts: true,
      sensitiveAnswerPolicy: true,
      finalReviewRequired: true
    }
  });
  if (!policy || policy.id !== locked[0].id) throw policyDenied();
  return policy as FillPolicy;
}

const RUN_INCLUDE = {
  application: { select: { id: true, userId: true, jobPostingId: true } },
  jobPosting: { select: { id: true, userId: true } }
} as const;

function assertOwnedRelationships(run: FillRun, userId: string): void {
  if (
    run.userId !== userId ||
    run.application.id !== run.applicationId ||
    run.application.userId !== userId ||
    run.application.jobPostingId !== run.jobPostingId ||
    run.jobPosting.id !== run.jobPostingId ||
    run.jobPosting.userId !== userId
  ) {
    throw fillInternal(404);
  }
}

async function lockOwnedRun(
  tx: ApplicationRunAnswerPacketTransaction,
  userId: string,
  runId: string
): Promise<FillRun> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "ApplicationRun"
    WHERE "id" = ${runId} AND "userId" = ${userId}
    FOR UPDATE
  `;
  if (locked.length !== 1) throw fillInternal(404);
  const run = await tx.applicationRun.findFirst({
    where: { id: runId, userId },
    include: RUN_INCLUDE
  });
  if (!run || run.id !== locked[0].id) throw fillInternal(404);
  assertOwnedRelationships(run as FillRun, userId);
  return run as FillRun;
}

async function readOwnedRun(
  tx: ApplicationRunAnswerPacketTransaction,
  userId: string,
  runId: string
): Promise<FillRun> {
  const run = await tx.applicationRun.findFirst({
    where: { id: runId, userId },
    include: RUN_INCLUDE
  });
  if (!run) throw fillInternal(404);
  assertOwnedRelationships(run as FillRun, userId);
  return run as FillRun;
}

function assertAcquisitionRunFence(run: FillRun, expectedStateVersion: number): void {
  if (run.state === "FILLING" || run.fillAttemptId !== null) throw alreadyInProgress();
  if (run.state === "REVIEW_REQUIRED") throw reviewRequired();
  if (run.stateVersion !== expectedStateVersion) throw fillStale();
  if (run.state !== "READY") throw fillInternal();
  if (run.fillLeaseExpiresAt !== null) throw fillInternal();
  if (run.currentFormInspectionVersion <= 0 || run.currentAnswerPacketVersion <= 0) {
    throw reviewRequired();
  }
}

// QA-5 fence for an extension run. One Fill at a time (a live or expired FILLING attempt refuses;
// the extension recovers an expired one first), but not once per run: pressing Apply again after
// a Fill starts a new attempt, and the writer fills only what is still empty. A packet straight
// from the extension's read (REVIEW_REQUIRED) may be filled. On the session path the user confirms
// that review in D035 D-H's single "Approve these N and continue" click, and decision 2 amends D-H
// for extension runs. Nothing records a confirmation the user didn't give, and Fill types only the
// user's own saved answers, never the preparation plan's content.
const EXTENSION_ACQUIRABLE_STATES = new Set<ApplicationRunState>(["READY", "REVIEW_REQUIRED", "READY_FOR_USER_SUBMISSION"]);

function assertExtensionAcquisitionRunFence(run: FillRun, expectedStateVersion: number): void {
  if (run.state === "FILLING") throw alreadyInProgress();
  if (!EXTENSION_ACQUIRABLE_STATES.has(run.state)) throw fillInternal();
  if (run.fillLeaseExpiresAt !== null) throw fillInternal();
  if (run.state === "READY" && run.fillAttemptId !== null) throw fillInternal();
  if (run.state === "READY_FOR_USER_SUBMISSION" && run.fillAttemptId === null) throw fillInternal();
  if (run.stateVersion !== expectedStateVersion) throw fillStale();
  if (run.currentFormInspectionVersion <= 0 || run.currentAnswerPacketVersion <= 0) {
    throw reviewRequired();
  }
}

function classifyVerifiedPacketFailure(error: unknown): never {
  if (error instanceof PublicApiError) {
    const code = error.details?.code;
    if (code === "RUN_INSPECTION_STALE" || code === "RUN_TARGET_STALE" || code === "RUN_PACKET_STALE") {
      throw fillStale();
    }
    if (code === "RUN_PACKET_REVIEW_INCOMPLETE") throw reviewRequired();
  }
  throw fillInternal();
}

// Questions only the applicant can answer. The classifier never makes them proposable; this is a
// second, local refusal for the one path that fills without a per-answer review.
const NEVER_UNREVIEWED_CLASSIFICATIONS = new Set<string>(["LEGAL_ATTESTATION", "CRIMINAL_HISTORY", "CITIZENSHIP_IMMIGRATION"]);

type EligibleFill = Readonly<{
  fields: ReturnType<typeof projectVerifiedFillCandidates>;
  // Fields an extension run fills without a per-answer review, by what they are.
  unreviewed: ReadonlyMap<string, UnreviewedFillKind>;
}>;

function eligibleCandidates(
  run: FillRun,
  verified: VerifiedCurrentAnswerPacket,
  actorKind: FillActorKind,
  rejectedInRun: ReadonlySet<string>
): EligibleFill {
  if (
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
    throw fillStale();
  }
  // A session Fill needs the whole packet reviewed. An extension Fill decides answer by answer below.
  if (
    actorKind === "SESSION" &&
    (verified.packetRecord.reviewedAt === null || !verified.summary.readyForRunResolution)
  ) {
    throw reviewRequired();
  }

  const rowsByKey = new Map(verified.answerRows.map((row) => [row.normalizedFieldKey, row]));
  if (rowsByKey.size !== verified.answerRows.length) throw fillInternal();
  const unreviewed = new Map<string, UnreviewedFillKind>();

  const candidates: VerifiedFillCandidate[] = verified.packet.answers.map((answer) => {
    const row = rowsByKey.get(answer.normalizedFieldKey);
    const field = verified.fieldsByKey.get(answer.normalizedFieldKey);
    if (!row || !field) throw fillInternal();
    const leftForUser: VerifiedFillCandidate = {
      normalizedFieldKey: answer.normalizedFieldKey,
      fieldFingerprint: answer.fieldFingerprint,
      fieldType: answer.fieldType,
      proposal: null
    };
    if (answer.disposition !== "PROPOSABLE" || answer.proposal === null || row.status === "REJECTED") {
      return leftForUser;
    }
    const userApproved = row.status === "APPROVED" && row.reviewedByUser && row.reviewedAt !== null;
    if (!userApproved) {
      if (actorKind === "SESSION") throw reviewRequired();
      // QA-5: an extension run fills what saved-answer-fill.ts allows (the user's own saved
      // answers, an AI-written answer that passed the truth checks, the run's own approved
      // documents) without asking for their OK on each. Anything else, or anything the user
      // rejected anywhere in this run, waits for their own OK and is left for them here. The row
      // stays PENDING: nothing records a review the user didn't give.
      if (
        row.status !== "PENDING" ||
        row.reviewedByUser ||
        row.reviewedAt !== null ||
        row.finalValueHash !== null ||
        row.reviewHashVersion !== null ||
        row.sourceType !== answer.sourceType
      ) {
        throw fillInternal();
      }
      if (NEVER_UNREVIEWED_CLASSIFICATIONS.has(String(answer.classification))) throw fillInternal();
      const kind = extensionUnreviewedFillKind(answer, run);
      if (kind === null || rejectedInRun.has(answer.normalizedFieldKey)) return leftForUser;
      if (kind === "DOCUMENT" && truthFlagsUnacknowledged(run)) return leftForUser;
      unreviewed.set(answer.normalizedFieldKey, kind);
    }
    if (
      row.runId !== run.id ||
      row.userId !== run.userId ||
      row.answerPacketId !== verified.packetRecord.id ||
      row.normalizedFieldKey !== answer.normalizedFieldKey ||
      row.fieldFingerprint !== answer.fieldFingerprint ||
      row.fieldType !== answer.fieldType ||
      row.semanticFieldKey !== answer.semanticFieldKey ||
      row.disposition !== "PROPOSABLE" ||
      row.proposal === null ||
      row.sensitive ||
      row.valueRedacted ||
      answer.sensitive ||
      answer.valueRedacted ||
      field.normalizedFieldKey !== answer.normalizedFieldKey ||
      field.fieldFingerprint !== answer.fieldFingerprint ||
      field.fieldType !== answer.fieldType ||
      field.semanticFieldKey !== answer.semanticFieldKey ||
      (userApproved && (row.reviewHashVersion !== "CANONICAL_PROPOSAL_V1" || row.finalValueHash === null))
    ) {
      throw fillInternal();
    }

    let proposal: ApplicationAnswerProposal;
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
          choices: field.choices.map((choice) => ({ key: choice.key, disabled: choice.disabled }))
        }
      });
    } catch {
      throw fillInternal();
    }
    // The value filled is the one in the hash-verified packet, and the stored row must agree with
    // it: the user's approved hash for a reviewed answer, or the row's own proposal for a saved one.
    const proposalHash = computeApplicationAnswerProposalHash(proposal);
    const rowHash = computeApplicationAnswerProposalHash(row.proposal);
    if (
      userApproved
        ? proposalHash !== row.finalValueHash || rowHash !== row.finalValueHash
        : proposalHash !== rowHash
    ) {
      throw fillInternal();
    }
    return {
      normalizedFieldKey: answer.normalizedFieldKey,
      fieldFingerprint: answer.fieldFingerprint,
      fieldType: answer.fieldType,
      proposal
    };
  });
  // The react-select dropdowns and then the location typeahead go after the other answers and the
  // phone numbers: each waits up to five seconds for the form's own list. The attachments go after
  // them, last of all (see projectVerifiedFillCandidates).
  const projected = projectVerifiedFillCandidates(candidates, (candidate: FillEligibleField) => {
    const constraints = verified.fieldsByKey.get(candidate.normalizedFieldKey)?.constraints;
    if (constraints?.customSelect !== undefined) return "CUSTOM_SELECT";
    return constraints?.typeahead === true ? "TYPEAHEAD" : null;
  });
  return { fields: projected, unreviewed };
}

function countUnreviewed(eligible: EligibleFill, kind: UnreviewedFillKind): number {
  return eligible.fields.filter((field) => eligible.unreviewed.get(field.normalizedFieldKey) === kind).length;
}

// Every field the user rejected in any packet of this run: an extension Fill never fills a saved
// answer the user once said no to, even after the packet is rebuilt.
async function rejectedFieldKeysInRun(
  tx: ApplicationRunAnswerPacketTransaction,
  run: FillRun
): Promise<ReadonlySet<string>> {
  const rows = await tx.applicationRunAnswer.findMany({
    where: { runId: run.id, userId: run.userId, status: "REJECTED" },
    select: { normalizedFieldKey: true }
  });
  return new Set(rows.map((row) => row.normalizedFieldKey));
}

// QA-2c: which file fields get the approved document in this attempt. Only for a client that
// attaches documents; only the run's own selected document (anything else means the packet is
// stale); only an input that takes DOCX; and one input per document type.
//
// The document goes once per attempt, not once per run (2026-12-04, after the owner's Figma run:
// an earlier attempt's record kept the résumé from every later press). Each extension press opens
// a fresh copy of the form in a new page, and a page is filled at most once, so what an earlier
// attempt sent to an earlier page says nothing about this one. Review S1's protection against
// overwriting the applicant's own file stays where it can see the page: the sealed writer keeps an
// input that already holds a file (PRESERVED_EXISTING), attaches nothing once it has seen the
// applicant choose or drop a file in that page (only what happens after it is injected), and an
// input a widget has replaced (Greenhouse's chip) isn't writable. Within an attempt, each field has
// one step and the document route issues to that step once (its artifactReference must still be
// null). A session (companion) Fill only starts a run's first attempt.
//
// Known limit (review L3): a form that restores an earlier upload as a chip beside an empty native
// input (a saved draft) would get the file again. Greenhouse, Lever and Ashby aren't known to do
// this; a draft-saving form (Workday) needs its own check before it is supported.
function gateDocumentFields(
  run: FillRun,
  verified: VerifiedCurrentAnswerPacket,
  candidates: readonly FillEligibleField[],
  attachDocuments: boolean
): FillEligibleField[] {
  if (!candidates.some((candidate) => candidate.fieldType === "FILE_UPLOAD")) return [...candidates];
  if (!attachDocuments) return candidates.filter((candidate) => candidate.fieldType !== "FILE_UPLOAD");
  // One document field per document type: if two inputs ask for the résumé, neither gets it
  // and both are left for the user (review F5).
  const perType = new Map<string, number>();
  for (const candidate of candidates) {
    if (candidate.proposal.kind !== "DOCUMENT_REFERENCE") continue;
    perType.set(candidate.proposal.artifactType, (perType.get(candidate.proposal.artifactType) ?? 0) + 1);
  }
  return candidates.filter((candidate) => {
    if (candidate.fieldType !== "FILE_UPLOAD") return true;
    const proposal = candidate.proposal;
    const field = verified.fieldsByKey.get(candidate.normalizedFieldKey);
    if (proposal.kind !== "DOCUMENT_REFERENCE" || !field) throw fillInternal();
    const isResume = proposal.artifactType === "RESUME";
    const selectedId = isResume ? run.resumeVersionId : run.coverLetterVersionId;
    const selectedHash = isResume ? run.resumeContentHash : run.coverLetterContentHash;
    if (selectedId === null || proposal.documentId !== selectedId || proposal.contentHash !== selectedHash) {
      throw fillStale();
    }
    const accepted = field.constraints.acceptedFileTypes;
    if (field.constraints.multiple || (accepted.length > 0 && !accepted.includes("DOCX"))) return false;
    return (perType.get(proposal.artifactType) ?? 0) === 1;
  });
}

// A step holds a sent-document record only after the server issued that file (QA-2c).
function keepsSentDocument(result: FillStepResult): boolean {
  return result === "FILLED" || result === "FAILED";
}

// At finalize: a step that didn't keep its sent document drops the record; a FAILED step whose file
// chip didn't count (2026-12-04) keeps the record with why (chipCheck), so the step record says
// which check failed. A step with no record keeps none: the check is never stored on its own.
function sentDocumentUpdate(
  artifactReference: string | null,
  terminal: Readonly<{ redactedValueSummary: FillStepResult; chipCheck?: FillChipCheck }>
): { artifactReference?: string | null } {
  if (artifactReference === null) return {};
  if (!keepsSentDocument(terminal.redactedValueSummary)) return { artifactReference: null };
  if (terminal.chipCheck === undefined || terminal.redactedValueSummary !== "FAILED") return {};
  try {
    return { artifactReference: recordFillChipCheck(artifactReference, terminal.chipCheck) };
  } catch {
    // A record that doesn't read back keeps as it is; the diagnostic is dropped, never the record.
    return {};
  }
}

// GET: why a FAILED / FILL_WRITE_FAILED step's sent file didn't count (2026-12-05), read back from
// its record. A closed code only; on any other step, or with no record, nothing.
function storedChipCheck(step: Readonly<{
  redactedValueSummary: string | null;
  errorCategory: string | null;
  artifactReference: string | null;
}>): { chipCheck?: FillChipCheck } {
  if (step.artifactReference === null) return {};
  const { chipCheck } = parseFillSentDocumentReference(step.artifactReference);
  return chipCheck !== undefined &&
    isAllowedStepChipCheck({ result: step.redactedValueSummary, errorCode: step.errorCategory, chipCheck })
    ? { chipCheck }
    : {};
}

function validTerminalSteps(fillAttemptId: string, steps: readonly StoredFillStep[]): boolean {
  const prefix = `fill:${fillAttemptId}:`;
  const keys = new Set<string>();
  const sequences = new Set<number>();
  return steps.length > 0 && steps.every((step, index) => {
    const suffix = step.stepKey.startsWith(prefix) ? step.stepKey.slice(prefix.length) : "";
    const valid =
      step.action === "FILL_FIELD" &&
      step.attemptNumber === 1 &&
      step.sequence === index &&
      Number.isInteger(step.sequence) &&
      !keys.has(step.stepKey) &&
      !sequences.has(step.sequence) &&
      FIELD_KEY_PATTERN.test(suffix) &&
      step.semanticFieldKey === null &&
      step.adapter === null &&
      (step.artifactReference === null || isFillSentDocumentReference(step.artifactReference));
    keys.add(step.stepKey);
    sequences.add(step.sequence);
    return valid;
  });
}

async function lockAttemptSteps(
  tx: ApplicationRunAnswerPacketTransaction,
  input: { userId: string; runId: string; fillAttemptId: string }
): Promise<StoredFillStep[]> {
  return tx.$queryRaw<StoredFillStep[]>`
    SELECT
      "stepKey", "sequence", "action", "semanticFieldKey", "adapter", "status",
      "attemptNumber", "redactedValueSummary", "errorCategory", "artifactReference",
      "startedAt", "completedAt"
    FROM "ApplicationRunStep"
    WHERE "runId" = ${input.runId}
      AND "userId" = ${input.userId}
      AND "stepKey" LIKE ${`fill:${input.fillAttemptId}:%`}
    ORDER BY "sequence" ASC
    FOR UPDATE
  `;
}

function isOptionalFiniteDate(value: unknown): value is Date | null {
  return value === null || (value instanceof Date && Number.isFinite(value.getTime()));
}

function assertActiveMutationFence(
  run: FillRun,
  input: { fillAttemptId: string; expectedStateVersion: number }
): Date {
  if (run.state !== "FILLING") throw fillStale();
  if (!attemptIdSchema.safeParse(run.fillAttemptId).success) throw fillInternal();
  if (run.fillAttemptId !== input.fillAttemptId || run.stateVersion !== input.expectedStateVersion) {
    throw fillStale();
  }
  if (
    !(run.fillLeaseExpiresAt instanceof Date) ||
    !Number.isFinite(run.fillLeaseExpiresAt.getTime())
  ) {
    throw fillInternal();
  }
  return run.fillLeaseExpiresAt;
}

function assertUnfinalizedSteps(fillAttemptId: string, steps: readonly StoredFillStep[]): void {
  if (
    !validTerminalSteps(fillAttemptId, steps) ||
    steps.some((step) =>
      step.status !== "PENDING" ||
      step.redactedValueSummary !== null ||
      step.errorCategory !== null ||
      step.completedAt !== null ||
      !isOptionalFiniteDate(step.startedAt)
    )
  ) {
    throw fillInternal();
  }
}

type ProjectedRecoveryStep = {
  source: StoredFillStep;
  status: "SUCCEEDED" | "SKIPPED" | "FAILED";
  redactedValueSummary: FillStepResult;
  errorCategory: FillErrorCode | null;
  recovered: boolean;
};

function projectRecoverySteps(
  fillAttemptId: string,
  steps: readonly StoredFillStep[]
): ProjectedRecoveryStep[] {
  if (!validTerminalSteps(fillAttemptId, steps)) throw fillInternal();
  let unresolvedStarted = false;
  return steps.map((step): ProjectedRecoveryStep => {
    if (!isOptionalFiniteDate(step.startedAt)) throw fillInternal();
    const safeTerminal =
      ((step.status === "SUCCEEDED" && step.redactedValueSummary === "FILLED") ||
        (step.status === "SKIPPED" &&
          (step.redactedValueSummary === "PRESERVED_EXISTING" ||
            step.redactedValueSummary === "MANUAL"))) &&
      step.errorCategory === null &&
      step.completedAt instanceof Date &&
      Number.isFinite(step.completedAt.getTime());
    if (safeTerminal) {
      if (unresolvedStarted) throw fillInternal();
      return {
        source: step,
        status: step.status as "SUCCEEDED" | "SKIPPED",
        redactedValueSummary: step.redactedValueSummary as FillStepResult,
        errorCategory: null,
        recovered: false
      };
    }

    const unresolvedPending =
      step.status === "PENDING" &&
      step.startedAt === null &&
      step.redactedValueSummary === null &&
      step.errorCategory === null &&
      step.completedAt === null;
    const unresolvedRunning =
      step.status === "RUNNING" &&
      step.startedAt instanceof Date &&
      Number.isFinite(step.startedAt.getTime()) &&
      step.redactedValueSummary === null &&
      step.errorCategory === null &&
      step.completedAt === null;
    if (!unresolvedPending && !unresolvedRunning) throw fillInternal();
    unresolvedStarted = true;
    return {
      source: step,
      status: "FAILED",
      redactedValueSummary: "FAILED",
      errorCategory: "FILL_STALE",
      recovered: true
    };
  });
}

function terminalStatus(input: {
  run: FillRun;
  outcome: "COMPLETED" | "STOPPED_EARLY" | "RECOVERED_AFTER_LOSS";
  errorCode: FillErrorCode | null;
  steps: readonly { stepKey: string; result: FillStepResult; errorCode: FillErrorCode | null }[];
}) {
  return {
    state: "READY_FOR_USER_SUBMISSION" as const,
    stateVersion: input.run.stateVersion + 1,
    fillAttemptId: input.run.fillAttemptId as string,
    fillLeaseExpiresAt: null,
    leaseLive: false,
    expiredRecoveryRequired: false,
    fieldOperationAllowed: false,
    outcome: input.outcome,
    errorCode: input.errorCode,
    steps: input.steps
  };
}

function resultCounts(steps: readonly { result: FillStepResult }[]): Record<FillStepResult, number> {
  const counts: Record<FillStepResult, number> = {
    FILLED: 0,
    PRESERVED_EXISTING: 0,
    MANUAL: 0,
    FAILED: 0,
    NOT_ATTEMPTED: 0
  };
  for (const step of steps) counts[step.result] += 1;
  return counts;
}

function baseStatus(run: FillRun) {
  return {
    state: run.state,
    stateVersion: run.stateVersion,
    fillAttemptId: run.fillAttemptId,
    fillLeaseExpiresAt: run.fillLeaseExpiresAt,
    leaseLive: false,
    expiredRecoveryRequired: false,
    fieldOperationAllowed: false,
    outcome: null,
    errorCode: null,
    steps: []
  } as {
    state: ApplicationRunState;
    stateVersion: number;
    fillAttemptId: string | null;
    fillLeaseExpiresAt: Date | null;
    leaseLive: boolean;
    expiredRecoveryRequired: boolean;
    fieldOperationAllowed: boolean;
    outcome: "COMPLETED" | "STOPPED_EARLY" | "RECOVERED_AFTER_LOSS" | null;
    errorCode: FillErrorCode | null;
    steps: Array<{ stepKey: string; result: FillStepResult; errorCode: FillErrorCode | null }>;
  };
}

export function createApplicationRunFillAttemptService(
  dependencies: ApplicationRunFillAttemptServiceDependencies = {}
) {
  const prismaClient = dependencies.prismaClient ?? prisma;
  const env = dependencies.env ?? process.env;
  const attemptIdGenerator = dependencies.attemptIdGenerator ?? randomUUID;
  const assertTransition = dependencies.assertTransition ?? assertRunTransition;
  const loadVerifiedCurrentPacket =
    dependencies.loadVerifiedCurrentAnswerPacketForLockedRunInTransaction ??
    loadVerifiedCurrentAnswerPacketForLockedRunInTransaction;
  const assertCurrentEvidence = dependencies.assertCurrentApplicationRunEvidenceInTransaction ??
    assertCurrentApplicationRunEvidenceInTransaction;

  async function acquireFillAttempt(input: unknown) {
    try {
      const parsed = acquireInputSchema.parse(input);
      if (!isApplicationAutomationEnabled(env)) throw policyDenied();
      return await prismaClient.$transaction(async (untypedTx) => {
        const tx = untypedTx as ApplicationRunAnswerPacketTransaction;
        const policy = await lockPolicy(tx, parsed.userId);
        const run = await lockOwnedRun(tx, parsed.userId, parsed.runId);
        if (!policyAllowsFill(policy, env, run, parsed.actorKind)) throw policyDenied();
        if (parsed.actorKind === "EXTENSION") {
          assertExtensionAcquisitionRunFence(run, parsed.expectedStateVersion);
        } else {
          assertAcquisitionRunFence(run, parsed.expectedStateVersion);
        }
        try {
          await assertCurrentEvidence(tx, run);
        } catch (error) {
          if (error instanceof PublicApiError && error.details?.code === "RUN_DOCUMENT_EVIDENCE_STALE") {
            throw fillStale();
          }
          throw error;
        }

        let verified: VerifiedCurrentAnswerPacket | null;
        try {
          verified = await loadVerifiedCurrentPacket(tx, { userId: parsed.userId, run });
        } catch (error) {
          classifyVerifiedPacketFailure(error);
        }
        if (!verified) throw reviewRequired();
        const rejectedInRun = parsed.actorKind === "EXTENSION"
          ? await rejectedFieldKeysInRun(tx, run)
          : new Set<string>();
        const candidates = eligibleCandidates(run, verified, parsed.actorKind, rejectedInRun);
        const eligibleFields = gateDocumentFields(
          run,
          verified,
          candidates.fields,
          parsed.attachDocuments === true
        );
        const eligible: EligibleFill = { fields: eligibleFields, unreviewed: candidates.unreviewed };
        if (eligibleFields.length === 0) throw noEligibleFields();

        try {
          assertTransition(run.state, "FILLING");
        } catch {
          throw fillInternal();
        }
        const databaseNow = await readDatabaseClock(tx);
        const attemptIdResult = attemptIdSchema.safeParse(attemptIdGenerator());
        if (!attemptIdResult.success) throw fillInternal();
        const attemptId = attemptIdResult.data;
        const leaseExpiresAt = new Date(databaseNow.getTime() + FILL_LEASE_MS);

        // A session Fill is fenced to READY with no earlier attempt. An extension Fill is fenced to the
        // exact state and earlier attempt it was checked against, with no live lease.
        const update = await tx.applicationRun.updateMany({
          where: parsed.actorKind === "EXTENSION"
            ? {
                id: run.id,
                userId: parsed.userId,
                state: run.state,
                stateVersion: parsed.expectedStateVersion,
                fillAttemptId: run.fillAttemptId,
                fillLeaseExpiresAt: null,
                currentFormInspectionVersion: run.currentFormInspectionVersion,
                currentAnswerPacketVersion: run.currentAnswerPacketVersion
              }
            : {
                id: run.id,
                userId: parsed.userId,
                state: "READY",
                stateVersion: parsed.expectedStateVersion,
                fillAttemptId: null,
                currentFormInspectionVersion: run.currentFormInspectionVersion,
                currentAnswerPacketVersion: run.currentAnswerPacketVersion
              },
          data: buildAcquireRunFillData({ fillAttemptId: attemptId, fillLeaseExpiresAt: leaseExpiresAt })
        });
        if (update.count !== 1) throw fillStale();

        const acquiredFields = eligibleFields.map((field, sequence) => ({
          ...field,
          stepKey: `fill:${attemptId}:${field.normalizedFieldKey}`,
          sequence
        }));
        const stepData = acquiredFields.map((field) => ({
          runId: run.id,
          userId: parsed.userId,
          stepKey: field.stepKey,
          sequence: field.sequence,
          action: "FILL_FIELD",
          semanticFieldKey: null,
          adapter: null,
          status: "PENDING" as const,
          attemptNumber: 1,
          redactedValueSummary: null,
          errorCategory: null,
          artifactReference: null,
          startedAt: null,
          completedAt: null
        }));
        const created = await tx.applicationRunStep.createMany({ data: stepData });
        if (created.count !== stepData.length) throw fillInternal();

        await tx.auditLog.create({
          data: {
            userId: parsed.userId,
            action: "application-run-fill-attempt.acquire",
            resource: "ApplicationRun",
            resourceId: run.id,
            metadata: {
              runId: run.id,
              fillAttemptId: attemptId,
              actorKind: parsed.actorKind,
              unreviewedSavedAnswerCount: countUnreviewed(eligible, "SAVED_ANSWER"),
              unreviewedWrittenAnswerCount: countUnreviewed(eligible, "WRITTEN_ANSWER"),
              unreviewedDocumentCount: countUnreviewed(eligible, "DOCUMENT"),
              previousStateVersion: run.stateVersion,
              nextStateVersion: run.stateVersion + 1,
              formInspectionVersion: run.currentFormInspectionVersion,
              answerPacketVersion: run.currentAnswerPacketVersion,
              eligibleFieldCount: eligibleFields.length,
              leaseExpiresAt: leaseExpiresAt.toISOString()
            } as Prisma.InputJsonValue
          }
        });

        return {
          attemptId,
          runStateVersion: run.stateVersion + 1,
          leaseExpiresAt,
          formInspectionVersion: run.currentFormInspectionVersion,
          answerPacketVersion: run.currentAnswerPacketVersion,
          packetHash: verified.packetRecord.packetHash,
          formFingerprint: verified.inspection.formFingerprint,
          eligibleFields: acquiredFields.map((field) => ({
            stepKey: field.stepKey,
            normalizedFieldKey: field.normalizedFieldKey,
            fieldFingerprint: field.fieldFingerprint,
            fieldType: field.fieldType,
            proposal: field.proposal
          }))
        };
      });
    } catch (error) {
      sanitizeFillFailure(error);
    }
  }

  async function getFillAttemptStatus(input: unknown) {
    try {
      const parsed = statusInputSchema.parse(input);
      return await prismaClient.$transaction(async (untypedTx) => {
        const tx = untypedTx as ApplicationRunAnswerPacketTransaction;
        const policy = await tx.applicationAutomationPolicy.findUnique({
          where: { userId: parsed.userId },
          select: {
            id: true,
            userId: true,
            enabled: true,
            mode: true,
            allowedHosts: true,
            blockedHosts: true,
            sensitiveAnswerPolicy: true,
            finalReviewRequired: true
          }
        }) as FillPolicy | null;
        const run = await readOwnedRun(tx, parsed.userId, parsed.runId);
        const databaseNow = await readDatabaseClock(tx);
        const status = baseStatus(run);

        if (run.state === "CANCELLED") {
          return {
            ...status,
            fillLeaseExpiresAt: null,
            leaseLive: false,
            expiredRecoveryRequired: false,
            fieldOperationAllowed: false,
            outcome: null,
            errorCode: null,
            steps: []
          };
        }

        if (run.state === "FILLING") {
          if (
            !attemptIdSchema.safeParse(run.fillAttemptId).success ||
            !(run.fillLeaseExpiresAt instanceof Date) ||
            !Number.isFinite(run.fillLeaseExpiresAt.getTime())
          ) {
            return { ...status, leaseLive: false, fieldOperationAllowed: false, errorCode: "FILL_INTERNAL" as const };
          }
          const leaseLive = run.fillLeaseExpiresAt.getTime() > databaseNow.getTime();
          const policyAllowed = policyAllowsFill(policy, env, run);
          let evidenceCurrent = true;
          if (leaseLive && policyAllowed) {
            try {
              await assertCurrentEvidence(tx, run);
            } catch (error) {
              if (error instanceof PublicApiError && error.details?.code === "RUN_DOCUMENT_EVIDENCE_STALE") {
                evidenceCurrent = false;
              } else {
                throw error;
              }
            }
          }
          return {
            ...status,
            leaseLive,
            expiredRecoveryRequired: !leaseLive,
            fieldOperationAllowed: leaseLive && policyAllowed && evidenceCurrent,
            errorCode: evidenceCurrent ? null : "FILL_STALE" as const
          };
        }

        if (run.state === "READY_FOR_USER_SUBMISSION") {
          const attemptId = attemptIdSchema.safeParse(run.fillAttemptId);
          if (!attemptId.success || run.fillLeaseExpiresAt !== null) {
            return { ...status, fillLeaseExpiresAt: null, errorCode: "FILL_INTERNAL" as const, steps: [] };
          }
          const steps = await tx.applicationRunStep.findMany({
            where: {
              runId: run.id,
              userId: parsed.userId,
              stepKey: { startsWith: `fill:${attemptId.data}:` }
            },
            orderBy: { sequence: "asc" },
            select: {
              stepKey: true,
              sequence: true,
              action: true,
              semanticFieldKey: true,
              adapter: true,
              status: true,
              attemptNumber: true,
              redactedValueSummary: true,
              errorCategory: true,
              artifactReference: true
            }
          }) as StoredFillStep[];
          if (!validTerminalSteps(attemptId.data, steps)) {
            return { ...status, errorCode: "FILL_INTERNAL" as const, steps: [] };
          }
          const canonicalStepKeys = steps.map((step) => step.stepKey);
          const derived = deriveTerminalFillAttemptOutcome({
            state: run.state,
            fillAttemptId: attemptId.data,
            errorCategory: run.errorCategory,
            canonicalStepKeys,
            steps: steps.map((step) => ({
              stepKey: step.stepKey,
              status: step.status,
              redactedValueSummary: step.redactedValueSummary,
              errorCategory: step.errorCategory
            }))
          });
          if (derived.errorCode === "FILL_INTERNAL") {
            return { ...status, outcome: null, errorCode: "FILL_INTERNAL" as const, steps: [] };
          }
          return {
            ...status,
            outcome: derived.outcome,
            errorCode: derived.errorCode,
            steps: steps.map((step) => ({
              stepKey: step.stepKey,
              result: step.redactedValueSummary as FillStepResult,
              errorCode: step.errorCategory as FillErrorCode | null,
              ...storedChipCheck(step)
            }))
          };
        }

        if (run.fillAttemptId === null && run.fillLeaseExpiresAt === null) return status;
        if (
          (run.state === "REVIEW_REQUIRED" || run.state === "COMPLETED_BY_USER") &&
          run.fillAttemptId !== null &&
          run.fillLeaseExpiresAt === null
        ) {
          return status;
        }
        return { ...status, fillLeaseExpiresAt: null, errorCode: "FILL_INTERNAL" as const, steps: [] };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    } catch (error) {
      sanitizeFillFailure(error);
    }
  }

  async function finalizeFillAttempt(input: unknown) {
    try {
      const parsed = finalizeInputSchema.parse(input);
      const assertion = {
        fillAttemptId: parsed.fillAttemptId,
        outcome: parsed.outcome,
        errorCode: parsed.errorCode,
        steps: parsed.steps
      };
      reconcileFillFinalization({
        fillAttemptId: parsed.fillAttemptId,
        persistedSteps: parsed.steps.map((step) => ({
          fillAttemptId: parsed.fillAttemptId,
          stepKey: step.stepKey
        })),
        assertion
      });
      return await prismaClient.$transaction(async (untypedTx) => {
        const tx = untypedTx as ApplicationRunAnswerPacketTransaction;
        const run = await lockOwnedRun(tx, parsed.userId, parsed.runId);
        const leaseExpiresAt = assertActiveMutationFence(run, parsed);
        const databaseNow = await readDatabaseClock(tx);
        if (databaseNow.getTime() >= leaseExpiresAt.getTime()) throw fillStale();

        const persistedSteps = await lockAttemptSteps(tx, parsed);
        assertUnfinalizedSteps(parsed.fillAttemptId, persistedSteps);
        const reconciled = reconcileFillFinalization({
          fillAttemptId: parsed.fillAttemptId,
          persistedSteps: persistedSteps.map((step) => ({
            fillAttemptId: parsed.fillAttemptId,
            stepKey: step.stepKey
          })),
          assertion
        });

        try {
          assertTransition("FILLING", "READY_FOR_USER_SUBMISSION");
        } catch {
          throw fillInternal();
        }

        for (let index = 0; index < reconciled.steps.length; index += 1) {
          const source = persistedSteps[index];
          const terminal = reconciled.steps[index];
          const update = await tx.applicationRunStep.updateMany({
            where: {
              runId: run.id,
              userId: parsed.userId,
              stepKey: source.stepKey,
              sequence: source.sequence,
              action: "FILL_FIELD",
              attemptNumber: 1,
              semanticFieldKey: null,
              adapter: null,
              artifactReference: source.artifactReference,
              status: "PENDING",
              redactedValueSummary: null,
              errorCategory: null,
              startedAt: source.startedAt,
              completedAt: null
            },
            data: {
              status: terminal.status,
              redactedValueSummary: terminal.redactedValueSummary,
              errorCategory: terminal.errorCategory,
              completedAt: databaseNow,
              ...sentDocumentUpdate(source.artifactReference, terminal)
            }
          });
          if (update.count !== 1) throw fillInternal();
        }

        const runUpdate = await tx.applicationRun.updateMany({
          where: {
            id: run.id,
            userId: parsed.userId,
            state: "FILLING",
            stateVersion: parsed.expectedStateVersion,
            fillAttemptId: parsed.fillAttemptId,
            fillLeaseExpiresAt: leaseExpiresAt
          },
          data: buildFinalizeRunFillData({ errorCategory: reconciled.errorCategory })
        });
        if (runUpdate.count !== 1) throw fillInternal();

        const responseSteps = reconciled.steps.map((step) => ({
          stepKey: step.stepKey,
          result: step.redactedValueSummary,
          errorCode: step.errorCategory
        }));
        await tx.auditLog.create({
          data: {
            userId: parsed.userId,
            action: "application-run-fill-attempt.finalize",
            resource: "ApplicationRun",
            resourceId: run.id,
            metadata: {
              runId: run.id,
              fillAttemptId: parsed.fillAttemptId,
              previousStateVersion: run.stateVersion,
              nextStateVersion: run.stateVersion + 1,
              outcome: reconciled.outcome,
              errorCode: reconciled.errorCategory,
              resultCounts: resultCounts(responseSteps),
              completedAt: databaseNow.toISOString()
            } as Prisma.InputJsonValue
          }
        });

        return terminalStatus({
          run,
          outcome: reconciled.outcome,
          errorCode: reconciled.errorCategory,
          steps: responseSteps
        });
      });
    } catch (error) {
      sanitizeFillFailure(error);
    }
  }

  async function recoverExpiredFillAttempt(input: unknown) {
    try {
      const parsed = recoverInputSchema.parse(input);
      return await prismaClient.$transaction(async (untypedTx) => {
        const tx = untypedTx as ApplicationRunAnswerPacketTransaction;
        const run = await lockOwnedRun(tx, parsed.userId, parsed.runId);
        const leaseExpiresAt = assertActiveMutationFence(run, parsed);
        const databaseNow = await readDatabaseClock(tx);
        if (databaseNow.getTime() < leaseExpiresAt.getTime()) throw alreadyInProgress();

        const persistedSteps = await lockAttemptSteps(tx, parsed);
        const projected = projectRecoverySteps(parsed.fillAttemptId, persistedSteps);
        const canonicalStepKeys = projected.map((step) => step.source.stepKey);
        const derived = deriveTerminalFillAttemptOutcome({
          state: "READY_FOR_USER_SUBMISSION",
          fillAttemptId: parsed.fillAttemptId,
          errorCategory: "FILL_STALE",
          canonicalStepKeys,
          steps: projected.map((step) => ({
            stepKey: step.source.stepKey,
            status: step.status,
            redactedValueSummary: step.redactedValueSummary,
            errorCategory: step.errorCategory
          }))
        });
        if (derived.outcome !== "RECOVERED_AFTER_LOSS" || derived.errorCode !== "FILL_STALE") {
          throw fillInternal();
        }

        try {
          assertTransition("FILLING", "READY_FOR_USER_SUBMISSION");
        } catch {
          throw fillInternal();
        }

        for (const step of projected) {
          if (!step.recovered) continue;
          const unresolvedStatus = step.source.status;
          if (unresolvedStatus !== "PENDING" && unresolvedStatus !== "RUNNING") {
            throw fillInternal();
          }
          const update = await tx.applicationRunStep.updateMany({
            where: {
              runId: run.id,
              userId: parsed.userId,
              stepKey: step.source.stepKey,
              sequence: step.source.sequence,
              action: "FILL_FIELD",
              attemptNumber: 1,
              semanticFieldKey: null,
              adapter: null,
              artifactReference: step.source.artifactReference,
              status: unresolvedStatus,
              redactedValueSummary: null,
              errorCategory: null,
              startedAt: step.source.startedAt,
              completedAt: null
            },
            data: {
              status: "FAILED",
              redactedValueSummary: "FAILED",
              errorCategory: "FILL_STALE",
              completedAt: databaseNow
            }
          });
          if (update.count !== 1) throw fillInternal();
        }

        const runUpdate = await tx.applicationRun.updateMany({
          where: {
            id: run.id,
            userId: parsed.userId,
            state: "FILLING",
            stateVersion: parsed.expectedStateVersion,
            fillAttemptId: parsed.fillAttemptId,
            fillLeaseExpiresAt: leaseExpiresAt
          },
          data: buildRecoverExpiredRunFillData()
        });
        if (runUpdate.count !== 1) throw fillInternal();

        const recoveredFailedCount = projected.filter((step) => step.recovered).length;
        await tx.auditLog.create({
          data: {
            userId: parsed.userId,
            action: "application-run-fill-attempt.recover",
            resource: "ApplicationRun",
            resourceId: run.id,
            metadata: {
              runId: run.id,
              fillAttemptId: parsed.fillAttemptId,
              previousStateVersion: run.stateVersion,
              nextStateVersion: run.stateVersion + 1,
              errorCode: "FILL_STALE",
              preservedSafeCount: projected.length - recoveredFailedCount,
              recoveredFailedCount,
              recoveredAt: databaseNow.toISOString()
            } as Prisma.InputJsonValue
          }
        });

        return terminalStatus({
          run,
          outcome: "RECOVERED_AFTER_LOSS",
          errorCode: "FILL_STALE",
          steps: projected.map((step) => ({
            stepKey: step.source.stepKey,
            result: step.redactedValueSummary,
            errorCode: step.errorCategory
          }))
        });
      });
    } catch (error) {
      sanitizeFillFailure(error);
    }
  }

  return { acquireFillAttempt, getFillAttemptStatus, finalizeFillAttempt, recoverExpiredFillAttempt };
}

const defaultApplicationRunFillAttemptService = createApplicationRunFillAttemptService();

export const acquireFillAttempt = defaultApplicationRunFillAttemptService.acquireFillAttempt;
export const getFillAttemptStatus = defaultApplicationRunFillAttemptService.getFillAttemptStatus;
export const finalizeFillAttempt = defaultApplicationRunFillAttemptService.finalizeFillAttempt;
export const recoverExpiredFillAttempt = defaultApplicationRunFillAttemptService.recoverExpiredFillAttempt;
