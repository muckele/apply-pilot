import assert from "node:assert/strict";
import { test } from "node:test";

import { screenWrittenQuestion } from "@/lib/application-runs/written-question-screen";

// Which employer questions QA-3 may draft. Since D039 the drafts are typed into the form without a
// per-answer OK, so this screen decides both what reaches Gemini and what is filled. It is an
// allow-list: only an open, essay-style question about the applicant is drafted. A closed (yes/no)
// or short-answer question, and anything sensitive, is left for the user. A false refusal only
// leaves a field blank. Every question here is synthetic.

function screen(question: string, fieldType: "TEXT" | "TEXTAREA" = "TEXTAREA") {
  return screenWrittenQuestion({ questionId: "q", question, helpText: null, sectionHeading: null, autocomplete: null, fieldType });
}

test("open, essay-style questions about the applicant are drafted", () => {
  for (const question of [
    "Why do you want to work at Synthetic Co?",
    "Why Synthetic Co?",
    "Describe a project you're proud of.",
    "Tell us about a time you improved a process.",
    "Tell us about something you've built.",
    "What is your experience with TypeScript?",
    "Describe your experience with incident response.",
    "What excites you about this role?",
    "Share an example of a hard problem you solved.",
    "Walk us through a technical decision you made.",
    "Explain how you approach code review.",
    "Anything else you'd like us to know?",
    "Is there anything else you'd like to share?"
  ]) {
    assert.equal(screen(question).kind, "draftable", question);
  }
  assert.equal(screen("What is your experience with TypeScript?", "TEXT").kind, "draftable");
});

// From the owner's first one-press Apply on an Ashby form (2026-12-03): a required long-answer
// question about experience *doing* something was left blank, because only "experience with/in/
// using/building/leading" counted as open wording.
test("questions about experience doing something, or the applicant's approach, are drafted", () => {
  for (const question of [
    "What is your experience troubleshooting technical issues, including APIs and integration setups?",
    "What is your experience managing customer escalations?",
    "Describe your experience supporting enterprise customers.",
    "What is your approach to debugging a production incident?"
  ]) {
    assert.equal(screen(question).kind, "draftable", question);
  }
});

test("experience and approach wording does not open a short or closed question", () => {
  for (const question of [
    "What is your experience level?",
    "Do you have experience troubleshooting APIs?",
    "How many years of experience troubleshooting APIs do you have?",
    "Years of experience managing teams"
  ]) {
    assert.equal(screen(question).kind, "refused", question);
  }
});

test("sensitive questions are never drafted, whatever their wording", () => {
  for (const question of [
    "Are you 18 years or older?",
    "Are you at least 18?",
    "When were you born?",
    "Where were you born?",
    "Do you identify as transgender?",
    "Do you identify as LGBTQ+?",
    "Please describe your gender identity.",
    "Are you a U.S. person as defined by ITAR?",
    "Describe any export control restrictions that apply to you.",
    "Will you now or in the future require us to file a petition on your behalf?",
    "What is your expected OTE?",
    "Desired annual base",
    "What is your current CTC?",
    "How much do you expect to earn?",
    "Tell us your total comp expectations.",
    "Have you ever been charged with a DUI?",
    "Describe any pending charges.",
    "Do you have any medical conditions we should know about?",
    "Describe any adjustments you need for the interview process.",
    "Describe your mental health history.",
    "Do you currently hold an active security clearance?",
    "Describe your security clearance.",
    "Describe your family status and dependents.",
    "Tell us about your political affiliations.",
    "Describe any non-compete agreement you are bound by.",
    "Do you have relatives working at Synthetic Co?",
    "Describe any conflicts of interest."
  ]) {
    assert.equal(screen(question).kind, "refused", question);
  }
});

test("questions the user's saved answers cover are never drafted, however they are worded", () => {
  for (const question of [
    "Do you require relocation assistance?",
    "Describe your relocation plans.",
    "What is your notice period?",
    "Tell us your earliest start date."
  ]) {
    assert.deepEqual(screen(question), { kind: "refused", reason: "SAVED_ANSWER_ONLY" }, question);
  }
});

test("closed and short-answer questions are left for the user: a résumé sentence would mislead", () => {
  for (const question of [
    "Do you have experience with Kubernetes?",
    "Have you used TypeScript in production?",
    "Are you comfortable working on call?",
    "Will you be able to work in our office twice a week?",
    "Can you start within a month?",
    "Did you graduate?",
    "Would you describe yourself as a team player?",
    "Years of experience with TypeScript",
    "How many years of TypeScript experience do you have?",
    "Which programming languages do you use?",
    "Who referred you?",
    "How did you hear about us?",
    "Please share how you heard about us and who referred you.",
    "What's your favorite book?",
    "What is your current title?"
  ]) {
    assert.equal(screen(question).kind, "refused", question);
  }
});

test("an unclassified question takes a draft only in a long-answer box", () => {
  assert.equal(screen("Why do you want to work at Synthetic Co?", "TEXT").kind, "refused");
  assert.equal(screen("Tell us about a time you improved a process.", "TEXT").kind, "refused");
});
