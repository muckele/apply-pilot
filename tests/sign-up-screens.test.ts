import assert from "node:assert/strict";
import { test } from "node:test";

import {
  SIGN_UP_CHAPTERS,
  SIGN_UP_SCREENS,
  isSignUpScreenKey,
  nextScreen,
  previousScreen,
  progressFor
} from "@/lib/sign-up/screens";

test("the four chapters are named on the progress bar", () => {
  assert.deepEqual([...SIGN_UP_CHAPTERS], ["Where you are", "What you want", "Your background", "Questions employers ask"]);
});

test("the main path follows spec §3 in order", () => {
  const ctx = { signedIn: true, resumeChoice: "upload" as const, employerChoice: "now" as const };
  const path = ["work-status"];
  let key = nextScreen("work-status", ctx);
  while (key) {
    path.push(key);
    key = nextScreen(key, ctx);
  }
  assert.deepEqual(path, [
    "work-status", "search-status", "priorities", "save",
    "roles", "where", "salary", "match-count",
    "resume-fork", "resume-upload", "details", "experience", "proud",
    "employer-intro", "work-auth", "sponsorship", "start", "gender", "race", "veteran", "disability",
    "pain-points", "chrome", "finding", "jobs"
  ]);
});

test("sign-in gates everything after screen 4", () => {
  assert.equal(nextScreen("priorities", { signedIn: false }), "save");
  assert.equal(nextScreen("save", { signedIn: false }), null);
  assert.equal(nextScreen("save", { signedIn: true }), "roles");
});

test("the résumé fork opens the builder or the upload, and Skip goes to details", () => {
  assert.equal(nextScreen("resume-fork", { signedIn: true, resumeChoice: "build" }), "build-job");
  assert.equal(nextScreen("resume-fork", { signedIn: true, resumeChoice: "upload" }), "resume-upload");
  assert.equal(nextScreen("resume-fork", { signedIn: true, resumeChoice: "keep" }), "resume-upload");
  assert.equal(nextScreen("resume-fork", { signedIn: true }), "details");
});

test("the builder loops over earlier jobs and returns to details", () => {
  const ctx = { signedIn: true, resumeChoice: "build" as const };
  assert.equal(nextScreen("build-job", ctx), "build-did");
  assert.equal(nextScreen("build-did", ctx), "build-more");
  assert.equal(nextScreen("build-more", { ...ctx, buildMore: true }), "build-job");
  assert.equal(nextScreen("build-more", { ...ctx, buildMore: false }), "build-education");
  assert.equal(nextScreen("build-education", ctx), "build-skills");
  assert.equal(nextScreen("build-skills", ctx), "build-review");
  assert.equal(nextScreen("build-review", ctx), "details");
});

test("Later, and Skip all on a voluntary question, go straight to the payoff", () => {
  assert.equal(nextScreen("employer-intro", { signedIn: true, employerChoice: "later" }), "pain-points");
  assert.equal(nextScreen("employer-intro", { signedIn: true }), "pain-points");
  for (const key of ["gender", "race", "veteran", "disability"] as const) {
    assert.equal(nextScreen(key, { signedIn: true, employerChoice: "now", skipDemographics: true }), "pain-points");
  }
});

test("Back follows the branch the person took", () => {
  assert.equal(previousScreen("work-status", { signedIn: false }), null);
  assert.equal(previousScreen("save", { signedIn: false }), "priorities");
  assert.equal(previousScreen("roles", { signedIn: true }), "save");
  assert.equal(previousScreen("resume-fork", { signedIn: true }), "match-count");
  assert.equal(previousScreen("details", { signedIn: true, resumeChoice: "build" }), "build-review");
  assert.equal(previousScreen("details", { signedIn: true, resumeChoice: "upload" }), "resume-upload");
  assert.equal(previousScreen("details", { signedIn: true }), "resume-fork");
  assert.equal(previousScreen("build-job", { signedIn: true, resumeChoice: "build", jobsEntered: 1 }), "resume-fork");
  assert.equal(previousScreen("build-job", { signedIn: true, resumeChoice: "build", jobsEntered: 2 }), "build-more");
  assert.equal(previousScreen("pain-points", { signedIn: true, employerChoice: "later" }), "employer-intro");
  assert.equal(previousScreen("pain-points", { signedIn: true, employerChoice: "now" }), "disability");
  assert.equal(previousScreen("pain-points", { signedIn: true, employerChoice: "now", skipDemographics: true }), "gender");
});

test("progress fills chapter by chapter, with screen 4 after chapter 1 and the payoff complete", () => {
  assert.deepEqual(progressFor("work-status"), { chapter: 0, done: [false, false, false, false] });
  assert.deepEqual(progressFor("save"), { chapter: 1, done: [true, false, false, false] });
  assert.deepEqual(progressFor("build-skills"), { chapter: 2, done: [true, true, false, false] });
  assert.deepEqual(progressFor("veteran"), { chapter: 3, done: [true, true, true, false] });
  assert.deepEqual(progressFor("jobs"), { chapter: 4, done: [true, true, true, true] });
});

test("every screen but sign-in can be skipped", () => {
  const required = SIGN_UP_SCREENS.filter((screen) => !screen.optional).map((screen) => screen.key);
  assert.deepEqual(required, ["save"]);
});

test("isSignUpScreenKey accepts only known keys", () => {
  assert.equal(isSignUpScreenKey("roles"), true);
  assert.equal(isSignUpScreenKey("admin"), false);
  assert.equal(isSignUpScreenKey(undefined), false);
});
