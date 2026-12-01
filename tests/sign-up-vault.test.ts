import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyApplicationQuestion } from "@/lib/application-runs/question-classification";
import { normalizeText } from "@/lib/normalize";
import { SIGN_UP_VAULT_ENTRIES, planVaultSave, type VaultRow } from "@/lib/sign-up/vault";

function row(overrides: Partial<VaultRow> & Pick<VaultRow, "id" | "question" | "answer">): VaultRow {
  return {
    category: "GENERAL",
    normalizedQuestion: normalizeText(overrides.question),
    sensitive: false,
    isActive: true,
    ...overrides
  };
}

test("a new sensitive answer becomes a sensitive vault row, saved exactly as given", () => {
  const plan = planVaultSave([], [{ key: "sponsorship", answer: "No" }]);
  assert.deepEqual(plan.creates, [
    {
      category: "WORK_AUTHORIZATION",
      question: "Will you now or in the future require visa sponsorship?",
      normalizedQuestion: "will you now or in the future require visa sponsorship",
      answer: "No",
      sensitive: true,
      isActive: true
    }
  ]);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.deactivateIds, []);
});

test("\"Prefer not to say\" is an answer and is saved verbatim", () => {
  const plan = planVaultSave([], [{ key: "gender", answer: "Prefer not to say" }]);
  assert.equal(plan.creates[0]?.answer, "Prefer not to say");
  assert.equal(plan.creates[0]?.category, "EEO");
  assert.equal(plan.creates[0]?.sensitive, true);
});

test("an existing row for the same question is updated in place, not duplicated", () => {
  const existing = row({ id: "a1", question: "Will you now or in the future require visa sponsorship?", answer: "Yes" });
  const plan = planVaultSave([existing], [{ key: "sponsorship", answer: "No" }]);
  assert.deepEqual(plan.creates, []);
  assert.deepEqual(plan.updates, [{ id: "a1", category: "WORK_AUTHORIZATION", answer: "No", sensitive: true, isActive: true }]);
});

test("an unchanged answer makes no change", () => {
  const existing = row({
    id: "a1",
    category: "WORK_AUTHORIZATION",
    question: "Will you now or in the future require visa sponsorship?",
    answer: "No",
    sensitive: true
  });
  const plan = planVaultSave([existing], [{ key: "sponsorship", answer: "No" }]);
  assert.deepEqual(plan, { creates: [], updates: [], deactivateIds: [] });
});

test("clearing an answer turns its row off instead of deleting it", () => {
  const existing = row({ id: "a2", question: "Gender", answer: "Female", category: "EEO", sensitive: true });
  const plan = planVaultSave([existing], [{ key: "gender", answer: null }]);
  assert.deepEqual(plan.deactivateIds, ["a2"]);
});

test("each sign-up question maps to the semantic field Fill will look for", () => {
  const expected: Record<string, string> = {
    yearsExperience: "experience.years",
    workAuthCountry: "eligibility.work_authorization",
    workAuthStatus: "eligibility.work_authorization",
    sponsorship: "eligibility.sponsorship",
    relocate: "relocation.willingness",
    startDate: "availability.start_date",
    gender: "demographic.gender",
    race: "demographic.race_ethnicity",
    veteran: "eligibility.veteran_status",
    disability: "eligibility.disability_status"
  };
  for (const [key, semanticFieldKey] of Object.entries(expected)) {
    const entry = SIGN_UP_VAULT_ENTRIES[key as keyof typeof SIGN_UP_VAULT_ENTRIES];
    const result = classifyApplicationQuestion({
      question: entry.question,
      sectionHeading: null,
      helpText: null,
      autocomplete: null,
      fieldType: "TEXT"
    });
    assert.equal(result.semanticFieldKey, semanticFieldKey, key);
  }
});

test("work authorization, sponsorship and the voluntary questions are always sensitive", () => {
  for (const key of ["workAuthCountry", "workAuthStatus", "sponsorship", "gender", "race", "veteran", "disability"] as const) {
    assert.equal(SIGN_UP_VAULT_ENTRIES[key].sensitive, true, key);
  }
  for (const key of ["yearsExperience", "proud", "relocate", "startDate"] as const) {
    assert.equal(SIGN_UP_VAULT_ENTRIES[key].sensitive, false, key);
  }
});
