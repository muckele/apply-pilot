import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { Prisma, type ApplicationRunState } from "@prisma/client";

import { WRITTEN_BY_APPLY_PILOT } from "@/lib/ai/written-answers";
import { PublicApiError } from "@/lib/api-errors";
import { APPLICATION_DETAIL_FIELDS } from "@/lib/application-details";
import {
  applicationDetailsPageInputSchema,
  planApplicationDetailsAnswersSave
} from "@/lib/application-details-answers";
import {
  computeApplicationAnswerPacketHash,
  computeApplicationAnswerProposalHash
} from "@/lib/application-runs/answer-packet-domain";
import {
  createApplicationRunAnswerPacketService,
  loadVerifiedCurrentAnswerPacketForLockedRunInTransaction,
  type ApplicationRunAnswerPacketServiceDependencies,
  type VerifiedCurrentAnswerPacket
} from "@/lib/application-runs/answer-packet-service";
import { createApplicationRunFillAttemptService } from "@/lib/application-runs/fill-attempt";
import { extensionUnreviewedFillKind } from "@/lib/application-runs/saved-answer-fill";
import {
  FORM_INSPECTION_SCHEMA_VERSION,
  canonicalizeFormComparisonText,
  computeFormFingerprint,
  hashDomainSeparated,
  type NormalizedApplicationFormSnapshot
} from "@/lib/application-runs/form-inspection";

const NOW = new Date("2026-08-26T20:00:00.000Z");
const USER_ID = "user-1";
const RUN_ID = "clz8w7m9a0002qwer1234tyui";
const APPLICATION_ID = "clz8w7m9a0000qwer1234tyui";
const JOB_ID = "clz8w7m9a0001qwer1234tyui";

const EMPTY_CONSTRAINTS = {
  minLength: null,
  maxLength: null,
  min: null,
  max: null,
  step: null,
  acceptedFileTypes: [] as string[],
  multiple: false
};

function field(overrides: Record<string, unknown> = {}) {
  return {
    question: "LinkedIn profile URL",
    helpText: null,
    fieldType: "URL",
    unsupportedReason: null,
    required: true,
    autocomplete: "url",
    constraints: { ...EMPTY_CONSTRAINTS },
    choices: [],
    ...overrides
  };
}

