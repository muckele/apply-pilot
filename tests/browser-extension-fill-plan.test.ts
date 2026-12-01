import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FillPlanError,
  finalizeBodyFromResults,
  planFillWrites,
  stoppedBeforeWriting,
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
    { eligibleFields: [{ ...acquisition().eligibleFields[0], proposal: { kind: "SCALAR", value: "x".repeat(8193) } }] },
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

test("a form that changed before writing stops with nothing attempted", () => {
  const body = stoppedBeforeWriting(acquisition(), "FILL_TARGET_TRUST_LOST");
  assert.equal(body.outcome, "STOPPED_EARLY");
  assert.equal(body.errorCode, "FILL_TARGET_TRUST_LOST");
  assert.ok(body.steps.every((step) => step.result === "NOT_ATTEMPTED" && step.errorCode === null));
  assert.equal(body.steps.length, 3);
});
