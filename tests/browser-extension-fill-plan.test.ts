import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { reconcileFillFinalization } from "@/lib/application-runs/fill-attempt-domain";
import { FillDocumentDeliveryError } from "@/lib/application-runs/fill-document-delivery";
import {
  FillPlanError,
  finalizeBodyFromResults,
  planFillWrites,
  resolveDocumentWrites,
  stoppedBeforeWriting,
  webCryptoSha256Hex,
  type ExtensionWriterBindingSet
} from "@/lib/browser-extension/fill-plan";

const ATTEMPT = "6f1c1a52-0000-4000-8000-0000000000aa";
const FORM = "f".repeat(64);
const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const KEY_C = "c".repeat(64);
const CHOICE_YES = "1".repeat(64);
const CHOICE_NO = "2".repeat(64);

const bindings: ExtensionWriterBindingSet = {
  formFingerprint: FORM,
  bindings: [
    { normalizedFieldKey: KEY_A, fieldFingerprint: "d".repeat(64), fieldType: "TEXT", sourceOrdinal: { form: 0, section: 0, field: 0 }, choices: [] },
    { normalizedFieldKey: KEY_B, fieldFingerprint: "e".repeat(64), fieldType: "EMAIL", sourceOrdinal: { form: 0, section: 0, field: 1 }, choices: [] },
    {
      normalizedFieldKey: KEY_C,
      fieldFingerprint: "9".repeat(64),
      fieldType: "SELECT_ONE",
      sourceOrdinal: { form: 0, section: 0, field: 2 },
      choices: [
        { choiceKey: CHOICE_YES, sourceOrdinal: { form: 0, section: 0, field: 2, choice: 0 } },
        { choiceKey: CHOICE_NO, sourceOrdinal: { form: 0, section: 0, field: 2, choice: 1 } }
      ]
    }
  ]
};

function acquisition(overrides: Record<string, unknown> = {}) {
  return {
    attemptId: ATTEMPT,
    runStateVersion: 9,
    leaseExpiresAt: "2026-12-01T12:10:00.000Z",
    formInspectionVersion: 2,
    answerPacketVersion: 2,
    packetHash: "0".repeat(64),
    formFingerprint: FORM,
    eligibleFields: [
      { stepKey: `fill:${ATTEMPT}:${KEY_A}`, normalizedFieldKey: KEY_A, fieldFingerprint: "d".repeat(64), fieldType: "TEXT", proposal: { kind: "SCALAR", value: "Sam Synthetic" } },
      { stepKey: `fill:${ATTEMPT}:${KEY_B}`, normalizedFieldKey: KEY_B, fieldFingerprint: "e".repeat(64), fieldType: "EMAIL", proposal: { kind: "SCALAR", value: "sam@example.com" } },
      { stepKey: `fill:${ATTEMPT}:${KEY_C}`, normalizedFieldKey: KEY_C, fieldFingerprint: "9".repeat(64), fieldType: "SELECT_ONE", proposal: { kind: "OPTIONS", optionKeys: [CHOICE_YES] } }
    ],
    ...overrides
  };
}

test("plans one write per eligible field, bound to the server's own bindings", () => {
  const plan = planFillWrites(acquisition(), bindings);
  assert.deepEqual(plan.writes.map((write) => write.normalizedFieldKey), [KEY_A, KEY_B, KEY_C]);
  assert.deepEqual(plan.writes[2].proposal, { kind: "OPTIONS", optionKeys: [CHOICE_YES] });
  assert.deepEqual(Object.keys(plan.writes[0]).sort(), ["fieldFingerprint", "fieldType", "normalizedFieldKey", "proposal"]);
});