function report(fields: Array<Record<string, unknown>> = [field()]) {
  return {
    schemaVersion: FORM_INSPECTION_SCHEMA_VERSION,
    forms: [{ title: "Application", sections: [{ heading: "Candidate", fields }] }]
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

type FakeRow = Record<string, unknown>;

type FakePolicy = FakeRow & {
  id: string;
  userId: string;
  enabled: boolean;
  mode: "FILL_AND_REVIEW";
  allowedHosts: string[];
  blockedHosts: string[];
  sensitiveAnswerPolicy: "EXCLUDE";
  finalReviewRequired: boolean;
};

type FakeRun = FakeRow & {
  id: string;
  userId: string;
  applicationId: string;
  jobPostingId: string;
  state: ApplicationRunState;
  stateVersion: number;
  currentFormInspectionVersion: number;
  currentAnswerPacketVersion: number;
  applyUrlSnapshot: string;
  applyHost: string;
  resumeVersionId: string | null;
  resumeContentHash: string | null;
  coverLetterVersionId: string | null;
  coverLetterContentHash: string | null;
  fillAttemptId: string | null;
  fillLeaseExpiresAt: Date | null;
  application: { id: string; userId: string; jobPostingId: string };
  jobPosting: { id: string; userId: string };
};

type FakeVaultRow = FakeRow & {
  id: string;
  userId: string;
  category: string;
  question: string;
  answer: string;
  sensitive: boolean;
  isActive: boolean;
  updatedAt: Date;
};

type FakeToken = FakeRow & {
  id: string;
  userId: string;
  runId: string;
  singleUse: boolean;
  consumedAt: Date | null;
  expiresAt: Date;
  revokedAt: Date | null;
};

type FakeState = {
  policy: FakePolicy | null;
  run: FakeRun;
  inspections: FakeRow[];
  packets: FakeRow[];
  packetAnswers: FakeRow[];
  vault: FakeVaultRow[];
  resumes: FakeRow[];
  documents: FakeRow[];
  tokens: FakeToken[];
  audits: FakeRow[];
  events: FakeRow[];
  steps: FakeRow[];
};

function cloneState<T>(value: T): T {
  return structuredClone(value);
}

function hasPublicErrorCode(error: unknown, code: string): boolean {
  return error instanceof PublicApiError && error.details?.code === code;
}

function assertPublicErrorCode(error: unknown, code: string, label?: string): true {
  assert.equal(error instanceof PublicApiError ? error.details?.code : undefined, code, label);
  return true;
}

class FakeAnswerPacketDatabase {
  state: FakeState;
  queryLog: string[] = [];
  queryValues: unknown[][] = [];
  rawPacketAnswerWrites: FakeRow[] = [];
  transactionIsolationLevels: unknown[] = [];
  failAt: string | null = null;
  private idCounter = 0;

  constructor(overrides: Partial<FakeState> = {}) {
    this.state = {
      policy: {
        id: "policy-1",
        userId: USER_ID,
        enabled: true,
        mode: "FILL_AND_REVIEW",
        allowedHosts: ["jobs.example.com"],
        blockedHosts: [],
        sensitiveAnswerPolicy: "EXCLUDE",
        finalReviewRequired: true
      },
      run: {
        id: RUN_ID,
        userId: USER_ID,
        applicationId: APPLICATION_ID,
        jobPostingId: JOB_ID,
        state: "READY" as ApplicationRunState,
        stateVersion: 4,
        currentFormInspectionVersion: 0,
        currentAnswerPacketVersion: 0,
        applyUrlSnapshot: "https://jobs.example.com/apply/123#authoritative-fragment",
        applyHost: "jobs.example.com",
        resumeVersionId: null,
        resumeContentHash: null,
        coverLetterVersionId: null,
        coverLetterContentHash: null,
        fillAttemptId: null,
        fillLeaseExpiresAt: null,
        application: { id: APPLICATION_ID, userId: USER_ID, jobPostingId: JOB_ID },
        jobPosting: { id: JOB_ID, userId: USER_ID }
      },
      inspections: [],
      packets: [],
      packetAnswers: [],
      vault: [
        {
          id: "vault-linkedin",
          userId: USER_ID,
          category: "LINKS",
          question: "LinkedIn profile URL",
          answer: "https://www.linkedin.com/in/example",
          sensitive: false,
          isActive: true,
          updatedAt: new Date("2026-08-20T10:00:00.000Z")
        }
      ],
      resumes: [],
      documents: [],
      tokens: [
        {
          id: "token-1",
          userId: USER_ID,
          runId: RUN_ID,
          singleUse: false,
          consumedAt: null,
          expiresAt: new Date(NOW.getTime() + 60_000),
          revokedAt: null
        }
      ],
      audits: [],
      events: [],
      steps: [],
      ...cloneState(overrides)
    };
  }

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}-${this.idCounter}`;
  }

  private maybeFail(operation: string): void {
    if (this.failAt === operation) throw new Error(`simulated ${operation} failure`);
  }

  private sqlText(query: unknown): string {
    if (Array.isArray(query)) return query.join("?");
    if (query && typeof query === "object" && "strings" in query) {
      return Array.from((query as { strings: readonly string[] }).strings).join("?");
    }
    return String(query);
  }

  private transactionClient(state: FakeState) {
    return {
      $queryRaw: async <T>(query: unknown, ...values: unknown[]): Promise<T> => {
        const sql = this.sqlText(query);
        this.queryLog.push(sql.replace(/\s+/g, " ").trim());
        this.queryValues.push(values);
        if (sql.includes('FROM "ApplicationAutomationPolicy"')) {
          const userId = values[0];
          return (state.policy && state.policy.userId === userId ? [{ id: state.policy.id }] : []) as T;
        }
        if (sql.includes('FROM "ApplicationRun"')) {
          const [runId, userId] = values;
          return (state.run.id === runId && state.run.userId === userId ? [{ id: state.run.id }] : []) as T;
        }
        if (sql.includes("clock_timestamp")) return [{ now: new Date(NOW) }] as T;
        if (sql.includes('FROM "ApplicationAnswer"')) {
          const [userId, ...flags] = values;
          const categories = ["LINKS", "AVAILABILITY", "CONTACT", "WORK_AUTHORIZATION", "EEO", "COMPENSATION"];
          assert.equal(flags.length, categories.length);
          return state.vault
            .filter((answer) =>
              answer.userId === userId &&
              answer.isActive === true &&
              answer.sensitive === false &&
              categories.some((category, index) => flags[index] === true && answer.category === category)
            )
            .sort((left, right) => left.id.localeCompare(right.id))
            .slice(0, 257) as T;
        }
        if (sql.includes('FROM "ResumeVersion"')) {
          const [id, userId, jobPostingId] = values;
          return state.resumes.filter((row) =>
            row.id === id && row.userId === userId && row.jobPostingId === jobPostingId
          ) as T;
        }
        if (sql.includes('FROM "GeneratedDocument"')) {
          const [id, userId, jobPostingId] = values;
          return state.documents.filter((row) =>
            row.id === id && row.userId === userId && row.jobPostingId === jobPostingId && row.type === "COVER_LETTER"
          ) as T;
        }
        throw new Error(`Unexpected raw query: ${sql}`);
      },
      applicationAutomationPolicy: {
        findUnique: async ({ where }: { where: { userId: string } }) =>
          state.policy?.userId === where.userId ? cloneState(state.policy) : null
      },
      applicationRun: {
        findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
          state.run.id === where.id && state.run.userId === where.userId ? cloneState(state.run) : null,
        updateMany: async ({ where, data }: {
          where: {
            id: string;
            userId: string;
            state: ApplicationRunState;
            stateVersion: number;
            currentFormInspectionVersion: number;
            currentAnswerPacketVersion: number;
            fillAttemptId?: string | null;
            fillLeaseExpiresAt?: Date | null;
          };
          data: {
            currentFormInspectionVersion: number;
            currentAnswerPacketVersion: number;
            state?: ApplicationRunState;
            stateVersion?: { increment: number };
          };
        }) => {
          this.maybeFail("run-update");
          const matches =
            state.run.id === where.id &&
            state.run.userId === where.userId &&
            state.run.state === where.state &&
            state.run.stateVersion === where.stateVersion &&
            state.run.currentFormInspectionVersion === where.currentFormInspectionVersion &&
            state.run.currentAnswerPacketVersion === where.currentAnswerPacketVersion &&
            (where.fillAttemptId === undefined || state.run.fillAttemptId === where.fillAttemptId) &&
            (where.fillLeaseExpiresAt === undefined || state.run.fillLeaseExpiresAt === where.fillLeaseExpiresAt);
          if (!matches) return { count: 0 };
          state.run.currentFormInspectionVersion = data.currentFormInspectionVersion;
          state.run.currentAnswerPacketVersion = data.currentAnswerPacketVersion;
          if (data.state) state.run.state = data.state;
          if (data.stateVersion?.increment) state.run.stateVersion += data.stateVersion.increment;
          if ("fillAttemptId" in data) state.run.fillAttemptId = data.fillAttemptId as string;
          if ("fillLeaseExpiresAt" in data) state.run.fillLeaseExpiresAt = data.fillLeaseExpiresAt as Date;
          return { count: 1 };
        }
      },
      applicationRunFormInspection: {
        findUnique: async ({ where }: { where: { runId_version: { runId: string; version: number } } }) => {
          const key = where.runId_version;
          return cloneState(state.inspections.find((row) => row.runId === key.runId && row.version === key.version) ?? null);
        },
        create: async ({ data }: { data: FakeRow }) => {
          this.maybeFail("inspection-create");
          const row = { id: this.nextId("inspection"), createdAt: new Date(NOW), ...cloneState(data) };
          state.inspections.push(row);
          return cloneState(row);
        }
      },
      applicationRunAnswerPacket: {
        findUnique: async ({ where }: { where: { runId_version: { runId: string; version: number } } }) => {
          const key = where.runId_version;
          return cloneState(state.packets.find((row) => row.runId === key.runId && row.version === key.version) ?? null);
        },
        create: async ({ data }: { data: FakeRow }) => {
          this.maybeFail("packet-create");
          const row = { id: this.nextId("packet"), createdAt: new Date(NOW), ...cloneState(data) };
          state.packets.push(row);
          return cloneState(row);
        }
      },
      applicationRunAnswer: {
        findMany: async ({ where }: { where: { answerPacketId: string } }) =>
          cloneState(state.packetAnswers.filter((row) => row.answerPacketId === where.answerPacketId)),
        createMany: async ({ data }: { data: FakeRow[] }) => {
          this.maybeFail("answer-createMany");
          for (const input of data) {
            const packetBacked = input.answerPacketId != null;
            const nonProposable =
              input.disposition === "MANUAL_ONLY" ||
              input.disposition === "EXCLUDED" ||
              input.disposition === "UNSUPPORTED";
            if (packetBacked && nonProposable && input.proposal !== Prisma.DbNull) {
              throw new Error("packet-backed non-proposable proposal must use Prisma.DbNull");
            }
            this.rawPacketAnswerWrites.push(input);
            state.packetAnswers.push({
              id: this.nextId("packet-answer"),
              createdAt: new Date(NOW),
              updatedAt: new Date(NOW),
              ...cloneState(input),
              proposal: input.proposal === Prisma.DbNull ? null : cloneState(input.proposal)
            });
          }
          return { count: data.length };
        }
      },
      applicationRunStep: {
        createMany: async ({ data }: { data: FakeRow[] }) => {
          state.steps.push(...cloneState(data));
          return { count: data.length };
        }
      },
      applicationExecutionToken: {
        updateMany: async ({ where, data }: {
          where: {
            userId: string;
            runId: string;
            revokedAt: null;
            expiresAt: { gt: Date };
          };
          data: { revokedAt: Date };
        }) => {
          this.maybeFail("token-revoke");
          let count = 0;
          for (const token of state.tokens) {
            if (
              token.userId === where.userId &&
              token.runId === where.runId &&
              token.revokedAt === null &&
              token.expiresAt > where.expiresAt.gt &&
              (token.singleUse === false || token.consumedAt === null)
            ) {
              token.revokedAt = data.revokedAt;
              count += 1;
            }
          }
          return { count };
        }
      },
      auditLog: {
        create: async ({ data }: { data: FakeRow & { action: string } }) => {
          this.maybeFail(data.action === "application-execution-token.revoke-bulk" ? "token-audit" : "publication-audit");
          const row = { id: this.nextId("audit"), createdAt: new Date(NOW), ...cloneState(data) };
          state.audits.push(row);
          return cloneState(row);
        }
      },
      applicationEvent: {
        create: async ({ data }: { data: FakeRow }) => {
          this.maybeFail("event-create");
          const row = { id: this.nextId("event"), occurredAt: new Date(NOW), ...cloneState(data) };
          state.events.push(row);
          return cloneState(row);
        }
      }
    };
  }

  client = {
    $transaction: async (callback: (tx: unknown) => Promise<unknown>, options?: unknown) => {
      const working = cloneState(this.state);
      this.transactionIsolationLevels.push((options as { isolationLevel?: unknown } | undefined)?.isolationLevel);
      const result = await callback(this.transactionClient(working));
      this.state = working;
      return result;
    }
  };
}

function service(
  database: FakeAnswerPacketDatabase,
  env = { APPLICATION_AUTOMATION_ENABLED: "true" },
  assertTransition?: ApplicationRunAnswerPacketServiceDependencies["assertTransition"],
  overrides: Partial<ApplicationRunAnswerPacketServiceDependencies> = {}
) {
  return createApplicationRunAnswerPacketService({
    prismaClient: database.client as NonNullable<ApplicationRunAnswerPacketServiceDependencies["prismaClient"]>,
    env,
    clock: () => new Date(NOW),
    assertTransition,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED",
    ...overrides
  });
}

function publicationInput(overrides: Record<string, unknown> = {}) {
  return {
    userId: USER_ID,
    runId: RUN_ID,
    expectedStateVersion: 4,
    expectedFormInspectionVersion: 0,
    expectedAnswerPacketVersion: 0,
    observedUrl: "https://JOBS.example.com:443/apply/123#browser-fragment",
    inspectionReport: report(),
    ...overrides
  };
}

function documentReport() {
  return report([
    field({ question: "Upload resume", fieldType: "FILE_UPLOAD", autocomplete: null }),
    field({ question: "Upload cover letter", fieldType: "FILE_UPLOAD", autocomplete: null })
  ]);
}

function configuredDocumentDatabase() {
  const resumeText = "Verified resume text";
  const coverContent = "Verified cover letter";
  const database = new FakeAnswerPacketDatabase();
  database.state.run.resumeVersionId = "resume-1";
  database.state.run.resumeContentHash = sha256(resumeText);
  database.state.run.coverLetterVersionId = "cover-1";
  database.state.run.coverLetterContentHash = sha256(coverContent);
  database.state.resumes.push({
    id: "resume-1",
    userId: USER_ID,
    jobPostingId: JOB_ID,
    fullText: resumeText,
    createdAt: new Date("2026-08-01T00:00:00.000Z")
  });
  database.state.documents.push({
    id: "cover-1",
    userId: USER_ID,
    jobPostingId: JOB_ID,
    type: "COVER_LETTER",
    title: "Original title",
    content: coverContent,
    createdAt: new Date("2026-08-02T00:00:00.000Z"),
    updatedAt: new Date("2026-08-02T00:00:00.000Z")
  });
  return database;
}

test("fake packet persistence rejects JavaScript null for a packet-backed non-proposable proposal", async () => {
  const database = new FakeAnswerPacketDatabase();

  await assert.rejects(
    database.client.$transaction(async (untypedTx) => {
      const tx = untypedTx as {
        applicationRunAnswer: {
          createMany: (input: { data: FakeRow[] }) => Promise<{ count: number }>;
        };
      };
      return tx.applicationRunAnswer.createMany({
        data: [{
          answerPacketId: "packet-1",
          disposition: "MANUAL_ONLY",
          proposal: null
        }]
      });
    }),
    /packet-backed non-proposable proposal must use Prisma\.DbNull/
  );
});

test("first publication persists inspection 1 and packet 1, transitions READY, and revokes tokens", async () => {
  const database = new FakeAnswerPacketDatabase();
  const result = await service(database).publishFormInspectionAndAnswerPacket(publicationInput());

  assert.equal(result.replayed, false);
  assert.equal(result.inspectionVersion, 1);
  assert.equal(result.packetVersion, 1);
  assert.equal(result.state, "REVIEW_REQUIRED");
  assert.equal(result.stateVersion, 5);
  assert.equal(database.state.inspections.length, 1);
  assert.equal(database.state.packets.length, 1);
  assert.equal(database.state.packetAnswers.length, 1);
  assert.equal(database.state.packetAnswers[0].disposition, "PROPOSABLE");
  assert.equal(database.state.packetAnswers[0].dispositionReason, null);
  assert.equal(database.state.packetAnswers[0].proposedValue, null);
  assert.deepEqual(database.state.packetAnswers[0].proposal, {
    kind: "SCALAR",
    value: "https://www.linkedin.com/in/example"
  });
  assert.equal(database.state.packetAnswers[0].reviewedByUser, false);
  assert.equal(database.state.packetAnswers[0].reviewHashVersion, null);
  assert.equal(database.state.tokens[0].revokedAt?.toISOString(), NOW.toISOString());
  assert.equal(database.state.audits.length, 2);
  assert.equal(database.state.events.length, 1);
  assert.deepEqual(database.queryLog.map((query) => query.match(/FROM "([^"]+)"/)?.[1]).filter(Boolean), [
    "ApplicationAutomationPolicy",
    "ApplicationRun",
    "ApplicationAnswer"
  ]);
});

test("stale reviewed-evidence authority blocks answer-packet publication before artifact writes", async () => {
  const database = new FakeAnswerPacketDatabase();
  await assert.rejects(
    service(database, { APPLICATION_AUTOMATION_ENABLED: "true" }, undefined, {
      assertCurrentApplicationRunEvidenceInTransaction: async () => {
        throw new PublicApiError("stale reviewed evidence", 409, { code: "RUN_DOCUMENT_EVIDENCE_STALE" });
      }
    }).publishFormInspectionAndAnswerPacket(publicationInput()),
    (error: unknown) => assertPublicErrorCode(error, "RUN_DOCUMENT_EVIDENCE_STALE")
  );
  assert.equal(database.state.inspections.length, 0);
  assert.equal(database.state.packets.length, 0);
  assert.equal(database.state.packetAnswers.length, 0);
  assert.equal(database.state.audits.length, 0);
  assert.equal(database.state.events.length, 0);
});

test("partial publication stores only unique answers and makes ambiguous manual work visible", async () => {
  const database = new FakeAnswerPacketDatabase();
  const duplicate = field({ question: "Portfolio URL" });
  const packetService = service(database);
  const first = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([duplicate, duplicate, field()])
  }));
  assert.equal(first.packet.summary.fieldCount, 1);
  assert.equal(first.packet.summary.observedFieldCount, 3);
  assert.equal(first.packet.summary.ambiguousQuestionCount, 2);
  assert.equal(first.packet.summary.manualRequiredCount, 2);
  assert.equal(database.state.packetAnswers.length, 1);
  const second = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5, expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1,
    inspectionReport: report([duplicate, duplicate, field()])
  }));
  assert.equal(second.replayed, false);
  assert.equal(second.inspectionVersion, 2);
  assert.equal(second.packetVersion, 2);
});

test("an entirely ambiguous form publishes a verified empty packet and no answer rows", async () => {
  const database = new FakeAnswerPacketDatabase();
  const duplicate = field({ question: "Portfolio URL" });
  const packetService = service(database);
  const published = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([duplicate, duplicate])
  }));
  assert.deepEqual(published.packet.answers, []);
  assert.equal(published.packet.summary.ambiguousQuestionCount, 2);
  assert.equal(published.packet.summary.manualRequiredCount, 2);
  assert.equal(database.state.packetAnswers.length, 0);
  const loaded = await packetService.getCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID });
  assert.equal(loaded.current?.summary.observedFieldCount, 2);
});

test("real packet verification lets Fill acquire only the reviewed unique field beside ambiguous required questions", async () => {
  const database = new FakeAnswerPacketDatabase();
  const duplicate = field({ question: "Portfolio URL" });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([duplicate, duplicate, field()])
  }));
  const answer = database.state.packetAnswers[0];
  assert.equal(answer.disposition, "PROPOSABLE");
  assert.notEqual(answer.proposal, null);
  answer.status = "APPROVED";
  answer.reviewedByUser = true;
  answer.reviewedAt = new Date(NOW);
  answer.finalValueHash = computeApplicationAnswerProposalHash(answer.proposal as never);
  answer.reviewHashVersion = "CANONICAL_PROPOSAL_V1";
  database.state.packets[0].reviewedAt = new Date(NOW);
  database.state.run.state = "READY";
  const expectedStateVersion = database.state.run.stateVersion;
  const fill = createApplicationRunFillAttemptService({
    prismaClient: database.client as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    attemptIdGenerator: () => "550e8400-e29b-41d4-a716-446655440000",
    assertTransition: () => undefined,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED"
  });
  const result = await fill.acquireFillAttempt({ userId: USER_ID, runId: RUN_ID, expectedStateVersion });
  assert.equal(result.eligibleFields.length, 1);
  assert.equal(result.eligibleFields[0].normalizedFieldKey, answer.normalizedFieldKey);
  assert.deepEqual(database.state.steps.map((step) => step.stepKey), [result.eligibleFields[0].stepKey]);
  assert.equal(database.state.run.state, "FILLING");
  assert.equal(database.state.run.fillAttemptId, result.attemptId);
  assert.equal(database.state.audits.filter((audit) => audit.action === "application-run-fill-attempt.acquire").length, 1);
});

test("real packet verification consumes no Fill attempt for an entirely ambiguous form", async () => {
  const database = new FakeAnswerPacketDatabase();
  const duplicate = field({ question: "Portfolio URL" });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([duplicate, duplicate])
  }));
  database.state.packets[0].reviewedAt = new Date(NOW);
  database.state.run.state = "READY";
  const expectedStateVersion = database.state.run.stateVersion;
  const fill = createApplicationRunFillAttemptService({
    prismaClient: database.client as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    attemptIdGenerator: () => "550e8400-e29b-41d4-a716-446655440000",
    assertTransition: () => undefined,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED"
  });
  await assert.rejects(fill.acquireFillAttempt({ userId: USER_ID, runId: RUN_ID, expectedStateVersion }),
    (error: unknown) => assertPublicErrorCode(error, "FILL_NO_ELIGIBLE_FIELDS"));
  assert.equal(database.state.run.state, "READY");
  assert.equal(database.state.run.fillAttemptId, null);
  assert.deepEqual(database.state.steps, []);
  assert.equal(database.state.audits.filter((audit) => audit.action === "application-run-fill-attempt.acquire").length, 0);
});

test("rebuild of a verified historical v1 inspection requires fresh v2 reinspection", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  const current = database.state.inspections[0].normalizedSnapshot as NormalizedApplicationFormSnapshot;
  const originalForm = current.forms[0];
  const originalSection = originalForm.sections[0];
  const sectionKey = hashDomainSeparated("application-form-section-key:v1\0", {
    fieldKeys: originalSection.fields.map((entry) => entry.normalizedFieldKey),
    heading: canonicalizeFormComparisonText(originalSection.heading ?? "")
  });
  const formKey = hashDomainSeparated("application-form-form-key:v1\0", {
    sectionKeys: [sectionKey], title: canonicalizeFormComparisonText(originalForm.title ?? "")
  });
  const v1 = {
    schemaVersion: 1 as const, normalizerVersion: 1 as const, classifierVersion: current.classifierVersion,
    fingerprintVersion: 1 as const,
    forms: [{ formKey, title: originalForm.title, sections: [{
      sectionKey, heading: originalSection.heading, fields: originalSection.fields
    }] }]
  };
  database.state.inspections[0].normalizedSnapshot = v1;
  database.state.inspections[0].schemaVersion = 1;
  database.state.inspections[0].normalizerVersion = 1;
  database.state.inspections[0].fingerprintVersion = 1;
  database.state.inspections[0].formFingerprint = computeFormFingerprint("jobs.example.com", v1);
  database.state.packets[0].builderVersion = 3;
  await assert.rejects(packetService.rebuildCurrentAnswerPacket({
    userId: USER_ID, runId: RUN_ID, expectedStateVersion: 5,
    expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1
  }), (error: unknown) => assertPublicErrorCode(error, "RUN_INSPECTION_STALE"));
});

test("authentic stored v1 inspection and builder-1 packet remain readable with their original hash rules", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  const verifiedV2 = await database.client.$transaction(async (tx) =>
    loadVerifiedCurrentAnswerPacketForLockedRunInTransaction(tx as never, {
      userId: USER_ID, run: database.state.run as never
    })
  ) as VerifiedCurrentAnswerPacket | null;
  assert.ok(verifiedV2);
  const current = database.state.inspections[0].normalizedSnapshot as NormalizedApplicationFormSnapshot;
  const originalForm = current.forms[0];
  const originalSection = originalForm.sections[0];
  const sectionKey = hashDomainSeparated("application-form-section-key:v1\0", {
    fieldKeys: originalSection.fields.map((entry) => entry.normalizedFieldKey),
    heading: canonicalizeFormComparisonText(originalSection.heading ?? "")
  });
  const formKey = hashDomainSeparated("application-form-form-key:v1\0", {
    sectionKeys: [sectionKey], title: canonicalizeFormComparisonText(originalForm.title ?? "")
  });
  const v1 = {
    schemaVersion: 1 as const, normalizerVersion: 1 as const,
    classifierVersion: current.classifierVersion, fingerprintVersion: 1 as const,
    forms: [{ formKey, title: originalForm.title, sections: [{
      sectionKey, heading: originalSection.heading, fields: originalSection.fields
    }] }]
  };
  const v1FormFingerprint = computeFormFingerprint("jobs.example.com", v1);
  const historicalPacket = {
    ...verifiedV2.packet,
    formFingerprint: v1FormFingerprint,
    builderVersion: 1
  };
  database.state.inspections[0].normalizedSnapshot = v1;
  database.state.inspections[0].schemaVersion = 1;
  database.state.inspections[0].normalizerVersion = 1;
  database.state.inspections[0].fingerprintVersion = 1;
  database.state.inspections[0].formFingerprint = v1FormFingerprint;
  database.state.packets[0].builderVersion = 1;
  database.state.packets[0].packetHash = computeApplicationAnswerPacketHash(
    historicalPacket, verifiedV2.validationContext
  );
  const loaded = await packetService.getCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID });
  assert.equal(loaded.current?.inspectionVersion, 1);
  assert.equal(loaded.current?.answers.length, 1);
  assert.equal(loaded.current?.packetHash, database.state.packets[0].packetHash);
});

test("a changed anonymous member creates fresh inspection and packet authority", async () => {
  const database = new FakeAnswerPacketDatabase();
  const duplicate = field({ question: "Portfolio URL" });
  const packetService = service(database);
  const first = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([duplicate, duplicate, field()])
  }));
  const second = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5, expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1,
    inspectionReport: report([duplicate, { ...duplicate, helpText: "Optional portfolio" }, field()])
  }));
  assert.notEqual(second.packetHash, first.packetHash);
  assert.equal(second.inspectionVersion, 2);
  assert.equal(second.packetVersion, 2);
  assert.equal(second.packet.summary.ambiguousQuestionCount, 2);
  assert.equal(database.state.packetAnswers.length, 2);
});

test("exact replay tolerates stale artifact counters but performs no mutation or side effect", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  const before = cloneState(database.state);

  const replay = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 0,
    expectedAnswerPacketVersion: 0
  }));

  assert.equal(replay.replayed, true);
  assert.equal(replay.inspectionVersion, 1);
  assert.equal(replay.packetVersion, 1);
  assert.deepEqual(database.state, before);
});

test("stale stateVersion fails even when the packet would otherwise replay", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());

  await assert.rejects(
    packetService.publishFormInspectionAndAnswerPacket(publicationInput({
      expectedStateVersion: 4,
      expectedFormInspectionVersion: 1,
      expectedAnswerPacketVersion: 1
    })),
    (error: unknown) => hasPublicErrorCode(error, "RUN_LIFECYCLE_STALE")
  );
});

test("same form with a relevant Vault edit creates only packet 2", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.vault[0].answer = "https://www.linkedin.com/in/changed";
  database.state.vault[0].updatedAt = new Date("2026-08-21T10:00:00.000Z");

  const result = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));

  assert.equal(result.inspectionVersion, 1);
  assert.equal(result.packetVersion, 2);
  assert.equal(result.stateVersion, 5);
  assert.equal(database.state.inspections.length, 1);
  assert.equal(database.state.packets.length, 2);
});

test("form A to B to A creates monotonic inspection and packet versions without carry-forward", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());

  const b = report([field({ question: "Portfolio website" })]);
  const second = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1,
    inspectionReport: b
  }));
  const third = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 2,
    expectedAnswerPacketVersion: 2
  }));

  assert.deepEqual(
    [second.inspectionVersion, second.packetVersion, third.inspectionVersion, third.packetVersion],
    [2, 2, 3, 3]
  );
  assert.equal(database.state.packetAnswers.every((answer) => answer.status === "PENDING"), true);
});

test("current read verifies the packet without an automation or state gate and omits provenance", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.policy!.enabled = false;
  database.state.run.state = "CANCELLED";

  const read = await packetService.getCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID });

  assert.equal(read.current?.packetVersion, 1);
  assert.equal(read.current?.answers[0].originalQuestion, "LinkedIn profile URL");
  assert.equal("sourceIds" in read.current!.answers[0], false);
  assert.equal("sourceFingerprint" in read.current!.answers[0], false);
  assert.equal("finalValueHash" in read.current!.answers[0], false);
  assert.equal(String(database.transactionIsolationLevels.at(-1)), "RepeatableRead");
});

test("owner-safe choice projection preserves the pinned packet hash and exact replay authority", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  const choiceInspection = report([
    field({
      question: "Are you legally authorized to work in the United States?",
      fieldType: "RADIO_GROUP",
      autocomplete: null,
      choices: [
        { label: " Yes ", disabled: false },
        { label: "Not now", disabled: true }
      ]
    })
  ]);

  const first = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: choiceInspection
  }));

  // Pinned for classifier v8 (a reference's links). The v7 pin was 260ed59a…, the v6 pin 8ab9ccab…, the v5 pin
  // bb44f93f…, the v4 pin ab1dc21d…, the v3 pin 949d8f7a…, the v2 pin 39c13d14… and the v1
  // pin d8a1d062…; the radio field stays excluded, so the only input change is the version.
  assert.equal(first.packetHash, "0a632546abd815f4314cccdd03d8783de2d7f657bb2a5b86063077c207b4acfb");
  assert.deepEqual(first.packet.answers[0].choices, [
    {
      key: "a9c9e34d4cb7ae5e7596dd4f6f096bd7f0ca2f8bec27df13977ef599a51badc7",
      label: "Yes",
      disabled: false
    },
    {
      key: "f05dbce0b60af42f2c4187986379e2347631c85dd2d301c59e4929edeed4e63b",
      label: "Not now",
      disabled: true
    }
  ]);
  for (const choice of first.packet.answers[0].choices) {
    assert.deepEqual(Object.keys(choice).sort(), ["disabled", "key", "label"]);
  }

  const beforeReplay = cloneState(database.state);
  const replay = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 0,
    expectedAnswerPacketVersion: 0,
    inspectionReport: choiceInspection
  }));
  assert.equal(replay.replayed, true);
  assert.equal(replay.packetHash, first.packetHash);
  assert.deepEqual(replay.packet.answers[0].choices, first.packet.answers[0].choices);
  assert.deepEqual(database.state, beforeReplay);
});

test("current read returns null only for 0/0 and rejects every broken or unverifiable current artifact", async () => {
  const empty = new FakeAnswerPacketDatabase();
  assert.deepEqual(
    await service(empty).getCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID }),
    { runId: RUN_ID, current: null }
  );

  const corruptions: Array<[string, (database: FakeAnswerPacketDatabase) => void, string]> = [
    ["0/positive pointer", (database) => { database.state.run.currentFormInspectionVersion = 0; }, "RUN_PACKET_INVALID"],
    ["positive/0 pointer", (database) => { database.state.run.currentAnswerPacketVersion = 0; }, "RUN_PACKET_INVALID"],
    ["missing inspection", (database) => { database.state.inspections = []; }, "RUN_INSPECTION_INVALID"],
    ["missing packet", (database) => { database.state.packets = []; }, "RUN_PACKET_INVALID"],
    ["wrong packet binding", (database) => { database.state.packets[0].formInspectionId = "other"; }, "RUN_PACKET_INVALID"],
    ["unsupported inspection", (database) => {
      database.state.inspections[0].schemaVersion = Number(database.state.inspections[0].schemaVersion) + 1;
    }, "RUN_INSPECTION_STALE"],
    ["snapshot version disagrees with persisted marker", (database) => {
      database.state.inspections[0].schemaVersion = 1;
      database.state.inspections[0].normalizerVersion = 1;
      database.state.inspections[0].fingerprintVersion = 1;
    }, "RUN_INSPECTION_INVALID"],
    ["unsupported packet", (database) => {
      database.state.packets[0].builderVersion = Number(database.state.packets[0].builderVersion) + 1;
    }, "RUN_PACKET_INVALID"],
    ["invalid snapshot", (database) => { database.state.inspections[0].normalizedSnapshot = {}; }, "RUN_INSPECTION_INVALID"],
    ["form fingerprint mismatch", (database) => { database.state.inspections[0].formFingerprint = "0".repeat(64); }, "RUN_INSPECTION_INVALID"],
    ["packet hash mismatch", (database) => { database.state.packets[0].packetHash = "0".repeat(64); }, "RUN_PACKET_INVALID"],
    ["missing answer", (database) => { database.state.packetAnswers = []; }, "RUN_PACKET_INVALID"],
    ["extra answer", (database) => { database.state.packetAnswers.push({ ...cloneState(database.state.packetAnswers[0]), id: "extra" }); }, "RUN_PACKET_INVALID"],
    ["legacy packet review hash", (database) => { database.state.packetAnswers[0].reviewHashVersion = "LEGACY_SCALAR_SHA256"; }, "RUN_PACKET_INVALID"]
  ];

  for (const [label, mutate, expectedCode] of corruptions) {
    const database = new FakeAnswerPacketDatabase();
    const packetService = service(database);
    await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
    mutate(database);
    await assert.rejects(
      packetService.getCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID }),
      (error: unknown) => assertPublicErrorCode(error, expectedCode, label)
    );
  }
});

test("fresh publication advances beyond unsupported historical inspection or packet versions", async () => {
  const staleInspection = new FakeAnswerPacketDatabase();
  const staleInspectionService = service(staleInspection);
  await staleInspectionService.publishFormInspectionAndAnswerPacket(publicationInput());
  staleInspection.state.inspections[0].normalizerVersion =
    Number(staleInspection.state.inspections[0].normalizerVersion) + 1;
  const newInspection = await staleInspectionService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));
  assert.deepEqual([newInspection.inspectionVersion, newInspection.packetVersion], [2, 2]);

  const stalePacket = new FakeAnswerPacketDatabase();
  const stalePacketService = service(stalePacket);
  await stalePacketService.publishFormInspectionAndAnswerPacket(publicationInput());
  stalePacket.state.packets[0].builderVersion = Number(stalePacket.state.packets[0].builderVersion) + 1;
  const replacementPacket = await stalePacketService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));
  assert.deepEqual([replacementPacket.inspectionVersion, replacementPacket.packetVersion], [1, 2]);
});

test("material rebuild creates packet N+1 without creating an inspection", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.vault[0].answer = "https://www.linkedin.com/in/rebuilt";
  database.state.vault[0].updatedAt = new Date("2026-08-22T10:00:00.000Z");

  const rebuilt = await packetService.rebuildCurrentAnswerPacket({
    userId: USER_ID,
    runId: RUN_ID,
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  });

  assert.equal(rebuilt.replayed, false);
  assert.equal(rebuilt.inspectionVersion, 1);
  assert.equal(rebuilt.packetVersion, 2);
  assert.equal(database.state.inspections.length, 1);
});

test("exact rebuild replays before artifact-counter fences, while rebuild gates and inspection integrity remain mandatory", async () => {
  const exact = new FakeAnswerPacketDatabase();
  const exactService = service(exact);
  await exactService.publishFormInspectionAndAnswerPacket(publicationInput());
  const before = cloneState(exact.state);
  const replay = await exactService.rebuildCurrentAnswerPacket({
    userId: USER_ID,
    runId: RUN_ID,
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 0,
    expectedAnswerPacketVersion: 0
  });
  assert.equal(replay.replayed, true);
  assert.deepEqual(exact.state, before);

  const disabled = new FakeAnswerPacketDatabase();
  const disabledService = service(disabled);
  await disabledService.publishFormInspectionAndAnswerPacket(publicationInput());
  disabled.state.policy!.enabled = false;
  await assert.rejects(
    disabledService.rebuildCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID, expectedStateVersion: 5,
      expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1 }),
    (error: unknown) => hasPublicErrorCode(error, "AUTOMATION_DISABLED")
  );

  const disallowedHost = new FakeAnswerPacketDatabase();
  const disallowedService = service(disallowedHost);
  await disallowedService.publishFormInspectionAndAnswerPacket(publicationInput());
  disallowedHost.state.policy!.allowedHosts = [];
  await assert.rejects(
    disallowedService.rebuildCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID, expectedStateVersion: 5,
      expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1 }),
    (error: unknown) => hasPublicErrorCode(error, "RUN_HOST_NOT_ALLOWED")
  );

  for (const [label, mutate, code] of [
    ["invalid", (database: FakeAnswerPacketDatabase) => { database.state.inspections[0].normalizedSnapshot = {}; }, "RUN_INSPECTION_INVALID"],
    ["unsupported", (database: FakeAnswerPacketDatabase) => {
      database.state.inspections[0].classifierVersion =
        Number(database.state.inspections[0].classifierVersion) + 1;
    }, "RUN_INSPECTION_STALE"]
  ] as const) {
    const database = new FakeAnswerPacketDatabase();
    const packetService = service(database);
    await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
    mutate(database);
    await assert.rejects(
      packetService.rebuildCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID, expectedStateVersion: 5,
        expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1 }),
      (error: unknown) => assertPublicErrorCode(error, code, label)
    );
  }
});

test("post-fill exact rebuild is a no-op in READY_FOR_USER_SUBMISSION", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.run.state = "READY_FOR_USER_SUBMISSION";
  database.state.run.stateVersion = 6;
  database.state.run.fillAttemptId = "550e8400-e29b-41d4-a716-446655440000";
  database.state.run.fillLeaseExpiresAt = null;
  const before = cloneState(database.state);

  const replay = await packetService.rebuildCurrentAnswerPacket({
    userId: USER_ID,
    runId: RUN_ID,
    expectedStateVersion: 6,
    expectedFormInspectionVersion: 0,
    expectedAnswerPacketVersion: 0
  });

  assert.equal(replay.replayed, true);
  assert.equal(replay.state, "READY_FOR_USER_SUBMISSION");
  assert.equal(replay.stateVersion, 6);
  assert.deepEqual(database.state, before);
});

test("post-fill material publication creates fresh inspection and packet review authority", async () => {
  const fillAttemptId = "550e8400-e29b-41d4-a716-446655440000";
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.run.state = "READY_FOR_USER_SUBMISSION";
  database.state.run.stateVersion = 6;
  database.state.run.fillAttemptId = fillAttemptId;
  database.state.run.fillLeaseExpiresAt = null;
  database.state.run.errorCategory = "FILL_STOPPED_EARLY";

  const published = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 6,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1,
    inspectionReport: report([field({ question: "Portfolio website" })])
  }));

  assert.equal(published.replayed, false);
  assert.equal(published.state, "REVIEW_REQUIRED");
  assert.equal(published.stateVersion, 7);
  assert.equal(published.inspectionVersion, 2);
  assert.equal(published.packetVersion, 2);
  assert.equal(database.state.inspections.length, 2);
  assert.equal(database.state.packets.length, 2);
  assert.equal(database.state.packets[1].reviewedAt, null);
  assert.equal(database.state.run.fillAttemptId, fillAttemptId);
  assert.equal(database.state.run.fillLeaseExpiresAt, null);
  assert.equal(database.state.run.errorCategory, "FILL_STOPPED_EARLY");
});

test("post-fill material rebuild returns to review and retains immutable fill provenance", async () => {
  const fillAttemptId = "550e8400-e29b-41d4-a716-446655440000";
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.run.state = "READY_FOR_USER_SUBMISSION";
  database.state.run.stateVersion = 6;
  database.state.run.fillAttemptId = fillAttemptId;
  database.state.run.fillLeaseExpiresAt = null;
  database.state.run.errorCategory = "FILL_STOPPED_EARLY";
  database.state.vault[0].answer = "https://www.linkedin.com/in/post-fill-material";
  database.state.vault[0].updatedAt = new Date("2026-08-25T10:00:00.000Z");

  const rebuilt = await packetService.rebuildCurrentAnswerPacket({
    userId: USER_ID,
    runId: RUN_ID,
    expectedStateVersion: 6,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  });

  assert.equal(rebuilt.replayed, false);
  assert.equal(rebuilt.state, "REVIEW_REQUIRED");
  assert.equal(rebuilt.stateVersion, 7);
  assert.equal(database.state.run.state, "REVIEW_REQUIRED");
  assert.equal(database.state.run.stateVersion, 7);
  assert.equal(database.state.run.fillAttemptId, fillAttemptId);
  assert.equal(database.state.run.fillLeaseExpiresAt, null);
  assert.equal(database.state.run.errorCategory, "FILL_STOPPED_EARLY");
  assert.equal(database.state.inspections.length, 1);
  assert.equal(database.state.packets.length, 2);
  const auditMetadata = database.state.audits.at(-1)?.metadata as Record<string, unknown>;
  assert.equal(auditMetadata.resultState, "REVIEW_REQUIRED");
});

test("post-fill material publication rolls back completely when central transition authority rejects it", async () => {
  const database = new FakeAnswerPacketDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.run.state = "READY_FOR_USER_SUBMISSION";
  database.state.run.stateVersion = 6;
  database.state.run.fillAttemptId = "550e8400-e29b-41d4-a716-446655440000";
  database.state.run.fillLeaseExpiresAt = null;
  const before = cloneState(database.state);

  await assert.rejects(
    service(
      database,
      { APPLICATION_AUTOMATION_ENABLED: "true" },
      (from, to) => {
        assert.equal(from, "READY_FOR_USER_SUBMISSION");
        assert.equal(to, "REVIEW_REQUIRED");
        throw new Error("transition denied");
      }
    ).publishFormInspectionAndAnswerPacket(publicationInput({
      expectedStateVersion: 6,
      expectedFormInspectionVersion: 1,
      expectedAnswerPacketVersion: 1,
      inspectionReport: report([field({ question: "Portfolio website" })])
    })),
    /transition denied/
  );
  assert.deepEqual(database.state, before);
});

test("FILLING and contradictory post-fill state are denied before publication writes", async () => {
  for (const [label, state, fillAttemptId, fillLeaseExpiresAt] of [
    ["filling", "FILLING", "550e8400-e29b-41d4-a716-446655440000", new Date(NOW.getTime() + 60_000)],
    ["missing attempt", "READY_FOR_USER_SUBMISSION", null, null],
    ["live lease", "READY_FOR_USER_SUBMISSION", "550e8400-e29b-41d4-a716-446655440000", new Date(NOW.getTime() + 60_000)]
  ] as const) {
    const database = new FakeAnswerPacketDatabase();
    database.state.run.state = state;
    database.state.run.fillAttemptId = fillAttemptId;
    database.state.run.fillLeaseExpiresAt = fillLeaseExpiresAt;
    const before = cloneState(database.state);

    await assert.rejects(
      service(database).publishFormInspectionAndAnswerPacket(publicationInput()),
      (error: unknown) => assertPublicErrorCode(error, "RUN_INVALID_STATE", label)
    );
    assert.deepEqual(database.state, before, label);
  }
});

test("late transaction failures commit no packet, counters, token revocation, audit, or event", async () => {
  for (const failAt of ["answer-createMany", "run-update", "token-revoke", "publication-audit", "event-create"]) {
    const database = new FakeAnswerPacketDatabase();
    database.failAt = failAt;
    const before = cloneState(database.state);

    await assert.rejects(
      service(database).publishFormInspectionAndAnswerPacket(publicationInput()),
      new RegExp(`simulated ${failAt} failure`)
    );
    assert.deepEqual(database.state, before, failAt);
  }
});

test("capability and target fences fail closed before artifact writes, including replay", async () => {
  const disabledGlobal = new FakeAnswerPacketDatabase();
  await assert.rejects(
    service(disabledGlobal, { APPLICATION_AUTOMATION_ENABLED: "false" })
      .publishFormInspectionAndAnswerPacket(publicationInput()),
    (error: unknown) => hasPublicErrorCode(error, "AUTOMATION_DISABLED")
  );
  assert.equal(disabledGlobal.state.packets.length, 0);

  const disabledPolicy = new FakeAnswerPacketDatabase();
  disabledPolicy.state.policy!.enabled = false;
  await assert.rejects(
    service(disabledPolicy).publishFormInspectionAndAnswerPacket(publicationInput()),
    (error: unknown) => hasPublicErrorCode(error, "AUTOMATION_DISABLED")
  );

  const missingPolicy = new FakeAnswerPacketDatabase({ policy: null });
  await assert.rejects(
    service(missingPolicy).publishFormInspectionAndAnswerPacket(publicationInput()),
    (error: unknown) => hasPublicErrorCode(error, "AUTOMATION_DISABLED")
  );

  const staleTarget = new FakeAnswerPacketDatabase();
  await assert.rejects(
    service(staleTarget).publishFormInspectionAndAnswerPacket(publicationInput({
      observedUrl: "https://jobs.example.com/apply/other"
    })),
    (error: unknown) => hasPublicErrorCode(error, "RUN_TARGET_STALE")
  );

  for (const [label, mutatePolicy, observedUrl, expectedCode] of [
    ["blocked host", (policy: FakePolicy) => { policy.blockedHosts = ["example.com"]; }, undefined, "RUN_HOST_NOT_ALLOWED"],
    ["absent allowlist host", (policy: FakePolicy) => { policy.allowedHosts = ["other.example.com"]; }, undefined, "RUN_HOST_NOT_ALLOWED"],
    ["empty allowlist", (policy: FakePolicy) => { policy.allowedHosts = []; }, undefined, "RUN_HOST_NOT_ALLOWED"],
    ["observed host mismatch", () => {}, "https://other.example.com/apply/123", "RUN_TARGET_STALE"],
    ["observed query mismatch", () => {}, "https://jobs.example.com/apply/123?changed=1", "RUN_TARGET_STALE"]
  ] as const) {
    const fenced = new FakeAnswerPacketDatabase();
    mutatePolicy(fenced.state.policy!);
    await assert.rejects(
      service(fenced).publishFormInspectionAndAnswerPacket(publicationInput({
        ...(observedUrl ? { observedUrl } : {})
      })),
      (error: unknown) => assertPublicErrorCode(error, expectedCode, label)
    );
    assert.equal(fenced.state.packets.length, 0, label);
  }

  const replayDatabase = new FakeAnswerPacketDatabase();
  const replayService = service(replayDatabase);
  await replayService.publishFormInspectionAndAnswerPacket(publicationInput());
  const beforeReplay = cloneState(replayDatabase.state);
  replayDatabase.state.policy!.enabled = false;
  await assert.rejects(
    replayService.publishFormInspectionAndAnswerPacket(publicationInput({
      expectedStateVersion: 5,
      expectedFormInspectionVersion: 1,
      expectedAnswerPacketVersion: 1
    })),
    (error: unknown) => hasPublicErrorCode(error, "AUTOMATION_DISABLED")
  );
  assert.deepEqual(replayDatabase.state, { ...beforeReplay, policy: replayDatabase.state.policy });
});

test("257 eligible Vault rows fail closed without producing a truncated packet", async () => {
  const database = new FakeAnswerPacketDatabase();
  database.state.vault = Array.from({ length: 257 }, (_, index) => ({
    id: `vault-${String(index).padStart(3, "0")}`,
    userId: USER_ID,
    category: "LINKS",
    question: "LinkedIn profile URL",
    answer: `https://www.linkedin.com/in/example-${index}`,
    sensitive: false,
    isActive: true,
    updatedAt: new Date("2026-08-20T10:00:00.000Z")
  }));

  await assert.rejects(
    service(database).publishFormInspectionAndAnswerPacket(publicationInput()),
    (error: unknown) => hasPublicErrorCode(error, "RUN_ANSWER_SOURCE_SET_TOO_LARGE")
  );
  assert.equal(database.state.packets.length, 0);
});

