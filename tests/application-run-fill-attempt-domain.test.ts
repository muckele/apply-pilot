import assert from "node:assert/strict";
import { test } from "node:test";

import {
  deriveTerminalFillAttemptOutcome,
  FILL_ATTEMPT_OUTCOMES,
  FILL_ELIGIBLE_FIELD_TYPES,
  FILL_ERROR_CODES,
  FILL_LEASE_MS,
  FILL_STEP_RESULTS,
  FillAttemptDomainError,
  mapFillStepResultToPersistence,
  projectVerifiedFillCandidates,
  reconcileFillFinalization,
  STOPPED_EARLY_FILL_ERRORS
} from "@/lib/application-runs/fill-attempt-domain";
import {
  parseFillWriteRequestProposal,
  parseFillWriterProposal
} from "@/lib/application-runs/fill-writer-proposal";

const ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";
const OTHER_ATTEMPT_ID = "c56a4180-65aa-42ec-a945-5fd21dec0538";

function fieldKey(index: number): string {
  return index.toString(16).padStart(64, "0");
}

function stepKey(index: number, attemptId = ATTEMPT_ID): string {
  return `fill:${attemptId}:${fieldKey(index)}`;
}

const PERSISTED_IDENTITIES = [1, 2, 3, 4].map((index) => ({
  fillAttemptId: ATTEMPT_ID,
  stepKey: stepKey(index)
}));

function assertDomainRejects(operation: () => unknown): void {
  assert.throws(
    operation,
    (error) => error instanceof FillAttemptDomainError && error.code === "FILL_INTERNAL"
  );
}

// 2026-12-04: a file step the world's chip rule couldn't count carries why (a closed code), only
// on a FAILED / FILL_WRITE_FAILED step. It is a diagnostic: it never changes an outcome.
test("a finalize step's chip check is accepted only on a FAILED / FILL_WRITE_FAILED step, and is carried to persistence", () => {
  const steps = [
    { stepKey: stepKey(1), result: "FILLED", errorCode: null },
    { stepKey: stepKey(2), result: "FILLED", errorCode: null },
    { stepKey: stepKey(3), result: "FILLED", errorCode: null },
    { stepKey: stepKey(4), result: "FAILED", errorCode: "FILL_WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_WIDGET" }
  ];
  const assertion = { fillAttemptId: ATTEMPT_ID, outcome: "STOPPED_EARLY", errorCode: "FILL_WRITE_FAILED", steps };
  const reconciled = reconcileFillFinalization({ fillAttemptId: ATTEMPT_ID, persistedSteps: PERSISTED_IDENTITIES, assertion });
  assert.equal(reconciled.outcome, "STOPPED_EARLY");
  assert.equal(reconciled.steps[3].chipCheck, "OUTSIDE_CHANGE_WIDGET");
  assert.equal("chipCheck" in reconciled.steps[0], false);
  assert.deepEqual(
    [reconciled.steps[3].status, reconciled.steps[3].redactedValueSummary, reconciled.steps[3].errorCategory],
    ["FAILED", "FAILED", "FILL_WRITE_FAILED"]
  );
  for (const wrong of [
    { ...steps[3], chipCheck: "Ada-Example-Resume.docx" },
    { ...steps[3], chipCheck: null },
    { ...steps[3], errorCode: "FILL_UNEXPECTED_MUTATION" },
    { ...steps[3], chipShown: true }
  ]) {
    const errorCode = wrong.errorCode === "FILL_UNEXPECTED_MUTATION" ? "FILL_UNEXPECTED_MUTATION" : "FILL_WRITE_FAILED";
    assertDomainRejects(() => reconcileFillFinalization({
      fillAttemptId: ATTEMPT_ID,
      persistedSteps: PERSISTED_IDENTITIES,
      assertion: { ...assertion, errorCode, steps: [...steps.slice(0, 3), wrong] }
    }));
  }
  assertDomainRejects(() => reconcileFillFinalization({
    fillAttemptId: ATTEMPT_ID,
    persistedSteps: PERSISTED_IDENTITIES,
    assertion: { ...assertion, steps: [{ ...steps[0], chipCheck: "BUSY" }, ...steps.slice(1)] }
  }));
});

