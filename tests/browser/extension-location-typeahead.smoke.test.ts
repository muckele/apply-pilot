import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness, type StubRun } from "./extension-harness";
import { ashbyTypeaheadHtml, greenhouseTypeaheadHtml, type TypeaheadTraps } from "./typeahead-fixtures";

// The location typeahead through the unpacked extension: pressing Apply types the saved city
// into a synthetic Ashby- or Greenhouse-shaped location field, waits for the page's late
// suggestions, and picks the one saved location; with no matching suggestion the field is left
// empty for the user. Apply Pilot is the local stub; nothing leaves this computer.

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
});

after(async () => {
  await harness?.close();
});

beforeEach(() => {
  harness.employerOverrides.clear();
  for (const site of ["greenhouse", "ashby"] as const) {
    const run = harness.runs.get(RUN_IDS[site])!;
    Object.assign(run, {
      state: "READY",
      finalize: null,
      attempt: null,
      withResume: false,
      documentOverride: null,
      onDocumentRequested: null
    } satisfies Partial<StubRun>);
  }
});

type Finalize = { outcome: string; errorCode: string | null; steps: Array<{ stepKey: string; result: string }> };

function finalizedRun(runId: string): Promise<Finalize> {
  return harness.waitFor(async () => harness.runs.get(runId)?.finalize ?? null, `finalize of ${runId}`) as Promise<Finalize>;
}

function override(site: "greenhouse" | "ashby", body: string) {
  harness.employerOverrides.set(EMPLOYER_URLS[site], { headers: { "content-type": "text/html; charset=utf-8" }, body });
}

async function traps(page: Page): Promise<TypeaheadTraps> {
  return page.evaluate(() => (window as unknown as { __typeahead: TypeaheadTraps }).__typeahead);
}

function assertNothingElse(snapshot: TypeaheadTraps): void {
  assert.equal(snapshot.submit, 0);
  assert.equal(snapshot.submitClicks, 0);
  assert.equal(snapshot.requestSubmit, 0);
  assert.equal(snapshot.focus, 0);
  assert.equal(snapshot.keyboard, 0);
  assert.equal(snapshot.navigations, 0);
}

for (const [site, html, inputId, listId] of [
  ["greenhouse", greenhouseTypeaheadHtml, "candidate-location", "candidate-location-listbox"],
  ["ashby", ashbyTypeaheadHtml, "downshift-0-input", "downshift-0-menu"]
] as const) {
  test(`${site}-shaped form: Apply picks the saved location from the form's late suggestions`, async () => {
    override(site, html({ delayMs: 1_200 }));
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, `apply-${site}`);
    const finalize = await finalizedRun(RUN_IDS[site]);
    assert.equal(finalize.outcome, "COMPLETED");
    assert.ok(finalize.steps.length >= 2);
    assert.ok(finalize.steps.every((step) => step.result === "FILLED"), JSON.stringify(finalize.steps));
    assert.equal(await tab.inputValue(`#${inputId}`), "Fontana, CA");
    const snapshot = await traps(tab);
    assert.deepEqual(snapshot.picked, ["Fontana, CA"]);
    assert.deepEqual(snapshot.clicks, [`${listId}-item-0`], "the one click went to the chosen option");
    assertNothingElse(snapshot);
    assert.ok(!harness.employerRequests.some((request) => request.method !== "GET"), "nothing was sent to the employer");
    await tab.close();
  });
}

test("no matching suggestion: the location is left empty for the user, and the rest is filled", async () => {
  override("greenhouse", greenhouseTypeaheadHtml({ places: ["Fontana, Italy", "Berlin, Germany"] }));
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(finalize.outcome, "COMPLETED");
  assert.deepEqual(finalize.steps.map((step) => step.result).sort(), ["FILLED", "FILLED", "MANUAL"]);
  assert.equal(await tab.inputValue("#candidate-location"), "");
  assert.equal(await tab.inputValue("#first_name"), "Sam");
  const snapshot = await traps(tab);
  assert.deepEqual(snapshot.clicks, []);
  assert.deepEqual(snapshot.pointer, []);
  assertNothingElse(snapshot);
  await tab.close();
});