test("source resolution is classification-bounded and returns deterministic zero, ambiguous, valid, and invalid outcomes", async () => {
  const noMatch = new FakeAnswerPacketDatabase({ vault: [] });
  await service(noMatch).publishFormInspectionAndAnswerPacket(publicationInput());
  assert.equal(noMatch.state.packetAnswers[0].disposition, "MANUAL_ONLY");
  assert.equal(noMatch.state.packetAnswers[0].dispositionReason, "NO_ELIGIBLE_SOURCE");
  assert.equal(noMatch.rawPacketAnswerWrites[0].proposal, Prisma.DbNull);

  const ambiguous = new FakeAnswerPacketDatabase();
  ambiguous.state.vault.push({
    ...cloneState(ambiguous.state.vault[0]),
    id: "vault-linkedin-2",
    answer: "https://www.linkedin.com/in/second"
  });
  await service(ambiguous).publishFormInspectionAndAnswerPacket(publicationInput());
  assert.equal(ambiguous.state.packetAnswers[0].disposition, "MANUAL_ONLY");
  assert.equal(ambiguous.state.packetAnswers[0].dispositionReason, "AMBIGUOUS_SOURCE");

  const ignored = new FakeAnswerPacketDatabase();
  ignored.state.vault.unshift(
    {
      ...cloneState(ignored.state.vault[0]),
      id: "inactive",
      isActive: false
    },
    {
      ...cloneState(ignored.state.vault[0]),
      id: "sensitive",
      sensitive: true
    },
    {
      ...cloneState(ignored.state.vault[0]),
      id: "wrong-category",
      category: "AVAILABILITY"
    },
    {
      ...cloneState(ignored.state.vault[0]),
      id: "wrong-classification",
      question: "When can you start?"
    },
    {
      ...cloneState(ignored.state.vault[0]),
      id: "null-semantic-key",
      question: "Website"
    }
  );
  await service(ignored).publishFormInspectionAndAnswerPacket(publicationInput());
  assert.equal(ignored.state.packetAnswers[0].disposition, "PROPOSABLE");
  assert.deepEqual(ignored.state.packetAnswers[0].sourceIds, ["vault-linkedin"]);
  const vaultQueryValues = ignored.queryValues.find((_, index) =>
    ignored.queryLog[index].includes('FROM "ApplicationAnswer"')
  );
  // userId, links, availability, contact, work authorization, EEO, compensation
  assert.deepEqual(vaultQueryValues, [USER_ID, true, false, false, false, false, false]);

  const incompatible = new FakeAnswerPacketDatabase();
  incompatible.state.vault[0].answer = "x".repeat(2_049);
  await service(incompatible).publishFormInspectionAndAnswerPacket(publicationInput());
  assert.equal(incompatible.state.packetAnswers[0].disposition, "MANUAL_ONLY");
  assert.equal(incompatible.state.packetAnswers[0].dispositionReason, "INVALID_SOURCE_VALUE");
});