test("Fill constants expose only the frozen lease, field, result, outcome, and error sets", () => {
  assert.equal(FILL_LEASE_MS, 600_000);
  assert.deepEqual(FILL_ELIGIBLE_FIELD_TYPES, [
    "TEXT",
    "EMAIL",
    "TEL",
    "URL",
    "TEXTAREA",
    "SELECT_ONE",
    "RADIO_GROUP",
    "CHECKBOX_BOOLEAN",
    "CHECKBOX_GROUP",
    "FILE_UPLOAD"
  ]);
  assert.deepEqual(FILL_STEP_RESULTS, [
    "FILLED",
    "PRESERVED_EXISTING",
    "MANUAL",
    "FAILED",
    "NOT_ATTEMPTED"
  ]);
  assert.deepEqual(FILL_ATTEMPT_OUTCOMES, ["COMPLETED", "STOPPED_EARLY", "RECOVERED_AFTER_LOSS"]);
  assert.deepEqual(FILL_ERROR_CODES, [
    "FILL_POLICY_DENIED",
    "FILL_REVIEW_REQUIRED",
    "FILL_ALREADY_IN_PROGRESS",
    "FILL_NO_ELIGIBLE_FIELDS",
    "FILL_STALE",
    "FILL_TARGET_TRUST_LOST",
    "FILL_UNEXPECTED_MUTATION",
    "FILL_WRITE_FAILED",
    "FILL_INTERNAL"
  ]);
  assert.deepEqual(STOPPED_EARLY_FILL_ERRORS, [
    "FILL_POLICY_DENIED",
    "FILL_STALE",
    "FILL_TARGET_TRUST_LOST",
    "FILL_UNEXPECTED_MUTATION",
    "FILL_WRITE_FAILED",
    "FILL_INTERNAL"
  ]);
});

test("verified candidate projection keeps canonical order, puts attachments last and excludes unwritable fields", () => {
  const candidates = [
    {
      normalizedFieldKey: fieldKey(4),
      fieldFingerprint: "a".repeat(64),
      fieldType: "URL" as const,
      proposal: { kind: "SCALAR" as const, value: "https://example.test" }
    },
    {
      normalizedFieldKey: fieldKey(1),
      fieldFingerprint: "b".repeat(64),
      fieldType: "NUMBER" as const,
      proposal: { kind: "SCALAR" as const, value: "7" }
    },
    {
      normalizedFieldKey: fieldKey(3),
      fieldFingerprint: "c".repeat(64),
      fieldType: "TEXT" as const,
      proposal: null
    },
    {
      normalizedFieldKey: fieldKey(2),
      fieldFingerprint: "d".repeat(64),
      fieldType: "TEXT" as const,
      proposal: { kind: "SCALAR" as const, value: "Canonical candidate" }
    },
    {
      normalizedFieldKey: fieldKey(6),
      fieldFingerprint: "e".repeat(64),
      fieldType: "FILE_UPLOAD" as const,
      proposal: {
        kind: "DOCUMENT_REFERENCE" as const,
        artifactType: "RESUME" as const,
        documentId: "resume-1",
        contentHash: "f".repeat(64)
      }
    },
    {
      normalizedFieldKey: fieldKey(5),
      fieldFingerprint: "f".repeat(64),
      fieldType: "RADIO_GROUP" as const,
      proposal: { kind: "OPTIONS" as const, optionKeys: ["1".repeat(64)] }
    },
    {
      normalizedFieldKey: fieldKey(7),
      fieldFingerprint: "7".repeat(64),
      fieldType: "CHECKBOX_BOOLEAN" as const,
      proposal: { kind: "BOOLEAN" as const, value: true }
    },
    {
      // Unticked is a checkbox's empty state: an approved "no" is never a write.
      normalizedFieldKey: fieldKey(8),
      fieldFingerprint: "8".repeat(64),
      fieldType: "CHECKBOX_BOOLEAN" as const,
      proposal: { kind: "BOOLEAN" as const, value: false }
    },
    {
      normalizedFieldKey: fieldKey(9),
      fieldFingerprint: "9".repeat(64),
      fieldType: "CHECKBOX_GROUP" as const,
      proposal: { kind: "OPTIONS" as const, optionKeys: ["2".repeat(64), "3".repeat(64)] }
    }
  ];

  // Attachments go after every other answer, so they never cost the user the other answers.
  assert.deepEqual(projectVerifiedFillCandidates(candidates), [
    candidates[0],
    candidates[3],
    candidates[5],
    candidates[6],
    candidates[8],
    candidates[4]
  ]);
});

