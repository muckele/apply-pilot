import assert from "node:assert/strict";
import test from "node:test";

import type { EvidenceReviewGap } from "@/lib/jobs/evidence-correction-review";
import { askedInStepTwo } from "@/lib/jobs/tailor-decisions";
import type { SavedExperienceAnswer } from "@/lib/saved-answers/matching";
import { suggestSavedAnswers } from "@/lib/saved-answers/suggest";
import { SIGN_UP_VAULT_ENTRIES } from "@/lib/sign-up/vault";

// D041: which saved answers step 2 of a job shows. Synthetic data only.

const gap = (id: string, requirement: string, missingKeywords: string[] = []): EvidenceReviewGap =>
  ({ id, requirement, jobRef: null, missingKeywords });
const saved = (id: string, answer: string, over: Partial<SavedExperienceAnswer> = {}): SavedExperienceAnswer =>
  ({ id, question: `Question ${id}`, answer, skills: ["Salesforce"], updatedAt: "2026-12-01T00:00:00.000Z", ...over });
const review = (gaps: EvidenceReviewGap[], facts: string[] = [], uncheckedRequirements: EvidenceReviewGap[] = []) => ({
  gaps,
  uncheckedRequirements,
  acceptedFacts: facts.map((fact, index) => ({
    factId: `fact:${index}`, originGapId: null, fact, provenance: { kind: "OWNER_ATTESTED" as const, ownerAttested: true as const },
    reuseScope: "JOB_ONLY" as const, masterProfileOptIn: false as const
  }))
});
const CRM = [gap("gap:0", "Salesforce  administration", ["Salesforce"])];
const LONG = "Ran Salesforce reports for a sales team of twelve people every single week. ".repeat(3).trim();
const NEVER_ENDS = `Ran Salesforce ${"and then more reports ".repeat(12)}for the team.`;

test("step 2 asks the gaps first, then what wasn't checked, each text once", () => {
  const asked = askedInStepTwo(review([gap("gap:0", "SQL"), gap("gap:1", "  Vendor \n reviews ")], [], [gap("requirement:4", "SQL"), gap("requirement:5", "Kubernetes")]));
  assert.deepEqual(asked.map(({ key, gap: item }) => [key, item.id]), [["SQL", "gap:0"], ["Vendor reviews", "gap:1"], ["Kubernetes", "requirement:5"]]);
});

test("a saved answer that fits comes back with only what the page shows", () => {
  const found = suggestSavedAnswers(review([gap("gap:0", "SQL"), ...CRM]), [saved("a", "Ran Salesforce reports weekly.")]);
  assert.deepEqual(found, [{ key: "Salesforce administration", text: "Ran Salesforce reports weekly.", fit: "whole", same: false, sure: true }]);
});

test("a long answer is shortened by whole sentences, or offered in full when none fits", () => {
  const [short] = suggestSavedAnswers(review(CRM), [saved("a", LONG)]);
  assert.equal(short!.fit, "shortened");
  assert.ok(short!.text.length <= 200 && short!.text.endsWith("every single week."));
  assert.deepEqual(suggestSavedAnswers(review(CRM), [saved("a", NEVER_ENDS)]), [{ key: "Salesforce administration", text: NEVER_ENDS, fit: "none", same: false, sure: false }]);
});

test("a shortened answer needs a new yes: what was left out can change what it says", () => {
  const exercise = `Ran the Salesforce admin desk for 40 reps ${"and their managers ".repeat(6)}at Contoso. That was a six-week classroom exercise with a practice account.`;
  const [short] = suggestSavedAnswers(review(CRM), [saved("a", exercise, { question: "Salesforce administration" })]);
  assert.deepEqual([short!.fit, short!.same, short!.sure], ["shortened", true, false]);
});

test("an answer that doesn't name the skill comes back for the user to confirm", () => {
  const [found] = suggestSavedAnswers(review(CRM), [saved("a", "Managed 3,000 accounts for a sales team.")]);
  assert.deepEqual([found!.fit, found!.sure], ["whole", false]);
});

test("a shortened answer that would need fixing is offered in full instead", () => {
  const quoted = `My lead wrote "the Salesforce reports were the best we had. ${"They helped the whole team every week. ".repeat(5)}"`;
  assert.equal(suggestSavedAnswers(review(CRM), [saved("a", quoted)])[0]?.fit, "none");
});

test("an answer that says no, is personal, or needs fixing never comes back", () => {
  for (const answer of [
    "I haven't used Salesforce.", "I have never used Salesforce.", "Ran reports. No Salesforce experience.",
    "I am authorized to work in the US.", "Ran Salesforce. My salary was 90k.", "Ran Salesforce for [X] people.", "Tell them you ran Salesforce."
  ]) {
    assert.deepEqual(suggestSavedAnswers(review(CRM), [saved("a", answer)]), [], answer);
  }
  assert.deepEqual(suggestSavedAnswers(review(CRM), [saved("a", "Yes", { question: "Are you a veteran?" })]), []);
  // The next best answer is used in its place.
  assert.equal(suggestSavedAnswers(review(CRM), [
    saved("no", "I haven't used Salesforce.", { updatedAt: "2026-12-20T00:00:00.000Z" }), saved("yes", "Ran Salesforce.")
  ])[0]?.text, "Ran Salesforce.");
});

test("an answer about work with pay or visas comes back", () => {
  const asked = [gap("gap:0", "Experience processing visa applications", ["visa applications"])];
  const answer = saved("a", "Processed visa applications for 30 clients.", { question: "Experience processing visa applications", skills: [] });
  assert.deepEqual(suggestSavedAnswers(review(asked), [answer]).map(({ text }) => text), ["Processed visa applications for 30 clients."]);
  assert.deepEqual(suggestSavedAnswers(review(asked), [saved("b", "Yes, on an H-1B.", { question: answer.question })]), []);
});

test("an answer this job already has isn't offered again", () => {
  assert.deepEqual(suggestSavedAnswers(review(CRM, ["ran  Salesforce reports weekly."]), [saved("a", "Ran Salesforce reports weekly.")]), []);
  const fitted = suggestSavedAnswers(review(CRM), [saved("a", LONG)])[0]!.text;
  assert.deepEqual(suggestSavedAnswers(review(CRM, [fitted]), [saved("a", LONG)]), []);
});

test("the sign-up's own answers stay out of step 2 unless the user tags one with a skill", () => {
  const years = { question: SIGN_UP_VAULT_ENTRIES.yearsExperience.question, skills: [] };
  assert.deepEqual(suggestSavedAnswers(review([gap("gap:0", years.question)]), [saved("a", "7", years)]), []);
  const proud = { question: SIGN_UP_VAULT_ENTRIES.proud.question };
  assert.equal(suggestSavedAnswers(review(CRM), [saved("a", "Built our Salesforce desk.", proud)]).length, 1);
});