test("source-prohibited and excluded fields perform no Vault query, and excluded persistence is plaintext-free", async () => {
  const database = new FakeAnswerPacketDatabase();
  const excludedQuestion = "What is your race?";
  const sourceAnswer = database.state.vault[0].answer;
  const observedPath = "/apply/123";
  const privacyReport = report([
    field({ question: excludedQuestion, fieldType: "SELECT_ONE", autocomplete: null, choices: [
      { label: "Prefer not to say", disabled: false }
    ] }),
    field({ question: "Are you legally authorized to work in the United States?", fieldType: "RADIO_GROUP", autocomplete: null,
      choices: [{ label: "Yes", disabled: false }, { label: "No", disabled: false }] })
  ]);

  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: privacyReport }));

  assert.equal(database.queryLog.some((query) => query.includes('FROM "ApplicationAnswer"')), false);
  const excluded = database.state.packetAnswers.find((answer) => answer.disposition === "EXCLUDED");
  assert.ok(excluded);
  assert.equal(excluded.dispositionReason, "POLICY_EXCLUDED");
  assert.equal(excluded.sensitive, true);
  assert.equal(excluded.valueRedacted, true);
  assert.equal(excluded.proposal, null);
  assert.deepEqual(excluded.sourceIds, []);
  assert.equal(excluded.sourceFingerprint, null);
  const sideEffects = JSON.stringify({ audits: database.state.audits, events: database.state.events });
  assert.equal(sideEffects.includes(excludedQuestion), false);
  assert.equal(sideEffects.includes(sourceAnswer), false);
  assert.equal(sideEffects.includes(observedPath), false);
  assert.equal(sideEffects.includes("sourceFingerprint"), false);
});

test("irrelevant Vault changes replay, while exact relevant values and revisions change packet input identity", async () => {
  const database = new FakeAnswerPacketDatabase();
  database.state.vault.push({
    ...cloneState(database.state.vault[0]),
    id: "irrelevant",
    category: "OTHER",
    question: "Unrelated answer",
    answer: "before"
  });
  const packetService = service(database);
  const first = await packetService.publishFormInspectionAndAnswerPacket(publicationInput());
  database.state.vault[1].answer = "after";
  database.state.vault[1].updatedAt = new Date("2026-08-23T00:00:00.000Z");
  const replay = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));
  assert.equal(replay.replayed, true);

  database.state.vault[0].answer = "https://www.linkedin.com/in/material";
  database.state.vault[0].updatedAt = new Date("2026-08-24T00:00:00.000Z");
  const changed = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));
  assert.equal(changed.replayed, false);
  assert.notEqual(changed.packetHash, first.packetHash);
  assert.notEqual(database.state.packets[1].inputHash, database.state.packets[0].inputHash);
});

test("document references bind exact content and ignore cover-letter title-only updatedAt churn", async () => {
  const database = configuredDocumentDatabase();
  const packetService = service(database);
  const first = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: documentReport()
  }));

  database.state.documents[0].title = "Changed title";
  database.state.documents[0].updatedAt = new Date("2026-08-25T00:00:00.000Z");
  const replay = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1,
    inspectionReport: documentReport()
  }));

  assert.equal(first.packet.answers.every((answer) => answer.proposal?.kind === "DOCUMENT_REFERENCE"), true);
  assert.equal(replay.replayed, true);
});

test("an upload that won't take a Word file is left for the applicant, with the plain reason (QA-2c)", async () => {
  const database = configuredDocumentDatabase();
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      field({
        question: "Upload resume",
        fieldType: "FILE_UPLOAD",
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, acceptedFileTypes: ["PDF"] }
      }),
      field({
        question: "Upload cover letter",
        fieldType: "FILE_UPLOAD",
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, acceptedFileTypes: ["DOCX", "PDF"] }
      })
    ])
  }));
  const bySemantic = new Map(database.state.packetAnswers.map((answer) => [answer.semanticFieldKey, answer]));
  assert.equal(bySemantic.get("document.resume")?.disposition, "MANUAL_ONLY");
  assert.equal(bySemantic.get("document.resume")?.dispositionReason, "INVALID_SOURCE_VALUE");
  assert.equal(bySemantic.get("document.cover_letter")?.disposition, "PROPOSABLE");
});

test("document absence is manual-only, and stale resume/cover bindings fail closed without publication", async () => {
  const absent = new FakeAnswerPacketDatabase();
  await service(absent).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: documentReport() }));
  assert.equal(absent.state.packetAnswers.length, 2);
  assert.equal(absent.state.packetAnswers.every((answer) =>
    answer.disposition === "MANUAL_ONLY" && answer.dispositionReason === "NO_SELECTED_DOCUMENT"
  ), true);

  const staleCases: Array<[string, (database: FakeAnswerPacketDatabase) => void]> = [
    ["missing resume", (database) => { database.state.resumes = []; }],
    ["resume owner", (database) => { database.state.resumes[0].userId = "other-user"; }],
    ["resume job", (database) => { database.state.resumes[0].jobPostingId = "other-job"; }],
    ["resume content", (database) => { database.state.resumes[0].fullText = "changed"; }],
    ["missing cover", (database) => { database.state.documents = []; }],
    ["cover owner", (database) => { database.state.documents[0].userId = "other-user"; }],
    ["cover job", (database) => { database.state.documents[0].jobPostingId = "other-job"; }],
    ["cover type", (database) => { database.state.documents[0].type = "RESUME"; }],
    ["cover content", (database) => { database.state.documents[0].content = "changed"; }]
  ];
  for (const [label, mutate] of staleCases) {
    const database = configuredDocumentDatabase();
    mutate(database);
    await assert.rejects(
      service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: documentReport() })),
      (error: unknown) => assertPublicErrorCode(error, "RUN_DOCUMENT_STALE", label)
    );
    assert.equal(database.state.packets.length, 0, label);
  }
});

test("same-form document rebinding creates packet N+1 only and locks sources in the required order", async () => {
  const database = configuredDocumentDatabase();
  const packetService = service(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: documentReport() }));
  const replacementText = "Replacement resume text";
  database.state.run.resumeVersionId = "resume-2";
  database.state.run.resumeContentHash = sha256(replacementText);
  database.state.resumes.push({
    id: "resume-2",
    userId: USER_ID,
    jobPostingId: JOB_ID,
    fullText: replacementText,
    createdAt: new Date("2026-08-03T00:00:00.000Z")
  });
  const beforeQueryCount = database.queryLog.length;
  const result = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1,
    inspectionReport: documentReport()
  }));
  assert.equal(result.packetVersion, 2);
  assert.equal(result.inspectionVersion, 1);
  assert.equal(database.state.inspections.length, 1);
  const lockOrder = database.queryLog.slice(beforeQueryCount)
    .map((query) => query.match(/FROM "([^"]+)"/)?.[1])
    .filter(Boolean);
  assert.deepEqual(lockOrder, [
    "ApplicationAutomationPolicy",
    "ApplicationRun",
    "ResumeVersion",
    "GeneratedDocument"
  ]);
});


// --- D034: the applicant's own confirmed contact details ---------------------------------

function contactRow(id: string, question: string, answer: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    userId: USER_ID,
    category: "CONTACT",
    question,
    answer,
    sensitive: false,
    isActive: true,
    updatedAt: new Date("2026-11-10T10:00:00.000Z"),
    ...overrides
  };
}

function contactReport() {
  return report([
    field({ question: "First Name", fieldType: "TEXT", autocomplete: null }),
    field({ question: "Email", fieldType: "EMAIL", autocomplete: "email" }),
    field({ question: "Phone", fieldType: "TEL", autocomplete: null })
  ]);
}

function answerFor(database: FakeAnswerPacketDatabase, normalizedQuestion: string) {
  const answer = database.state.packetAnswers.find((row) => row.normalizedQuestion === normalizedQuestion);
  assert.ok(answer, `no packet answer for ${normalizedQuestion}`);
  return answer;
}

test("confirmed contact details are proposed for matching fields, and unconfirmed ones stay manual and say why", async () => {
  const database = new FakeAnswerPacketDatabase();
  database.state.vault.push(
    contactRow("vault-contact-given", "First name", "Alex"),
    contactRow("vault-contact-email", "Email address", "alex@example.test")
  );

  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: contactReport() }));

  const first = answerFor(database, "first name");
  assert.equal(first.disposition, "PROPOSABLE");
  assert.deepEqual(first.proposal, { kind: "SCALAR", value: "Alex" });
  const email = answerFor(database, "email");
  assert.equal(email.disposition, "PROPOSABLE");
  assert.deepEqual(email.proposal, { kind: "SCALAR", value: "alex@example.test" });
  const phone = answerFor(database, "phone");
  assert.equal(phone.disposition, "MANUAL_ONLY");
  assert.equal(phone.dispositionReason, "UNCONFIRMED_APPLICANT_CONTACT");
  assert.equal(phone.proposal, null);
});

test("masked or inactive contact entries are never used", async () => {
  const database = new FakeAnswerPacketDatabase();
  database.state.vault.push(
    contactRow("vault-contact-given", "First name", "Alex", { sensitive: true }),
    contactRow("vault-contact-email", "Email address", "alex@example.test", { isActive: false })
  );

  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: contactReport() }));

  for (const question of ["first name", "email", "phone"]) {
    const answer = answerFor(database, question);
    assert.equal(answer.disposition, "MANUAL_ONLY");
    assert.equal(answer.dispositionReason, "UNCONFIRMED_APPLICANT_CONTACT");
  }
});