test("refuses an acquisition for a different form, field or choice", () => {
  const cases: Array<Record<string, unknown>> = [
    { formFingerprint: "0".repeat(64) },
    { attemptId: "not-a-uuid" },
    { eligibleFields: [] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], fieldFingerprint: "0".repeat(64) }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], fieldType: "TEXTAREA" }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], normalizedFieldKey: "3".repeat(64), stepKey: `fill:${ATTEMPT}:${"3".repeat(64)}` }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], stepKey: `fill:${ATTEMPT}:${KEY_B}` }] },
    { eligibleFields: [acquisition().eligibleFields[0], acquisition().eligibleFields[0]] },
    { eligibleFields: [{ ...acquisition().eligibleFields[2], proposal: { kind: "OPTIONS", optionKeys: ["4".repeat(64)] } }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[2], proposal: { kind: "OPTIONS", optionKeys: [CHOICE_YES, CHOICE_NO] } }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], proposal: { kind: "SCALAR", value: "" } }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], proposal: { kind: "SCALAR", value: "x".repeat(2049) } }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], proposal: { kind: "BOOLEAN", value: true } }] },
    { eligibleFields: [{ ...acquisition().eligibleFields[0], fieldType: "FILE_UPLOAD" }] }
  ];
  for (const overrides of cases) {
    assert.throws(() => planFillWrites(acquisition(overrides), bindings), FillPlanError, JSON.stringify(overrides).slice(0, 120));
  }
});

test("maps world results to finalize steps the way the companion does", () => {
  const body = finalizeBodyFromResults(acquisition(), [
    { status: "FILLED" },
    { status: "PRESERVED_EXISTING" },
    { status: "MANUAL", reason: "UNWRITABLE" }
  ]);
  assert.deepEqual(body, {
    action: "FINALIZE",
    fillAttemptId: ATTEMPT,
    expectedStateVersion: 9,
    outcome: "COMPLETED",
    errorCode: null,
    steps: [
      { stepKey: `fill:${ATTEMPT}:${KEY_A}`, result: "FILLED", errorCode: null },
      { stepKey: `fill:${ATTEMPT}:${KEY_B}`, result: "PRESERVED_EXISTING", errorCode: null },
      { stepKey: `fill:${ATTEMPT}:${KEY_C}`, result: "MANUAL", errorCode: null }
    ]
  });
});

test("the first failure stops the Fill: later fields are NOT_ATTEMPTED", () => {
  const reasons: Array<[string, string]> = [
    ["CANDIDATE_INVALID", "FILL_TARGET_TRUST_LOST"],
    ["TARGET_INVALID", "FILL_TARGET_TRUST_LOST"],
    ["UNEXPECTED_ACTIVITY", "FILL_UNEXPECTED_MUTATION"],
    ["WRITE_FAILED", "FILL_WRITE_FAILED"],
    ["SOMETHING_ELSE", "FILL_INTERNAL"]
  ];
  for (const [reason, code] of reasons) {
    const body = finalizeBodyFromResults(acquisition(), [{ status: "FILLED" }, { status: "FAILED", reason }]);
    assert.equal(body.outcome, "STOPPED_EARLY");
    assert.equal(body.errorCode, code);
    assert.deepEqual(body.steps.map((step) => [step.result, step.errorCode]), [
      ["FILLED", null],
      ["FAILED", code],
      ["NOT_ATTEMPTED", null]
    ]);
  }
  const truncated = finalizeBodyFromResults(acquisition(), [{ status: "FILLED" }]);
  assert.equal(truncated.outcome, "STOPPED_EARLY");
  assert.equal(truncated.errorCode, "FILL_INTERNAL");
});

