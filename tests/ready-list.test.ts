import assert from "node:assert/strict";
import test from "node:test";

import { PREPARATION_GATE_BLOCKERS, type PreparationBlockingReason } from "@/lib/application-runs/preparation";
import { PREPARE_BLOCKER_COPY } from "@/lib/application-runs/blocker-copy";
import { APPLY_PAGE_GONE } from "@/lib/apply-page/apply-page-check";
import { buildReadyList, type ReadyListInput } from "@/lib/apply-page/ready-list";

const ALL_REASONS: PreparationBlockingReason[] = [
  ...PREPARATION_GATE_BLOCKERS,
  // Retired by D040; runs blocked before it may still carry it.
  "match_confidence_below_threshold",
  "automation_disabled", "automation_disabled_during_preparation", "daily_application_cap_reached",
  "ai_budget_exceeded", "ai_request_cost_limit", "ai_cost_confirmation_required", "ai_duplicate_in_progress"
];

const base: ReadyListInput = {
  fitScore: 88, hasCurrentMatch: true, resume: "ready",
  cover: "ready", coverRequired: true, fillMode: "PREPARE_ONLY", hostBlocked: false,
  details: { confirmed: 5, total: 5, missing: [] }
};

test("every blocking reason has copy", () => {
  assert.equal(ALL_REASONS.length, 12);
  assert.deepEqual(Object.keys(PREPARE_BLOCKER_COPY).sort(), [...ALL_REASONS].sort());
  for (const reason of ALL_REASONS) assert.ok(PREPARE_BLOCKER_COPY[reason].text.length > 0);
});

test("everything in order is ready, and confidence is not on the list (D040)", () => {
  const lines = buildReadyList(base);
  assert.deepEqual(lines.map((l) => l.key), [
    "fit_below_threshold", "resume_required",
    "cover_letter_required", "host_blocked", "application_details"
  ]);
  assert.ok(lines.every((l) => l.ok && !l.blocking));
  assert.equal(lines[0].text, "Fit 88 (needs 70)");
});

// D040: Fill works on A and B matches (fit 70 or more on the current reviewed match).
test("an A or a B is ready; a C or D blocks with D037's message and a way back to Jobs", () => {
  const fit = (fitScore: number) => buildReadyList({ ...base, fitScore })[0];
  for (const [score, text] of [[88, "Fit 88 (needs 70)"], [85, "Fit 85 (needs 70)"], [84, "Fit 84 (needs 70)"], [72, "Fit 72 (needs 70)"], [70, "Fit 70 (needs 70)"]] as const) {
    const line = fit(score);
    assert.deepEqual([line.ok, line.blocking, line.text, line.fix], [true, false, text, null], String(score));
  }
  for (const score of [69, 55, 54, 0]) {
    const line = fit(score);
    assert.deepEqual(
      [line.ok, line.blocking, line.text, line.fix],
      [false, true, "This may not be a good fit. Let's look at other jobs.", { label: "Go to Jobs", target: "jobs" }],
      String(score)
    );
  }
});

test("no current reviewed match blocks the fit line, however high the score, with a step-1 fix", () => {
  for (const fitScore of [95, 72, null]) {
    const line = buildReadyList({ ...base, fitScore, hasCurrentMatch: false })[0];
    assert.equal(line.key, "fit_below_threshold");
    assert.deepEqual([line.ok, line.blocking, line.text, line.fix], [
      false, true, PREPARE_BLOCKER_COPY.fit_below_threshold.text, { label: "Go to step 1", target: "step-1" }
    ], String(fitScore));
  }
  const noFit = buildReadyList({ ...base, fitScore: null })[0];
  assert.deepEqual([noFit.ok, noFit.text], [false, PREPARE_BLOCKER_COPY.fit_below_threshold.text]);
});

test("the fit copy speaks plainly about A and B, and the retired confidence copy says it no longer applies", () => {
  assert.equal(PREPARE_BLOCKER_COPY.fit_below_threshold.text, "Fill works on A and B matches. Check your match in step 1.");
  assert.doesNotMatch(PREPARE_BLOCKER_COPY.fit_below_threshold.text, /threshold|policy|85/u);
  assert.equal(
    PREPARE_BLOCKER_COPY.match_confidence_below_threshold.text,
    "An older rule on match confidence stopped this. It no longer applies, so you can prepare again."
  );
  assert.equal(PREPARE_BLOCKER_COPY.match_confidence_below_threshold.fix, null);
});