test("phone numbers go after the other answers: their widgets react most to Fill (Fix 1)", () => {
  const scalar = (value: string) => ({ kind: "SCALAR" as const, value });
  const candidates = [
    { normalizedFieldKey: fieldKey(1), fieldFingerprint: "a".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Sam") },
    { normalizedFieldKey: fieldKey(2), fieldFingerprint: "b".repeat(64), fieldType: "TEL" as const, proposal: scalar("+1 909 555 0100") },
    { normalizedFieldKey: fieldKey(4), fieldFingerprint: "d".repeat(64), fieldType: "TEXTAREA" as const, proposal: scalar("Why I want to join") },
    { normalizedFieldKey: fieldKey(5), fieldFingerprint: "e".repeat(64), fieldType: "TEL" as const, proposal: scalar("909 555 0101") }
  ];
  assert.deepEqual(
    projectVerifiedFillCandidates(candidates).map((candidate) => candidate.normalizedFieldKey),
    [fieldKey(1), fieldKey(4), fieldKey(2), fieldKey(5)]
  );
});

// Owner, 2026-12-04 ("Yes, build both"), after Greenhouse's résumé widget swapped its input for a
// chip and stopped the Fill before the phone: files go last, after the text, the written answers,
// the phones, the react-select dropdowns and the location typeahead, so a file widget's reaction
// can never cost another field.
test("attachments go last: after the phones, the react-select dropdowns and the location typeahead", () => {
  const scalar = (value: string) => ({ kind: "SCALAR" as const, value });
  const document = (documentId: string, artifactType: "RESUME" | "COVER_LETTER") => ({
    kind: "DOCUMENT_REFERENCE" as const,
    artifactType,
    documentId,
    contentHash: "f".repeat(64)
  });
  const candidates = [
    { normalizedFieldKey: fieldKey(1), fieldFingerprint: "a".repeat(64), fieldType: "FILE_UPLOAD" as const, proposal: document("resume-1", "RESUME") },
    { normalizedFieldKey: fieldKey(2), fieldFingerprint: "b".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Sam") },
    { normalizedFieldKey: fieldKey(3), fieldFingerprint: "c".repeat(64), fieldType: "TEL" as const, proposal: scalar("+1 909 555 0100") },
    { normalizedFieldKey: fieldKey(4), fieldFingerprint: "d".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Fontana, CA") },
    { normalizedFieldKey: fieldKey(5), fieldFingerprint: "e".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Yes") },
    { normalizedFieldKey: fieldKey(6), fieldFingerprint: "f".repeat(64), fieldType: "FILE_UPLOAD" as const, proposal: document("letter-1", "COVER_LETTER") },
    { normalizedFieldKey: fieldKey(7), fieldFingerprint: "7".repeat(64), fieldType: "TEXTAREA" as const, proposal: scalar("Why I want to join") }
  ];
  const widgets = new Map([[fieldKey(4), "TYPEAHEAD"], [fieldKey(5), "CUSTOM_SELECT"]] as const);
  assert.deepEqual(
    projectVerifiedFillCandidates(candidates, (candidate) => widgets.get(candidate.normalizedFieldKey) ?? null)
      .map((candidate) => candidate.normalizedFieldKey),
    [fieldKey(2), fieldKey(7), fieldKey(3), fieldKey(5), fieldKey(4), fieldKey(1), fieldKey(6)]
  );
});

// Greenhouse's react-select dropdowns wait for their own list, and the phone's Country is set by
// the phone widget: they go after the phone numbers, and the location typeahead goes last.
test("react-select dropdowns go after the phone numbers, and the location typeahead after them", () => {
  const scalar = (value: string) => ({ kind: "SCALAR" as const, value });
  const candidates = [
    { normalizedFieldKey: fieldKey(1), fieldFingerprint: "a".repeat(64), fieldType: "TEXT" as const, proposal: scalar("United States") },
    { normalizedFieldKey: fieldKey(2), fieldFingerprint: "b".repeat(64), fieldType: "TEL" as const, proposal: scalar("+1 909 555 0100") },
    { normalizedFieldKey: fieldKey(3), fieldFingerprint: "c".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Fontana, CA") },
    { normalizedFieldKey: fieldKey(4), fieldFingerprint: "d".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Sam") },
    { normalizedFieldKey: fieldKey(5), fieldFingerprint: "e".repeat(64), fieldType: "TEXT" as const, proposal: scalar("Yes") }
  ];
  const widgets = new Map([[fieldKey(1), "CUSTOM_SELECT"], [fieldKey(3), "TYPEAHEAD"], [fieldKey(5), "CUSTOM_SELECT"]] as const);
  assert.deepEqual(
    projectVerifiedFillCandidates(candidates, (candidate) => widgets.get(candidate.normalizedFieldKey) ?? null)
      .map((candidate) => candidate.normalizedFieldKey),
    [fieldKey(4), fieldKey(2), fieldKey(1), fieldKey(5), fieldKey(3)]
  );
});

test("a field-only failure (FIELD_UNVERIFIED) is one FAILED step that Fill went past (Fix 1)", () => {
  const checkIt = { result: "FAILED", errorCode: "FILL_WRITE_FAILED" } as const;
  // Completed: the phone's own widget changed it, and everything else was written.
  const completed = {
    fillAttemptId: ATTEMPT_ID,
    outcome: "COMPLETED",
    errorCode: null,
    steps: [
      { stepKey: stepKey(1), result: "FILLED", errorCode: null },
      { stepKey: stepKey(2), ...checkIt },
      { stepKey: stepKey(3), ...checkIt },
      { stepKey: stepKey(4), result: "MANUAL", errorCode: null }
    ]
  } as const;
  assert.deepEqual(
    reconcileFillFinalization({ fillAttemptId: ATTEMPT_ID, persistedSteps: PERSISTED_IDENTITIES, assertion: completed }).steps
      .map((step) => [step.status, step.redactedValueSummary, step.errorCategory]),
    [
      ["SUCCEEDED", "FILLED", null],
      ["FAILED", "FAILED", "FILL_WRITE_FAILED"],
      ["FAILED", "FAILED", "FILL_WRITE_FAILED"],
      ["SKIPPED", "MANUAL", null]
    ]
  );
  // Stopped later, in a field or before one, or by stale evidence: the field-only failure stays.
  for (const [errorCode, steps] of [
    ["FILL_UNEXPECTED_MUTATION", [
      { stepKey: stepKey(1), ...checkIt },
      { stepKey: stepKey(2), result: "FILLED", errorCode: null },
      { stepKey: stepKey(3), result: "FAILED", errorCode: "FILL_UNEXPECTED_MUTATION" },
      { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
    ]],
    ["FILL_TARGET_TRUST_LOST", [
      { stepKey: stepKey(1), result: "FILLED", errorCode: null },
      { stepKey: stepKey(2), ...checkIt },
      { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
      { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
    ]],
    ["FILL_WRITE_FAILED", [
      { stepKey: stepKey(1), ...checkIt },
      { stepKey: stepKey(2), result: "FILLED", errorCode: null },
      { stepKey: stepKey(3), result: "FILLED", errorCode: null },
      { stepKey: stepKey(4), ...checkIt }
    ]],
    ["FILL_STALE", [
      { stepKey: stepKey(1), ...checkIt },
      { stepKey: stepKey(2), result: "NOT_ATTEMPTED", errorCode: null },
      { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
      { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
    ]]
  ] as const) {
    const assertion = { fillAttemptId: ATTEMPT_ID, outcome: "STOPPED_EARLY", errorCode, steps };
    assert.equal(
      reconcileFillFinalization({ fillAttemptId: ATTEMPT_ID, persistedSteps: PERSISTED_IDENTITIES, assertion }).outcome,
      "STOPPED_EARLY",
      errorCode
    );
    assert.deepEqual(deriveTerminalFillAttemptOutcome({
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: errorCode,
      canonicalStepKeys: steps.map((step) => step.stepKey),
      steps: steps.map((step) => ({
        stepKey: step.stepKey,
        ...mapFillStepResultToPersistence({ result: step.result, errorCode: step.errorCode })
      }))
    }), { outcome: "STOPPED_EARLY", errorCode }, errorCode);
  }
  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "READY_FOR_USER_SUBMISSION",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: null,
    canonicalStepKeys: completed.steps.map((step) => step.stepKey),
    steps: completed.steps.map((step) => ({
      stepKey: step.stepKey,
      ...mapFillStepResultToPersistence({ result: step.result, errorCode: step.errorCode })
    }))
  }), { outcome: "COMPLETED", errorCode: null });

  // Any other failure still ends the attempt: never in a completed one, never before the stop.
  for (const assertion of [
    { ...completed, steps: completed.steps.map((step, index) => index === 1 ? { ...step, errorCode: "FILL_UNEXPECTED_MUTATION" } : step) },
    { ...completed, steps: completed.steps.map((step, index) => index === 1 ? { ...step, errorCode: "FILL_TARGET_TRUST_LOST" } : step) },
    { ...completed, steps: completed.steps.map((step, index) => index === 3 ? { ...step, result: "NOT_ATTEMPTED" } : step) },
    {
      fillAttemptId: ATTEMPT_ID,
      outcome: "STOPPED_EARLY",
      errorCode: "FILL_INTERNAL",
      steps: [
        { stepKey: stepKey(1), result: "FAILED", errorCode: "FILL_UNEXPECTED_MUTATION" },
        { stepKey: stepKey(2), result: "FAILED", errorCode: "FILL_INTERNAL" },
        { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
        { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
      ]
    },
    {
      fillAttemptId: ATTEMPT_ID,
      outcome: "STOPPED_EARLY",
      errorCode: "FILL_STALE",
      steps: [
        { stepKey: stepKey(1), ...checkIt },
        { stepKey: stepKey(2), result: "FAILED", errorCode: "FILL_STALE" },
        { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
        { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
      ]
    },
    {
      // A stopped attempt must show where it stopped.
      fillAttemptId: ATTEMPT_ID,
      outcome: "STOPPED_EARLY",
      errorCode: "FILL_INTERNAL",
      steps: [
        { stepKey: stepKey(1), ...checkIt },
        { stepKey: stepKey(2), result: "FILLED", errorCode: null },
        { stepKey: stepKey(3), result: "FILLED", errorCode: null },
        { stepKey: stepKey(4), result: "FILLED", errorCode: null }
      ]
    }
  ]) {
    assertDomainRejects(() => reconcileFillFinalization({
      fillAttemptId: ATTEMPT_ID,
      persistedSteps: PERSISTED_IDENTITIES,
      assertion
    }));
  }
});

test("only a document reference fills a file upload, and a document reference fills nothing else", () => {
  const reference = {
    kind: "DOCUMENT_REFERENCE" as const,
    artifactType: "RESUME" as const,
    documentId: "resume-1",
    contentHash: "f".repeat(64)
  };
  assert.deepEqual(projectVerifiedFillCandidates([
    { normalizedFieldKey: fieldKey(1), fieldFingerprint: "a".repeat(64), fieldType: "FILE_UPLOAD", proposal: { kind: "SCALAR", value: "resume.docx" } },
    { normalizedFieldKey: fieldKey(2), fieldFingerprint: "b".repeat(64), fieldType: "TEXT", proposal: reference },
    { normalizedFieldKey: fieldKey(3), fieldFingerprint: "c".repeat(64), fieldType: "FILE_UPLOAD", proposal: null }
  ]), []);
});

test("fill writer proposals are frozen to the exact shape each writable type accepts", () => {
  const key = "1".repeat(64);
  assert.deepEqual(parseFillWriterProposal({ kind: "SCALAR", value: "Ada" }, "TEXT"), { kind: "SCALAR", value: "Ada" });
  assert.deepEqual(parseFillWriterProposal({ kind: "OPTIONS", optionKeys: [key] }, "SELECT_ONE"), {
    kind: "OPTIONS",
    optionKeys: [key]
  });
  assert.deepEqual(parseFillWriterProposal({ kind: "OPTIONS", optionKeys: [key] }, "RADIO_GROUP"), {
    kind: "OPTIONS",
    optionKeys: [key]
  });
  assert.deepEqual(
    parseFillWriterProposal({ kind: "OPTIONS", optionKeys: ["3".repeat(64), "2".repeat(64)] }, "CHECKBOX_GROUP"),
    { kind: "OPTIONS", optionKeys: ["2".repeat(64), "3".repeat(64)] }
  );
  assert.deepEqual(parseFillWriterProposal({ kind: "BOOLEAN", value: true }, "CHECKBOX_BOOLEAN"), {
    kind: "BOOLEAN",
    value: true
  });
  const document = {
    kind: "DOCUMENT_REFERENCE",
    artifactType: "COVER_LETTER",
    documentId: "clw0000000000000000000009",
    contentHash: "c".repeat(64)
  };
  assert.deepEqual(parseFillWriterProposal(document, "FILE_UPLOAD"), document);
  assert.equal(Object.isFrozen(parseFillWriterProposal(document, "FILE_UPLOAD")), true);
  const frozen = parseFillWriterProposal({ kind: "OPTIONS", optionKeys: [key] }, "RADIO_GROUP");
  assert.equal(Object.isFrozen(frozen), true);

  for (const [proposal, fieldType] of [
    [{ kind: "OPTIONS", optionKeys: [key, "2".repeat(64)] }, "RADIO_GROUP"],
    [{ kind: "SCALAR", value: "yes" }, "RADIO_GROUP"],
    [{ kind: "BOOLEAN", value: false }, "CHECKBOX_BOOLEAN"],
    [{ kind: "BOOLEAN", value: true }, "CHECKBOX_GROUP"],
    [{ kind: "OPTIONS", optionKeys: [key] }, "CHECKBOX_BOOLEAN"],
    [{ kind: "OPTIONS", optionKeys: [key] }, "TEXT"],
    [{ kind: "SCALAR", value: "Ada", extra: true }, "TEXT"],
    [{ kind: "OPTIONS", optionKeys: [key] }, "FILE_UPLOAD"],
    [{ kind: "SCALAR", value: "resume.docx" }, "FILE_UPLOAD"],
    [{ ...document, extra: true }, "FILE_UPLOAD"],
    [document, "TEXT"],
    [{ kind: "FILE", fileName: "Ada-Example-Resume.docx" }, "FILE_UPLOAD"]
  ] as const) {
    assertDomainRejects(() => parseFillWriterProposal(proposal, fieldType));
  }
});

test("the companion's write request for a file upload is the verified FILE proposal, shape-checked", () => {
  const file = {
    kind: "FILE",
    fileName: "Ada-Example-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: 3,
    sha256: "a".repeat(64),
    base64: "UEsD"
  };
  assert.deepEqual(parseFillWriteRequestProposal(file, "FILE_UPLOAD"), file);
  assert.equal(Object.isFrozen(parseFillWriteRequestProposal(file, "FILE_UPLOAD")), true);
  assert.deepEqual(parseFillWriteRequestProposal({ kind: "SCALAR", value: "Ada" }, "TEXT"), { kind: "SCALAR", value: "Ada" });
  for (const proposal of [
    { ...file, fileName: "resume.docx" },
    { ...file, mediaType: "application/pdf" },
    { ...file, byteLength: 4 },
    { ...file, byteLength: 0, base64: "" },
    { ...file, sha256: "A".repeat(64) },
    { ...file, base64: "UE*D" },
    { ...file, extra: 1 },
    { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "clw0000000000000000000009", contentHash: "c".repeat(64) }
  ]) {
    assertDomainRejects(() => parseFillWriteRequestProposal(proposal, "FILE_UPLOAD"));
  }
  assertDomainRejects(() => parseFillWriteRequestProposal(file, "TEXT"));
});

test("safe step mapping produces only closed ApplicationRunStep persistence fields", () => {
  assert.deepEqual(mapFillStepResultToPersistence({ result: "FILLED", errorCode: null }), {
    status: "SUCCEEDED",
    redactedValueSummary: "FILLED",
    errorCategory: null
  });
  assert.deepEqual(mapFillStepResultToPersistence({ result: "PRESERVED_EXISTING", errorCode: null }), {
    status: "SKIPPED",
    redactedValueSummary: "PRESERVED_EXISTING",
    errorCategory: null
  });
  assert.deepEqual(mapFillStepResultToPersistence({ result: "MANUAL", errorCode: null }), {
    status: "SKIPPED",
    redactedValueSummary: "MANUAL",
    errorCategory: null
  });
  assert.deepEqual(mapFillStepResultToPersistence({ result: "FAILED", errorCode: "FILL_WRITE_FAILED" }), {
    status: "FAILED",
    redactedValueSummary: "FAILED",
    errorCategory: "FILL_WRITE_FAILED"
  });
  assert.deepEqual(mapFillStepResultToPersistence({ result: "NOT_ATTEMPTED", errorCode: null }), {
    status: "SKIPPED",
    redactedValueSummary: "NOT_ATTEMPTED",
    errorCategory: null
  });

  for (const invalid of [
    { result: "FILLED", errorCode: "FILL_INTERNAL" },
    { result: "PRESERVED_EXISTING", errorCode: "FILL_INTERNAL" },
    { result: "MANUAL", errorCode: "FILL_INTERNAL" },
    { result: "NOT_ATTEMPTED", errorCode: "FILL_INTERNAL" },
    { result: "FAILED", errorCode: null },
    { result: "FAILED", errorCode: "free-form-secret" },
    { result: "UNKNOWN", errorCode: null }
  ]) {
    assertDomainRejects(() => mapFillStepResultToPersistence(invalid));
  }
});

test("normal finalization reconciles exact completed, pre-field-stop, and in-field-stop shapes", () => {
  const completed = reconcileFillFinalization({
    fillAttemptId: ATTEMPT_ID,
    persistedSteps: PERSISTED_IDENTITIES.slice(0, 3),
    assertion: {
      fillAttemptId: ATTEMPT_ID,
      outcome: "COMPLETED",
      errorCode: null,
      steps: [
        { stepKey: stepKey(1), result: "FILLED", errorCode: null },
        { stepKey: stepKey(2), result: "PRESERVED_EXISTING", errorCode: null },
        { stepKey: stepKey(3), result: "MANUAL", errorCode: null }
      ]
    }
  });
  assert.deepEqual(completed, {
    outcome: "COMPLETED",
    errorCategory: null,
    steps: [
      { stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null },
      { stepKey: stepKey(2), status: "SKIPPED", redactedValueSummary: "PRESERVED_EXISTING", errorCategory: null },
      { stepKey: stepKey(3), status: "SKIPPED", redactedValueSummary: "MANUAL", errorCategory: null }
    ]
  });

  const preFieldStop = reconcileFillFinalization({
    fillAttemptId: ATTEMPT_ID,
    persistedSteps: PERSISTED_IDENTITIES,
    assertion: {
      fillAttemptId: ATTEMPT_ID,
      outcome: "STOPPED_EARLY",
      errorCode: "FILL_TARGET_TRUST_LOST",
      steps: [
        { stepKey: stepKey(1), result: "FILLED", errorCode: null },
        { stepKey: stepKey(2), result: "MANUAL", errorCode: null },
        { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
        { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
      ]
    }
  });
  assert.equal(preFieldStop.outcome, "STOPPED_EARLY");
  assert.equal(preFieldStop.errorCategory, "FILL_TARGET_TRUST_LOST");
  assert.deepEqual(preFieldStop.steps[2], {
    stepKey: stepKey(3),
    status: "SKIPPED",
    redactedValueSummary: "NOT_ATTEMPTED",
    errorCategory: null
  });

  const inFieldStop = reconcileFillFinalization({
    fillAttemptId: ATTEMPT_ID,
    persistedSteps: PERSISTED_IDENTITIES,
    assertion: {
      fillAttemptId: ATTEMPT_ID,
      outcome: "STOPPED_EARLY",
      errorCode: "FILL_WRITE_FAILED",
      steps: [
        { stepKey: stepKey(1), result: "PRESERVED_EXISTING", errorCode: null },
        { stepKey: stepKey(2), result: "FAILED", errorCode: "FILL_WRITE_FAILED" },
        { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
        { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
      ]
    }
  });
  assert.equal(inFieldStop.outcome, "STOPPED_EARLY");
  assert.equal(inFieldStop.errorCategory, "FILL_WRITE_FAILED");
  assert.deepEqual(inFieldStop.steps[1], {
    stepKey: stepKey(2),
    status: "FAILED",
    redactedValueSummary: "FAILED",
    errorCategory: "FILL_WRITE_FAILED"
  });
});

for (const scenario of [
  { label: "FILLED", results: ["FILLED"] },
  { label: "PRESERVED_EXISTING", results: ["PRESERVED_EXISTING"] },
  { label: "MANUAL", results: ["MANUAL"] },
  { label: "mixed successful results", results: ["FILLED", "PRESERVED_EXISTING", "MANUAL"] }
] as const) {
  test(`normal finalization rejects all-success STOPPED_EARLY with ${scenario.label}`, () => {
    assertDomainRejects(() => reconcileFillFinalization({
      fillAttemptId: ATTEMPT_ID,
      persistedSteps: PERSISTED_IDENTITIES.slice(0, scenario.results.length),
      assertion: {
        fillAttemptId: ATTEMPT_ID,
        outcome: "STOPPED_EARLY",
        errorCode: "FILL_INTERNAL",
        steps: scenario.results.map((result, index) => ({
          stepKey: stepKey(index + 1),
          result,
          errorCode: null
        }))
      }
    }));
  });
}

test("normal finalization rejects identity, coverage, order, and deterministic stop-pattern violations", () => {
  const validStopped = {
    fillAttemptId: ATTEMPT_ID,
    outcome: "STOPPED_EARLY",
    errorCode: "FILL_INTERNAL",
    steps: [
      { stepKey: stepKey(1), result: "FILLED", errorCode: null },
      { stepKey: stepKey(2), result: "FAILED", errorCode: "FILL_INTERNAL" },
      { stepKey: stepKey(3), result: "NOT_ATTEMPTED", errorCode: null },
      { stepKey: stepKey(4), result: "NOT_ATTEMPTED", errorCode: null }
    ]
  } as const;

  const invalidAssertions: unknown[] = [
    { ...validStopped, steps: [validStopped.steps[0], validStopped.steps[0], ...validStopped.steps.slice(2)] },
    { ...validStopped, steps: validStopped.steps.slice(0, 3) },
    { ...validStopped, steps: [...validStopped.steps, { stepKey: stepKey(5), result: "NOT_ATTEMPTED", errorCode: null }] },
    { ...validStopped, steps: [validStopped.steps[1], validStopped.steps[0], ...validStopped.steps.slice(2)] },
    { ...validStopped, fillAttemptId: OTHER_ATTEMPT_ID },
    { ...validStopped, steps: [{ ...validStopped.steps[0], stepKey: stepKey(1, OTHER_ATTEMPT_ID) }, ...validStopped.steps.slice(1)] },
    { ...validStopped, errorCode: "FILL_STALE" },
    { ...validStopped, errorCode: "FILL_REVIEW_REQUIRED" },
    { ...validStopped, errorCode: "FILL_ALREADY_IN_PROGRESS" },
    { ...validStopped, errorCode: "FILL_NO_ELIGIBLE_FIELDS" },
    { ...validStopped, steps: [
      { stepKey: stepKey(1), result: "FAILED", errorCode: "FILL_INTERNAL" },
      { stepKey: stepKey(2), result: "FAILED", errorCode: "FILL_INTERNAL" },
      ...validStopped.steps.slice(2)
    ] },
    { ...validStopped, steps: [
      { stepKey: stepKey(1), result: "FAILED", errorCode: "FILL_INTERNAL" },
      { stepKey: stepKey(2), result: "FILLED", errorCode: null },
      ...validStopped.steps.slice(2)
    ] },
    { ...validStopped, steps: [
      { stepKey: stepKey(1), result: "NOT_ATTEMPTED", errorCode: null },
      { stepKey: stepKey(2), result: "FILLED", errorCode: null },
      ...validStopped.steps.slice(2)
    ] },
    // A FAILED step whose code is neither the stop's nor the field-only one (Fix 1).
    { ...validStopped, steps: validStopped.steps.map((step, index) => index === 1 ? { ...step, errorCode: "FILL_UNEXPECTED_MUTATION" } : step) },
    { ...validStopped, steps: validStopped.steps.map((step, index) => index === 2 ? { ...step, errorCode: "FILL_INTERNAL" } : step) },
    { ...validStopped, outcome: "COMPLETED", errorCode: null, steps: validStopped.steps },
    { ...validStopped, outcome: "UNKNOWN" }
  ];

  for (const assertion of invalidAssertions) {
    assertDomainRejects(() => reconcileFillFinalization({
      fillAttemptId: ATTEMPT_ID,
      persistedSteps: PERSISTED_IDENTITIES,
      assertion
    }));
  }

  assertDomainRejects(() => reconcileFillFinalization({
    fillAttemptId: ATTEMPT_ID,
    persistedSteps: [
      PERSISTED_IDENTITIES[0],
      { fillAttemptId: OTHER_ATTEMPT_ID, stepKey: stepKey(2, OTHER_ATTEMPT_ID) },
      ...PERSISTED_IDENTITIES.slice(2)
    ],
    assertion: validStopped
  }));
});

test("terminal outcome derivation accepts completed, both stopped shapes, and recovered-loss persistence", () => {
  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "READY_FOR_USER_SUBMISSION",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: null,
    canonicalStepKeys: [stepKey(1), stepKey(2), stepKey(3)],
    steps: [
      { stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null },
      { stepKey: stepKey(2), status: "SKIPPED", redactedValueSummary: "PRESERVED_EXISTING", errorCategory: null },
      { stepKey: stepKey(3), status: "SKIPPED", redactedValueSummary: "MANUAL", errorCategory: null }
    ]
  }), { outcome: "COMPLETED", errorCode: null });

  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "READY_FOR_USER_SUBMISSION",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: "FILL_POLICY_DENIED",
    canonicalStepKeys: [stepKey(1), stepKey(2)],
    steps: [
      { stepKey: stepKey(1), status: "SKIPPED", redactedValueSummary: "MANUAL", errorCategory: null },
      { stepKey: stepKey(2), status: "SKIPPED", redactedValueSummary: "NOT_ATTEMPTED", errorCategory: null }
    ]
  }), { outcome: "STOPPED_EARLY", errorCode: "FILL_POLICY_DENIED" });

  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "READY_FOR_USER_SUBMISSION",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: "FILL_UNEXPECTED_MUTATION",
    canonicalStepKeys: [stepKey(1), stepKey(2), stepKey(3)],
    steps: [
      { stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null },
      { stepKey: stepKey(2), status: "FAILED", redactedValueSummary: "FAILED", errorCategory: "FILL_UNEXPECTED_MUTATION" },
      { stepKey: stepKey(3), status: "SKIPPED", redactedValueSummary: "NOT_ATTEMPTED", errorCategory: null }
    ]
  }), { outcome: "STOPPED_EARLY", errorCode: "FILL_UNEXPECTED_MUTATION" });

  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "READY_FOR_USER_SUBMISSION",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: "FILL_STALE",
    canonicalStepKeys: [stepKey(1), stepKey(2), stepKey(3)],
    steps: [
      { stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null },
      { stepKey: stepKey(2), status: "SKIPPED", redactedValueSummary: "NOT_ATTEMPTED", errorCategory: null },
      { stepKey: stepKey(3), status: "SKIPPED", redactedValueSummary: "NOT_ATTEMPTED", errorCategory: null }
    ]
  }), { outcome: "STOPPED_EARLY", errorCode: "FILL_STALE" });

  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "READY_FOR_USER_SUBMISSION",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: "FILL_STALE",
    canonicalStepKeys: [stepKey(1), stepKey(2), stepKey(3)],
    steps: [
      { stepKey: stepKey(1), status: "SKIPPED", redactedValueSummary: "PRESERVED_EXISTING", errorCategory: null },
      { stepKey: stepKey(2), status: "FAILED", redactedValueSummary: "FAILED", errorCategory: "FILL_STALE" },
      { stepKey: stepKey(3), status: "FAILED", redactedValueSummary: "FAILED", errorCategory: "FILL_STALE" }
    ]
  }), { outcome: "RECOVERED_AFTER_LOSS", errorCode: "FILL_STALE" });
});

test("cancelled runs derive no Fill outcome and contradictory non-cancelled persistence fails closed", () => {
  assert.deepEqual(deriveTerminalFillAttemptOutcome({
    state: "CANCELLED",
    fillAttemptId: ATTEMPT_ID,
    errorCategory: "raw-historical-error",
    canonicalStepKeys: [stepKey(1)],
    steps: [{ stepKey: stepKey(1), status: "RUNNING", redactedValueSummary: "raw", errorCategory: "raw" }]
  }), { outcome: null, errorCode: null });

  const contradictory = [
    {
      state: "READY",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: null,
      canonicalStepKeys: [stepKey(1)],
      steps: [{ stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null }]
    },
    {
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: null,
      errorCategory: null,
      canonicalStepKeys: [stepKey(1)],
      steps: [{ stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null }]
    },
    {
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: null,
      canonicalStepKeys: [stepKey(1), stepKey(2)],
      steps: [{ stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null }]
    },
    {
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: "FILL_WRITE_FAILED",
      canonicalStepKeys: [stepKey(1), stepKey(2)],
      steps: [
        { stepKey: stepKey(1), status: "FAILED", redactedValueSummary: "FAILED", errorCategory: "FILL_WRITE_FAILED" },
        { stepKey: stepKey(2), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null }
      ]
    },
    {
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: "FILL_STALE",
      canonicalStepKeys: [stepKey(1), stepKey(2)],
      steps: [
        { stepKey: stepKey(1), status: "FAILED", redactedValueSummary: "FAILED", errorCategory: "FILL_STALE" },
        { stepKey: stepKey(2), status: "SKIPPED", redactedValueSummary: "NOT_ATTEMPTED", errorCategory: null }
      ]
    },
    {
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: "FILL_STALE",
      canonicalStepKeys: [stepKey(1)],
      steps: [{ stepKey: stepKey(1), status: "SUCCEEDED", redactedValueSummary: "FILLED", errorCategory: null }]
    },
    {
      state: "READY_FOR_USER_SUBMISSION",
      fillAttemptId: ATTEMPT_ID,
      errorCategory: "raw-secret-error",
      canonicalStepKeys: [stepKey(1)],
      steps: [{ stepKey: stepKey(1), status: "FAILED", redactedValueSummary: "raw-secret-value", errorCategory: "raw-secret-error" }]
    }
  ];

  for (const input of contradictory) {
    assert.deepEqual(deriveTerminalFillAttemptOutcome(input), {
      outcome: null,
      errorCode: "FILL_INTERNAL"
    });
  }
});