test("a field-only failure (FIELD_UNVERIFIED) fails that field and the Fill goes on (Fix 1)", () => {
  const completed = finalizeBodyFromResults(acquisition(), [
    { status: "FILLED" },
    { status: "FAILED", reason: "FIELD_UNVERIFIED" },
    { status: "FILLED" }
  ]);
  assert.equal(completed.outcome, "COMPLETED");
  assert.equal(completed.errorCode, null);
  assert.deepEqual(completed.steps.map((step) => [step.result, step.errorCode]), [
    ["FILLED", null],
    ["FAILED", "FILL_WRITE_FAILED"],
    ["FILLED", null]
  ]);
  // A later stop still stops, and keeps the field-only failure before it.
  const stopped = finalizeBodyFromResults(acquisition(), [
    { status: "FAILED", reason: "FIELD_UNVERIFIED" },
    { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" }
  ]);
  assert.equal(stopped.outcome, "STOPPED_EARLY");
  assert.equal(stopped.errorCode, "FILL_UNEXPECTED_MUTATION");
  assert.deepEqual(stopped.steps.map((step) => [step.result, step.errorCode]), [
    ["FAILED", "FILL_WRITE_FAILED"],
    ["FAILED", "FILL_UNEXPECTED_MUTATION"],
    ["NOT_ATTEMPTED", null]
  ]);
  // The content script goes on after a field-only failure, so fewer answers is a fault.
  const truncated = finalizeBodyFromResults(acquisition(), [{ status: "FILLED" }, { status: "FAILED", reason: "FIELD_UNVERIFIED" }]);
  assert.equal(truncated.outcome, "STOPPED_EARLY");
  assert.equal(truncated.errorCode, "FILL_INTERNAL");
  // The server's own rules accept both.
  for (const body of [completed, stopped]) {
    assert.doesNotThrow(() => reconcileFillFinalization({
      fillAttemptId: body.fillAttemptId,
      persistedSteps: body.steps.map((step) => ({ fillAttemptId: body.fillAttemptId, stepKey: step.stepKey })),
      assertion: { fillAttemptId: body.fillAttemptId, outcome: body.outcome, errorCode: body.errorCode, steps: body.steps }
    }));
  }
});

// 2026-12-04, the Figma run: the file chip rule's failure now says why (a closed code), and that
// code reaches the server on the step, which keeps it in the step's sent-document record.
test("a file chip the world couldn't count stops the Fill as before, and the step carries why", () => {
  const body = finalizeBodyFromResults(acquisition(), [
    { status: "FILLED" },
    { status: "FILLED" },
    { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_WIDGET", chipShown: true }
  ]);
  assert.equal(body.outcome, "STOPPED_EARLY");
  assert.equal(body.errorCode, "FILL_WRITE_FAILED");
  assert.deepEqual(body.steps[2], {
    stepKey: `fill:${ATTEMPT}:${KEY_C}`,
    result: "FAILED",
    errorCode: "FILL_WRITE_FAILED",
    chipCheck: "OUTSIDE_CHANGE_WIDGET"
  });
  assert.equal("chipCheck" in body.steps[0], false, "only the chip's own step says why");
  // The server's own rules accept it.
  assert.doesNotThrow(() => reconcileFillFinalization({
    fillAttemptId: body.fillAttemptId,
    persistedSteps: body.steps.map((step) => ({ fillAttemptId: body.fillAttemptId, stepKey: step.stepKey })),
    assertion: { fillAttemptId: body.fillAttemptId, outcome: body.outcome, errorCode: body.errorCode, steps: body.steps }
  }));
  // A malformed chip answer (an unknown code, page text, a missing or extra key) carries nothing.
  for (const answer of [
    { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "Mathew-Resume.docx", chipShown: true },
    { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "BUSY" },
    { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "BUSY", chipShown: "yes" },
    { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "BUSY", chipShown: true, note: "x" },
    { status: "FAILED", reason: "CANDIDATE_INVALID", chipCheck: "BUSY", chipShown: true }
  ]) {
    const stopped = finalizeBodyFromResults(acquisition(), [{ status: "FILLED" }, { status: "FILLED" }, answer]);
    assert.equal("chipCheck" in stopped.steps[2], false, JSON.stringify(answer));
    assert.equal(stopped.outcome, "STOPPED_EARLY");
  }
});

test("a form that changed before writing stops with nothing attempted", () => {
  const body = stoppedBeforeWriting(acquisition(), "FILL_TARGET_TRUST_LOST");
  assert.equal(body.outcome, "STOPPED_EARLY");
  assert.equal(body.errorCode, "FILL_TARGET_TRUST_LOST");
  assert.ok(body.steps.every((step) => step.result === "NOT_ATTEMPTED" && step.errorCode === null));
  assert.equal(body.steps.length, 3);
});

test("the extension's proposal rules accept and refuse exactly what the companion's do", async () => {
  const { parseFillWriterProposal } = await import("@/lib/application-runs/fill-writer-proposal");
  const { FILL_ELIGIBLE_FIELD_TYPES } = await import("@/lib/application-runs/fill-attempt-domain");
  const { parseFillProposal, EXTENSION_WRITABLE_FIELD_TYPES } = await import("@/lib/browser-extension/fill-plan");
  assert.deepEqual([...EXTENSION_WRITABLE_FIELD_TYPES], [...FILL_ELIGIBLE_FIELD_TYPES]);

  const keys = ["1", "2", "3"].map((digit) => digit.repeat(64));
  const binding = { choices: keys.map((choiceKey, choice) => ({ choiceKey, sourceOrdinal: { form: 0, section: 0, field: 0, choice } })) };
  const proposals: unknown[] = [
    { kind: "SCALAR", value: "Sam" },
    { kind: "SCALAR", value: "" },
    { kind: "SCALAR", value: "x".repeat(2048) },
    { kind: "SCALAR", value: "x".repeat(2049) },
    { kind: "SCALAR", value: "é".repeat(2048) },
    { kind: "SCALAR", value: "   " },
    { kind: "SCALAR", value: "Sam", extra: true },
    { kind: "OPTIONS", optionKeys: [keys[0]] },
    { kind: "OPTIONS", optionKeys: [keys[0], keys[1]] },
    { kind: "OPTIONS", optionKeys: [keys[1], keys[0]] },
    { kind: "OPTIONS", optionKeys: [keys[0], keys[0]] },
    { kind: "OPTIONS", optionKeys: [] },
    { kind: "OPTIONS", optionKeys: ["not-a-key"] },
    { kind: "BOOLEAN", value: true },
    { kind: "BOOLEAN", value: false },
    { kind: "BOOLEAN", value: true, extra: 1 },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "clw0000000000000000000009", contentHash: "c".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "COVER_LETTER", documentId: "clw0000000000000000000009", contentHash: "c".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "resume_1-A", contentHash: "c".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "../other", contentHash: "c".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "x".repeat(129), contentHash: "c".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "clw0000000000000000000009", contentHash: "C".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "PORTFOLIO", documentId: "clw0000000000000000000009", contentHash: "c".repeat(64) },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "clw0000000000000000000009", contentHash: "c".repeat(64), extra: 1 },
    null,
    "SCALAR"
  ];
  for (const fieldType of FILL_ELIGIBLE_FIELD_TYPES) {
    for (const proposal of proposals) {
      let companion: unknown = null;
      let extension: unknown = null;
      try {
        companion = parseFillWriterProposal(proposal, fieldType);
      } catch {
        companion = "REFUSED";
      }
      try {
        extension = parseFillProposal(proposal, fieldType, binding);
      } catch {
        extension = "REFUSED";
      }
      const label = `${fieldType} ${JSON.stringify(proposal)?.slice(0, 60)}`;
      assert.equal(extension === "REFUSED", companion === "REFUSED", label);
      if (companion !== "REFUSED") assert.deepEqual(extension, companion, label);
    }
  }
});

