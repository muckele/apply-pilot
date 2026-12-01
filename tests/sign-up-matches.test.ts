import assert from "node:assert/strict";
import { test } from "node:test";

import { jobMatchesSignUp, recommendedJobCount } from "@/lib/sign-up/matches";

const base = { title: "Senior Data Analyst", location: "Austin, TX", remoteStatus: "Hybrid", salaryMin: null, salaryMax: null };

test("a job matches when its title carries the person's role", () => {
  assert.equal(jobMatchesSignUp(base, { roles: ["Data Analyst"], remoteOnly: false, salaryMin: null }), true);
  assert.equal(jobMatchesSignUp(base, { roles: ["Product Designer"], remoteOnly: false, salaryMin: null }), false);
  assert.equal(jobMatchesSignUp(base, { roles: ["Product Designer", "Data Analyst"], remoteOnly: false, salaryMin: null }), true);
});

test("with no roles yet, every job counts", () => {
  assert.equal(jobMatchesSignUp(base, { roles: [], remoteOnly: false, salaryMin: null }), true);
});

test("a job paying less than the person's minimum does not match; unknown pay does", () => {
  const criteria = { roles: ["Data Analyst"], remoteOnly: false, salaryMin: 70_000 };
  assert.equal(jobMatchesSignUp({ ...base, salaryMin: 50_000, salaryMax: 60_000 }, criteria), false);
  assert.equal(jobMatchesSignUp({ ...base, salaryMin: 60_000, salaryMax: 80_000 }, criteria), true);
  assert.equal(jobMatchesSignUp(base, criteria), true);
});

test("remote only keeps remote jobs", () => {
  const criteria = { roles: ["Data Analyst"], remoteOnly: true, salaryMin: null };
  assert.equal(jobMatchesSignUp({ ...base, remoteStatus: "On-site" }, criteria), false);
  assert.equal(jobMatchesSignUp({ ...base, remoteStatus: "Remote" }, criteria), true);
  assert.equal(jobMatchesSignUp({ ...base, remoteStatus: null, location: "Remote - US" }, criteria), true);
});

test("how many jobs the last screen shows follows the search status", () => {
  assert.equal(recommendedJobCount("ACTIVE"), 10);
  assert.equal(recommendedJobCount("OPEN"), 5);
  assert.equal(recommendedJobCount("EXPLORING"), 3);
  assert.equal(recommendedJobCount(undefined), 5);
});
