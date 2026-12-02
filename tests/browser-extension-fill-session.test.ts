import assert from "node:assert/strict";
import { test } from "node:test";

import { ExtensionApiError, type ArmedRun, type PublicPacket } from "@/lib/browser-extension/api-client";
import { questionsLeftForYou, runExtensionFill, type FillTabPort } from "@/lib/browser-extension/fill-session";

const RUN: ArmedRun = {
  id: "clz8w7m9a0002qwer1234tyui",
  state: "READY",
  stateVersion: 4,
  applyUrl: "https://jobs.lever.co/synthetic-co/11111111-2222-3333-4444-555555555555/apply",
  applyHost: "jobs.lever.co",
  formInspectionVersion: 0,
  answerPacketVersion: 0,
  jobTitle: "Synthetic Role",
  company: "Synthetic Co"
};
const ATTEMPT = "6f1c1a52-0000-4000-8000-0000000000aa";
const KEY_NAME = "a".repeat(64);
const KEY_WHY = "b".repeat(64);
const FORM = "f".repeat(64);

function answer(key: string, question: string) {
  return {
    id: `answer-${key.slice(0, 4)}`,
    normalizedFieldKey: key,
    question,
    fieldType: "TEXT",
    classification: null,
    disposition: "PROPOSED",
    dispositionReason: null,
    choices: [],
    proposal: null,
    required: true,
    requiresReview: false,
    sensitive: false,
    valueRedacted: false,
    status: "APPROVED",
    reviewedByUser: true,
    reviewedAt: null
  };
}

const PACKET: PublicPacket = {
  inspectionVersion: 1,
  answerPacketVersion: 1,
  packetHash: "0".repeat(64),
  reviewedAt: null,
  summary: {},
  answers: [answer(KEY_NAME, "Full name"), answer(KEY_WHY, "Why this team?")]
};

const BINDINGS = {
  formFingerprint: FORM,
  bindings: [{ normalizedFieldKey: KEY_NAME, fieldFingerprint: "d".repeat(64), fieldType: "TEXT", sourceOrdinal: { form: 0, section: 0, field: 0 }, choices: [] }]
};

const ACQUISITION = {
  attemptId: ATTEMPT,
  runStateVersion: 6,
  leaseExpiresAt: "2026-12-01T12:10:00.000Z",
  formInspectionVersion: 1,
  answerPacketVersion: 1,
  packetHash: "0".repeat(64),
  formFingerprint: FORM,
  eligibleFields: [{ stepKey: `fill:${ATTEMPT}:${KEY_NAME}`, normalizedFieldKey: KEY_NAME, fieldFingerprint: "d".repeat(64), fieldType: "TEXT", proposal: { kind: "SCALAR", value: "Sam Synthetic" } }]
};

function harness(overrides: { url?: string; acquire?: () => Promise<unknown>; verified?: boolean; seal?: string } = {}) {
  const log: string[] = [];
  let finalized: unknown = null;
  let highlighted: readonly string[] = [];
  const tab: FillTabPort = {
    async read() {
      log.push("read");
      return { kind: "OK", report: { schemaVersion: 1, forms: [] }, url: overrides.url ?? RUN.applyUrl };
    },
    async seal() {
      log.push("seal");
      return overrides.seal ?? "SEALED";
    },
    async write(writes) {
      log.push(`write:${writes.length}`);
      return { verified: overrides.verified ?? true, results: [{ status: "FILLED" }] };
    },
    async highlight(questions) {
      highlighted = questions;
      log.push("highlight");
    },
    async dispose() {
      log.push("dispose");
    }
  };
  const api = {
    async publishInspection(runId: string, body: { expectedStateVersion: number; observedUrl: string }) {
      log.push(`publish:${runId}:${body.expectedStateVersion}`);
      return { run: { id: runId, state: "READY", stateVersion: 5 }, current: PACKET };
    },
    async writerBindings() {
      log.push("bindings");
      return BINDINGS;
    },
    async acquireFill(_runId: string, expectedStateVersion: number) {
      log.push(`acquire:${expectedStateVersion}`);
      return overrides.acquire ? overrides.acquire() : ACQUISITION;
    },
    async finalizeFill(_runId: string, body: unknown) {
      log.push("finalize");
      finalized = body;
      return {};
    }
  };
  return { log, tab, api: api as never, finalized: () => finalized as { outcome: string; errorCode: string | null; steps: Array<{ result: string }> }, highlighted: () => highlighted };
}

test("reads, publishes, binds, seals, acquires, writes, finalizes, highlights, in that order", async () => {
  const h = harness();
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  assert.deepEqual(h.log, ["read", `publish:${RUN.id}:4`, "bindings", "seal", "acquire:5", "write:1", "finalize", "highlight", "dispose"]);
  assert.equal(h.finalized().outcome, "COMPLETED");
  assert.deepEqual(h.highlighted(), ["Why this team?"]);
});

