import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_PRIORITIES,
  echoLine,
  mergeTargetSearches,
  planLine,
  profileReadiness,
  signUpSaveSchema
} from "@/lib/sign-up/answers";

test("mergeTargetSearches replaces the old role entries and keeps the person's free searches", () => {
  assert.deepEqual(
    mergeTargetSearches(["Data Analyst", "sql remote"], ["Data Analyst"], ["BI Analyst"]),
    ["BI Analyst", "sql remote"]
  );
});

test("mergeTargetSearches leaves the saved list exactly as it was when the roles did not change", () => {
  const existing = ["sql remote", "Data Analyst", "Analytics Engineer"];
  assert.deepEqual(mergeTargetSearches(existing, ["Analytics Engineer", "Data Analyst"], ["Analytics Engineer", "Data Analyst"]), existing);
});

test("mergeTargetSearches never lists a search twice, whatever its case", () => {
  assert.deepEqual(mergeTargetSearches(["data analyst"], [], ["Data Analyst"]), ["Data Analyst"]);
});

test("echoLine repeats the person's own priorities back, and nothing else", () => {
  assert.equal(echoLine(["MOVE_UP", "HIGHER_PAY"]), "Got it: a move up and higher pay.");
  assert.equal(echoLine(["FIRST_JOB", "REMOTE", "STABILITY"]), "Got it: a first full-time job, remote work and stability.");
  assert.equal(echoLine([]), null);
  assert.equal(echoLine(undefined), null);
});

test("planLine is advice from the search status, with no invented numbers", () => {
  for (const status of ["ACTIVE", "OPEN", "EXPLORING", undefined]) {
    const line = planLine(status);
    assert.match(line, /every day/);
    assert.doesNotMatch(line, /\d/);
  }
  assert.notEqual(planLine("ACTIVE"), planLine("EXPLORING"));
});

test("profileReadiness counts the real parts of the profile", () => {
  const empty = profileReadiness({ answers: {}, hasMasterResume: false, missingRequiredDetails: 4 });
  assert.equal(empty.done, 0);
  assert.equal(empty.total, 6);
  const full = profileReadiness({
    answers: {
      roles: ["Data Analyst"],
      workStyle: "REMOTE",
      yearsExperience: 3,
      workAuthorized: "Yes",
      sponsorship: "No"
    },
    hasMasterResume: true,
    missingRequiredDetails: 0
  });
  assert.deepEqual(full, { done: 6, total: 6, missing: [] });
});

test("the save schema accepts only offered answers on sensitive screens", () => {
  assert.equal(signUpSaveSchema.safeParse({ screen: "sponsorship", country: "United States", answer: "No" }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "sponsorship", country: "United States", answer: "Probably" }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "gender", answer: "Prefer not to say" }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "gender", answer: null }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "work-auth", country: "United States", answer: "Yes" }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "work-auth", country: "United States", answer: "H-1B" }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "work-auth", country: "Mars", answer: "Yes" }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "sponsorship", country: "Canada", answer: "No" }).success, true);
});

test("the save schema bounds roles, places and salary", () => {
  assert.equal(signUpSaveSchema.safeParse({ screen: "roles", roles: ["Data Analyst"] }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "roles", roles: Array.from({ length: 17 }, (_, i) => `Role ${i}`) }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "where", workStyle: "HYBRID", places: ["Austin, TX"] }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "where", workStyle: "MARS", places: [] }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "salary", salaryMin: 70000, salaryMax: null }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "salary", salaryMin: -1, salaryMax: null }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "save", termsAccepted: true }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "save", termsAccepted: false }).success, false);
});

test("at most three priorities", () => {
  assert.equal(MAX_PRIORITIES, 3);
});

test("the save schema checks the profile's own sign-up answers against the offered options", () => {
  assert.equal(signUpSaveSchema.safeParse({ screen: "where-you-are", workStatus: "STUDENT" }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "where-you-are", workStatus: "ASTRONAUT" }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "where-you-are", priorities: ["MOVE_UP", "HIGHER_PAY", "STABILITY", "REMOTE"] }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "pain-points", painPoints: ["SLOW_FORMS"] }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "pain-points", painPoints: ["BORED"] }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "experience", yearsExperience: 3, experienceLevel: "MID" }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "experience", yearsExperience: 3, experienceLevel: "WIZARD" }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "step", step: "roles" }).success, true);
  assert.equal(signUpSaveSchema.safeParse({ screen: "step", step: "admin" }).success, false);
  assert.equal(signUpSaveSchema.safeParse({ screen: "complete" }).success, true);
});