test("a confirm-your-email field reuses the confirmed email", async () => {
  const database = new FakeAnswerPacketDatabase();
  database.state.vault.push(contactRow("vault-contact-email", "Email address", "alex@example.test"));

  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([field({ question: "Confirm email address", fieldType: "EMAIL", autocomplete: null })])
  }));

  const confirmation = answerFor(database, "confirm email address");
  assert.equal(confirmation.disposition, "PROPOSABLE");
  assert.deepEqual(confirmation.proposal, { kind: "SCALAR", value: "alex@example.test" });
});

// --- QA-1 (D039): more of the applicant's own answers -------------------------------------
// Every row and form below is synthetic.

function vaultRow(id: string, category: string, question: string, answer: string, overrides: Record<string, unknown> = {}) {
  return contactRow(id, question, answer, { category, ...overrides });
}

function choiceField(question: string, labels: readonly string[], overrides: Record<string, unknown> = {}) {
  return field({
    question,
    fieldType: "SELECT_ONE",
    autocomplete: null,
    choices: labels.map((label) => ({ label, disabled: false })),
    ...overrides
  });
}

function sectionedReport(sections: Array<{ heading: string; fields: Array<Record<string, unknown>> }>) {
  return {
    schemaVersion: FORM_INSPECTION_SCHEMA_VERSION,
    forms: [{ title: "Application", sections }]
  };
}

function choiceKey(database: FakeAnswerPacketDatabase, normalizedQuestion: string, label: string): string {
  const snapshot = database.state.inspections[0].normalizedSnapshot as NormalizedApplicationFormSnapshot;
  const fields = snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
  const target = fields.find((candidate) => candidate.normalizedQuestion === normalizedQuestion);
  assert.ok(target, `no field ${normalizedQuestion}`);
  const choice = target.choices.find((candidate) => candidate.label === label);
  assert.ok(choice, `no choice ${label}`);
  return choice.key;
}

const YES_NO = ["Yes", "No"] as const;
const GENDER_CHOICES = ["Male", "Female", "Non-binary", "I don't wish to answer"] as const;
const RACE_CHOICES = ["Hispanic or Latino", "White", "Black or African American", "Asian", "Decline to self-identify"] as const;
const VETERAN_CHOICES = ["I am a protected veteran", "I am not a protected veteran", "I don't wish to answer"] as const;
const DISABILITY_CHOICES = ["Yes, I have a disability", "No, I do not have a disability", "I don't wish to answer"] as const;

function ashbyStyleReport() {
  return sectionedReport([
    {
      heading: "Candidate",
      fields: [
        field({ question: "Name", fieldType: "TEXT", autocomplete: null }),
        field({ question: "Email", fieldType: "EMAIL", autocomplete: "email" }),
        field({ question: "Phone", fieldType: "TEL", autocomplete: null }),
        field({ question: "LinkedIn", fieldType: "URL", autocomplete: null }),
        field({ question: "GitHub or personal website", fieldType: "URL", autocomplete: null, required: false }),
        field({ question: "Location", fieldType: "TEXT", autocomplete: null }),
        choiceField("Are you legally authorized to work in the United States?", YES_NO),
        choiceField(
          "Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?",
          YES_NO
        ),
        field({ question: "When can you start?", fieldType: "TEXT", autocomplete: null }),
        field({ question: "What are your salary expectations?", fieldType: "TEXT", autocomplete: null }),
        choiceField("Are you willing to relocate?", YES_NO),
        field({ question: "Why do you want to work here?", fieldType: "TEXTAREA", autocomplete: null })
      ]
    },
    {
      heading: "Voluntary Self-Identification",
      fields: [
        choiceField("Gender", GENDER_CHOICES, { required: false }),
        choiceField("Race/Ethnicity", RACE_CHOICES, { required: false }),
        choiceField("Veteran status", VETERAN_CHOICES, { required: false }),
        choiceField("Disability status", DISABILITY_CHOICES, { required: false }),
        choiceField("Have you ever been convicted of a felony?", YES_NO, { required: false })
      ]
    }
  ]);
}

function savedAnswers() {
  return [
    vaultRow("v-name", "CONTACT", "Full name", "Alex Example"),
    vaultRow("v-email", "CONTACT", "Email address", "alex@example.test"),
    vaultRow("v-phone", "CONTACT", "Phone number", "+1 555 555 0100"),
    vaultRow("v-linkedin", "LINKS", "LinkedIn profile URL", "https://www.linkedin.com/in/alex-example"),
    vaultRow("v-github", "LINKS", "GitHub profile URL", "https://github.com/alex-example"),
    vaultRow("v-website", "LINKS", "Personal website URL", "https://alex.example.test"),
    vaultRow("v-location", "CONTACT", "Location", "Austin, TX"),
    vaultRow("v-workauth", "WORK_AUTHORIZATION", "Are you legally authorized to work in the United States?", "Yes"),
    vaultRow("v-sponsor", "WORK_AUTHORIZATION", "Will you now or in the future require visa sponsorship?", "No"),
    vaultRow("v-start", "AVAILABILITY", "When can you start?", "Two weeks after an offer"),
    vaultRow("v-salary", "COMPENSATION", "Desired salary", "$120,000 to $135,000"),
    vaultRow("v-relocate", "AVAILABILITY", "Are you willing to relocate?", "Yes"),
    vaultRow("v-gender", "EEO", "Gender", "I don't wish to answer"),
    vaultRow("v-race", "EEO", "Race/Ethnicity", "Decline to self-identify"),
    vaultRow("v-veteran", "EEO", "Veteran status", "I am not a protected veteran"),
    vaultRow("v-disability", "EEO", "Disability status", "No, I do not have a disability")
  ];
}

test("an Ashby-style form proposes every field that has the applicant's own saved answer, exactly as saved", async () => {
  const database = new FakeAnswerPacketDatabase({ vault: savedAnswers() });

  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: ashbyStyleReport() }));

  const scalar = (question: string, value: string, sourceId: string) => {
    const answer = answerFor(database, question);
    assert.equal(answer.disposition, "PROPOSABLE", question);
    assert.deepEqual(answer.proposal, { kind: "SCALAR", value }, question);
    assert.deepEqual(answer.sourceIds, [sourceId], question);
    assert.equal(answer.sensitive, false, question);
  };
  const option = (question: string, label: string, sourceId: string) => {
    const answer = answerFor(database, question);
    assert.equal(answer.disposition, "PROPOSABLE", question);
    assert.deepEqual(answer.proposal, { kind: "OPTIONS", optionKeys: [choiceKey(database, question, label)] }, question);
    assert.deepEqual(answer.sourceIds, [sourceId], question);
  };

  scalar("name", "Alex Example", "v-name");
  scalar("email", "alex@example.test", "v-email");
  scalar("phone", "+1 555 555 0100", "v-phone");
  scalar("linkedin", "https://www.linkedin.com/in/alex-example", "v-linkedin");
  scalar("github or personal website", "https://github.com/alex-example", "v-github");
  scalar("location", "Austin, TX", "v-location");
  option("are you legally authorized to work in the united states?", "Yes", "v-workauth");
  option(
    "will you now or in the future require sponsorship for employment visa status (e.g., h-1b visa status)?",
    "No",
    "v-sponsor"
  );
  scalar("when can you start?", "Two weeks after an offer", "v-start");
  scalar("what are your salary expectations?", "$120,000 to $135,000", "v-salary");
  option("are you willing to relocate?", "Yes", "v-relocate");
  option("gender", "I don't wish to answer", "v-gender");
  option("race/ethnicity", "Decline to self-identify", "v-race");
  option("veteran status", "I am not a protected veteran", "v-veteran");
  option("disability status", "No, I do not have a disability", "v-disability");

  const written = answerFor(database, "why do you want to work here?");
  assert.notEqual(written.disposition, "PROPOSABLE");
  const felony = answerFor(database, "have you ever been convicted of a felony?");
  assert.equal(felony.disposition, "EXCLUDED");
  assert.equal(felony.dispositionReason, "POLICY_EXCLUDED");
  assert.equal(felony.proposal, null);
  assert.equal(felony.valueRedacted, true);
});

test("a combined GitHub-or-website field takes the confirmed GitHub, else the confirmed website, else stays manual", async () => {
  const linkReport = report([field({ question: "GitHub or personal website", fieldType: "URL", autocomplete: null })]);
  const github = vaultRow("v-github", "LINKS", "GitHub profile URL", "https://github.com/alex-example");
  const website = vaultRow("v-website", "LINKS", "Personal website URL", "https://alex.example.test");

  const both = new FakeAnswerPacketDatabase({ vault: [website, github] });
  await service(both).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: linkReport }));
  assert.deepEqual(answerFor(both, "github or personal website").proposal, { kind: "SCALAR", value: github.answer });

  const websiteOnly = new FakeAnswerPacketDatabase({ vault: [website] });
  await service(websiteOnly).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: linkReport }));
  assert.deepEqual(answerFor(websiteOnly, "github or personal website").proposal, { kind: "SCALAR", value: website.answer });
  assert.deepEqual(answerFor(websiteOnly, "github or personal website").sourceIds, ["v-website"]);

  const neither = new FakeAnswerPacketDatabase();
  await service(neither).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: linkReport }));
  const manual = answerFor(neither, "github or personal website");
  assert.equal(manual.disposition, "MANUAL_ONLY");
  assert.equal(manual.dispositionReason, "NO_ELIGIBLE_SOURCE");
  assert.equal(manual.proposal, null);

  const twoGithubs = new FakeAnswerPacketDatabase({
    vault: [github, vaultRow("v-github-2", "LINKS", "GitHub URL", "https://github.com/someone-else"), website]
  });
  await service(twoGithubs).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: linkReport }));
  assert.equal(answerFor(twoGithubs, "github or personal website").dispositionReason, "AMBIGUOUS_SOURCE");
});

test("a sensitive question with nothing saved stays manual and says there is no saved answer", async () => {
  const database = new FakeAnswerPacketDatabase();
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: ashbyStyleReport() }));

  for (const question of [
    "are you legally authorized to work in the united states?",
    "gender",
    "race/ethnicity",
    "veteran status",
    "disability status",
    "what are your salary expectations?",
    "are you willing to relocate?",
    "location"
  ]) {
    const answer = answerFor(database, question);
    assert.equal(answer.disposition, "MANUAL_ONLY", question);
    assert.equal(answer.proposal, null, question);
    assert.deepEqual(answer.sourceIds, [], question);
  }
  assert.equal(answerFor(database, "gender").dispositionReason, "NO_ELIGIBLE_SOURCE");
  assert.equal(answerFor(database, "are you legally authorized to work in the united states?").dispositionReason, "NO_ELIGIBLE_SOURCE");
  // Location is a contact detail: it says the applicant has not confirmed it (D034).
  assert.equal(answerFor(database, "location").dispositionReason, "UNCONFIRMED_APPLICANT_CONTACT");
});

test("masked, inactive or wrongly filed saved answers are never used for sensitive questions", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-gender", "EEO", "Gender", "Female", { sensitive: true }),
      vaultRow("v-veteran", "EEO", "Veteran status", "I am not a protected veteran", { isActive: false }),
      vaultRow("v-race", "GENERAL", "Race/Ethnicity", "Asian"),
      vaultRow("v-workauth", "EEO", "Are you legally authorized to work in the United States?", "Yes"),
      vaultRow("v-salary", "OTHER", "Desired salary", "$1")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: ashbyStyleReport() }));

  for (const question of [
    "gender",
    "veteran status",
    "race/ethnicity",
    "are you legally authorized to work in the united states?",
    "what are your salary expectations?"
  ]) {
    const answer = answerFor(database, question);
    assert.equal(answer.disposition, "MANUAL_ONLY", question);
    assert.equal(answer.dispositionReason, "NO_ELIGIBLE_SOURCE", question);
  }
});

test("a dropdown is proposed only when exactly one enabled option matches the saved answer", async () => {
  const gender = vaultRow("v-gender", "EEO", "Gender", "  non-BINARY ");
  const formWith = (choices: Array<{ label: string; disabled: boolean }>) =>
    report([field({ question: "Gender", fieldType: "SELECT_ONE", autocomplete: null, choices })]);

  const exact = new FakeAnswerPacketDatabase({ vault: [gender] });
  await service(exact).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: formWith([{ label: "Male", disabled: false }, { label: "Non-binary", disabled: false }])
  }));
  assert.deepEqual(answerFor(exact, "gender").proposal, {
    kind: "OPTIONS",
    optionKeys: [choiceKey(exact, "gender", "Non-binary")]
  });

  const noMatch = new FakeAnswerPacketDatabase({ vault: [gender] });
  await service(noMatch).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: formWith([{ label: "Male", disabled: false }, { label: "Non-binary / third gender", disabled: false }])
  }));
  assert.equal(answerFor(noMatch, "gender").disposition, "MANUAL_ONLY");
  assert.equal(answerFor(noMatch, "gender").dispositionReason, "INVALID_SOURCE_VALUE");
  assert.equal(answerFor(noMatch, "gender").proposal, null);

  const disabled = new FakeAnswerPacketDatabase({ vault: [gender] });
  await service(disabled).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: formWith([{ label: "Male", disabled: false }, { label: "Non-binary", disabled: true }])
  }));
  assert.equal(answerFor(disabled, "gender").dispositionReason, "INVALID_SOURCE_VALUE");
});

test("location dropdowns use the confirmed country and state", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-city", "CONTACT", "City", "Austin"),
      vaultRow("v-region", "CONTACT", "State or region", "Texas"),
      vaultRow("v-country", "CONTACT", "Country", "United States")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      field({ question: "City", fieldType: "TEXT", autocomplete: null }),
      choiceField("State", ["California", "Texas", "Washington"]),
      choiceField("Country", ["Canada", "United States", "United Kingdom"])
    ])
  }));
  assert.deepEqual(answerFor(database, "city").proposal, { kind: "SCALAR", value: "Austin" });
  assert.deepEqual(answerFor(database, "state").proposal, {
    kind: "OPTIONS",
    optionKeys: [choiceKey(database, "state", "Texas")]
  });
  assert.deepEqual(answerFor(database, "country").proposal, {
    kind: "OPTIONS",
    optionKeys: [choiceKey(database, "country", "United States")]
  });
});

test("a saved work-authorization answer is used only for the same country", async () => {
  const us = vaultRow("v-us", "WORK_AUTHORIZATION", "Are you legally authorized to work in the United States?", "Yes");
  const uk = vaultRow("v-uk", "WORK_AUTHORIZATION", "Do you have the right to work in the UK?", "No");
  const ask = (question: string) => report([field({ question, fieldType: "TEXT", autocomplete: null })]);

  const otherCountry = new FakeAnswerPacketDatabase({ vault: [us] });
  await service(otherCountry).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: ask("Are you legally authorized to work in the United Kingdom?")
  }));
  const manual = answerFor(otherCountry, "are you legally authorized to work in the united kingdom?");
  assert.equal(manual.disposition, "MANUAL_ONLY");
  assert.equal(manual.dispositionReason, "NO_ELIGIBLE_SOURCE");

  const sameCountry = new FakeAnswerPacketDatabase({ vault: [uk, us] });
  await service(sameCountry).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: ask("Are you authorized to work in the US?")
  }));
  assert.deepEqual(answerFor(sameCountry, "are you authorized to work in the us?").proposal, { kind: "SCALAR", value: "Yes" });

  // Re-check R3 (the owner's ruling): a question naming no country, on a job whose country is
  // unknown, takes no one country's saved answer.
  for (const vault of [[uk, us], [us]]) {
    const unnamed = new FakeAnswerPacketDatabase({ vault });
    unnamed.state.run.jobPosting = { ...unnamed.state.run.jobPosting, location: "Remote" } as never;
    await service(unnamed).publishFormInspectionAndAnswerPacket(publicationInput({
      inspectionReport: ask("Are you legally authorized to work?")
    }));
    const answer = answerFor(unnamed, "are you legally authorized to work?");
    assert.equal(answer.proposal, null);
    assert.equal(answer.dispositionReason, "NO_ELIGIBLE_SOURCE");
  }
  // A job in "City, ST" is in the United States: the saved United States answer.
  const inState = new FakeAnswerPacketDatabase({ vault: [uk, us] });
  inState.state.run.jobPosting = { ...inState.state.run.jobPosting, location: "San Francisco, California" } as never;
  await service(inState).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: ask("Are you legally authorized to work?")
  }));
  assert.deepEqual(answerFor(inState, "are you legally authorized to work?").proposal, { kind: "SCALAR", value: "Yes" });
  assert.deepEqual(answerFor(inState, "are you legally authorized to work?").sourceIds, ["v-us"]);
});

