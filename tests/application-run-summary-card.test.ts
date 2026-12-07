import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ApplicationRunSummaryCard } from "@/components/application-run-summary-card";
import { applyStepHeading, deriveApplyProgress, type ApplyProgressInput } from "@/lib/apply-page/apply-progress";

const JOB_ID = "clz8w7m9a0001qwer1234tyui";
const input: ApplyProgressInput = {
  hasMasterResume: true, hasCurrentMatch: true, reviewSaved: true,
  resumeAttached: true, coverAttached: true, coverRequired: true,
  automationAvailable: true, run: { state: "READY", companionState: null }, runOutOfDate: false, applied: false
};

function render(overrides: Partial<ApplyProgressInput> = {}) {
  const progress = deriveApplyProgress({ ...input, ...overrides });
  return { progress, html: renderToStaticMarkup(createElement(ApplicationRunSummaryCard, { jobId: JOB_ID, progress })) };
}

test("the card links to the Apply page", () => {
  const { progress, html } = render();
  assert.match(html, new RegExp(`href="/jobs/${JOB_ID}/apply"`));
  assert.match(html, /Continue on the Apply page/);
  assert.ok(html.includes(applyStepHeading(progress.current)));
  assert.match(html, /Step 5 of 6 · Apply/);
  assert.doesNotMatch(html, /Apply Pilot browser|of 10/);
  assert.ok(html.includes(progress.now.replaceAll("'", "&#x27;")));
});

test("the card does not link to /application-runs/", () => {
  for (const overrides of [{}, { run: null }, { run: { state: "FILLING", companionState: null } }]) {
    assert.doesNotMatch(render(overrides).html, /\/application-runs\//);
  }
});