test("radio groups and checkboxes plan like the companion: bound options only, never an untick", () => {
  const radioKey = "4".repeat(64);
  const boxKey = "5".repeat(64);
  const checkables: ExtensionWriterBindingSet = {
    formFingerprint: FORM,
    bindings: [
      {
        normalizedFieldKey: radioKey,
        fieldFingerprint: "6".repeat(64),
        fieldType: "RADIO_GROUP",
        sourceOrdinal: { form: 0, section: 0, field: 0 },
        choices: [
          { choiceKey: CHOICE_YES, sourceOrdinal: { form: 0, section: 0, field: 0, choice: 0 } },
          { choiceKey: CHOICE_NO, sourceOrdinal: { form: 0, section: 0, field: 0, choice: 1 } }
        ]
      },
      { normalizedFieldKey: boxKey, fieldFingerprint: "7".repeat(64), fieldType: "CHECKBOX_BOOLEAN", sourceOrdinal: { form: 0, section: 0, field: 1 }, choices: [] }
    ]
  };
  const fields = [
    { stepKey: `fill:${ATTEMPT}:${radioKey}`, normalizedFieldKey: radioKey, fieldFingerprint: "6".repeat(64), fieldType: "RADIO_GROUP", proposal: { kind: "OPTIONS", optionKeys: [CHOICE_NO] } },
    { stepKey: `fill:${ATTEMPT}:${boxKey}`, normalizedFieldKey: boxKey, fieldFingerprint: "7".repeat(64), fieldType: "CHECKBOX_BOOLEAN", proposal: { kind: "BOOLEAN", value: true } }
  ];
  const plan = planFillWrites(acquisition({ eligibleFields: fields }), checkables);
  assert.deepEqual(plan.writes.map((write) => write.proposal), [{ kind: "OPTIONS", optionKeys: [CHOICE_NO] }, { kind: "BOOLEAN", value: true }]);
  assert.throws(() => planFillWrites(acquisition({ eligibleFields: [{ ...fields[1], proposal: { kind: "BOOLEAN", value: false } }] }), checkables), FillPlanError);
  assert.throws(() => planFillWrites(acquisition({ eligibleFields: [{ ...fields[0], proposal: { kind: "OPTIONS", optionKeys: ["8".repeat(64)] } }] }), checkables), FillPlanError);
});

