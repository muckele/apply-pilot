import assert from "node:assert/strict";
import { test } from "node:test";

import {
  extensionUnreviewedFillKind,
  SAVED_ANSWER_FILL_CLASSIFICATIONS,
  WRITTEN_ANSWER_FILL_CLASSIFICATIONS,
  type UnreviewedFillAnswer
} from "@/lib/application-runs/saved-answer-fill";

// What an extension Fill may type without a per-answer OK (QA-5; the owner's rule of 2026-12-02).

const RUN = { resumeVersionId: "resume-v3", coverLetterVersionId: "cover-v2" };

function answer(overrides: Partial<UnreviewedFillAnswer>): UnreviewedFillAnswer {
  return { sourceType: "ANSWER_VAULT", sourceIds: ["vault-1"], classification: "CONTACT", fieldType: "TEXT", proposal: { kind: "SCALAR", value: "x" }, ...overrides };
}

test("the user's own saved answers, in the Answer Vault families only", () => {
  assert.deepEqual([...SAVED_ANSWER_FILL_CLASSIFICATIONS].sort(), [
    "AVAILABILITY", "COMPENSATION", "CONTACT", "DEMOGRAPHIC", "DISABILITY", "PROFESSIONAL_LINK",
    "RELOCATION", "SPONSORSHIP", "VETERAN", "WORK_AUTHORIZATION"
  ]);
  for (const classification of SAVED_ANSWER_FILL_CLASSIFICATIONS) {
    assert.equal(extensionUnreviewedFillKind(answer({ classification }), RUN), "SAVED_ANSWER", classification);
  }
  for (const classification of ["EXPERIENCE", "EDUCATION", "SKILL", "UNKNOWN", "DOCUMENT", "LEGAL_ATTESTATION", null]) {
    assert.equal(extensionUnreviewedFillKind(answer({ classification }), RUN), null, String(classification));
  }
});

test("an AI-written answer that passed the truth checks, typed only into a text field", () => {
  const written = (overrides: Partial<UnreviewedFillAnswer>) =>
    answer({ sourceType: "GENERATED_WITH_EVIDENCE", classification: "EXPERIENCE", fieldType: "TEXTAREA", ...overrides });
  assert.deepEqual([...WRITTEN_ANSWER_FILL_CLASSIFICATIONS].sort(), ["EXPERIENCE", "SKILL", "UNKNOWN"]);
  for (const classification of WRITTEN_ANSWER_FILL_CLASSIFICATIONS) {
    for (const fieldType of ["TEXT", "TEXTAREA"]) {
      assert.equal(extensionUnreviewedFillKind(written({ classification, fieldType }), RUN), "WRITTEN_ANSWER", `${classification} ${fieldType}`);
    }
  }
  for (const overrides of [
    { classification: "CONTACT" },
    { classification: "EDUCATION" },
    { classification: "WORK_AUTHORIZATION" },
    { classification: "LEGAL_ATTESTATION" },
    { fieldType: "SELECT_ONE" },
    { fieldType: "EMAIL" },
    { fieldType: "RADIO_GROUP" },
    { proposal: { kind: "OPTIONS", optionKeys: ["a"] } },
    { proposal: null }
  ]) {
    assert.equal(extensionUnreviewedFillKind(written(overrides), RUN), null, JSON.stringify(overrides));
  }
});

test("only the very résumé or cover letter this run was prepared with", () => {
  const resume = answer({
    sourceType: "TAILORED_RESUME",
    sourceIds: ["resume-v3"],
    classification: "DOCUMENT",
    fieldType: "FILE_UPLOAD",
    proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "resume-v3" }
  });
  const cover = answer({
    sourceType: "COVER_LETTER",
    sourceIds: ["cover-v2"],
    classification: "DOCUMENT",
    fieldType: "FILE_UPLOAD",
    proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "COVER_LETTER", documentId: "cover-v2" }
  });
  assert.equal(extensionUnreviewedFillKind(resume, RUN), "DOCUMENT");
  assert.equal(extensionUnreviewedFillKind(cover, RUN), "DOCUMENT");
  for (const [label, candidate, run] of [
    ["another résumé version", { ...resume, sourceIds: ["resume-v2"], proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: "resume-v2" } }, RUN],
    ["sources disagree", { ...resume, sourceIds: ["resume-v2"] }, RUN],
    ["two sources", { ...resume, sourceIds: ["resume-v3", "resume-v3"] }, RUN],
    ["a cover letter as the résumé", { ...resume, proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "COVER_LETTER", documentId: "resume-v3" } }, RUN],
    ["no cover letter on the run", cover, { ...RUN, coverLetterVersionId: null }],
    ["not a document question", { ...resume, classification: "CONTACT" }, RUN],
    ["a scalar from a document source", { ...resume, proposal: { kind: "SCALAR", value: "x" } }, RUN]
  ] as const) {
    assert.equal(extensionUnreviewedFillKind(candidate, run), null, label);
  }
});

test("any other source waits for the user's OK", () => {
  for (const sourceType of [null, "", "EMPLOYER", "AI_DRAFT", "answer_vault"]) {
    assert.equal(extensionUnreviewedFillKind(answer({ sourceType }), RUN), null, String(sourceType));
  }
});

// The location typeahead: Fill picks the applicant's saved Location from the form's suggestions,
// like any other saved answer, with no separate OK for an extension run.
test("the saved Location, picked from a typeahead's suggestions, fills like any other saved answer", () => {
  assert.equal(
    extensionUnreviewedFillKind(answer({ classification: "CONTACT", fieldType: "TEXT", proposal: { kind: "SCALAR", value: "Fontana, CA" } }), RUN),
    "SAVED_ANSWER"
  );
  // Only from the Answer Vault: a written answer never goes into a typeahead.
  assert.equal(
    extensionUnreviewedFillKind(answer({ sourceType: "GENERATED_WITH_EVIDENCE", classification: "CONTACT", proposal: { kind: "SCALAR", value: "Fontana, CA" } }), RUN),
    null
  );
});