test("cover letter line only when required; missing sends to step 3", () => {
  assert.equal(buildReadyList({ ...base, coverRequired: false }).some((l) => l.key === "cover_letter_required"), false);
  const line = buildReadyList({ ...base, cover: "none" }).find((l) => l.key === "cover_letter_required");
  assert.equal(line?.blocking, true);
  assert.equal(line?.fix?.target, "step-3");
});

test("Fill on is a blocking fill_on line", () => {
  const lines = buildReadyList({ ...base, fillMode: "FILL_AND_REVIEW" });
  const line = lines.find((l) => l.key === "fill_on");
  assert.equal(line?.blocking, true);
  assert.equal(line?.ok, false);
  assert.deepEqual(line?.fix, { label: "Turn off", target: "turn-off-fill" });
  assert.equal(buildReadyList(base).some((l) => l.key === "fill_on"), false);
});

test("blocked host is a blocking line without a fix", () => {
  const line = buildReadyList({ ...base, hostBlocked: true }).find((l) => l.key === "host_blocked");
  assert.equal(line?.blocking, true);
  assert.equal(line?.fix, null);
});

test("missing details are named and never block", () => {
  const lines = buildReadyList({ ...base, details: { confirmed: 3, total: 5, missing: ["phone number", "city"] } });
  const line = lines[lines.length - 1];
  assert.equal(line.key, "application_details");
  assert.equal(line.blocking, false);
  assert.match(line.text, /phone number/);
  assert.match(line.text, /city/);
  assert.match(line.text, /Your application details/);
});

// Prepare accepts only an attached document that is ready to use (isRunDocumentCurrent), so an
// attached one that isn't ready blocks, and the line says why and where to fix it.
test("an attached résumé or cover letter that isn't ready blocks, and says why", () => {
  const line = (input: Partial<ReadyListInput>, key: "resume_required" | "cover_letter_required") =>
    buildReadyList({ ...base, ...input }).find((l) => l.key === key)!;
  const resume = line({ resume: "out_of_date" }, "resume_required");
  assert.deepEqual([resume.ok, resume.blocking, resume.text, resume.fix], [
    false, true, "Your attached résumé is out of date. Write a new one in step 3.", { label: "Go to step 3", target: "step-3" }
  ]);
  const cover = line({ cover: "out_of_date" }, "cover_letter_required");
  assert.deepEqual([cover.ok, cover.text, cover.fix?.target], [false, "Your attached cover letter is out of date. Write a new one in step 3.", "step-3"]);
  const edited = line({ resume: "needs_review" }, "resume_required");
  assert.deepEqual([edited.ok, edited.text, edited.fix?.target], [false, "Your attached résumé needs your review before it can be used. Review it in step 3.", "step-3"]);
  assert.equal(line({ cover: "needs_review" }, "cover_letter_required").text, "Your attached cover letter needs your review before it can be used. Review it in step 3.");
  const missing = line({ resume: "none" }, "resume_required");
  assert.deepEqual([missing.ok, missing.text], [false, PREPARE_BLOCKER_COPY.resume_required.text]);
});

test("the document blockers speak plainly and point to step 3", () => {
  for (const key of ["resume_required", "cover_letter_required"] as const) {
    const { text, fix } = PREPARE_BLOCKER_COPY[key];
    assert.doesNotMatch(text, /job packet|eligible|explicitly assigned/iu, key);
    assert.match(text, /step 3/u, key);
    assert.equal(fix?.target, "step-3", key);
  }
  assert.equal(PREPARE_BLOCKER_COPY.resume_required.text, "This application needs a résumé that's ready to use. Write or choose one in step 3.");
  assert.equal(PREPARE_BLOCKER_COPY.cover_letter_required.text, "This application needs a cover letter that's ready to use. Write or choose one in step 3.");
});

test("a gone employer page blocks Prepare with the reason; otherwise the list doesn't mention it", () => {
  const lines = buildReadyList({ ...base, applyPageGone: true });
  assert.deepEqual(lines.map((l) => l.key), [
    "fit_below_threshold", "resume_required", "cover_letter_required", "host_blocked", "apply_page_gone", "application_details"
  ]);
  assert.deepEqual(lines.find((l) => l.key === "apply_page_gone"), {
    key: "apply_page_gone", ok: false, text: APPLY_PAGE_GONE, fix: null, blocking: true
  });
  assert.equal(buildReadyList({ ...base, applyPageGone: false }).some((l) => l.key === "apply_page_gone"), false);
  assert.equal(buildReadyList(base).some((l) => l.key === "apply_page_gone"), false);
});