// QA-2c: the approved résumé, fetched after acquisition and verified with Web Crypto.
const KEY_FILE = "5".repeat(64);
const RESUME_REFERENCE = {
  kind: "DOCUMENT_REFERENCE",
  artifactType: "RESUME",
  documentId: "clw0000000000000000000009",
  contentHash: "c".repeat(64)
} as const;
const DOCX = Buffer.concat([Buffer.from("PK\u0003\u0004", "latin1"), Buffer.from("synthetic résumé bytes")]);
const DOCX_SHA = createHash("sha256").update(DOCX).digest("hex");
const fileBindings: ExtensionWriterBindingSet = {
  formFingerprint: FORM,
  bindings: [
    ...bindings.bindings,
    { normalizedFieldKey: KEY_FILE, fieldFingerprint: "6".repeat(64), fieldType: "FILE_UPLOAD", sourceOrdinal: { form: 0, section: 0, field: 3 }, choices: [] }
  ]
};
const fileField = { stepKey: `fill:${ATTEMPT}:${KEY_FILE}`, normalizedFieldKey: KEY_FILE, fieldFingerprint: "6".repeat(64), fieldType: "FILE_UPLOAD", proposal: RESUME_REFERENCE };

function delivery(overrides: Record<string, unknown> = {}) {
  return {
    artifactType: "RESUME",
    documentId: RESUME_REFERENCE.documentId,
    contentHash: RESUME_REFERENCE.contentHash,
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: DOCX.length,
    sha256: DOCX_SHA,
    base64: DOCX.toString("base64"),
    ...overrides
  };
}

test("Web Crypto's SHA-256 agrees with Node's", async () => {
  assert.equal(await webCryptoSha256Hex(new Uint8Array(DOCX)), DOCX_SHA);
  assert.equal(await webCryptoSha256Hex(new Uint8Array()), createHash("sha256").update("").digest("hex"));
});

