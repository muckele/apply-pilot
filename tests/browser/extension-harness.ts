import { createHash, randomUUID } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { chromium, type BrowserContext, type Page } from "playwright";

import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { buildWrittenAnswersRequest, type WrittenAnswersPayload } from "@/lib/ai/written-answers";
import { PublicApiError } from "@/lib/api-errors";
import { createApplicationRunAnswerPacketRouteHandlers } from "@/lib/application-runs/http/answer-packet";
import { createCompleteApplicationRunByUserRouteHandlers } from "@/lib/application-runs/http/complete-by-user";
import { createApplicationRunFillAttemptRouteHandlers } from "@/lib/application-runs/http/fill-attempt";
import { createFillAttemptDocumentRouteHandlers } from "@/lib/application-runs/http/fill-attempt-document";
import { FILL_DOCUMENT_MEDIA_TYPE } from "@/lib/application-runs/fill-document-delivery";
import { renderCanonicalApplicationDocumentV1 } from "@/lib/documents/export-renderer";
import {
  createApplyPressWrittenAnswersConsent,
  createPublishApplicationRunFormInspectionRouteHandlers
} from "@/lib/application-runs/http/form-inspection";
import { createApplicationRunActorResolver } from "@/lib/application-runs/http/run-actor";
import { FILL_ELIGIBLE_FIELD_TYPES, projectVerifiedFillCandidates } from "@/lib/application-runs/fill-attempt-domain";
import { buildNormalizedApplicationFormInspection } from "@/lib/application-runs/form-inspection";
import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { draftedPacketAnswer, writtenAnswerDraftsFor, type WrittenAnswerDrafts } from "@/lib/application-runs/written-answer-packet";
import { writtenQuestionsFromSnapshot } from "@/lib/application-runs/written-answers";
import { APPLY_TICKET_TTL_MS, signApplyTicket } from "@/lib/browser-extension/apply-ticket";
import { createApplyGoHandlers } from "@/lib/browser-extension/http/apply-go";
import { createExtensionAppliesHandlers } from "@/lib/browser-extension/http/applies";
import type { ExtensionRunRow } from "@/lib/browser-extension/http/run-lookup";
import { createBrowserExtensionSessionHandlers } from "@/lib/browser-extension/http/session";
import { createExtensionWriterBindingsHandlers } from "@/lib/browser-extension/http/writer-bindings";
import { UNPACKED_EXTENSION_ID } from "@/lib/browser-extension/session-token";
import { isExactRunTarget } from "@/lib/browser-extension/targets";
import { APPLICATION_RUN_FILL_SCOPE, resolveBrowserToken } from "@/lib/security/browser-capture-token";
import { UnauthorizedError } from "@/lib/user-context";

import { EMPLOYER_URLS, SYNTHETIC_ANSWERS, employerHtml, type EmployerSite } from "./extension-fixtures";

// A local stand-in for Apply Pilot that runs the real QA-4 handlers (session, applies, writer
// bindings, /apply-go, and the real run route handlers) over in-memory data, so the unpacked
// extension is tested end to end with nothing leaving this computer.

export const EXTENSION_DIR = path.resolve("browser-extension");
export const EXTENSION_ID = UNPACKED_EXTENSION_ID;
export const OWNER = "user-b";
export const OTHER_USER = "user-a";
const SESSION_COOKIE = "synthetic-session-for-user-b";
const SECRET = "synthetic-harness-secret-0123456789";

export const RUN_IDS: Record<EmployerSite | "foreign", string> = {
  greenhouse: "clz8w7m9a0011qwer1234tyui",
  lever: "clz8w7m9a0012qwer1234tyui",
  ashby: "clz8w7m9a0013qwer1234tyui",
  foreign: "clz8w7m9a0019qwer1234tyui"
};

