import assert from "node:assert/strict";
import { test } from "node:test";

import { ExtensionApiError, type ArmedRun, type PublicPacket } from "@/lib/browser-extension/api-client";
import { keepingAwake, questionsLeftForYou, runExtensionFill, type FillTabPort } from "@/lib/browser-extension/fill-session";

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
    async publishInspection(runId: string, body: { expectedStateVersion: number; observedUrl: string }, applyTicket?: string) {
      log.push(`publish:${runId}:${body.expectedStateVersion}`);
      if (applyTicket) log.push(`ticket:${applyTicket}`);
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
  assert.deepEqual(outcome, { phase: "WAITING", gate: "FILL_POLICY_DENIED", packet: PACKET, runState: "READY" });
  assert.ok(!h.log.some((entry) => entry.startsWith("write")));
});

test("with nothing it may fill, every question is outlined for the user and nothing is typed (QA-5)", async () => {
  const h = harness({ acquire: async () => { throw new ExtensionApiError(409, "FILL_NO_ELIGIBLE_FIELDS", "none"); } });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.deepEqual(outcome, { phase: "WAITING", gate: "FILL_NO_ELIGIBLE_FIELDS", packet: PACKET, runState: "READY" });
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
  assert.deepEqual(outcome, { phase: "WAITING", gate: "FILL_ALREADY_IN_PROGRESS", packet: null, runState: "FILLING" });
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

// QA-2c: the approved résumé is fetched after acquisition and verified before anything is written.
const KEY_RESUME = "c".repeat(64);
const DOCX = Buffer.concat([Buffer.from("PK\u0003\u0004", "latin1"), Buffer.from("synthetic résumé bytes")]);
const RESUME_REFERENCE = { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "clw0000000000000000000009", contentHash: "e".repeat(64) };

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

async function documentHarness(serve: () => Promise<unknown>) {
  const base = harness({
    acquire: async () => ({
      ...ACQUISITION,
      eligibleFields: [
        ...ACQUISITION.eligibleFields,
        { stepKey: `fill:${ATTEMPT}:${KEY_RESUME}`, normalizedFieldKey: KEY_RESUME, fieldFingerprint: "6".repeat(64), fieldType: "FILE_UPLOAD", proposal: RESUME_REFERENCE }
      ]
    })
  });
  const writes: unknown[][] = [];
  const documentRequests: unknown[] = [];
  const api = base.api as unknown as Record<string, unknown>;
  api.writerBindings = async () => ({
    ...BINDINGS,
    bindings: [...BINDINGS.bindings, { normalizedFieldKey: KEY_RESUME, fieldFingerprint: "6".repeat(64), fieldType: "FILE_UPLOAD", sourceOrdinal: { form: 0, section: 0, field: 1 }, choices: [] }]
  });
  api.fillDocument = async (...args: unknown[]) => {
    documentRequests.push(args);
    return serve();
  };
  base.tab.write = async (requested) => {
    writes.push([...requested]);
    return { verified: true, results: requested.map(() => ({ status: "FILLED" })) };
  };
  return { ...base, writes, documentRequests };
}

test("an acquired résumé is fetched with the attempt's id, verified, and written as the exact file (QA-2c)", async () => {
  const sha = await sha256Hex(DOCX);
  const h = await documentHarness(async () => ({
    artifactType: "RESUME",
    documentId: RESUME_REFERENCE.documentId,
    contentHash: RESUME_REFERENCE.contentHash,
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: DOCX.length,
    sha256: sha,
    base64: DOCX.toString("base64")
  }));
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  assert.deepEqual(h.documentRequests, [[RUN.id, ATTEMPT, KEY_RESUME]]);
  assert.equal(h.writes.length, 1);
  assert.deepEqual((h.writes[0][1] as { proposal: unknown }).proposal, {
    kind: "FILE",
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: DOCX.length,
    sha256: sha,
    base64: DOCX.toString("base64")
  });
  assert.equal(h.finalized().outcome, "COMPLETED");
  // The bytes never reach the outcome the side panel and the note read.
  assert.equal(JSON.stringify(outcome).includes(DOCX.toString("base64").slice(0, 16)), false);
});

// 2026-12-04, the Figma run: the last step, the résumé, ended WRITE_FAILED although Greenhouse
// showed its chip. The world now says why and whether the name shows; the panel and the note call
// that field one to check, not a Fill that stopped partway. The attempt is still recorded as it
// ended, with the check on the step.
async function chipHarness(chip: Record<string, unknown>, secondResult: Record<string, unknown> | null = null) {
  const sha = await sha256Hex(DOCX);
  const h = await documentHarness(async () => ({
    artifactType: "RESUME",
    documentId: RESUME_REFERENCE.documentId,
    contentHash: RESUME_REFERENCE.contentHash,
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: DOCX.length,
    sha256: sha,
    base64: DOCX.toString("base64")
  }));
  h.tab.write = async () => ({ verified: true, results: [secondResult ?? { status: "FILLED" }, chip] });
  return h;
}

test("a last-step résumé whose chip shows its name but couldn't be counted is a field to check, with its check on the recorded step", async () => {
  // The name shown beside "Uploading…" at the deadline: nothing outside the upload changed.
  const h = await chipHarness({ status: "FAILED", reason: "WRITE_FAILED", chipCheck: "NEW_TEXT", chipShown: true });
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  if (outcome.phase !== "FILLED") return;
  assert.equal(outcome.stoppedCode, "FILL_WRITE_FAILED", "recorded as it ended");
  assert.equal(outcome.lastFileUnconfirmed, true);
  assert.deepEqual(outcome.fieldNotes, { [KEY_RESUME]: "FIELD_UNVERIFIED" });
  const finalized = h.finalized() as unknown as { outcome: string; errorCode: string; steps: Array<Record<string, unknown>> };
  assert.equal(finalized.outcome, "STOPPED_EARLY");
  assert.equal(finalized.errorCode, "FILL_WRITE_FAILED");
  assert.deepEqual(finalized.steps[1], {
    stepKey: `fill:${ATTEMPT}:${KEY_RESUME}`,
    result: "FAILED",
    errorCode: "FILL_WRITE_FAILED",
    chipCheck: "NEW_TEXT"
  });
  for (const chipCheck of ["BUSY", "NAME_NOT_SHOWN"]) {
    const local = await chipHarness({ status: "FAILED", reason: "WRITE_FAILED", chipCheck, chipShown: true });
    const localOutcome = await runExtensionFill({ api: local.api, tab: local.tab, run: RUN });
    assert.equal(localOutcome.phase === "FILLED" && localOutcome.lastFileUnconfirmed, true, chipCheck);
  }
});

// Security review F1 and its re-check R1: a change that may have reached another answer (an event,
// the form, another widget, the reading, the applicant's hand, a lost form) is still a Fill that
// stopped partway, even with the chip showing; and so is a <head> or page change, because the world
// keeps only the first outside change, which says nothing about what came after it. The résumé's
// own row still says to check it.
test("a résumé whose chip shows its name after any change outside the upload is still a stop", async () => {
  for (const chipCheck of [
    "OUTSIDE_EVENT", "OUTSIDE_CHANGE_FORM", "OUTSIDE_CHANGE_WIDGET", "OUTSIDE_CHANGE_HEAD", "OUTSIDE_CHANGE_PAGE",
    "READING_CHANGED", "APPLICANT", "CANDIDATE_LOST", "WORK_BUDGET"
  ]) {
    const h = await chipHarness({ status: "FAILED", reason: "WRITE_FAILED", chipCheck, chipShown: true });
    const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
    assert.equal(outcome.phase, "FILLED", chipCheck);
    if (outcome.phase !== "FILLED") return;
    assert.equal(outcome.lastFileUnconfirmed, undefined, chipCheck);
    assert.equal(outcome.stoppedCode, "FILL_WRITE_FAILED", chipCheck);
    assert.deepEqual(outcome.fieldNotes, { [KEY_RESUME]: "FIELD_UNVERIFIED" }, chipCheck);
  }
});

test("a résumé chip that never showed the name, or a stop before the last field, is still a Fill that stopped partway", async () => {
  const hidden = await chipHarness({ status: "FAILED", reason: "WRITE_FAILED", chipCheck: "BUSY", chipShown: false });
  const notShown = await runExtensionFill({ api: hidden.api, tab: hidden.tab, run: RUN });
  assert.equal(notShown.phase, "FILLED");
  if (notShown.phase !== "FILLED") return;
  assert.equal(notShown.lastFileUnconfirmed, undefined);
  assert.deepEqual(notShown.fieldNotes, {});

  // An earlier field's stop: the résumé was never tried.
  const early = await chipHarness({ status: "FILLED" });
  early.tab.write = async () => ({ verified: true, results: [{ status: "FAILED", reason: "UNEXPECTED_ACTIVITY" }] });
  const stopped = await runExtensionFill({ api: early.api, tab: early.tab, run: RUN });
  assert.equal(stopped.phase, "FILLED");
  if (stopped.phase !== "FILLED") return;
  assert.equal(stopped.stoppedCode, "FILL_UNEXPECTED_MUTATION");
  assert.equal(stopped.lastFileUnconfirmed, undefined);
});

test("a document that fails verification, or a stale or denied attempt, stops the Fill before anything is written", async () => {
  const sha = await sha256Hex(DOCX);
  const good = {
    artifactType: "RESUME",
    documentId: RESUME_REFERENCE.documentId,
    contentHash: RESUME_REFERENCE.contentHash,
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: DOCX.length,
    sha256: sha,
    base64: DOCX.toString("base64")
  };
  for (const [label, serve, code] of [
    ["wrong hash", async () => ({ ...good, sha256: "0".repeat(64) }), "FILL_TARGET_TRUST_LOST"],
    ["wrong size", async () => ({ ...good, byteLength: DOCX.length + 1 }), "FILL_TARGET_TRUST_LOST"],
    ["other document", async () => ({ ...good, documentId: "clw0000000000000000000010" }), "FILL_TARGET_TRUST_LOST"],
    ["stale", async () => { throw new ExtensionApiError(409, "FILL_STALE", "stale"); }, "FILL_STALE"],
    ["policy", async () => { throw new ExtensionApiError(403, "FILL_POLICY_DENIED", "off"); }, "FILL_POLICY_DENIED"]
  ] as const) {
    const h = await documentHarness(serve);
    const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
    assert.equal(outcome.phase, "FILLED", label);
    assert.equal(h.writes.length, 0, label);
    assert.equal(h.finalized().outcome, "STOPPED_EARLY", label);
    assert.equal(h.finalized().errorCode, code, label);
    assert.deepEqual(h.finalized().steps.map((step) => step.result), ["NOT_ATTEMPTED", "NOT_ATTEMPTED"], label);
  }
});

test("a document the server can't send right now is left for the user, and every other answer is still typed (review F4)", async () => {
  for (const [label, serve] of [
    ["unavailable", async () => { throw new ExtensionApiError(409, "FILL_DOCUMENT_UNAVAILABLE", "no"); }],
    ["rate limited", async () => { throw new ExtensionApiError(429, null, "slow down"); }],
    ["server error", async () => { throw new ExtensionApiError(500, "FILL_INTERNAL", "oops"); }],
    ["offline", async () => { throw new TypeError("Failed to fetch"); }]
  ] as const) {
    const h = await documentHarness(serve);
    const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
    assert.equal(outcome.phase, "FILLED", label);
    assert.equal(h.writes.length, 1, label);
    assert.deepEqual(h.writes[0].map((write) => (write as { normalizedFieldKey: string }).normalizedFieldKey), [KEY_NAME], label);
    assert.equal(h.finalized().outcome, "COMPLETED", label);
    assert.deepEqual(h.finalized().steps.map((step) => step.result), ["FILLED", "MANUAL"], label);
  }
});

test("once the file has gone to the page, an unconfirmed write is never reported as nothing written (review F1)", async () => {
  const sha = await sha256Hex(DOCX);
  const good = async () => ({
    artifactType: "RESUME",
    documentId: RESUME_REFERENCE.documentId,
    contentHash: RESUME_REFERENCE.contentHash,
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: DOCX.length,
    sha256: sha,
    base64: DOCX.toString("base64")
  });
  for (const [label, write] of [
    ["the tab went away", async () => { throw new Error("Could not establish connection. Receiving end does not exist."); }],
    ["the content script failed", async () => ({ kind: "ERROR", code: "CONTENT_SCRIPT_FAILED" })]
  ] as const) {
    const h = await documentHarness(good);
    h.tab.write = write as never;
    const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
    // Not finalized: the attempt is recovered once its lease runs out, which records the
    // résumé step as failed and keeps the "sent" record. This page is never filled again.
    assert.equal(h.finalized(), null, label);
    assert.deepEqual(outcome, { phase: "FAILED", code: "FILL_WRITE_UNCONFIRMED", packet: PACKET, runState: "FILLING" }, label);
  }
});

test("a text-only Fill whose write can't be confirmed still finalizes as before", async () => {
  const h = harness();
  h.tab.write = async () => { throw new Error("gone"); };
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  assert.equal(h.finalized().outcome, "STOPPED_EARLY");
});

test("the form read carries the Apply press's ticket, so the server may draft the written answers (QA-3)", async () => {
  const h = harness();
  await runExtensionFill({ api: h.api, tab: h.tab, run: { ...RUN, applyTicket: "1767225600.pressed" } });
  assert.deepEqual(h.log.slice(0, 3), ["read", `publish:${RUN.id}:4`, "ticket:1767225600.pressed"]);
});

// The location typeahead: when no single suggestion matched the saved location, the world says
// so, and the panel tells the user in plain words.
test("a location the form's suggestions didn't match is noted for the panel", async () => {
  const h = harness();
  h.tab.write = async (writes) => {
    h.log.push(`write:${writes.length}`);
    return { verified: true, results: [{ status: "MANUAL", reason: "NO_MATCHING_OPTION" }] };
  };
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  if (outcome.phase !== "FILLED") return;
  assert.deepEqual(outcome.fieldResults, { [KEY_NAME]: "MANUAL" });
  assert.deepEqual(outcome.fieldNotes, { [KEY_NAME]: "NO_MATCHING_OPTION" });
  assert.equal(h.finalized().outcome, "COMPLETED");
  assert.deepEqual(h.finalized().steps.map((step) => step.result), ["MANUAL"]);
});

test("a field whose own widget changed Fill's answer is noted, and the Fill completes (Fix 1)", async () => {
  const h = harness();
  h.tab.write = async (writes) => {
    h.log.push(`write:${writes.length}`);
    return { verified: true, results: [{ status: "FAILED", reason: "FIELD_UNVERIFIED" }] };
  };
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  if (outcome.phase !== "FILLED") return;
  assert.deepEqual(outcome.fieldResults, { [KEY_NAME]: "FAILED" });
  assert.deepEqual(outcome.fieldNotes, { [KEY_NAME]: "FIELD_UNVERIFIED" });
  assert.equal(outcome.stoppedCode, null);
  assert.equal(h.finalized().outcome, "COMPLETED");
  const steps = h.finalized().steps as unknown as Array<{ result: string; errorCode: string | null }>;
  assert.deepEqual(steps.map((step) => [step.result, step.errorCode]), [["FAILED", "FILL_WRITE_FAILED"]]);
});

test("a filled field carries no note", async () => {
  const h = harness();
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
  if (outcome.phase !== "FILLED") return;
  assert.deepEqual(outcome.fieldNotes, {});
});

// The final call only records what was typed. If it fails, the form is still filled: it is retried a
// little, and then reported as filled, to be checked, never refilled.
function failingFinalize(h: ReturnType<typeof harness>, failures: unknown[], status: () => Promise<unknown> = async () => ({ state: "FILLING" })) {
  const waits: number[] = [];
  const finalize = (h.api as unknown as { finalizeFill(runId: string, body: unknown): Promise<unknown> }).finalizeFill;
  const api = {
    ...(h.api as Record<string, unknown>),
    async finalizeFill(runId: string, body: unknown) {
      const result = await finalize(runId, body);
      if (failures.length) throw failures.shift();
      return result;
    },
    async fillStatus() {
      h.log.push("status");
      return status();
    }
  } as never;
  return { api, waits, wait: async (ms: number) => { waits.push(ms); } };
}
const offline = () => new ExtensionApiError(0, "UNREACHABLE", "offline");

test("a final call that fails once is tried again, and the Fill reads as usual", async () => {
  for (const failure of [offline(), new ExtensionApiError(500, "FILL_INTERNAL", "oops"), new ExtensionApiError(429, null, "slow down")]) {
    const h = harness();
    const { api, waits, wait } = failingFinalize(h, [failure]);
    const outcome = await runExtensionFill({ api, tab: h.tab, run: RUN, wait });
    assert.equal(outcome.phase, "FILLED");
    assert.equal(outcome.phase === "FILLED" && outcome.unrecorded, undefined);
    assert.equal(h.log.filter((entry) => entry === "finalize").length, 2);
    assert.equal(h.log.filter((entry) => entry.startsWith("write")).length, 1, "never refilled");
    assert.equal(waits.length, 1);
  }
});

test("a final call that keeps failing leaves a filled form to check, with its outlines, and never refills it", async () => {
  const h = harness();
  const { api, waits, wait } = failingFinalize(h, [offline(), offline(), offline(), offline(), offline()]);
  const outcome = await runExtensionFill({ api, tab: h.tab, run: RUN, wait });
  assert.equal(outcome.phase, "FILLED");
  if (outcome.phase !== "FILLED") return;
  assert.equal(outcome.unrecorded, true);
  assert.deepEqual(outcome.fieldResults, { [KEY_NAME]: "FILLED" });
  assert.deepEqual(h.highlighted(), ["Why this team?"]);
  assert.equal(h.log.filter((entry) => entry === "finalize").length, 3);
  assert.equal(waits.length, 2);
  assert.equal(h.log.filter((entry) => entry.startsWith("write")).length, 1);
});

test("an answer lost on its way back is not a failure: the server already has the result", async () => {
  const h = harness();
  const { api, wait } = failingFinalize(
    h, [offline(), new ExtensionApiError(409, "FILL_STALE", "stale")], async () => ({ state: "READY_FOR_USER_SUBMISSION" })
  );
  const outcome = await runExtensionFill({ api, tab: h.tab, run: RUN, wait });
  assert.equal(outcome.phase === "FILLED" && outcome.unrecorded, undefined);
  assert.equal(h.log.filter((entry) => entry === "finalize").length, 2, "a refusal is not retried");
});

test("a tab that can't be outlined after the Fill is still a filled form", async () => {
  const h = harness();
  h.tab.highlight = async () => { throw new Error("Receiving end does not exist."); };
  const outcome = await runExtensionFill({ api: h.api, tab: h.tab, run: RUN });
  assert.equal(outcome.phase, "FILLED");
});

// Chrome stops a service worker that has been idle for 30 seconds, and drafting written answers can
// take minutes: an extension API call every 20 seconds keeps it going, only while a Fill runs.
test("the worker is kept awake while a Fill runs, and let go when it ends or fails", async (context) => {
  context.mock.timers.enable({ apis: ["setInterval"] });
  let pings = 0;
  let finish!: (value: string) => void;
  const running = keepingAwake(() => { pings += 1; }, () => new Promise<string>((resolve) => { finish = resolve; }));
  context.mock.timers.tick(180_000);
  assert.equal(pings, 9);
  finish("done");
  assert.equal(await running, "done");
  context.mock.timers.tick(60_000);
  assert.equal(pings, 9);

  await assert.rejects(keepingAwake(() => { pings += 1; }, async () => { throw new Error("failed"); }));
  context.mock.timers.tick(60_000);
  assert.equal(pings, 9);
});
