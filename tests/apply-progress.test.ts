import assert from "node:assert/strict";
import test from "node:test";
import { APPLY_PAGE_GONE } from "@/lib/apply-page/apply-page-check";
import { applyStepHeading, deriveApplyProgress, type ApplyProgressInput } from "@/lib/apply-page/apply-progress";

const base: ApplyProgressInput = {
  hasMasterResume: true, hasCurrentMatch: true, reviewSaved: true,
  resumeAttached: true, coverAttached: true, coverRequired: true,
  automationAvailable: true, run: null, runOutOfDate: false, applied: false,
};
const derive = (o: Partial<ApplyProgressInput>) => deriveApplyProgress({ ...base, ...o });

test("unscored job is step 1", () => {
  const p = derive({ hasCurrentMatch: false, reviewSaved: false });
  assert.equal(p.current, 1);
  assert.equal(p.now, "Check my match");
  assert.equal(p.next, "Your experience");
  assert.deepEqual(p.steps.map((s) => s.state), ["now", ...Array(5).fill("later")]);
});

test("missing master resume holds step 1 with a prompt", () => {
  const p = derive({ hasMasterResume: false, hasCurrentMatch: false });
  assert.equal(p.current, 1);
  assert.equal(p.now, "Add your master résumé first, so Apply Pilot can check your match.");
});

test("scored but unreviewed is step 2", () => {
  const p = derive({ reviewSaved: false });
  assert.equal(p.current, 2);
  assert.equal(p.steps[0].state, "done");
});

test("saved review without documents is step 3", () => {
  const p = derive({ resumeAttached: false, coverAttached: false });
  assert.equal(p.current, 3);
  assert.equal(p.now, "Write my résumé and cover letter, review them");
  assert.equal(p.next, "Prepare");
});

test("cover letter only blocks step 3 when required", () => {
  assert.equal(derive({ coverAttached: false, coverRequired: true }).current, 3);
  assert.equal(derive({ coverAttached: false, coverRequired: false }).current, 4);
});

test("documents attached waits at step 4 until the run is ready", () => {
  assert.equal(derive({}).current, 4);
  assert.equal(derive({ run: { state: "PREPARING", companionState: null } }).current, 4);
});

test("the guide is the one-press flow: six steps, with Apply as step 5 (QA-5)", () => {
  const p = derive({ run: { state: "READY", companionState: null } });
  assert.equal(p.current, 5);
  assert.deepEqual(p.steps.map((s) => s.name), ["Your match", "Your experience", "Your documents", "Prepare", "Apply", "Record it"]);
  assert.deepEqual(p.steps.map((s) => s.state), ["done", "done", "done", "done", "now", "later"]);
  assert.equal(applyStepHeading(p.current), "Step 5 of 6 · Apply");
  assert.equal(p.now, "Press Apply Now. The employer's form opens in a new tab and fills itself. Check it, then press the employer's Submit.");
  assert.equal(p.next, "Record it");
  const guide = JSON.stringify(p);
  for (const companion of [/Apply Pilot browser/, /Open and read the form/, /Check the answers/, /of 10/]) {
    assert.doesNotMatch(guide, companion);
  }
});

test("on a site Apply Pilot can't fill, step 5 says to copy the answers instead", () => {
  const run = { state: "READY", companionState: null };
  const p = derive({ siteSupported: false, run });
  assert.equal(p.current, 5);
  assert.equal(p.now, "Apply Pilot can't fill this site yet. Open the employer's form from step 5, copy your answers from Apply on my own, then press the employer's Submit.");
  assert.match(derive({ siteSupported: true, run }).now, /fills itself/);
});

test("a run prepared with things to check is step 5 too", () => {
  // Prepare commits REVIEW_REQUIRED whenever the plan has evidence gaps; Apply fills it all the same.
  assert.equal(derive({ run: { state: "REVIEW_REQUIRED", companionState: null } }).current, 5);
  for (const state of ["DRAFT", "BLOCKED", "FAILED"]) assert.equal(derive({ run: { state, companionState: null } }).current, 4, state);
});