// Greenhouse's react-select dropdowns (the owner's Figma trial, 2026-12-03). The reader can't list
// their options, so the proposal is the saved answer's text; the world picks the one option that
// matches it, or leaves the field to the applicant.
function reactSelect(question: string, mode: "SEARCHABLE" | "FIXED" = "SEARCHABLE", overrides: Record<string, unknown> = {}) {
  return field({
    question,
    fieldType: "TEXT",
    autocomplete: null,
    constraints: { ...EMPTY_CONSTRAINTS, customSelect: mode },
    ...overrides
  });
}

const FOR_WHICH_YOU_APPLIED = "Are you authorized to work in the country for which you applied?*";

test("a react-select Country, location and work authorization are proposed as the saved answer's text", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-country", "CONTACT", "Country", "United States"),
      vaultRow("v-location", "CONTACT", "Location", "Fontana, California"),
      vaultRow("v-auth-us", "WORK_AUTHORIZATION", "Are you legally authorized to work in the United States?", "Yes"),
      vaultRow("v-auth-ca", "WORK_AUTHORIZATION", "Are you legally authorized to work in Canada?", "No"),
      vaultRow("v-sponsor-us", "WORK_AUTHORIZATION", "Will you now or in the future require visa sponsorship to work in the United States?", "No")
    ]
  });
  database.state.run.jobPosting = { ...database.state.run.jobPosting, location: "United States" } as never;
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: sectionedReport([
      { heading: "Phone", fields: [reactSelect("Country*"), field({ question: "Phone*", fieldType: "TEL", autocomplete: null })] },
      {
        heading: "",
        fields: [
          reactSelect("Location (City)*"),
          reactSelect(FOR_WHICH_YOU_APPLIED),
          reactSelect("Will you now or in the future require sponsorship to work in this country?", "FIXED")
        ]
      }
    ])
  }));
  assert.deepEqual(answerFor(database, "country*").proposal, { kind: "SCALAR", value: "United States" });
  // The saved Location line itself: the world matches it against the form's own suggestions.
  assert.deepEqual(answerFor(database, "location (city)*").proposal, { kind: "SCALAR", value: "Fontana, California" });
  // "The country for which you applied" is the job's own country: the saved United States answer.
  const authorized = answerFor(database, canonicalizeFormComparisonText(FOR_WHICH_YOU_APPLIED));
  assert.deepEqual(authorized.proposal, { kind: "SCALAR", value: "Yes" });
  assert.deepEqual(authorized.sourceIds, ["v-auth-us"]);
  assert.deepEqual(
    answerFor(database, "will you now or in the future require sponsorship to work in this country?").proposal,
    { kind: "SCALAR", value: "No" }
  );
});

// The phone's own Country picker is never picked: Greenhouse moves the cursor into the phone box
// when one is chosen. A phone that shares its section with a Country dropdown is proposed in
// international form instead ("+1" and the saved number's digits), so the phone widget sets the
// Country itself and Fill finds it kept.
function phoneSection(countryField: Record<string, unknown> = reactSelect("Country*")) {
  return { heading: "Phone", fields: [countryField, field({ question: "Phone*", fieldType: "TEL", autocomplete: null })] };
}

async function phoneProposal(
  phone: string,
  country: string | null,
  sections: Array<{ heading: string; fields: Array<Record<string, unknown>> }> = [phoneSection()]
) {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-phone", "CONTACT", "Phone number", phone),
      ...(country === null ? [] : [vaultRow("v-country", "CONTACT", "Country", country)])
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: sectionedReport(sections) }));
  return answerFor(database, "phone*").proposal;
}

test("a phone beside a Country dropdown is proposed in international form from the saved Country", async () => {
  assert.deepEqual(await phoneProposal("909 555 0100", "United States"), { kind: "SCALAR", value: "+1 9095550100" });
  assert.deepEqual(await phoneProposal("(416) 555-0100", "Canada"), { kind: "SCALAR", value: "+1 4165550100" });
  // A number with its country code already, a trunk 0, an unknown country or no saved Country is
  // typed exactly as saved, and the Country stays the applicant's.
  for (const [phone, country] of [
    ["+1 909 555 0100", "United States"],
    ["1 909 555 0100", "United States"],
    ["07700 900123", "United Kingdom"],
    ["909 555 0100", "Atlantis"],
    ["909 555 0100", null]
  ] as const) {
    assert.deepEqual(await phoneProposal(phone, country), { kind: "SCALAR", value: phone }, `${phone} | ${country}`);
  }
  // Only beside a Country dropdown: a phone alone, beside a plain Country text box, or with the
  // Country dropdown in another section is typed as saved.
  for (const sections of [
    [{ heading: "Phone", fields: [field({ question: "Phone*", fieldType: "TEL", autocomplete: null })] }],
    [phoneSection(field({ question: "Country*", fieldType: "TEXT", autocomplete: null }))],
    [
      { heading: "Address", fields: [reactSelect("Country*")] },
      { heading: "Phone", fields: [field({ question: "Phone*", fieldType: "TEL", autocomplete: null })] }
    ]
  ]) {
    assert.deepEqual(await phoneProposal("909 555 0100", "United States", sections), { kind: "SCALAR", value: "909 555 0100" });
  }
});

test("changing only the saved Country makes an international phone's packet stale", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-phone", "CONTACT", "Phone number", "909 555 0100"),
      vaultRow("v-country", "CONTACT", "Country", "United States")
    ]
  });
  const packetService = service(database);
  const inspectionReport = sectionedReport([phoneSection()]);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport }));
  assert.deepEqual(answerFor(database, "phone*").proposal, { kind: "SCALAR", value: "+1 9095550100" });

  const country = database.state.vault.find((row) => row.id === "v-country")!;
  country.answer = "Atlantis";
  country.updatedAt = new Date("2026-08-24T00:00:00.000Z");
  const changed = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport,
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));
  assert.equal(changed.replayed, false, "not a replay: the Country the phone depends on changed");
  assert.notEqual(database.state.packets[1].inputHash, database.state.packets[0].inputHash);
  const latest = database.state.packetAnswers.filter((row) => row.normalizedQuestion === "phone*").at(-1);
  assert.deepEqual(latest?.proposal, { kind: "SCALAR", value: "909 555 0100" });
});

test("'the country for which you applied' stays manual unless the job's location names exactly one country", async () => {
  for (const location of ["Remote", "London, UK or New York, United States", "Austin, TX or Toronto, ON", null]) {
    const database = new FakeAnswerPacketDatabase({
      vault: [vaultRow("v-auth-us", "WORK_AUTHORIZATION", "Are you legally authorized to work in the United States?", "Yes")]
    });
    database.state.run.jobPosting = { ...database.state.run.jobPosting, location } as never;
    await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
      inspectionReport: report([reactSelect(FOR_WHICH_YOU_APPLIED)])
    }));
    const answer = answerFor(database, canonicalizeFormComparisonText(FOR_WHICH_YOU_APPLIED));
    assert.equal(answer.proposal, null, String(location));
    assert.equal(answer.disposition, "MANUAL_ONLY", String(location));
    assert.equal(answer.dispositionReason, "NO_ELIGIBLE_SOURCE", String(location));
  }
  // Another country's saved answer is never used for the job's country.
  const canadaOnly = new FakeAnswerPacketDatabase({
    vault: [vaultRow("v-auth-ca", "WORK_AUTHORIZATION", "Are you legally authorized to work in Canada?", "Yes")]
  });
  canadaOnly.state.run.jobPosting = { ...canadaOnly.state.run.jobPosting, location: "United States" } as never;
  await service(canadaOnly).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([reactSelect(FOR_WHICH_YOU_APPLIED)])
  }));
  assert.equal(answerFor(canadaOnly, canonicalizeFormComparisonText(FOR_WHICH_YOU_APPLIED)).proposal, null);
});

test("a sponsorship question naming no country, on a job in one country, never takes another country's saved answer", async () => {
  const question = "Will you now or in the future require visa sponsorship?";
  const uk = vaultRow("v-sponsor-uk", "WORK_AUTHORIZATION", "Will you now or in the future require visa sponsorship to work in the United Kingdom?", "Yes");
  const us = vaultRow("v-sponsor-us", "WORK_AUTHORIZATION", "Will you now or in the future require visa sponsorship to work in the United States?", "No");
  const ukOnly = new FakeAnswerPacketDatabase({ vault: [uk] });
  ukOnly.state.run.jobPosting = { ...ukOnly.state.run.jobPosting, location: "Remote - US" } as never;
  await service(ukOnly).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: report([reactSelect(question)]) }));
  assert.equal(answerFor(ukOnly, canonicalizeFormComparisonText(question)).proposal, null);
  assert.equal(answerFor(ukOnly, canonicalizeFormComparisonText(question)).dispositionReason, "NO_ELIGIBLE_SOURCE");
  const both = new FakeAnswerPacketDatabase({ vault: [uk, us] });
  both.state.run.jobPosting = { ...both.state.run.jobPosting, location: "Remote - US" } as never;
  await service(both).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: report([reactSelect(question)]) }));
  assert.deepEqual(answerFor(both, canonicalizeFormComparisonText(question)).proposal, { kind: "SCALAR", value: "No" });
  assert.deepEqual(answerFor(both, canonicalizeFormComparisonText(question)).sourceIds, ["v-sponsor-us"]);
});

test("the job's country is part of the packet's input: a job moved to another country rebuilds it", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-auth-us", "WORK_AUTHORIZATION", "Are you legally authorized to work in the United States?", "Yes"),
      vaultRow("v-auth-ca", "WORK_AUTHORIZATION", "Are you legally authorized to work in Canada?", "No")
    ]
  });
  database.state.run.jobPosting = { ...database.state.run.jobPosting, location: "United States" } as never;
  const first = await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([reactSelect(FOR_WHICH_YOU_APPLIED)])
  }));
  database.state.run.jobPosting = { ...database.state.run.jobPosting, location: "Toronto, Canada" } as never;
  const second = await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([reactSelect(FOR_WHICH_YOU_APPLIED)]),
    expectedStateVersion: first.stateVersion,
    expectedFormInspectionVersion: first.inspectionVersion,
    expectedAnswerPacketVersion: first.packetVersion
  }));
  assert.equal(second.replayed, false);
  assert.equal(second.inspectionVersion, first.inspectionVersion);
  assert.equal(second.packetVersion, first.packetVersion + 1);
  const latest = database.state.packetAnswers.filter((row) =>
    row.normalizedQuestion === canonicalizeFormComparisonText(FOR_WHICH_YOU_APPLIED)
  ).at(-1);
  assert.deepEqual(latest?.proposal, { kind: "SCALAR", value: "No" });
});

test("a react-select other than the location never takes a saved answer with more than one part", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-country", "CONTACT", "Country", "Korea, Republic of"),
      vaultRow("v-auth-us", "WORK_AUTHORIZATION", "Are you legally authorized to work in the United States?", "Yes, with restrictions")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      reactSelect("Country*"),
      reactSelect("Are you legally authorized to work in the United States?")
    ])
  }));
  for (const question of ["country*", "are you legally authorized to work in the united states?"]) {
    const answer = answerFor(database, question);
    assert.equal(answer.proposal, null, question);
    assert.equal(answer.dispositionReason, "INVALID_SOURCE_VALUE", question);
  }
});

test("EEO and 'worked here before' react-selects are never proposed, with or without a saved answer", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-gender", "EEO", "Gender", "Female"),
      vaultRow("v-veteran", "EEO", "Veteran status", "I am not a protected veteran")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      reactSelect("Gender"),
      reactSelect("Veteran Status"),
      reactSelect("Are you Hispanic/Latino?"),
      reactSelect("Have you ever worked for Synthetic Co before, as an employee or a contractor/consultant?*")
    ])
  }));
  for (const question of [
    "gender",
    "veteran status",
    "are you hispanic/latino?",
    "have you ever worked for synthetic co before, as an employee or a contractor/consultant?*"
  ]) {
    const answer = answerFor(database, question);
    assert.equal(answer.proposal, null, question);
    assert.equal(answer.fieldType, "UNSUPPORTED", question);
    assert.notEqual(answer.disposition, "PROPOSABLE", question);
  }
  for (const question of ["gender", "veteran status"]) {
    assert.equal(answerFor(database, question).disposition, "EXCLUDED", question);
  }
});

test("the Vault is read only for the saved-answer families the form needs", async () => {
  const database = new FakeAnswerPacketDatabase();
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([choiceField("Gender", GENDER_CHOICES)])
  }));
  const vaultQueryValues = database.queryValues.find((_, index) =>
    database.queryLog[index].includes('FROM "ApplicationAnswer"')
  );
  // userId, links, availability, contact, work authorization, EEO, compensation
  assert.deepEqual(vaultQueryValues, [USER_ID, false, false, false, false, true, false]);
});

test("criminal history and date of birth stay excluded and redacted even with a saved answer", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-felony", "WORK_AUTHORIZATION", "Have you ever been convicted of a felony?", "No"),
      vaultRow("v-dob", "EEO", "Date of birth", "1990-01-01")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      choiceField("Have you ever been convicted of a felony?", YES_NO),
      field({ question: "Date of birth", fieldType: "TEXT", autocomplete: null })
    ])
  }));
  for (const question of ["have you ever been convicted of a felony?", "date of birth"]) {
    const answer = answerFor(database, question);
    assert.equal(answer.disposition, "EXCLUDED", question);
    assert.equal(answer.valueRedacted, true, question);
    assert.equal(answer.proposal, null, question);
  }
  assert.equal(database.queryLog.some((query) => query.includes('FROM "ApplicationAnswer"')), false);
});

test("a saved contact row about something else never becomes an email or phone source", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      contactRow("vault-contact-email", "Email address", "alex@example.test"),
      contactRow("vault-contact-phone", "Phone number", "+1 555 555 0100"),
      contactRow("vault-contact-other", "Apartment or suite", "Suite 4")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: contactReport() }));

  assert.deepEqual(answerFor(database, "email").sourceIds, ["vault-contact-email"]);
  assert.deepEqual(answerFor(database, "phone").sourceIds, ["vault-contact-phone"]);
});

// ---------------------------------------------------------------------------------------------
// QA-3's written answers in the packet (D039). An extension publish that carries the Apply
// press's consent drafts the form's written questions before the transaction opens; drafts become
// marked GENERATED_WITH_EVIDENCE proposals. The drafter is stubbed; no Gemini call runs.

const WRITTEN_WHY = "Why do you want to work at Synthetic Co?";
const WRITTEN_PROJECT = "Describe a project you're proud of.";
const WRITTEN_TYPESCRIPT = "What is your experience with TypeScript?";
const WRITTEN_BOOK = "What's your favorite book?";
const WRITTEN_GENDER = "What is your gender?";
const WRITTEN_AUTHORIZED = "Are you legally authorized to work in the United States?";
const DRAFTED_TEXT: Record<string, string> = {
  [WRITTEN_WHY]: "I built an incident dashboard.",
  [WRITTEN_PROJECT]: "I reduced deploy time by 30% across 4 teams.",
  [WRITTEN_TYPESCRIPT]: "I built reliable TypeScript services for payment teams.",
  // A misbehaving drafter: the packet must still refuse this one.
  [WRITTEN_GENDER]: "I built an incident dashboard."
};
const WRITTEN_SOURCE = { sourceId: "clz8w7m9a0003qwer1234tyui", sourceRevision: "2026-08-20T10:00:00.000Z" };
const CONSENT = { highCostConfirmed: true, dataSharingConfirmed: true } as const;