test("a résumé field is planned as its approved reference, and becomes the FILE write once verified", async () => {
  const plan = planFillWrites(acquisition({ eligibleFields: [acquisition().eligibleFields[0], fileField] }), fileBindings);
  assert.deepEqual(plan.writes[1].proposal, RESUME_REFERENCE);

  const fetched: string[] = [];
  const { writes, leftForUser } = await resolveDocumentWrites(plan.writes, async (normalizedFieldKey) => {
    fetched.push(normalizedFieldKey);
    return delivery();
  });
  assert.equal(leftForUser.size, 0);
  assert.deepEqual(fetched, [KEY_FILE]);
  assert.deepEqual(writes[0], plan.writes[0]);
  assert.deepEqual(writes[1], {
    normalizedFieldKey: KEY_FILE,
    fieldFingerprint: "6".repeat(64),
    fieldType: "FILE_UPLOAD",
    proposal: {
      kind: "FILE",
      fileName: "Ada-Example-Resume.docx",
      mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      byteLength: DOCX.length,
      sha256: DOCX_SHA,
      base64: DOCX.toString("base64")
    }
  });
});

test("a wrong hash, a wrong size or another document is refused before any write", async () => {
  const plan = planFillWrites(acquisition({ eligibleFields: [fileField] }), fileBindings);
  const longer = Buffer.concat([DOCX, Buffer.from([0, 0, 0])]);
  for (const bad of [
    delivery({ sha256: "0".repeat(64) }),
    delivery({ byteLength: longer.length, base64: longer.toString("base64") }),
    delivery({ documentId: "clw0000000000000000000010" }),
    delivery({ fileName: "resume.docx" })
  ]) {
    await assert.rejects(resolveDocumentWrites(plan.writes, async () => bad), FillDocumentDeliveryError);
  }
});

test("the service worker checks the applicant-named file against the one strict pattern before any write", async () => {
  const plan = planFillWrites(acquisition({ eligibleFields: [fileField] }), fileBindings);
  for (const fileName of ["Resume.docx", "Zoe-Odegard-Lee-Resume.docx"]) {
    const { writes } = await resolveDocumentWrites(plan.writes, async () => delivery({ fileName }));
    assert.equal((writes[0].proposal as { fileName: string }).fileName, fileName);
  }
  for (const fileName of [
    "../Ada-Resume.docx",
    "Ada.Example-Resume.docx",
    "Ada/Example-Resume.docx",
    "Ada Example-Resume.docx",
    "Ada\u0000-Resume.docx",
    "Ada-Example-Cover-Letter.docx",
    "apply-pilot-resume.docx",
    `${"A".repeat(81)}-Resume.docx`
  ]) {
    await assert.rejects(
      resolveDocumentWrites(plan.writes, async () => delivery({ fileName })),
      (error: unknown) => error instanceof FillDocumentDeliveryError && error.reason === "file name",
      JSON.stringify(fileName)
    );
  }
});

test("a document reference is never planned for anything but a bound file field", () => {
  assert.throws(
    () => planFillWrites(acquisition({ eligibleFields: [{ ...acquisition().eligibleFields[0], proposal: RESUME_REFERENCE }] }), bindings),
    FillPlanError
  );
  assert.throws(
    () => planFillWrites(acquisition({ eligibleFields: [{ ...fileField, proposal: { kind: "SCALAR", value: "resume.docx" } }] }), fileBindings),
    FillPlanError
  );
});

test("a document the caller leaves for the user drops only that field, and it ends MANUAL", async () => {
  const plan = planFillWrites(acquisition({ eligibleFields: [acquisition().eligibleFields[0], fileField] }), fileBindings);
  const { writes, leftForUser } = await resolveDocumentWrites(
    plan.writes,
    async () => { throw new Error("unavailable"); },
    () => true
  );
  assert.deepEqual(writes.map((write) => write.normalizedFieldKey), [KEY_A]);
  assert.deepEqual([...leftForUser], [KEY_FILE]);
  const body = finalizeBodyFromResults(plan.acquisition, [{ status: "FILLED" }], leftForUser);
  assert.equal(body.outcome, "COMPLETED");
  assert.deepEqual(body.steps.map((step) => step.result), ["FILLED", "MANUAL"]);
  // A refusal the caller doesn't leave for the user still throws.
  await assert.rejects(resolveDocumentWrites(plan.writes, async () => { throw new Error("stale"); }, () => false));
});