type StoredToken = {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  tokenPrefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

type Normalized = ReturnType<typeof buildNormalizedApplicationFormInspection>;

export type StubRun = {
  id: string;
  userId: string;
  site: EmployerSite;
  applyUrl: string;
  state: string;
  stateVersion: number;
  inspectionVersion: number;
  packetVersion: number;
  normalized: Normalized | null;
  gate: string | null;
  // Every Fill this run was asked for, by who asked (QA-5: the extension's are EXTENSION).
  acquiredBy: string[];
  stateBeforeAcquire: string[];
  holdAcquire: Promise<void> | null;
  onAcquireRequested: (() => void) | null;
  finalize: Record<string, unknown> | null;
  completedBy: string | null;
  // QA-2c: the run has an approved résumé, and what the document route hands out for it.
  withResume: boolean;
  documentOverride: ((delivery: Record<string, unknown>) => unknown) | null;
  onDocumentRequested: (() => Promise<void> | void) | null;
  attempt: { id: string; fileKeys: Set<string>; sent: Set<string> } | null;
  // QA-3: whether each publish carried the Apply press's consent, what went to "Gemini", and the drafts.
  writtenAnswersConsented?: boolean[];
  geminiPayloads?: WrittenAnswersPayload[];
  drafts?: WrittenAnswerDrafts | null;
  // Questions (by how they start) the applicant has saved answers for that don't fit this job
  // (another country's, or the job's country is unclear): left for them, but not for want of a
  // saved answer.
  savedButUnusable?: readonly string[];
};

// The synthetic approved résumé (QA-2c), rendered by the real canonical renderer.
export const SYNTHETIC_RESUME = {
  id: "clw0000000000000000000031",
  text: "Sam Synthetic\nsam.synthetic@example.com\n\nEXPERIENCE\nEngineer, Synthetic Co\n- Built careful synthetic tools"
} as const;

// QA-3 written answers: the applicant's synthetic evidence, and a scripted stand-in for Gemini.
// The real request builder and truth checks (lib/ai/written-answers.ts) and the real packet
// conversion (written-answer-packet.ts) run on its reply; nothing leaves this computer.
export type HarnessWrittenAnswers = Readonly<{
  evidence: ApplicationDocumentPayload;
  respond: (payload: WrittenAnswersPayload) => unknown;
}>;

export type ApiRecord = { method: string; path: string; status: number; authorization: "bearer" | "cookie" | "none"; origin: string | null };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function packetFor(run: StubRun) {
  const normalized = run.normalized!;
  const fields = normalized.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
  const answers = fields.map((field) => {
    const drafted = draftedPacketAnswer(field, run.drafts ?? null);
    if (drafted) {
      return {
        id: `ans${field.normalizedFieldKey.slice(0, 22)}`,
        normalizedFieldKey: field.normalizedFieldKey,
        originalQuestion: field.question ?? "",
        normalizedQuestion: field.normalizedQuestion,
        semanticFieldKey: field.semanticFieldKey,
        fieldType: field.fieldType,
        classification: field.classification,
        disposition: "PROPOSABLE",
        dispositionReason: null,
        choices: [],
        proposal: drafted.proposal,
        required: field.required,
        requiresReview: true,
        sensitive: false,
        valueRedacted: false,
        status: "PENDING" as const,
        reviewedByUser: false,
        reviewedAt: null,
        writtenByApplyPilot: true
      };
    }
    const saved = field.question ? SYNTHETIC_ANSWERS[field.question] : undefined;
    const writable = (FILL_ELIGIBLE_FIELD_TYPES as readonly string[]).includes(field.fieldType);
    const singleChoice = field.fieldType === "SELECT_ONE" || field.fieldType === "RADIO_GROUP";
    const choice = singleChoice && saved
      ? field.choices.find((candidate) => candidate.label === saved.value)
      : undefined;
    const resume = run.withResume && field.fieldType === "FILE_UPLOAD" && field.semanticFieldKey === "document.resume"
      ? {
          kind: "DOCUMENT_REFERENCE" as const,
          artifactType: "RESUME" as const,
          documentId: SYNTHETIC_RESUME.id,
          contentHash: createHash("sha256").update(SYNTHETIC_RESUME.text).digest("hex")
        }
      : null;
    const proposal = resume ?? (!saved || !writable
      ? null
      : singleChoice
        ? (choice ? { kind: "OPTIONS" as const, optionKeys: [choice.key] } : null)
        : { kind: "SCALAR" as const, value: saved.value });
    return {
      id: `ans${field.normalizedFieldKey.slice(0, 22)}`,
      normalizedFieldKey: field.normalizedFieldKey,
      originalQuestion: field.question ?? "",
      normalizedQuestion: (field.question ?? "").toLowerCase(),
      // As the real server: the classifier's key ("contact.location"…), which the public packet
      // carries for the "save it once" lines.
      semanticFieldKey: saved?.aiWritten ? null : field.semanticFieldKey,
      fieldType: field.fieldType,
      classification: saved?.aiWritten ? "EXPERIENCE" : field.classification,
      disposition: proposal ? "PROPOSABLE" : field.permittedDisposition === "PROPOSABLE" ? "MANUAL_ONLY" : field.permittedDisposition,
      dispositionReason: proposal ? null : field.dispositionReason ?? "NO_ELIGIBLE_SOURCE",
      choices: field.choices.map((candidate) => ({ key: candidate.key, label: candidate.label, disabled: candidate.disabled })),
      proposal,
      required: field.required,
      requiresReview: Boolean(saved?.aiWritten),
      sensitive: false,
      valueRedacted: false,
      // As the real server leaves a packet after the extension's read: nothing reviewed (QA-5).
      status: "PENDING" as const,
      reviewedByUser: false,
      reviewedAt: null,
      // As the real server's publish: a field left for want of a source says whether nothing at all
      // is saved for it (the "save it once" link shows only then).
      nothingSaved: proposal === null &&
        field.permittedDisposition === "PROPOSABLE" &&
        !saved &&
        !(run.savedButUnusable ?? []).some((start) => (field.question ?? "").startsWith(start))
    };
  });
  const proposable = answers.filter((answer) => answer.proposal !== null).length;
  return {
    inspectionVersion: run.inspectionVersion,
    packetVersion: run.packetVersion,
    packetHash: "c".repeat(64),
    reviewedAt: null,
    createdAt: new Date("2026-12-01T12:00:00.000Z"),
    summary: {
      fieldCount: answers.length,
      observedFieldCount: answers.length,
      ambiguousQuestionCount: 0,
      ambiguousRequiredCount: 0,
      proposableCount: proposable,
      pendingReviewCount: proposable,
      approvedCount: 0,
      rejectedCount: 0,
      manualOnlyCount: answers.length - proposable,
      excludedCount: 0,
      unsupportedCount: 0,
      manualRequiredCount: answers.filter((answer) => answer.required && answer.proposal === null).length,
      readyForRunResolution: false
    },
    answers
  };
}

export type Harness = Awaited<ReturnType<typeof startExtensionHarness>>;

export async function startExtensionHarness(options: {
  headless?: boolean;
  writtenAnswers?: HarnessWrittenAnswers;
  // Runs the extension as the Chrome Web Store copy is packaged: with no localhost in its manifest.
  storeCopy?: boolean;
} = {}) {
  const tokens: StoredToken[] = [];
  const records: ApiRecord[] = [];
  const captures: Array<Record<string, unknown>> = [];
  const now = () => new Date();
  let tokenCounter = 0;

  const runs = new Map<string, StubRun>();
  const resumeBytes = await renderCanonicalApplicationDocumentV1({ artifactType: "RESUME", content: SYNTHETIC_RESUME.text });
  // Switches a test can flip: refuse the extension's own sign-in while the site's still works.
  // `answer` replies in Apply Pilot's place to any API request it returns a Response for (a server
  // fault, say).
  const flags: { refuseExtensionSignIn: boolean; answer: ((method: string, path: string) => Response | null) | null } = {
    refuseExtensionSignIn: false,
    answer: null
  };
  for (const site of ["greenhouse", "lever", "ashby"] as const) {
    runs.set(RUN_IDS[site], {
      id: RUN_IDS[site], userId: OWNER, site, applyUrl: EMPLOYER_URLS[site], state: "READY", stateVersion: 4,
      inspectionVersion: 0, packetVersion: 0, normalized: null, gate: null, acquiredBy: [], stateBeforeAcquire: [],
      holdAcquire: null, onAcquireRequested: null, finalize: null, completedBy: null,
      withResume: false, documentOverride: null, onDocumentRequested: null, attempt: null
    });
  }
  runs.set(RUN_IDS.foreign, {
    id: RUN_IDS.foreign, userId: OTHER_USER, site: "lever", applyUrl: EMPLOYER_URLS.lever, state: "READY", stateVersion: 4,
    inspectionVersion: 0, packetVersion: 0, normalized: null, gate: null, acquiredBy: [], stateBeforeAcquire: [],
    holdAcquire: null, onAcquireRequested: null, finalize: null, completedBy: null,
    withResume: false, documentOverride: null, onDocumentRequested: null, attempt: null
  });

  const prismaClient = {
    browserCaptureToken: {
      async findMany(args: { where: { userId: string; name: string } }) {
        return tokens
          .filter((row) => row.userId === args.where.userId && row.name === args.where.name && !row.revokedAt &&
            row.scopes.includes(APPLICATION_RUN_FILL_SCOPE) && (row.expiresAt?.getTime() ?? 0) > Date.now())
          .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
          .map((row) => ({ id: row.id }));
      },
      async updateMany(args: { where: { id: string | { in: string[] }; userId: string }; data: { revokedAt: Date } }) {
        let count = 0;
        for (const row of tokens) {
          const match = typeof args.where.id === "string" ? row.id === args.where.id : args.where.id.in.includes(row.id);
          if (match && row.userId === args.where.userId && !row.revokedAt) {
            row.revokedAt = args.data.revokedAt;
            count += 1;
          }
        }
        return { count };
      },
      async create(args: { data: Omit<StoredToken, "id" | "lastUsedAt" | "revokedAt" | "createdAt"> }) {
        tokenCounter += 1;
        const row: StoredToken = { id: `tok${tokenCounter}`, lastUsedAt: null, revokedAt: null, createdAt: new Date(Date.now() + tokenCounter), ...args.data };
        tokens.push(row);
        return { id: row.id, expiresAt: row.expiresAt };
      },
      async findUnique(args: { where: { tokenHash: string } }) {
        const row = tokens.find((candidate) => candidate.tokenHash === args.where.tokenHash);
        return row ? { ...row, user: { email: `${row.userId}@example.com` } } : null;
      },
      async update(args: { where: { id: string }; data: { lastUsedAt: Date } }) {
        const row = tokens.find((candidate) => candidate.id === args.where.id);
        if (row) row.lastUsedAt = args.data.lastUsedAt;
        return row;
      }
    },
    auditLog: { async create() { return {}; } },
    applicationRun: {
      async findFirst(args: { where: { id: string; userId: string } }): Promise<ExtensionRunRow | null> {
        const run = runs.get(args.where.id);
        if (!run || run.userId !== args.where.userId) return null;
        const target = parseExecutionTargetUrl(run.applyUrl)!;
        return {
          id: run.id,
          state: run.state,
          stateVersion: run.stateVersion,
          applyUrlSnapshot: run.applyUrl,
          applyHost: target.host,
          currentFormInspectionVersion: run.inspectionVersion,
          currentAnswerPacketVersion: run.packetVersion,
          jobPosting: { title: `Synthetic ${run.site} role`, company: "Synthetic Co" }
        };
      }
    },
    async $transaction<T>(callback: (tx: unknown) => Promise<T>) {
      return callback(prismaClient);
    }
  };

  function cookieUser(request: Request): string {
    const cookie = request.headers.get("cookie") ?? "";
    if (cookie.split(/;\s*/).includes(`authjs.session-token=${SESSION_COOKIE}`)) return OWNER;
    throw new UnauthorizedError();
  }

  const runUserId = async (request: Request) => (await createApplicationRunActorResolver({
    requireUserId: async () => cookieUser(request),
    resolveExtensionToken: (inner) => resolveBrowserToken(inner, APPLICATION_RUN_FILL_SCOPE, {
      prismaClient: prismaClient as never,
      now,
      checkRateLimit: async () => {},
      env: {}
    })
  })(request)).userId;
  const runActor = async (request: Request) => createApplicationRunActorResolver({
    requireUserId: async () => cookieUser(request),
    resolveExtensionToken: (inner) => resolveBrowserToken(inner, APPLICATION_RUN_FILL_SCOPE, {
      prismaClient: prismaClient as never,
      now,
      checkRateLimit: async () => {},
      env: {}
    })
  })(request);

  function ownedRun(userId: string, runId: string): StubRun {
    const run = runs.get(runId);
    if (!run || run.userId !== userId) throw new PublicApiError("This application run was not found.", 404, { code: "RUN_NOT_FOUND" });
    return run;
  }

  const noRateLimit = async () => {};
  const publish = createPublishApplicationRunFormInspectionRouteHandlers({
    requireActor: runActor,
    checkRateLimit: noRateLimit,
    writtenAnswersConsent: createApplyPressWrittenAnswersConsent({ secret: () => SECRET, now }),
    publishFormInspectionAndAnswerPacket: (async (input: {
      userId: string; runId: string; expectedStateVersion: number; observedUrl: string; inspectionReport: unknown;
      writtenAnswers?: unknown;
    }) => {
      const run = ownedRun(input.userId, input.runId);
      if (input.expectedStateVersion !== run.stateVersion) throw new PublicApiError("stale", 409, { code: "RUN_STALE" });
      if (!isExactRunTarget(input.observedUrl, run.applyUrl)) throw new PublicApiError("stale target", 409, { code: "RUN_TARGET_STALE" });
      run.normalized = buildNormalizedApplicationFormInspection({
        authoritativeApplyHost: parseExecutionTargetUrl(run.applyUrl)!.host,
        report: input.inspectionReport
      });
      (run.writtenAnswersConsented ??= []).push(Boolean(input.writtenAnswers));
      run.drafts = null;
      if (input.writtenAnswers && options.writtenAnswers) {
        const snapshot = run.normalized.snapshot;
        const request = buildWrittenAnswersRequest(options.writtenAnswers.evidence, writtenQuestionsFromSnapshot(snapshot));
        (run.geminiPayloads ??= []).push(request.payload);
        const reply = request.payload.questions.length ? options.writtenAnswers.respond(request.payload) : null;
        run.drafts = writtenAnswerDraftsFor(
          snapshot,
          { sourceId: "clz8w7m9a0099qwer1234tyui", sourceRevision: "2026-12-01T09:00:00.000Z" },
          request.finalize(reply as never)
        );
      }
      run.inspectionVersion += 1;
      run.packetVersion += 1;
      run.stateVersion += 1;
      const packet = packetFor(run);
      const writtenAnswers = input.writtenAnswers
        ? { draftedCount: packet.answers.filter((answer) => "writtenByApplyPilot" in answer).length, unavailableCode: null }
        : null;
      return { replayed: false, runId: run.id, state: run.state, stateVersion: run.stateVersion, inspectionVersion: run.inspectionVersion, packetVersion: run.packetVersion, packetHash: packet.packetHash, packet, writtenAnswers };
    }) as never
  });

  // Models QA-5's server: an extension Fill needs no Assisted Fill switch (this synthetic owner's is
  // off, so anything else is refused), no per-answer OK, and may run again after an earlier Fill;
  // only a Fill already in flight is refused.
  const fillAttempt = createApplicationRunFillAttemptRouteHandlers({
    requireActor: runActor,
    checkRateLimit: noRateLimit,
    acquireFillAttempt: (async (input: { userId: string; runId: string; expectedStateVersion: number; actorKind: string; attachDocuments?: true }) => {
      const run = ownedRun(input.userId, input.runId);
      run.acquiredBy.push(input.actorKind);
      run.stateBeforeAcquire.push(run.state);
      run.onAcquireRequested?.();
      if (run.holdAcquire) await run.holdAcquire;
      if (run.gate) throw new PublicApiError("Gate", run.gate === "FILL_POLICY_DENIED" ? 403 : 409, { code: run.gate });
      if (input.actorKind !== "EXTENSION") throw new PublicApiError("Fill is off", 403, { code: "FILL_POLICY_DENIED" });
      if (run.state === "FILLING") throw new PublicApiError("In flight", 409, { code: "FILL_ALREADY_IN_PROGRESS" });
      if (input.expectedStateVersion !== run.stateVersion) throw new PublicApiError("stale", 409, { code: "FILL_STALE" });
      const packet = packetFor(run);
      const attemptId = randomUUID();
      const fields = run.normalized!.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
      // As the real server: a file field only for a client that attaches documents, in the
      // server's own order (the other answers, the phone numbers, the react-select dropdowns, the
      // location typeahead, and the attachments last).
      const offered = packet.answers
        .filter((answer) => answer.proposal !== null)
        .filter((answer) => answer.proposal?.kind !== "DOCUMENT_REFERENCE" || input.attachDocuments === true);
      // As fill-attempt.ts.
      const ordered = projectVerifiedFillCandidates(offered.map((answer) => ({
        normalizedFieldKey: answer.normalizedFieldKey,
        fieldFingerprint: "0".repeat(64),
        fieldType: answer.fieldType,
        proposal: answer.proposal as never
      })), (candidate) => {
        const constraints = fields.find((field) => field.normalizedFieldKey === candidate.normalizedFieldKey)?.constraints;
        if (constraints?.customSelect !== undefined) return "CUSTOM_SELECT";
        return constraints?.typeahead === true ? "TYPEAHEAD" : null;
      });
      const eligibleFields = ordered
        .map((candidate) => offered.find((answer) => answer.normalizedFieldKey === candidate.normalizedFieldKey)!)
        .map((answer) => {
          const field = fields.find((candidate) => candidate.normalizedFieldKey === answer.normalizedFieldKey)!;
          return {
            stepKey: `fill:${attemptId}:${field.normalizedFieldKey}`,
            normalizedFieldKey: field.normalizedFieldKey,
            fieldFingerprint: field.fieldFingerprint,
            fieldType: field.fieldType,
            proposal: answer.proposal
          };
        });
      run.stateVersion += 1;
      run.state = "FILLING";
      run.attempt = {
        id: attemptId,
        fileKeys: new Set(eligibleFields.filter((field) => field.fieldType === "FILE_UPLOAD").map((field) => field.normalizedFieldKey)),
        sent: new Set()
      };
      return {
        attemptId,
        runStateVersion: run.stateVersion,
        leaseExpiresAt: new Date(Date.now() + 600_000).toISOString(),
        formInspectionVersion: run.inspectionVersion,
        answerPacketVersion: run.packetVersion,
        packetHash: packet.packetHash,
        formFingerprint: run.normalized!.formFingerprint,
        eligibleFields
      };
    }) as never,
    getFillAttemptStatus: (async () => ({})) as never,
    finalizeFillAttempt: (async (input: Record<string, unknown> & { userId: string; runId: string }) => {
      const run = ownedRun(input.userId, input.runId);
      run.finalize = input;
      run.state = "READY_FOR_USER_SUBMISSION";
      return { ok: true };
    }) as never,
    recoverExpiredFillAttempt: (async () => ({})) as never
  });

  // QA-2c: the real document route handler over a stub that keeps the server's rules: only the
  // run's own live attempt, only an acquired file field, once.
  const documents = createFillAttemptDocumentRouteHandlers({
    requireActor: runActor,
    checkRateLimit: noRateLimit,
    issueFillAttemptDocument: (async (input: { userId: string; runId: string; fillAttemptId: string; normalizedFieldKey: string }) => {
      const run = ownedRun(input.userId, input.runId);
      await run.onDocumentRequested?.();
      if (run.state !== "FILLING" || run.attempt?.id !== input.fillAttemptId) {
        throw new PublicApiError("stale", 409, { code: "FILL_STALE" });
      }
      if (!run.attempt.fileKeys.has(input.normalizedFieldKey) || run.attempt.sent.has(input.normalizedFieldKey)) {
        throw new PublicApiError("unavailable", 409, { code: "FILL_DOCUMENT_UNAVAILABLE" });
      }
      run.attempt.sent.add(input.normalizedFieldKey);
      const delivery = {
        artifactType: "RESUME",
        documentId: SYNTHETIC_RESUME.id,
        contentHash: createHash("sha256").update(SYNTHETIC_RESUME.text).digest("hex"),
        fileName: "Ada-Example-Resume.docx",
        mediaType: FILL_DOCUMENT_MEDIA_TYPE,
        byteLength: resumeBytes.length,
        sha256: createHash("sha256").update(resumeBytes).digest("hex"),
        base64: resumeBytes.toString("base64")
      };
      return run.documentOverride ? run.documentOverride(delivery) : delivery;
    }) as never
  });

  const complete = createCompleteApplicationRunByUserRouteHandlers({
    requireUserId: runUserId,
    checkRateLimit: noRateLimit,
    completeApplicationRunByUser: (async (input: { userId: string; runId: string; attestation: string }) => {
      const run = ownedRun(input.userId, input.runId);
      run.completedBy = input.attestation;
      run.state = "COMPLETED_BY_USER";
      return { id: run.id, state: run.state, stateVersion: run.stateVersion, completedAt: new Date() };
    }) as never
  });

  const answerPacket = createApplicationRunAnswerPacketRouteHandlers({
    requireUserId: runUserId,
    checkRateLimit: noRateLimit,
    getCurrentAnswerPacket: (async (input: { userId: string; runId: string }) => {
      const run = ownedRun(input.userId, input.runId);
      return { runId: run.id, current: run.normalized ? packetFor(run) : null };
    }) as never
  });

  async function route(request: NextRequest): Promise<Response> {
    const { pathname } = request.nextUrl;
    const method = request.method;
    const answered = flags.answer?.(method, pathname);
    if (answered) return answered;
    if (method === "GET" && pathname === "/jobs/synthetic/apply") return applyPage();
    let match = /^\/apply-go\/([a-z0-9]+)$/.exec(pathname);
    if (method === "GET" && match) {
      return createApplyGoHandlers({
        requireUserId: async () => cookieUser(request),
        prismaClient: prismaClient as never,
        secret: () => SECRET,
        now
      }).GET(request, { params: Promise.resolve({ runId: match[1] }) });
    }
    if (method === "POST" && pathname === "/api/browser-capture") {
      await runActor(request);
      const body = await request.json() as Record<string, unknown>;
      captures.push(body);
      // As the server does: the job is saved first, then the match asks for a cost confirmation.
      if (body.runMatch) return json(428, { error: "This uses AI. Confirm the cost first.", code: "AI_COST_CONFIRMATION_REQUIRED" });
      return json(200, { job: { id: "synthetic", title: body.title, company: body.company }, match: null, path: "/jobs/synthetic", submittedApplication: false });
    }
    if (pathname === "/api/browser-extension/session" && method === "POST" && flags.refuseExtensionSignIn) {
      return json(401, { error: "Sign in to Apply Pilot." });
    }
    if (pathname === "/api/browser-extension/session") {
      const handlers = createBrowserExtensionSessionHandlers({
        prismaClient: prismaClient as never,
        now,
        env: {},
        requireUserId: async () => cookieUser(request),
        checkRateLimit: noRateLimit
      });
      if (method === "POST") return handlers.POST(request);
      if (method === "DELETE") return handlers.DELETE(request);
    }
    if (method === "POST" && pathname === "/api/browser-extension/applies") {
      return createExtensionAppliesHandlers({
        requireUserId: runUserId,
        checkRateLimit: noRateLimit,
        prismaClient: prismaClient as never,
        secret: () => SECRET,
        now
      }).POST(request);
    }
    match = /^\/api\/browser-extension\/runs\/([a-z0-9]+)\/writer-bindings$/.exec(pathname);
    if (method === "POST" && match) {
      return createExtensionWriterBindingsHandlers({
        requireUserId: runUserId,
        checkRateLimit: noRateLimit,
        prismaClient: prismaClient as never
      }).POST(request, { params: Promise.resolve({ id: match[1] }) });
    }
    match = /^\/api\/application-runs\/([a-z0-9]+)\/fill-attempt\/documents\/([a-f0-9]{64})$/.exec(pathname);
    if (method === "GET" && match) {
      return documents.GET(request, { params: Promise.resolve({ id: match[1], fieldKey: match[2] }) });
    }
    match = /^\/api\/application-runs\/([a-z0-9]+)\/(form-inspection|fill-attempt|complete-by-user|answer-packet)$/.exec(pathname);
    if (match) {
      const context = { params: Promise.resolve({ id: match[1] }) };
      if (match[2] === "form-inspection" && method === "POST") return publish.POST(request, context);
      if (match[2] === "fill-attempt" && method === "POST") return fillAttempt.POST(request, context);
      if (match[2] === "fill-attempt" && method === "PATCH") return fillAttempt.PATCH(request, context);
      if (match[2] === "complete-by-user" && method === "POST") return complete.POST(request, context);
      if (match[2] === "answer-packet" && method === "GET") return answerPacket.GET(request, context);
    }
    return json(404, { error: "Not found" });
  }

  let origin = "";
  function ticketFor(runId: string, userId = OWNER) {
    return signApplyTicket({ secret: SECRET, userId, runId, expiresAt: new Date(Date.now() + APPLY_TICKET_TTL_MS) });
  }

  function applyPage(): Response {
    const link = (id: string, runId: string, ticket: string) =>
      `<p><a id="${id}" href="/apply-go/${runId}?t=${ticket}" target="_blank" rel="noopener noreferrer">Apply</a></p>`;
    const html = `<!doctype html><html><head><title>Apply</title></head><body><h1>Synthetic Apply page</h1>
      ${link("apply-greenhouse", RUN_IDS.greenhouse, ticketFor(RUN_IDS.greenhouse))}
      ${link("apply-lever", RUN_IDS.lever, ticketFor(RUN_IDS.lever))}
      ${link("apply-ashby", RUN_IDS.ashby, ticketFor(RUN_IDS.ashby))}
      ${link("apply-foreign", RUN_IDS.foreign, ticketFor(RUN_IDS.foreign, OTHER_USER))}
      ${link("apply-bad-ticket", RUN_IDS.lever, ticketFor(RUN_IDS.ashby))}
    </body></html>`;
    return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }

  async function handle(incoming: IncomingMessage, outgoing: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [key, value] of Object.entries(incoming.headers)) {
      if (typeof value === "string") headers.set(key, value);
      else if (Array.isArray(value)) headers.set(key, value.join(", "));
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const request = new NextRequest(`${origin}${incoming.url}`, {
      method: incoming.method,
      headers,
      ...(body && incoming.method !== "GET" && incoming.method !== "HEAD" ? { body } : {})
    });
    const response = await route(request).catch((error: unknown) => json(500, { error: String(error) }));
    const authorization = headers.get("authorization") ? "bearer" : headers.get("cookie") ? "cookie" : "none";
    records.push({ method: incoming.method ?? "", path: request.nextUrl.pathname, status: response.status, authorization, origin: headers.get("origin") });
    outgoing.statusCode = response.status;
    response.headers.forEach((value, key) => outgoing.setHeader(key, value));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  }

  const server: Server = createServer((incoming, outgoing) => {
    void handle(incoming, outgoing);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  origin = `http://localhost:${address.port}`;

  const userDataDir = await mkdtemp(path.join(tmpdir(), "apply-pilot-extension-"));
  let extensionDir = EXTENSION_DIR;
  if (options.storeCopy) {
    extensionDir = path.join(userDataDir, "store-copy");
    await cp(EXTENSION_DIR, extensionDir, { recursive: true });
    const manifestPath = path.join(extensionDir, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as { host_permissions: string[] };
    manifest.host_permissions = manifest.host_permissions.filter((host) => host !== "http://localhost/*");
    await writeFile(manifestPath, JSON.stringify(manifest));
  }
  const context: BrowserContext = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    headless: options.headless ?? true,
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      // Whatever slips past the routes below finds no host to reach.
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"
    ]
  });

  // Nothing reaches the internet: synthetic employer pages are fulfilled here, Apply Pilot is
  // the local stub, and every other request is aborted.
  const employerOverrides = new Map<string, { status?: number; headers?: Record<string, string>; body?: string }>();
  const companyPages = new Map<string, string>();
  // An employer page that answers only once its promise settles.
  const holdEmployer = new Map<string, Promise<void>>();
  const employerRequests: Array<{ method: string; url: string }> = [];
  await context.route("**/*", async (intercepted) => {
    const url = intercepted.request().url();
    if (url.startsWith(`${origin}/`)) return intercepted.continue();
    if (url.startsWith("chrome-extension://") || url.startsWith("data:")) return intercepted.continue();
    // A company's own site, which the extension has no access to.
    const companySite = companyPages.get(url);
    if (companySite !== undefined) return intercepted.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: companySite });
    const site = (Object.entries(EMPLOYER_URLS) as Array<[EmployerSite, string]>).find(([, value]) => url.startsWith(new URL(value).origin));
    if (site) {
      employerRequests.push({ method: intercepted.request().method(), url });
      await holdEmployer.get(url);
      const override = employerOverrides.get(url);
      if (override) return intercepted.fulfill({ status: override.status ?? 200, headers: override.headers, body: override.body ?? "" });
      if (url === site[1]) return intercepted.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: employerHtml(site[0]) });
      return intercepted.fulfill({ status: 404, contentType: "text/html", body: "<!doctype html><title>Not found</title>" });
    }
    return intercepted.abort("blockedbyclient");
  });

  await context.addCookies([{
    name: "authjs.session-token",
    value: SESSION_COOKIE,
    domain: "localhost",
    path: "/",
    httpOnly: true,
    secure: false,
    sameSite: "Lax",
    expires: Math.floor(Date.now() / 1000) + 3600
  }]);

  let [worker] = context.serviceWorkers();
  worker ??= await context.waitForEvent("serviceworker", { timeout: 15_000 });
  if (!worker.url().startsWith(`chrome-extension://${EXTENSION_ID}/`)) throw new Error(`Unexpected extension: ${worker.url()}`);
  // The tab the extension opens when it is installed: noted, then closed, so a test that waits for a
  // new tab never gets this one. It finds no host here, so it only ever holds its address.
  const installTabs = await worker.evaluate(async () => {
    const found: string[] = [];
    for (let tries = 0; tries < 30 && found.length === 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      for (const tab of await chrome.tabs.query({}) as Array<{ id?: number; url?: string; pendingUrl?: string }>) {
        const url = tab.pendingUrl || tab.url || "";
        if (!url.endsWith("/extension") || tab.id === undefined) continue;
        found.push(url);
        await (chrome.tabs as unknown as { remove(id: number): Promise<void> }).remove(tab.id);
      }
    }
    return found;
  });
  await worker.evaluate((value) => chrome.storage.local.set({ appOrigin: value }), origin);

  async function tabStates(): Promise<Record<string, { phase: string; error: string | null; runId: string }>> {
    return worker.evaluate(async () => {
      const all = await chrome.storage.session.get(null as unknown as string[]);
      return Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith("tab:"))) as never;
    });
  }

  // Stops the extension's service worker, as Chrome does to an idle one, and wakes a new one the way
  // the popup does.
  async function restartWorker(): Promise<void> {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
    const cdp = await context.newCDPSession(page);
    let status = "";
    cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
      status = versions[0]?.runningStatus ?? status;
    });
    const reached = (wanted: string) => waitFor(async () => status === wanted, `the worker to be ${wanted} (${status})`);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await reached("stopped");
    await page.reload();
    await reached("running");
    await page.close();
  }

  async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, label: string, timeoutMs = 20_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await probe();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Timed out waiting for ${label}. Tab states: ${JSON.stringify(await tabStates())}`);
  }

  async function openApplyPage(): Promise<Page> {
    const page = await context.newPage();
    await page.goto(`${origin}/jobs/synthetic/apply`);
    return page;
  }

  // Press Apply as a user would: a real click on the Apply link opens the employer tab.
  async function pressApply(applyPage: Page, linkId: string): Promise<Page> {
    const [opened] = await Promise.all([context.waitForEvent("page"), applyPage.click(`#${linkId}`)]);
    return opened;
  }

  // The text of Apply Pilot's note on a page. Its shadow root is closed, so page scripts (and
  // Playwright's selectors) can't see inside; DevTools' DOM view can.
  async function noteText(page: Page): Promise<string | null> {
    type CdpNode = { nodeName: string; nodeType: number; nodeValue?: string; attributes?: string[]; children?: CdpNode[]; shadowRoots?: CdpNode[] };
    const cdp = await page.context().newCDPSession(page);
    try {
      const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true }) as { root: CdpNode };
      const text = (node: CdpNode): string => node.nodeName === "STYLE"
        ? ""
        : (node.nodeType === 3 ? `${node.nodeValue ?? ""} ` : "") +
          [...(node.shadowRoots ?? []), ...(node.children ?? [])].map(text).join("");
      const find = (node: CdpNode): CdpNode | null => {
        if (node.attributes?.includes("data-apply-pilot-note")) return node;
        for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) {
          const found = find(child);
          if (found) return found;
        }
        return null;
      };
      const host = find(root);
      return host ? text(host).replace(/\s+/g, " ").trim() : null;
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  }

  // The links in Apply Pilot's note ("save it once"), read the same way: text, href, target, rel.
  async function noteLinks(page: Page): Promise<Array<[string, string | null, string | null, string | null]>> {
    type CdpNode = { nodeName: string; nodeType: number; nodeValue?: string; attributes?: string[]; children?: CdpNode[]; shadowRoots?: CdpNode[] };
    const cdp = await page.context().newCDPSession(page);
    try {
      const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true }) as { root: CdpNode };
      const text = (node: CdpNode): string =>
        (node.nodeType === 3 ? node.nodeValue ?? "" : "") + (node.children ?? []).map(text).join("");
      const attribute = (node: CdpNode, name: string): string | null => {
        const list = node.attributes ?? [];
        const index = list.findIndex((entry, position) => position % 2 === 0 && entry === name);
        return index >= 0 ? list[index + 1] : null;
      };
      const links: Array<[string, string | null, string | null, string | null]> = [];
      const walk = (node: CdpNode, insideNote: boolean): void => {
        const inside = insideNote || (node.attributes?.includes("data-apply-pilot-note") ?? false);
        if (inside && node.nodeName === "A") {
          links.push([text(node), attribute(node, "href"), attribute(node, "target"), attribute(node, "rel")]);
        }
        for (const child of [...(node.shadowRoots ?? []), ...(node.children ?? [])]) walk(child, inside);
      };
      walk(root, false);
      return links;
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  }

  async function waitForPhase(predicate: (phase: string) => boolean, label: string) {
    return waitFor(async () => Object.values(await tabStates()).find((state) => predicate(state.phase)) ?? null, label);
  }

  return {
    origin,
    context,
    worker,
    restartWorker,
    resumeBytes,
    flags,
    runs,
    records,
    captures,
    installTabs,
    tokens,
    employerRequests,
    employerOverrides,
    companyPages,
    holdEmployer,
    tabStates,
    waitFor,
    waitForPhase,
    noteText,
    noteLinks,
    openApplyPage,
    pressApply,
    async close() {
      await context.close().catch(() => undefined);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(userDataDir, { recursive: true, force: true });
    }
  };
}
