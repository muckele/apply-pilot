import assert from "node:assert/strict";
import { test } from "node:test";

import type { PublicPacket, PublicPacketAnswer } from "@/lib/browser-extension/api-client";
import {
  AI_WRITTEN_LABEL,
  buildPanelModel,
  CHECK_FIELD_NOTE,
  NO_MATCHING_CHOICE_NOTE,
  type ExtensionTabState
} from "@/lib/browser-extension/panel-model";

const RUN = {
  id: "clz8w7m9a0002qwer1234tyui",
  state: "READY",
  stateVersion: 4,
  applyUrl: "https://jobs.ashbyhq.com/synthetic-co/1/application",
  applyHost: "jobs.ashbyhq.com",
  formInspectionVersion: 1,
  answerPacketVersion: 1,
  jobTitle: "Synthetic Role",
  company: "Synthetic Co"
};

function row(key: string, overrides: Partial<PublicPacketAnswer>): PublicPacketAnswer {
  return {
    id: `answer${key}`.padEnd(25, "x"),
    normalizedFieldKey: key.repeat(64).slice(0, 64),
    question: "Question",
    fieldType: "TEXT",
    classification: "CONTACT",
    disposition: "PROPOSABLE",
    dispositionReason: null,
    choices: [],
    proposal: null,
    required: false,
    requiresReview: false,
    sensitive: false,
    valueRedacted: false,
    status: "APPROVED",
    reviewedByUser: true,
    reviewedAt: null,
    ...overrides
  };
}

const PACKET: PublicPacket = {
  inspectionVersion: 1,
  answerPacketVersion: 1,
  packetHash: "0".repeat(64),
  reviewedAt: null,
  summary: {},
  answers: [
    row("a", { question: "Name", classification: "CONTACT", proposal: { kind: "SCALAR", value: "Sam Synthetic" } }),
    row("b", { question: "LinkedIn", classification: "PROFESSIONAL_LINK", proposal: { kind: "SCALAR", value: "https://www.linkedin.com/in/sam" } }),
    row("c", { question: "Why this team?", classification: "EXPERIENCE", requiresReview: true, proposal: { kind: "SCALAR", value: "Because I like careful tools." } }),
    row("d", {
      question: "Are you legally authorized to work in the United States?",
      fieldType: "SELECT_ONE",
      classification: "WORK_AUTHORIZATION",
      choices: [{ key: "1".repeat(64), label: "Yes", disabled: false }, { key: "2".repeat(64), label: "No", disabled: false }],
      proposal: { kind: "OPTIONS", optionKeys: ["1".repeat(64)] }
    }),
    row("e", { question: "Resume/CV", fieldType: "FILE_UPLOAD", classification: "DOCUMENT", required: true, status: "PENDING", reviewedByUser: false }),
    row("f", { question: "I certify that the information above is true", classification: "LEGAL_ATTESTATION", required: true, status: "PENDING", reviewedByUser: false })
  ]
};

function filled(results: Record<string, string>, stoppedCode: string | null = null): ExtensionTabState {
  return {
    runId: RUN.id,
    ticket: "t",
    phase: "FILLED",
    run: RUN,
    outcome: { phase: "FILLED", packet: PACKET, fieldResults: results as never, stoppedCode },
    error: null,
    fillStarted: true
  };
}

const key = (letter: string) => letter.repeat(64);

test("lists every answer once, with its source, and marks what Apply Pilot wrote", () => {
  const model = buildPanelModel(filled({ [key("a")]: "FILLED", [key("b")]: "PRESERVED_EXISTING", [key("c")]: "FILLED", [key("d")]: "FILLED" }));
  assert.equal(model.title, "Synthetic Role at Synthetic Co");
  assert.equal(model.rows.length, PACKET.answers.length);
  const byQuestion = Object.fromEntries(model.rows.map((entry) => [entry.question, entry]));
  assert.deepEqual(
    [byQuestion.Name.source, byQuestion.Name.state, byQuestion.Name.value],
    ["Your application details", "FILLED", "Sam Synthetic"]
  );
  assert.equal(byQuestion.LinkedIn.state, "KEPT_YOURS");
  assert.equal(byQuestion["Why this team?"].aiWritten, true);
  assert.equal(byQuestion["Why this team?"].source, AI_WRITTEN_LABEL);
  assert.equal(AI_WRITTEN_LABEL, "Written by Apply Pilot — check it");
  assert.equal(byQuestion["Are you legally authorized to work in the United States?"].value, "Yes");
  assert.equal(byQuestion["Are you legally authorized to work in the United States?"].source, "Your saved answer");
  assert.equal(byQuestion["Resume/CV"].state, "LEFT_FOR_YOU");
  assert.equal(byQuestion["I certify that the information above is true"].source, "Only you can answer this");
});