test("a prepared run whose documents changed goes back to step 4 and says to prepare again", () => {
  for (const state of ["READY", "REVIEW_REQUIRED"]) {
    const p = derive({ run: { state, companionState: null }, runOutOfDate: true });
    assert.equal(p.current, 4, state);
    assert.equal(p.now, "Your résumé, cover letter or this job's link changed after Prepare. Press Prepare again.", state);
  }
  // Once the form is being filled (or filled), the run is past the point where Prepare again applies.
  for (const state of ["FILLING", "READY_FOR_USER_SUBMISSION"]) {
    assert.equal(derive({ run: { state, companionState: null }, runOutOfDate: true }).current, 5, state);
  }
});

const withRun = (state: string, companionState: string | null = null) => derive({ run: { state, companionState } });

test("step 5's status line follows the run while the form is filled and checked", () => {
  assert.equal(withRun("FILLING").current, 5);
  assert.equal(withRun("FILLING").now, "Apply Pilot is filling the employer's form in the other tab.");
  for (const run of [withRun("READY_FOR_USER_SUBMISSION"), withRun("READY", "HUMAN_ONLY")]) {
    assert.equal(run.current, 5);
    assert.equal(run.now, "Filled. Check the form in the other tab, finish anything left, then press the employer's Submit yourself.");
    assert.equal(run.next, "Record it");
  }
  for (const companionState of ["CONTROL_READY", "TARGET_OPEN", "HANDOFF_PENDING"]) {
    assert.equal(withRun("READY", companionState).current, 5, companionState);
  }
});

test("applied marks all six done", () => {
  const p = derive({ applied: true });
  assert.equal(p.current, 6);
  assert.equal(p.next, null);
  assert.equal(p.now, "You applied. Nothing left to do.");
  assert.ok(p.steps.every((s) => s.state === "done"));
  assert.equal(p.steps.length, 6);
});

test("COMPLETED_BY_USER marks six done", () => {
  const p = withRun("COMPLETED_BY_USER");
  assert.equal(p.current, 6);
  assert.equal(p.next, null);
  assert.ok(p.steps.every((s) => s.state === "done"));
});

test("a cancelled run goes back to step 4 and says so", () => {
  const p = withRun("CANCELLED");
  assert.equal(p.current, 4);
  assert.equal(p.now, "This application was stopped. Prepare it again to start over.");
});

test("without application automation, step 4 on points to Apply on my own instead of Prepare", () => {
  const own = derive({ automationAvailable: false });
  assert.equal(own.current, 4);
  assert.equal(own.now, "Apply on your own with your documents: open Apply on my own.");
  assert.equal(own.next, null);
  assert.equal(own.applyOnYourOwn, true);
  assert.equal(derive({ automationAvailable: false, run: { state: "READY", companionState: null } }).applyOnYourOwn, true, "a run left from before");
  // Before step 4 the earlier steps still lead.
  const writing = derive({ automationAvailable: false, resumeAttached: false });
  assert.equal(writing.current, 3);
  assert.equal(writing.now, "Write my résumé and cover letter, review them");
  assert.equal(writing.applyOnYourOwn, false);
  // With automation, step 4 is Prepare; once applied, nothing is left either way.
  assert.equal(derive({}).applyOnYourOwn, false);
  assert.equal(derive({}).now, "Fix anything on the ready list, then Allow and prepare");
  const applied = derive({ automationAvailable: false, applied: true });
  assert.equal(applied.now, "You applied. Nothing left to do.");
  assert.equal(applied.applyOnYourOwn, false);
});

test("a gone employer page says so from step 4 on, in place of Prepare or Apply", () => {
  assert.equal(derive({ applyPageGone: true }).now, APPLY_PAGE_GONE);
  for (const state of ["READY", "REVIEW_REQUIRED"]) {
    const p = derive({ run: { state, companionState: null }, applyPageGone: true });
    assert.equal(p.current, 5, state);
    assert.equal(p.now, APPLY_PAGE_GONE, state);
  }
  assert.equal(derive({ automationAvailable: false, applyPageGone: true }).now, APPLY_PAGE_GONE, "Apply on my own would open the same page");
  assert.equal(derive({ resumeAttached: false, applyPageGone: true }).now, "Write my résumé and cover letter, review them", "earlier steps keep their own text");
  assert.equal(derive({ applied: true, applyPageGone: true }).now, "You applied. Nothing left to do.");
  assert.equal(derive({ applyPageGone: false }).now, "Fix anything on the ready list, then Allow and prepare");
});