function writtenReport() {
  const text = (question: string, fieldType = "TEXTAREA") => field({ question, fieldType, autocomplete: null });
  return report([
    field(),
    text(WRITTEN_WHY),
    text(WRITTEN_PROJECT),
    text(WRITTEN_TYPESCRIPT, "TEXT"),
    text(WRITTEN_BOOK),
    text(WRITTEN_GENDER, "TEXT"),
    text(WRITTEN_AUTHORIZED, "TEXT")
  ]);
}

type DrafterCall = { userId: string; runId: string; options: unknown; questions: string[]; transactionsBefore: number };

function stubDrafter(database: FakeAnswerPacketDatabase, behavior: "draft" | Error = "draft") {
  const calls: DrafterCall[] = [];
  const draftWrittenAnswers = async (
    userId: string,
    runId: string,
    options: unknown,
    input: { snapshot: NormalizedApplicationFormSnapshot }
  ) => {
    const fields = input.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
    calls.push({
      userId, runId, options,
      questions: fields.map((entry) => entry.question ?? ""),
      transactionsBefore: database.transactionIsolationLevels.length
    });
    if (behavior instanceof Error) throw behavior;
    return {
      source: WRITTEN_SOURCE,
      answers: fields.map((entry) => {
        const text = DRAFTED_TEXT[entry.question ?? ""];
        return text
          ? {
              questionId: entry.normalizedFieldKey, status: "DRAFTED" as const, answer: text, reason: null,
              claims: [{ claim: text, citations: [{ ref: "resume.achievements[0]", excerpt: text.replace(/^I /u, "") }] }],
              removed: [], marker: WRITTEN_BY_APPLY_PILOT
            }
          : {
              questionId: entry.normalizedFieldKey, status: "NO_ANSWER" as const, answer: null,
              reason: "NO_SUPPORTING_EVIDENCE" as const, claims: [], removed: [], marker: null
            };
      })
    };
  };
  return { calls, draftWrittenAnswers };
}

function writtenService(database: FakeAnswerPacketDatabase, behavior: "draft" | Error = "draft") {
  const drafter = stubDrafter(database, behavior);
  return { drafter, packetService: service(database, undefined, undefined, { draftWrittenAnswers: drafter.draftWrittenAnswers }) };
}

test("an extension publish with the Apply press's consent drafts the written questions into marked proposals", async () => {
  const database = new FakeAnswerPacketDatabase();
  const { drafter, packetService } = writtenService(database);

  const result = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(),
    writtenAnswers: CONSENT
  }));

  // One drafting call, after a lock-free read of the publish's gates and before the publishing
  // transaction opened (no row lock is held while Gemini works), with the press's consent passed through.
  assert.equal(drafter.calls.length, 1);
  assert.equal(drafter.calls[0].transactionsBefore, 1);
  assert.equal(String(database.transactionIsolationLevels[0]), "RepeatableRead");
  assert.equal(database.transactionIsolationLevels.length, 2);
  assert.equal(drafter.calls[0].userId, USER_ID);
  assert.equal(drafter.calls[0].runId, RUN_ID);
  assert.deepEqual(drafter.calls[0].options, CONSENT);
  assert.ok(drafter.calls[0].questions.includes(WRITTEN_WHY));

  for (const question of [WRITTEN_WHY, WRITTEN_PROJECT, WRITTEN_TYPESCRIPT]) {
    const answer = answerFor(database, canonicalizeFormComparisonText(question).toLocaleLowerCase());
    assert.equal(answer.disposition, "PROPOSABLE", question);
    assert.equal(answer.dispositionReason, null, question);
    assert.equal(answer.sourceType, "GENERATED_WITH_EVIDENCE", question);
    assert.deepEqual(answer.sourceIds, [WRITTEN_SOURCE.sourceId], question);
    assert.deepEqual(answer.proposal, { kind: "SCALAR", value: DRAFTED_TEXT[question] }, question);
    assert.equal(answer.requiresReview, true, question);
    assert.equal(answer.status, "PENDING", question);
  }
  // Nothing the facts couldn't answer, nothing sensitive, nothing excluded takes a value.
  for (const question of [WRITTEN_BOOK, WRITTEN_GENDER, WRITTEN_AUTHORIZED]) {
    const answer = answerFor(database, canonicalizeFormComparisonText(question).toLocaleLowerCase());
    assert.notEqual(answer.disposition, "PROPOSABLE", question);
    assert.equal(answer.proposal, null, question);
    assert.equal(answer.sourceType, null, question);
  }
  assert.equal(answerFor(database, "linkedin profile url").sourceType, "ANSWER_VAULT");

  const marked = result.packet.answers.filter((answer) => answer.writtenByApplyPilot).map((answer) => answer.originalQuestion).sort();
  assert.deepEqual(marked, [WRITTEN_PROJECT, WRITTEN_TYPESCRIPT, WRITTEN_WHY].sort());
  assert.equal("sourceType" in result.packet.answers[0], false);
  assert.deepEqual(result.writtenAnswers, { draftedCount: 3, unavailableCode: null });
  const audit = database.state.audits.find((row) => row.action === "application-run-answer-packet.publish");
  assert.deepEqual((audit?.metadata as Record<string, unknown>).writtenAnswers, { draftedCount: 3, unavailableCode: null });

  // The stored packet verifies on read and still marks the drafts.
  const read = await packetService.getCurrentAnswerPacket({ userId: USER_ID, runId: RUN_ID });
  assert.equal(read.current?.answers.filter((answer) => answer.writtenByApplyPilot).length, 3);
});

test("the same consented publish again replays the packet: no new version", async () => {
  const database = new FakeAnswerPacketDatabase();
  const { packetService } = writtenService(database);
  const first = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(), writtenAnswers: CONSENT
  }));
  const second = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(), writtenAnswers: CONSENT,
    expectedStateVersion: first.stateVersion, expectedFormInspectionVersion: 1, expectedAnswerPacketVersion: 1
  }));
  assert.equal(second.replayed, true);
  assert.equal(second.packetVersion, 1);
  assert.equal(database.state.packets.length, 1);
});

test("without the Apply press's consent nothing is drafted and the packet is today's", async () => {
  const database = new FakeAnswerPacketDatabase();
  const { drafter, packetService } = writtenService(database);

  const result = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: writtenReport() }));

  assert.equal(drafter.calls.length, 0);
  assert.equal(result.writtenAnswers, null);
  for (const question of [WRITTEN_WHY, WRITTEN_PROJECT, WRITTEN_TYPESCRIPT]) {
    const answer = answerFor(database, canonicalizeFormComparisonText(question).toLocaleLowerCase());
    assert.notEqual(answer.disposition, "PROPOSABLE", question);
    assert.equal(answer.proposal, null, question);
  }
  assert.equal(result.packet.answers.some((answer) => answer.writtenByApplyPilot), false);
  await assert.rejects(
    packetService.publishFormInspectionAndAnswerPacket(publicationInput({
      inspectionReport: writtenReport(), writtenAnswers: { highCostConfirmed: true, dataSharingConfirmed: false }
    }))
  );
  assert.equal(drafter.calls.length, 0);
});

test("when drafting can't run, the form is still read and every written question is left for the user", async () => {
  for (const [failure, code] of [
    [new PublicApiError("Monthly AI budget reached.", 402, { code: "AI_BUDGET_EXCEEDED" }), "AI_BUDGET_EXCEEDED"],
    [new PublicApiError("Make the documents first.", 409, { code: "WRITTEN_ANSWERS_JOB_CREDIT_REQUIRED" }), "WRITTEN_ANSWERS_JOB_CREDIT_REQUIRED"],
    [new Error("synthetic drafter bug"), "WRITTEN_ANSWERS_UNAVAILABLE"]
  ] as const) {
    const database = new FakeAnswerPacketDatabase();
    const { packetService } = writtenService(database, failure);
    const result = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
      inspectionReport: writtenReport(), writtenAnswers: CONSENT
    }));
    assert.equal(result.packetVersion, 1, code);
    assert.deepEqual(result.writtenAnswers, { draftedCount: 0, unavailableCode: code });
    assert.equal(database.state.packetAnswers.some((row) => row.sourceType === "GENERATED_WITH_EVIDENCE"), false, code);
    assert.equal(answerFor(database, "linkedin profile url").sourceType, "ANSWER_VAULT", code);
  }
});

test("a session Fill still needs the user's OK on every drafted answer, then fills the exact draft", async () => {
  const database = new FakeAnswerPacketDatabase();
  const { packetService } = writtenService(database);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: writtenReport(), writtenAnswers: CONSENT }));
  const approve = (row: FakeRow) => {
    row.status = "APPROVED";
    row.reviewedByUser = true;
    row.reviewedAt = new Date(NOW);
    row.finalValueHash = computeApplicationAnswerProposalHash(row.proposal as never);
    row.reviewHashVersion = "CANONICAL_PROPOSAL_V1";
  };
  approve(answerFor(database, "linkedin profile url"));
  database.state.packets[0].reviewedAt = new Date(NOW);
  database.state.run.state = "READY";
  const fill = () => createApplicationRunFillAttemptService({
    prismaClient: database.client as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    attemptIdGenerator: () => "550e8400-e29b-41d4-a716-446655440000",
    assertTransition: () => undefined,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED"
  });
  const expectedStateVersion = database.state.run.stateVersion;
  await assert.rejects(
    fill().acquireFillAttempt({ userId: USER_ID, runId: RUN_ID, expectedStateVersion }),
    (error: unknown) => assertPublicErrorCode(error, "FILL_REVIEW_REQUIRED")
  );

  const drafted = database.state.packetAnswers.filter((row) => row.sourceType === "GENERATED_WITH_EVIDENCE");
  assert.equal(drafted.length, 3);
  drafted.forEach(approve);
  const result = await fill().acquireFillAttempt({ userId: USER_ID, runId: RUN_ID, expectedStateVersion });
  const filled = new Map(result.eligibleFields.map((entry) => [entry.normalizedFieldKey, entry.proposal]));
  for (const row of drafted) {
    assert.deepEqual(filled.get(row.normalizedFieldKey as string), row.proposal);
  }
  assert.equal(result.eligibleFields.length, 4);
});

test("an extension Fill types the drafts with the saved answers, no per-answer OK, and never one the user rejected", async () => {
  const database = new FakeAnswerPacketDatabase();
  const { packetService } = writtenService(database);
  const published = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(), writtenAnswers: CONSENT
  }));
  const fill = () => createApplicationRunFillAttemptService({
    prismaClient: database.client as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    attemptIdGenerator: () => "550e8400-e29b-41d4-a716-446655440000",
    assertTransition: () => undefined,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED"
  });

  const result = await fill().acquireFillAttempt({
    userId: USER_ID, runId: RUN_ID, expectedStateVersion: published.stateVersion, actorKind: "EXTENSION"
  });

  const drafted = database.state.packetAnswers.filter((row) => row.sourceType === "GENERATED_WITH_EVIDENCE");
  const filled = new Map(result.eligibleFields.map((entry) => [entry.normalizedFieldKey, entry.proposal]));
  for (const row of drafted) assert.deepEqual(filled.get(row.normalizedFieldKey as string), row.proposal);
  assert.ok(filled.has(answerFor(database, "linkedin profile url").normalizedFieldKey as string));
  assert.equal(result.eligibleFields.length, 4);
  // Nothing records a review the user didn't give.
  assert.equal(database.state.packetAnswers.every((row) => row.status === "PENDING" && row.reviewedByUser === false), true);
  const audit = database.state.audits.find((row) => row.action === "application-run-fill-attempt.acquire");
  assert.equal((audit?.metadata as Record<string, unknown>).unreviewedWrittenAnswerCount, 3);

  // A draft the user rejected in this run stays theirs on the next Fill.
  const second = new FakeAnswerPacketDatabase();
  const again = writtenService(second);
  const secondPublish = await again.packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(), writtenAnswers: CONSENT
  }));
  const why = answerFor(second, canonicalizeFormComparisonText(WRITTEN_WHY).toLocaleLowerCase());
  why.status = "REJECTED";
  why.reviewedByUser = true;
  why.reviewedAt = new Date(NOW);
  const secondFill = await createApplicationRunFillAttemptService({
    prismaClient: second.client as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    attemptIdGenerator: () => "550e8400-e29b-41d4-a716-446655440001",
    assertTransition: () => undefined,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED"
  }).acquireFillAttempt({ userId: USER_ID, runId: RUN_ID, expectedStateVersion: secondPublish.stateVersion, actorKind: "EXTENSION" });
  assert.equal(secondFill.eligibleFields.some((entry) => entry.normalizedFieldKey === why.normalizedFieldKey), false);
  assert.equal(secondFill.eligibleFields.length, 3);
});

test("a stale, wrong-host or someone else's publish sends nothing to Gemini", async () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["stale state version", { expectedStateVersion: 3 }],
    ["stale packet version", { expectedAnswerPacketVersion: 5 }],
    ["stale inspection version", { expectedFormInspectionVersion: 2 }],
    ["another host", { observedUrl: "https://jobs.elsewhere.example/apply/123" }],
    ["another user", { userId: "user-2" }]
  ];
  for (const [label, overrides] of cases) {
    const database = new FakeAnswerPacketDatabase();
    const { drafter, packetService } = writtenService(database);
    await assert.rejects(
      packetService.publishFormInspectionAndAnswerPacket(publicationInput({
        inspectionReport: writtenReport(), writtenAnswers: CONSENT, ...overrides
      })),
      (error: unknown) => error instanceof PublicApiError,
      label
    );
    assert.equal(drafter.calls.length, 0, label);
    assert.equal(database.state.packets.length, 0, label);
  }
  // A run in the middle of a Fill sends nothing either.
  const filling = new FakeAnswerPacketDatabase();
  filling.state.run.state = "FILLING";
  const { drafter, packetService } = writtenService(filling);
  await assert.rejects(packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(), writtenAnswers: CONSENT
  })));
  assert.equal(drafter.calls.length, 0);
});

test("the plan's unacknowledged truth flags hold back documents only: an extension Fill still types the drafts (QA-2c)", async () => {
  const database = new FakeAnswerPacketDatabase();
  const { packetService } = writtenService(database);
  const published = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: writtenReport(), writtenAnswers: CONSENT
  }));
  database.state.run.reviewReasons = ["invented_numeric_claims", "exaggerated_evidence_removed"];
  database.state.run.reviewAcknowledgedAt = null;

  const result = await createApplicationRunFillAttemptService({
    prismaClient: database.client as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    attemptIdGenerator: () => "550e8400-e29b-41d4-a716-446655440002",
    assertTransition: () => undefined,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED"
  }).acquireFillAttempt({
    userId: USER_ID, runId: RUN_ID, expectedStateVersion: published.stateVersion, actorKind: "EXTENSION", attachDocuments: true
  });

  const drafted = database.state.packetAnswers.filter((row) => row.sourceType === "GENERATED_WITH_EVIDENCE");
  assert.equal(drafted.length, 3);
  const filled = new Set(result.eligibleFields.map((entry) => entry.normalizedFieldKey));
  for (const row of drafted) assert.ok(filled.has(row.normalizedFieldKey as string));
});

// The owner's live Ashby form (2026-12-03): a required Location typeahead, help "City, State,
// Country". Fill picks the saved location from the form's suggestions, so its proposal is the
// applicant's own saved Location line. Any other typeahead stays the applicant's.
test("a Location typeahead is proposed from the saved Location answer; other typeaheads stay manual", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-city", "CONTACT", "City", "Fontana"),
      vaultRow("v-region", "CONTACT", "State or region", "CA"),
      vaultRow("v-country", "CONTACT", "Country", "United States"),
      vaultRow("v-location", "CONTACT", "Location", "Fontana, CA")
    ]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      field({
        question: "Location",
        helpText: "City, State, Country",
        fieldType: "TEXT",
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, typeahead: true }
      }),
      field({
        question: "School",
        fieldType: "TEXT",
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, typeahead: true }
      })
    ])
  }));
  const location = answerFor(database, "location");
  assert.equal(location.fieldType, "TEXT");
  assert.equal(location.disposition, "PROPOSABLE");
  assert.equal(location.sourceType, "ANSWER_VAULT");
  assert.deepEqual(location.sourceIds, ["v-location"]);
  assert.deepEqual(location.proposal, { kind: "SCALAR", value: "Fontana, CA" });

  const school = answerFor(database, "school");
  assert.equal(school.fieldType, "UNSUPPORTED");
  assert.equal(school.disposition, "UNSUPPORTED");
  assert.equal(school.dispositionReason, "UNSUPPORTED_CONTROL");
  assert.equal(school.proposal, null);
});