test("fields left for the user come first in their own list, and the question is asked", () => {
  const model = buildPanelModel(filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED" }));
  assert.deepEqual(model.leftForYou.map((entry) => entry.question), ["Resume/CV", "I certify that the information above is true"]);
  assert.equal(model.askDidItGoThrough, true);
  assert.equal(model.tone, "ok");
  assert.match(model.message, /Check the form, then press the employer's Submit/);
});

test("a stopped Fill says so plainly", () => {
  const model = buildPanelModel(filled({}, "FILL_TARGET_TRUST_LOST"));
  assert.equal(model.tone, "wait");
  assert.match(model.message, /form changed/);
});

test("sensitive or redacted answers never show their value", () => {
  const packet = { ...PACKET, answers: [row("z", { question: "Gender", classification: "DEMOGRAPHIC", sensitive: true, valueRedacted: true, proposal: null })] };
  const state = filled({ [key("z")]: "FILLED" });
  const model = buildPanelModel({ ...state, outcome: { phase: "FILLED", packet, fieldResults: { [key("z")]: "FILLED" }, stoppedCode: null } });
  assert.equal(model.rows[0].value, "Hidden (your saved answer)");
});

const REMOVED_GATE_COPY = /Assisted Fill|Settings|Use this answer|your OK|once|Unlock/i;

function waiting(gate: string, answers: PublicPacketAnswer[]): ExtensionTabState {
  return {
    runId: RUN.id, ticket: "t", phase: "WAITING", run: RUN, error: null, fillStarted: true,
    outcome: { phase: "WAITING", gate: gate as never, packet: { ...PACKET, answers } }
  };
}

test("each gate the server still keeps has plain copy, and none asks for a gate QA-5 removed", () => {
  const expectations: Array<[string, RegExp]> = [
    ["FILL_POLICY_DENIED", /can't fill forms on this site/],
    ["FILL_REVIEW_REQUIRED", /hasn't read this form's questions yet/],
    ["FILL_NO_ELIGIBLE_FIELDS", /no saved answers for this form/],
    ["FILL_ALREADY_IN_PROGRESS", /already filling this job's form in another tab\. Check that tab\. If you closed it, press Apply again in about 10 minutes\./],
    ["FILL_STALE", /changed/]
  ];
  for (const [gate, copy] of expectations) {
    const model = buildPanelModel(waiting(gate, [row("a", { question: "Name", status: "PENDING", reviewedByUser: false, proposal: { kind: "SCALAR", value: "Sam" } })]));
    assert.match(model.message, copy, gate);
    assert.doesNotMatch(model.message, REMOVED_GATE_COPY, gate);
    assert.equal(model.tone, "wait");
  }
});

test("no answer ever waits for the user's OK in the panel, and only what will be filled reads \"Ready\" (QA-5)", () => {
  const model = buildPanelModel(waiting("FILL_STALE", [
    row("a", { question: "Name", status: "PENDING", reviewedByUser: false, proposal: { kind: "SCALAR", value: "Sam" } }),
    row("b", { question: "LinkedIn", status: "REJECTED", reviewedByUser: true, proposal: { kind: "SCALAR", value: "https://www.linkedin.com/in/sam" } }),
    row("f", { question: "I certify that the information above is true", classification: "LEGAL_ATTESTATION", status: "PENDING", reviewedByUser: false }),
    row("e", { question: "Resume/CV", fieldType: "FILE_UPLOAD", classification: "DOCUMENT", status: "PENDING", reviewedByUser: false, proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "doc" } }),
    row("c", { question: "Why this team?", classification: "EXPERIENCE", requiresReview: true, status: "PENDING", reviewedByUser: false, proposal: { kind: "SCALAR", value: "Because." } }),
    row("d", { question: "Phone", status: "APPROVED", proposal: { kind: "SCALAR", value: "+1 555 0100" } })
  ]));
  assert.equal(model.rows.find((entry) => entry.question === "Why this team?")?.source, AI_WRITTEN_LABEL);
  assert.deepEqual(model.rows.map((entry) => [entry.question, entry.state]), [
    ["Name", "READY"],
    ["LinkedIn", "LEFT_FOR_YOU"],
    ["I certify that the information above is true", "LEFT_FOR_YOU"],
    // QA-2c: the run's own approved résumé is attached too.
    ["Resume/CV", "READY"],
    // An AI-written answer is typed too, and keeps its "check it" marker (QA-3, the owner's rule).
    ["Why this team?", "READY"],
    ["Phone", "READY"]
  ]);
});

test("after a Fill the panel asks \"Did it go through?\" straight away: there is no Unlock step", () => {
  const model = buildPanelModel(filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED" }));
  assert.equal(model.askDidItGoThrough, true);
  assert.doesNotMatch(model.message, REMOVED_GATE_COPY);
  assert.ok(model.rows.every((entry) => !REMOVED_GATE_COPY.test(entry.source)));
});

test("wrong pages, failures, completion and no run at all", () => {
  const base = { runId: RUN.id, ticket: "t", run: RUN, outcome: null, fillStarted: true };
  assert.match(buildPanelModel({ ...base, phase: "WRONG_PAGE", error: null }).message, /isn't the exact form/);
  assert.match(buildPanelModel({ ...base, phase: "FAILED", error: "SIGNED_OUT" }).message, /Sign in to Apply Pilot/);
  assert.match(buildPanelModel({ ...base, phase: "FAILED", error: "APPLY_TICKET_INVALID" }).message, /expired/);
  assert.match(buildPanelModel({ ...base, phase: "FAILED", error: "RUN_HOST_UNSUPPORTED" }).message, /Greenhouse, Lever and Ashby/);
  assert.match(buildPanelModel({ ...base, phase: "FAILED", error: "SOMETHING" }).message, /Nothing was submitted/);
  const done = buildPanelModel({ ...filled({}), phase: "COMPLETED" });
  assert.equal(done.completed, true);
  assert.equal(done.askDidItGoThrough, false);
  const none = buildPanelModel(null);
  assert.match(none.message, /press Apply/);
  assert.equal(none.rows.length, 0);
});

test("a saved answer no choice on the form matched (a location typeahead or a react-select) is left for the user, with the plain reason", () => {
  const state = filled({ [key("a")]: "MANUAL", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED" });
  if (state.outcome?.phase !== "FILLED") throw new Error("fixture");
  state.outcome = { ...state.outcome, fieldNotes: { [key("a")]: "NO_MATCHING_OPTION" } };
  const model = buildPanelModel(state);
  const name = model.leftForYou.find((entry) => entry.question === "Name");
  assert.ok(name);
  assert.equal(name.note, NO_MATCHING_CHOICE_NOTE);
  assert.match(NO_MATCHING_CHOICE_NOTE, /choices matched your saved answer/);
  // Every other row has no note.
  for (const entry of model.rows) if (entry !== name) assert.equal(entry.note, null);
  // Before a Fill there is no note.
  for (const entry of buildPanelModel({ ...state, phase: "ARMED", outcome: null }).rows) assert.equal(entry.note, null);
});

// "Save it once" (owner, 2026-12-04): the owner's Figma run left Location (City), Country and "From
// where do you intend to work?" because no city or country was confirmed, and work authorization
// because no answer was saved. Each such row says, in one line, where to save it once.
function saveOnceState(nothingSaved: boolean | undefined): ExtensionTabState {
  const left = (letter: string, overrides: Partial<PublicPacketAnswer>) =>
    row(letter, { status: "PENDING", reviewedByUser: false, disposition: "MANUAL_ONLY", proposal: null, nothingSaved, ...overrides });
  const packet: PublicPacket = {
    ...PACKET,
    answers: [
      row("a", { question: "First Name", semanticFieldKey: "contact.name.given", proposal: { kind: "SCALAR", value: "Sam" } }),
      left("b", { question: "Location (City)", semanticFieldKey: "contact.location", dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT" }),
      left("c", { question: "Country", semanticFieldKey: "contact.address.country", dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT" }),
      left("d", {
        question: "Are you authorized to work in the country for which you applied?",
        classification: "WORK_AUTHORIZATION",
        semanticFieldKey: "eligibility.work_authorization",
        dispositionReason: "NO_ELIGIBLE_SOURCE"
      }),
      left("e", { question: "Gender", classification: "DEMOGRAPHIC", semanticFieldKey: "demographic.gender", disposition: "EXCLUDED", dispositionReason: "POLICY_EXCLUDED" }),
      left("f", { question: "Have you ever worked for Acme Synthetic before?", classification: "UNKNOWN", semanticFieldKey: null, disposition: "UNSUPPORTED", dispositionReason: "UNKNOWN_QUESTION" })
    ]
  };
  return {
    runId: RUN.id,
    ticket: "t",
    phase: "FILLED",
    run: RUN,
    outcome: { phase: "FILLED", packet, fieldResults: { [key("a")]: "FILLED" }, stoppedCode: null },
    error: null,
    fillStarted: true
  };
}

test("a row left only because nothing is saved or confirmed names its 'save it once' line; no other row does", () => {
  // The server says nothing is saved for each left row.
  const model = buildPanelModel(saveOnceState(true));
  assert.deepEqual(model.rows.map((entry) => [entry.question, entry.state, entry.saveOnce]), [
    ["First Name", "FILLED", null],
    ["Location (City)", "LEFT_FOR_YOU", "LOCATION"],
    ["Country", "LEFT_FOR_YOU", "LOCATION"],
    ["Are you authorized to work in the country for which you applied?", "LEFT_FOR_YOU", "WORK_ELIGIBILITY"],
    ["Gender", "LEFT_FOR_YOU", null],
    ["Have you ever worked for Acme Synthetic before?", "LEFT_FOR_YOU", null]
  ]);
  // The reason-specific notes are unchanged for these rows.
  for (const entry of model.rows) assert.equal(entry.note, null);
});

// 2026-12-04, the owner's next Figma run: work authorization was saved but the job's country was
// unclear, and the panel still said "Save whether you can work here once.".
test("a row whose answers are saved but don't fit this job is plainly left for the user, with no 'save it once' line", () => {
  for (const nothingSaved of [false, undefined]) {
    const model = buildPanelModel(saveOnceState(nothingSaved));
    assert.deepEqual(model.rows.map((entry) => [entry.question, entry.state, entry.saveOnce]), [
      ["First Name", "FILLED", null],
      ["Location (City)", "LEFT_FOR_YOU", null],
      ["Country", "LEFT_FOR_YOU", null],
      ["Are you authorized to work in the country for which you applied?", "LEFT_FOR_YOU", null],
      ["Gender", "LEFT_FOR_YOU", null],
      ["Have you ever worked for Acme Synthetic before?", "LEFT_FOR_YOU", null]
    ], String(nothingSaved));
  }
});

test("a field whose own widget changed Fill's answer is left for the user to check, and the form still counts as filled (Fix 1)", () => {
  const state = filled({ [key("a")]: "FAILED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED" });
  if (state.outcome?.phase !== "FILLED") throw new Error("fixture");
  state.outcome = { ...state.outcome, fieldNotes: { [key("a")]: "FIELD_UNVERIFIED" } };
  const model = buildPanelModel(state);
  assert.equal(model.tone, "ok", "not a stop: the rest of the form was filled");
  const name = model.leftForYou.find((entry) => entry.question === "Name");
  assert.ok(name);
  assert.equal(name.note, CHECK_FIELD_NOTE);
  assert.match(CHECK_FIELD_NOTE, /Check it/);
  assert.doesNotMatch(CHECK_FIELD_NOTE, /typed/, "the same note serves file and choice fields");
  for (const entry of model.rows) if (entry !== name) assert.equal(entry.note, null);
});

// 2026-12-04, the Figma run: the only stop was the last step, the résumé, and Greenhouse showed its
// chip with the file's name. That field is the user's to check (Fix 1's wording); the message is not
// "stopped partway". The codes are in the developer details, not the user's note.
test("a stop only at a last résumé that shows its name reads as a field to check, with its codes in the developer details", () => {
  const state = filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED", [key("e")]: "FAILED" }, "FILL_WRITE_FAILED");
  if (state.outcome?.phase !== "FILLED") throw new Error("fixture");
  state.outcome = {
    ...state.outcome,
    fieldNotes: { [key("e")]: "FIELD_UNVERIFIED" },
    fieldChecks: { [key("e")]: "NEW_TEXT" },
    lastFileUnconfirmed: true
  };
  const model = buildPanelModel(state);
  assert.doesNotMatch(model.message, /stopped partway/);
  assert.match(model.message, /left for you/);
  assert.equal(model.tone, "ok");
  const resume = model.leftForYou.find((entry) => entry.question === "Resume/CV");
  assert.equal(resume?.note, CHECK_FIELD_NOTE);
  assert.deepEqual(model.developerDetails, ["Stopped: FILL_WRITE_FAILED", "Resume/CV: file check NEW_TEXT"]);
  for (const entry of model.rows) assert.doesNotMatch(String(entry.note), /OUTSIDE_CHANGE/u, "codes stay out of the user's notes");
});

test("a real stop still says it stopped partway, and shows its code for developers", () => {
  const state = filled({ [key("a")]: "FAILED" }, "FILL_WRITE_FAILED");
  if (state.outcome?.phase !== "FILLED") throw new Error("fixture");
  state.outcome = { ...state.outcome, fieldChecks: { [key("e")]: "BUSY" } };
  const model = buildPanelModel(state);
  assert.match(model.message, /stopped partway because the form changed/);
  assert.deepEqual(model.developerDetails, ["Stopped: FILL_WRITE_FAILED", "Resume/CV: file check BUSY"]);
  assert.deepEqual(buildPanelModel(filled({ [key("a")]: "FILLED" })).developerDetails, []);
});
