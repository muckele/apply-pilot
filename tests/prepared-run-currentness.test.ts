import assert from "node:assert/strict";
import test from "node:test";

import { preparedRunOutOfDate, type PreparedRunDocuments } from "@/lib/apply-page/prepared-run-currentness";

// Synthetic ids and hashes only.
const RESUME_HASH = "a".repeat(64);
const COVER_HASH = "b".repeat(64);

const PREPARED: PreparedRunDocuments = {
  state: "READY",
  resumeVersionId: "resume-v1",
  resumeContentHash: RESUME_HASH,
  coverLetterVersionId: "cover-v1",
  coverLetterContentHash: COVER_HASH,
  currentResumeHash: RESUME_HASH,
  currentCoverLetterHash: COVER_HASH,
  applyHost: "jobs.lever.co",
  jobApplyHost: "jobs.lever.co"
};
const ATTACHED = { resumeVersionId: "resume-v1", coverLetterVersionId: "cover-v1" };
const READY = { resume: "ready", cover: "ready" } as const;

test("a prepared run with the documents still attached and unchanged is current", () => {
  assert.equal(preparedRunOutOfDate(PREPARED, ATTACHED, READY), false);
  assert.equal(preparedRunOutOfDate({ ...PREPARED, state: "REVIEW_REQUIRED" }, ATTACHED, READY), false);
});

test("a run prepared for another address than the job's link leads to now is out of date", () => {
  // Greenhouse jobs prepared before 2026-12-18 were aimed at an address that only redirects.
  const moved = { ...PREPARED, applyHost: "boards.greenhouse.io", jobApplyHost: "job-boards.greenhouse.io" };
  assert.equal(preparedRunOutOfDate(moved, ATTACHED, READY), true);
  assert.equal(preparedRunOutOfDate({ ...moved, state: "READY_FOR_USER_SUBMISSION" }, ATTACHED, READY), false);
  // A job whose link can't be read now says nothing about the run.
  assert.equal(preparedRunOutOfDate({ ...moved, jobApplyHost: null }, ATTACHED, READY), false);
});

test("no run is never out of date", () => {
  assert.equal(preparedRunOutOfDate(null, ATTACHED, READY), false);
});

test("a newly attached résumé or cover letter puts the prepared run out of date", () => {
  assert.equal(preparedRunOutOfDate(PREPARED, { ...ATTACHED, resumeVersionId: "resume-v2" }, READY), true);
  assert.equal(preparedRunOutOfDate(PREPARED, { ...ATTACHED, coverLetterVersionId: "cover-v2" }, READY), true);
  assert.equal(preparedRunOutOfDate(PREPARED, { ...ATTACHED, coverLetterVersionId: null }, { resume: "ready", cover: "none" }), true);
  const noCover = { ...PREPARED, coverLetterVersionId: null, coverLetterContentHash: null, currentCoverLetterHash: null };
  assert.equal(preparedRunOutOfDate(noCover, ATTACHED, READY), true, "a cover letter attached after Prepare");
  assert.equal(preparedRunOutOfDate(noCover, { ...ATTACHED, coverLetterVersionId: null }, { resume: "ready", cover: "none" }), false);
});

test("a document edited in place, or gone, after Prepare puts the run out of date", () => {
  assert.equal(preparedRunOutOfDate({ ...PREPARED, currentResumeHash: "c".repeat(64) }, ATTACHED, READY), true);
  assert.equal(preparedRunOutOfDate({ ...PREPARED, currentCoverLetterHash: "c".repeat(64) }, ATTACHED, READY), true);
  assert.equal(preparedRunOutOfDate({ ...PREPARED, currentResumeHash: null }, ATTACHED, READY), true);
  assert.equal(preparedRunOutOfDate({ ...PREPARED, currentCoverLetterHash: null }, ATTACHED, READY), true);
});

test("a captured document that is no longer ready (its evidence moved on) puts the run out of date", () => {
  assert.equal(preparedRunOutOfDate(PREPARED, ATTACHED, { resume: "out_of_date", cover: "ready" }), true);
  assert.equal(preparedRunOutOfDate(PREPARED, ATTACHED, { resume: "ready", cover: "needs_review" }), true);
});

test("only a prepared run waiting for Apply is ever out of date", () => {
  const moved = { ...ATTACHED, resumeVersionId: "resume-v2" };
  for (const state of ["DRAFT", "PREPARING", "BLOCKED", "FAILED", "FILLING", "READY_FOR_USER_SUBMISSION", "COMPLETED_BY_USER", "CANCELLED"]) {
    assert.equal(preparedRunOutOfDate({ ...PREPARED, state }, moved, READY), false, state);
  }
});