// Fix 3 (2026-12-03, the owner's Figma form on Greenhouse): "From where do you intend to work?"
// (help "Please list city and state. (ie: San Francisco, CA)") and similar text questions take the
// saved Location line as "City, ST". An extension Fill types it without a separate OK, like the
// other saved answers.
test("where the applicant will work from is filled from the saved Location line, as City, ST", async () => {
  for (const [saved, country, expected] of [
    ["Fontana, CA", "United States", "Fontana, CA"],
    ["Fontana, California", "United States", "Fontana, CA"],
    ["Toronto,  Ontario", "Canada", "Toronto, ON"],
    ["Washington, District of Columbia", "United States", "Washington, DC"],
    ["London, England", "United Kingdom", "London, England"],
    ["United States", "United States", "United States"],
    // Security review F3: a region is shortened only in its own country.
    ["Tbilisi, Georgia", "Georgia", "Tbilisi, Georgia"],
    ["Harper, Maryland", "Liberia", "Harper, Maryland"],
    ["Toronto, Ontario", "United States", "Toronto, Ontario"],
    ["Fontana, California", null, "Fontana, California"]
  ] as const) {
    // One location question per form: two fields asking the same thing are ambiguous.
    for (const [question, helpText, key] of [
      ["From where do you intend to work? *", "Please list city and state. (ie: San Francisco, CA)", "from where do you intend to work"],
      ["Current location (City, State)", null, "current location (city, state)"]
    ] as const) {
      const database = new FakeAnswerPacketDatabase({
        vault: [
          vaultRow("v-city", "CONTACT", "City", "Fontana"),
          ...(country === null ? [] : [vaultRow("v-country", "CONTACT", "Country", country)]),
          vaultRow("v-location", "CONTACT", "Location", saved)
        ]
      });
      await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
        inspectionReport: report([field({ question, helpText, fieldType: "TEXT", autocomplete: null })])
      }));
      const answer = database.state.packetAnswers.find((row) => String(row.normalizedQuestion).startsWith(key));
      assert.ok(answer, `no packet answer for ${key}`);
      assert.equal(answer.classification, "CONTACT", `${saved}: ${key}`);
      assert.equal(answer.semanticFieldKey, "contact.location", `${saved}: ${key}`);
      assert.equal(answer.disposition, "PROPOSABLE", `${saved}: ${key}`);
      assert.equal(answer.sourceType, "ANSWER_VAULT");
      assert.deepEqual(answer.sourceIds, ["v-location"]);
      assert.deepEqual(answer.proposal, { kind: "SCALAR", value: expected }, `${saved}: ${key}`);
      assert.equal(
        extensionUnreviewedFillKind({
          sourceType: answer.sourceType as string,
          sourceIds: answer.sourceIds as string[],
          classification: answer.classification as string,
          fieldType: answer.fieldType as string,
          proposal: answer.proposal
        }, { resumeVersionId: null, coverLetterVersionId: null }),
        "SAVED_ANSWER"
      );
    }
  }
});

test("changing only the saved Country makes a City, ST answer's packet stale (re-check R4)", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [
      vaultRow("v-country", "CONTACT", "Country", "United States"),
      vaultRow("v-location", "CONTACT", "Location", "Tbilisi, Georgia")
    ]
  });
  const packetService = service(database);
  const inspectionReport = report([field({ question: "Current location (City, State)", fieldType: "TEXT", autocomplete: null })]);
  await packetService.publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport }));
  const answer = () => database.state.packetAnswers.at(-1);
  assert.deepEqual(answer()?.proposal, { kind: "SCALAR", value: "Tbilisi, GA" });

  const country = database.state.vault.find((row) => row.id === "v-country")!;
  country.answer = "Georgia";
  country.updatedAt = new Date("2026-08-24T00:00:00.000Z");
  const changed = await packetService.publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport,
    expectedStateVersion: 5,
    expectedFormInspectionVersion: 1,
    expectedAnswerPacketVersion: 1
  }));
  assert.equal(changed.replayed, false, "not a replay: the Country the answer depends on changed");
  assert.notEqual(database.state.packets[1].inputHash, database.state.packets[0].inputHash);
  assert.deepEqual(answer()?.proposal, { kind: "SCALAR", value: "Tbilisi, Georgia" });
});

test("a relocation question is not answered from the saved Location line", async () => {
  const database = new FakeAnswerPacketDatabase({
    vault: [vaultRow("v-location", "CONTACT", "Location", "Fontana, California")]
  });
  await service(database).publishFormInspectionAndAnswerPacket(publicationInput({
    inspectionReport: report([
      field({ question: "Where are you willing to relocate?", fieldType: "TEXT", autocomplete: null })
    ])
  }));
  const answer = answerFor(database, "where are you willing to relocate?");
  assert.equal(answer.classification, "RELOCATION");
  assert.notDeepEqual(answer.sourceIds, ["v-location"]);
});

// The application details page (2026-12-04, after the owner's Figma Apply): an account made
// before the sign-up gives its location and work-eligibility answers there. What that page saves
// is what Fill reads. The vault below is exactly the rows the page's save plan creates.
test("answers saved on the application details page fill the Greenhouse location, country and work-authorization questions", async () => {
  const LOCATION_CITY = "Location (City)*";
  const FROM_WHERE = "From where do you intend to work? *";
  const SPONSORSHIP = "Will you now or in the future require sponsorship to work in this country?";
  const greenhouseForm = () => sectionedReport([{
    heading: "",
    fields: [
      reactSelect(LOCATION_CITY),
      reactSelect("Country*"),
      field({ question: FROM_WHERE, helpText: "Please list city and state. (ie: San Francisco, CA)", fieldType: "TEXT", autocomplete: null }),
      reactSelect(FOR_WHICH_YOU_APPLIED),
      reactSelect(SPONSORSHIP, "FIXED")
    ]
  }]);
  const key = (question: string) => canonicalizeFormComparisonText(question);
  const fromWhere = (database: FakeAnswerPacketDatabase) =>
    database.state.packetAnswers.find((row) => String(row.normalizedQuestion).startsWith("from where do you intend to work"))!;
  const inUnitedStates = (database: FakeAnswerPacketDatabase) => {
    database.state.run.jobPosting = { ...database.state.run.jobPosting, location: "United States" } as never;
    return database;
  };

  // Before: an account with none of these answers leaves every one of them to the applicant.
  const before = inUnitedStates(new FakeAnswerPacketDatabase({ vault: [] }));
  await service(before).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: greenhouseForm() }));
  for (const answer of [answerFor(before, key(LOCATION_CITY)), answerFor(before, key("Country*")), fromWhere(before)]) {
    assert.equal(answer.disposition, "MANUAL_ONLY");
    assert.equal(answer.dispositionReason, "UNCONFIRMED_APPLICANT_CONTACT");
  }
  for (const question of [FOR_WHICH_YOU_APPLIED, SPONSORSHIP]) {
    assert.equal(answerFor(before, key(question)).disposition, "MANUAL_ONLY");
    assert.equal(answerFor(before, key(question)).dispositionReason, "NO_ELIGIBLE_SOURCE");
  }

  // The applicant saves where they live and their answers for the United States on the page.
  const plan = planApplicationDetailsAnswersSave(applicationDetailsPageInputSchema.parse({
    ...Object.fromEntries(APPLICATION_DETAIL_FIELDS.map((detail) => [detail.key, ""])),
    place: { city: "Plano", region: "Texas", country: "United States" },
    workEligibility: [{ country: "United States", authorized: "Yes", sponsorship: "No" }]
  }), []);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.deactivateIds, []);
  const saved = plan.creates.map((create, index) => ({
    id: `v-page-${index}`,
    userId: USER_ID,
    category: create.category,
    question: create.question,
    answer: create.answer,
    sensitive: create.sensitive,
    isActive: create.isActive,
    updatedAt: new Date("2026-12-04T10:00:00.000Z")
  }));
  const idOf = (question: string) => saved.find((row) => row.question === question)!.id;

  const after = inUnitedStates(new FakeAnswerPacketDatabase({ vault: saved }));
  await service(after).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: greenhouseForm() }));
  const expected: Array<[Record<string, unknown>, string, string]> = [
    // The react-select matches the saved Location line against the form's own suggestions.
    [answerFor(after, key(LOCATION_CITY)), "Plano, Texas", "Location"],
    [answerFor(after, key("Country*")), "United States", "Country"],
    // Typed as "City, ST".
    [fromWhere(after), "Plano, TX", "Location"],
    // "The country for which you applied" is the job's own country: the saved United States answer.
    [answerFor(after, key(FOR_WHICH_YOU_APPLIED)), "Yes", "Are you legally authorized to work in the United States?"],
    [answerFor(after, key(SPONSORSHIP)), "No", "Will you now or in the future require visa sponsorship to work in the United States?"]
  ];
  for (const [answer, value, savedQuestion] of expected) {
    assert.equal(answer.disposition, "PROPOSABLE", String(answer.normalizedQuestion));
    assert.equal(answer.sourceType, "ANSWER_VAULT");
    assert.deepEqual(answer.sourceIds, [idOf(savedQuestion)], String(answer.normalizedQuestion));
    assert.deepEqual(answer.proposal, { kind: "SCALAR", value }, String(answer.normalizedQuestion));
    // An extension Fill types the applicant's own saved answers without a separate OK on each.
    assert.equal(extensionUnreviewedFillKind({
      sourceType: answer.sourceType as string,
      sourceIds: answer.sourceIds as string[],
      classification: answer.classification as string,
      fieldType: answer.fieldType as string,
      proposal: answer.proposal
    }, { resumeVersionId: null, coverLetterVersionId: null }), "SAVED_ANSWER");
  }

  // A job in another country never takes the United States answer.
  const canada = new FakeAnswerPacketDatabase({ vault: saved });
  canada.state.run.jobPosting = { ...canada.state.run.jobPosting, location: "Toronto, ON" } as never;
  await service(canada).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: greenhouseForm() }));
  assert.equal(answerFor(canada, key(FOR_WHICH_YOU_APPLIED)).proposal, null);
  assert.equal(answerFor(canada, key(FOR_WHICH_YOU_APPLIED)).dispositionReason, "NO_ELIGIBLE_SOURCE");
});

// "Save it once" only when nothing is saved (2026-12-04, after the owner's Figma Apply on
// production: work authorization was left with "Save whether you can work here once." although
// the applicant had saved it; the job's country was what Fill couldn't tell). The publish result
// says, for each field Fill left for want of a source, whether the applicant has saved nothing it
// could take, in any country. The extension shows the link only then.
function detailsPageGreenhouseForm() {
  return sectionedReport([{
    heading: "",
    fields: [
      reactSelect("Location (City)*"),
      reactSelect("Country*"),
      field({ question: "From where do you intend to work? *", helpText: "Please list city and state. (ie: San Francisco, CA)", fieldType: "TEXT", autocomplete: null }),
      reactSelect(FOR_WHICH_YOU_APPLIED),
      reactSelect("Will you now or in the future require sponsorship to work in this country?", "FIXED")
    ]
  }]);
}

function detailsPageVault(input: Record<string, unknown>) {
  const plan = planApplicationDetailsAnswersSave(applicationDetailsPageInputSchema.parse({
    ...Object.fromEntries(APPLICATION_DETAIL_FIELDS.map((detail) => [detail.key, ""])),
    ...input
  }), []);
  return plan.creates.map((create, index) => ({
    id: `v-page-${index}`,
    userId: USER_ID,
    category: create.category,
    question: create.question,
    answer: create.answer,
    sensitive: create.sensitive as boolean,
    isActive: create.isActive as boolean,
    updatedAt: new Date("2026-12-04T10:00:00.000Z")
  }));
}

async function publishedOnJob(vault: ReturnType<typeof detailsPageVault>, location: string) {
  const database = new FakeAnswerPacketDatabase({ vault });
  database.state.run.jobPosting = { ...database.state.run.jobPosting, location } as never;
  const result = await service(database).publishFormInspectionAndAnswerPacket(publicationInput({ inspectionReport: detailsPageGreenhouseForm() }));
  const byQuestion = (prefix: string) => result.packet.answers.find((answer) => answer.normalizedQuestion.startsWith(prefix))!;
  return {
    locationCity: byQuestion("location (city)"),
    country: byQuestion("country"),
    fromWhere: byQuestion("from where do you intend to work"),
    authorized: byQuestion("are you authorized to work in the country for which you applied"),
    sponsorship: byQuestion("will you now or in the future require sponsorship")
  };
}

test("a field left for want of a saved answer says whether nothing at all is saved for it", async () => {
  // Nothing saved: every one of them says so.
  const empty = await publishedOnJob([], "United States");
  for (const answer of Object.values(empty)) {
    assert.equal(answer.disposition, "MANUAL_ONLY", answer.normalizedQuestion);
    assert.equal(answer.nothingSaved, true, answer.normalizedQuestion);
  }

  const saved = detailsPageVault({
    place: { city: "Plano", region: "Texas", country: "United States" },
    workEligibility: [{ country: "United States", authorized: "Yes", sponsorship: "No" }]
  });
  // Saved and used: nothing is left, so nothing to say.
  const used = await publishedOnJob(saved, "United States");
  for (const answer of Object.values(used)) {
    assert.equal(answer.disposition, "PROPOSABLE", answer.normalizedQuestion);
    assert.equal(answer.nothingSaved, false, answer.normalizedQuestion);
  }
  // Saved, but Fill can't use them here: the job's country is unclear, or another country's.
  for (const location of ["Remote", "Toronto, CA", "Toronto, ON"]) {
    const unusable = await publishedOnJob(saved, location);
    for (const answer of [unusable.authorized, unusable.sponsorship]) {
      assert.equal(answer.disposition, "MANUAL_ONLY", `${location}: ${answer.normalizedQuestion}`);
      assert.equal(answer.dispositionReason, "NO_ELIGIBLE_SOURCE");
      assert.equal(answer.nothingSaved, false, `${location}: ${answer.normalizedQuestion}`);
    }
  }
  // Only the location saved: the work questions still have nothing saved, in any country.
  const placeOnly = await publishedOnJob(detailsPageVault({ place: { city: "Plano", region: "Texas", country: "United States" } }), "United States");
  assert.equal(placeOnly.fromWhere.nothingSaved, false);
  assert.equal(placeOnly.authorized.nothingSaved, true);
  assert.equal(placeOnly.sponsorship.nothingSaved, true);
  // A masked row is unconfirmed (D034): nothing Fill can use, so the link leads to the page, where
  // saving confirms it.
  const masked = await publishedOnJob(saved.map((row) => ({ ...row, sensitive: true })), "United States");
  assert.equal(masked.authorized.nothingSaved, true);
  assert.equal(masked.fromWhere.nothingSaved, true);
});

// Production, 2026-12-04: Figma's job is listed as "San Francisco, CA • New York, NY • United
// States". Its country is the United States, so the saved United States answers fill.
test("a job listed in several US places takes the saved United States work-authorization answers", async () => {
  const saved = detailsPageVault({ workEligibility: [{ country: "United States", authorized: "Yes", sponsorship: "No" }] });
  for (const location of ["San Francisco, CA • New York, NY • United States", "San Francisco, CA • United States"]) {
    const published = await publishedOnJob(saved, location);
    assert.equal(published.authorized.disposition, "PROPOSABLE", location);
    assert.deepEqual(published.authorized.proposal, { kind: "SCALAR", value: "Yes" }, location);
    assert.deepEqual(published.sponsorship.proposal, { kind: "SCALAR", value: "No" }, location);
  }
});