test("does not publish anything when the page is not the run's exact form", async () => {
  const h = harness({ url: `${RUN.applyUrl}?redirected=1` });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "WRONG_PAGE");
  assert.deepEqual(h.log, ["read", "dispose"]);
});

test("a companion-era gate stops before any write and is named for the panel", async () => {
  const h = harness({ acquire: async () => { throw new ExtensionApiError(403, "FILL_POLICY_DENIED", "off"); } });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.deepEqual(outcome, { phase: "WAITING", gate: "FILL_POLICY_DENIED", packet: PACKET });
  assert.ok(!h.log.some((entry) => entry.startsWith("write")));
});

test("with nothing it may fill, every question is outlined for the user and nothing is typed (QA-5)", async () => {
  const h = harness({ acquire: async () => { throw new ExtensionApiError(409, "FILL_NO_ELIGIBLE_FIELDS", "none"); } });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.deepEqual(outcome, { phase: "WAITING", gate: "FILL_NO_ELIGIBLE_FIELDS", packet: PACKET });
  assert.deepEqual(h.highlighted(), ["Full name", "Why this team?"]);
  assert.ok(!h.log.some((entry) => entry.startsWith("write") || entry === "finalize"));
});

const STRANDED_ATTEMPT = "6f1c1a52-0000-4000-8000-0000000000bb";

function withFillStatus(h: ReturnType<typeof harness>, status: Record<string, unknown>) {
  return {
    ...(h.api as Record<string, unknown>),
    async fillStatus(runId: string) {
      h.log.push(`status:${runId}`);
      return status;
    },
    async recoverFill(_runId: string, body: { fillAttemptId: string; expectedStateVersion: number }) {
      h.log.push(`recover:${body.fillAttemptId}:${body.expectedStateVersion}`);
      return { state: "READY_FOR_USER_SUBMISSION", stateVersion: body.expectedStateVersion + 1 };
    }
  } as never;
}

test("a Fill left running by a closed tab is recovered once its lease ran out, then the form is filled (QA-5)", async () => {
  const h = harness();
  const api = withFillStatus(h, { state: "FILLING", stateVersion: 9, fillAttemptId: STRANDED_ATTEMPT, leaseLive: false, expiredRecoveryRequired: true });
  const outcome = await runExtensionFill({ api, tab: h.tab, run: { ...RUN, state: "FILLING" } });
  assert.equal(outcome.phase, "FILLED");
  assert.deepEqual(h.log.slice(0, 4), ["read", `status:${RUN.id}`, `recover:${STRANDED_ATTEMPT}:9`, `publish:${RUN.id}:10`]);
});

test("a Fill still running in another tab is left alone, and nothing is typed here", async () => {
  const h = harness();
  const api = withFillStatus(h, { state: "FILLING", stateVersion: 9, fillAttemptId: STRANDED_ATTEMPT, leaseLive: true, expiredRecoveryRequired: false });
  const outcome = await runExtensionFill({ api, tab: h.tab, run: { ...RUN, state: "FILLING" } });
  assert.deepEqual(outcome, { phase: "WAITING", gate: "FILL_ALREADY_IN_PROGRESS", packet: null });
  assert.ok(!h.log.some((entry) => entry.startsWith("recover") || entry.startsWith("publish") || entry.startsWith("write")));
});

test("stops without writing when the form changed after reading", async () => {
  const h = harness({ verified: false });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  assert.equal(h.finalized().outcome, "STOPPED_EARLY");
  assert.equal(h.finalized().errorCode, "FILL_TARGET_TRUST_LOST");
  assert.ok(h.finalized().steps.every((step) => step.result === "NOT_ATTEMPTED"));
});

test("an acquisition that does not match the bindings is finalized as stopped, never written", async () => {
  const h = harness({ acquire: async () => ({ ...ACQUISITION, formFingerprint: "0".repeat(64) }) });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  assert.ok(!h.log.some((entry) => entry.startsWith("write")));
  assert.equal(h.finalized().errorCode, "FILL_INTERNAL");
});

test("a seal the world refuses stops before acquiring", async () => {
  const h = harness({ seal: "INVALID" });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FAILED");
  assert.ok(!h.log.includes("acquire:5"));
});

test("questions left for you are every row not filled or kept", () => {
  assert.deepEqual(questionsLeftForYou(PACKET, { [KEY_NAME]: "PRESERVED_EXISTING", [KEY_WHY]: "MANUAL" }), ["Why this team?"]);
});
