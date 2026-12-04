import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyApplicationQuestion } from "@/lib/application-runs/question-classification";
import { normalizeText } from "@/lib/normalize";
import { WORK_AUTH_COUNTRIES } from "@/lib/sign-up/answers";
import {
  SIGN_UP_VAULT_ENTRIES,
  placeVaultEntries,
  planVaultSave,
  sponsorshipEntry,
  workAuthorizationEntry,
  type VaultRow
} from "@/lib/sign-up/vault";

function row(overrides: Partial<VaultRow> & Pick<VaultRow, "id" | "question" | "answer">): VaultRow {
  return {
    category: "GENERAL",
    normalizedQuestion: normalizeText(overrides.question),
    sensitive: false,
    isActive: true,
    ...overrides
  };
}

function classify(question: string) {
  return classifyApplicationQuestion({ question, sectionHeading: null, helpText: null, autocomplete: null, fieldType: "TEXT" });
}

test("a new answer becomes an active, unmasked row Fill can use, saved exactly as given", () => {
  const plan = planVaultSave([], [{ entry: sponsorshipEntry("United States"), answer: "No" }]);
  assert.deepEqual(plan.creates, [
    {
      category: "WORK_AUTHORIZATION",
      question: "Will you now or in the future require visa sponsorship to work in the United States?",
      normalizedQuestion: "will you now or in the future require visa sponsorship to work in the united states",
      answer: "No",
      sensitive: false,
      isActive: true
    }
  ]);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.deactivateIds, []);
});

test("\"Prefer not to say\" is an answer and is saved verbatim", () => {
  const plan = planVaultSave([], [{ entry: SIGN_UP_VAULT_ENTRIES.gender, answer: "Prefer not to say" }]);
  assert.equal(plan.creates[0]?.answer, "Prefer not to say");
  assert.equal(plan.creates[0]?.category, "EEO");
});

test("an existing row for the same question is updated in place, and a row the person masked stays masked", () => {
  const existing = row({ id: "a1", question: "Gender", answer: "Male", sensitive: true });
  const plan = planVaultSave([existing], [{ entry: SIGN_UP_VAULT_ENTRIES.gender, answer: "Female" }]);
  assert.deepEqual(plan.creates, []);
  assert.deepEqual(plan.updates, [{ id: "a1", category: "EEO", answer: "Female", isActive: true }]);
});

test("a save that confirms (the application details page) unmasks the row and turns it back on", () => {
  const masked = row({ id: "a1", category: "CONTACT", question: "City", answer: "Dallas", sensitive: true });
  const off = row({ id: "a2", category: "CONTACT", question: "Country", answer: "United States", isActive: false });
  const confirmed = row({ id: "a3", category: "CONTACT", question: "State or region", answer: "TX" });
  const plan = planVaultSave(
    [masked, off, confirmed],
    [
      { entry: SIGN_UP_VAULT_ENTRIES.city, answer: "Dallas" },
      { entry: SIGN_UP_VAULT_ENTRIES.country, answer: "United States" },
      { entry: SIGN_UP_VAULT_ENTRIES.region, answer: "TX" }
    ],
    { unmask: true }
  );
  assert.deepEqual(plan.creates, []);
  assert.deepEqual(plan.updates, [
    { id: "a1", category: "CONTACT", answer: "Dallas", isActive: true, sensitive: false },
    { id: "a2", category: "CONTACT", answer: "United States", isActive: true, sensitive: false }
  ]);
  assert.deepEqual(plan.deactivateIds, []);
});

test("where the person lives is four rows: City, State or region, Country and the Location line", () => {
  assert.deepEqual(placeVaultEntries({ city: "Dallas", region: "TX", country: "United States" }), [
    { entry: SIGN_UP_VAULT_ENTRIES.city, answer: "Dallas" },
    { entry: SIGN_UP_VAULT_ENTRIES.region, answer: "TX" },
    { entry: SIGN_UP_VAULT_ENTRIES.country, answer: "United States" },
    { entry: SIGN_UP_VAULT_ENTRIES.location, answer: "Dallas, TX" }
  ]);
  // No city or region: the Location line is the country.
  assert.equal(placeVaultEntries({ city: "", region: "", country: "Canada" })[3].answer, "Canada");
});

test("an unchanged answer makes no change", () => {
  const existing = row({ id: "a1", category: "EEO", question: "Gender", answer: "Female" });
  assert.deepEqual(planVaultSave([existing], [{ entry: SIGN_UP_VAULT_ENTRIES.gender, answer: "Female" }]), {
    creates: [],
    updates: [],
    deactivateIds: []
  });
});

test("clearing an answer turns its row off instead of deleting it", () => {
  const existing = row({ id: "a2", question: "Gender", answer: "Female", category: "EEO" });
  assert.deepEqual(planVaultSave([existing], [{ entry: SIGN_UP_VAULT_ENTRIES.gender, answer: null }]).deactivateIds, ["a2"]);
});

test("work authorization and sponsorship name the country, so Fill never uses one country's answer for another", () => {
  assert.equal(workAuthorizationEntry("United States").question, "Are you legally authorized to work in the United States?");
  assert.equal(workAuthorizationEntry("Canada").question, "Are you legally authorized to work in Canada?");
  for (const country of WORK_AUTH_COUNTRIES) {
    assert.equal(classify(workAuthorizationEntry(country).question).semanticFieldKey, "eligibility.work_authorization", country);
    assert.equal(classify(sponsorshipEntry(country).question).semanticFieldKey, "eligibility.sponsorship", country);
    assert.equal(workAuthorizationEntry(country).category, "WORK_AUTHORIZATION");
    assert.equal(sponsorshipEntry(country).category, "WORK_AUTHORIZATION");
  }
});

test("each saved question maps to the semantic field Fill looks for, in QA-1's category", () => {
  const expected: Record<string, [string, string]> = {
    yearsExperience: ["EXPERIENCE", "experience.years"],
    relocate: ["AVAILABILITY", "relocation.willingness"],
    startDate: ["AVAILABILITY", "availability.start_date"],
    salary: ["COMPENSATION", "compensation.expectation"],
    gender: ["EEO", "demographic.gender"],
    race: ["EEO", "demographic.race_ethnicity"],
    veteran: ["EEO", "eligibility.veteran_status"],
    disability: ["EEO", "eligibility.disability_status"]
  };
  for (const [key, [category, semanticFieldKey]] of Object.entries(expected)) {
    const entry = SIGN_UP_VAULT_ENTRIES[key as keyof typeof SIGN_UP_VAULT_ENTRIES];
    assert.equal(entry.category, category, key);
    assert.equal(classify(entry.question).semanticFieldKey, semanticFieldKey, key);
  }
});

test("where the person lives is saved as the CONTACT questions QA-1 reads", () => {
  assert.deepEqual(
    (["city", "region", "country", "location"] as const).map((key) => [SIGN_UP_VAULT_ENTRIES[key].category, SIGN_UP_VAULT_ENTRIES[key].question]),
    [["CONTACT", "City"], ["CONTACT", "State or region"], ["CONTACT", "Country"], ["CONTACT", "Location"]]
  );
});

test("no immigration status or citizenship question is ever saved", () => {
  const questions = Object.values(SIGN_UP_VAULT_ENTRIES).map((entry) => entry.question.toLowerCase());
  assert.equal(questions.some((question) => /status of|immigration|citizenship|visa type|work authorization status/u.test(question)), false);
});
