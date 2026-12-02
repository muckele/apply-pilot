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
