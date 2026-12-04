import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness, type StubRun } from "./extension-harness";
import { greenhouseApplicationHtml, type GreenhouseFormOptions, type GreenhouseTraps } from "./greenhouse-fixtures";

// The owner's live run (2026-12-03, Figma on Greenhouse), replayed through the unpacked extension on
// a synthetic Greenhouse-shaped form: one press fills the phone through its intl-tel-input widget,
// the written answer, the résumé (read by its "Resume/CV" group) and "From where do you intend to
// work?" from the saved location. The react-select dropdowns stay for the user. Apply Pilot is the
// local stub; nothing leaves this computer, and nothing is submitted.

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
});

after(async () => {
  await harness?.close();
});

beforeEach(() => {
  harness.employerOverrides.clear();
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  Object.assign(run, {
    state: "READY",
    finalize: null,
    attempt: null,
    withResume: true,
    documentOverride: null,
    onDocumentRequested: null
  } satisfies Partial<StubRun>);
});

type Finalize = { outcome: string; errorCode: string | null; steps: Array<{ stepKey: string; result: string; errorCode: string | null }> };

function serve(options: GreenhouseFormOptions = {}) {
  harness.employerOverrides.set(EMPLOYER_URLS.greenhouse, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: greenhouseApplicationHtml(options)
  });
}

async function press(): Promise<{ tab: Page; finalize: Finalize; results: Map<string, { result: string; errorCode: string | null }> }> {
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await harness.waitFor(
    async () => harness.runs.get(RUN_IDS.greenhouse)?.finalize ?? null,
    "finalize of the Greenhouse run"
  ) as Finalize;
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  const fields = run.normalized!.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
  const results = new Map<string, { result: string; errorCode: string | null }>();
  for (const step of finalize.steps) {
    const key = step.stepKey.slice(step.stepKey.lastIndexOf(":") + 1);
    const field = fields.find((candidate) => candidate.normalizedFieldKey === key)!;
    results.set(field.question ?? "", { result: step.result, errorCode: step.errorCode });
  }
  return { tab, finalize, results };
}

async function attachedResume(page: Page) {
  return page.evaluate(async () => {
    const input = document.getElementById("resume") as HTMLInputElement;
    if (!input.files || input.files.length === 0) return null;
    const file = input.files[0];
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return { name: file.name, sha: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") };
  });
}

async function assertNothingSubmittedOrClicked(page: Page): Promise<void> {
  const traps = await page.evaluate(() => (window as unknown as { __greenhouse: GreenhouseTraps }).__greenhouse);
  assert.equal(traps.submit, 0, "nothing was submitted");
  assert.equal(traps.requestSubmit + traps.formSubmit, 0);
  assert.deepEqual(traps.clicks, [], "nothing was clicked");
  assert.equal(traps.navigations, 0);
  assert.ok(!harness.employerRequests.some((request) => request.method !== "GET"), "nothing was sent to the employer");
}

test("Greenhouse-shaped form: one press fills the phone, the written answer, the résumé and where the applicant will work from", async () => {
  serve();
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  assert.equal(finalize.errorCode, null);
  for (const question of [
    "First Name*",
    "Last Name*",
    "Email*",
    "Phone*",
    "Resume/CV*",
    "LinkedIn Profile*",
    "Why do you want to join Acme Synthetic?*",
    "From where do you intend to work? *"
  ]) {
    assert.equal(results.get(question)?.result, "FILLED", question);
  }
  // The answers worth most go first; the phone, whose widget reacts most, after the résumé.
  const order = [...results.keys()];
  assert.ok(order.indexOf("Why do you want to join Acme Synthetic?*") < order.indexOf("Resume/CV*"));
  assert.ok(order.indexOf("Resume/CV*") < order.indexOf("Phone*"));
  assert.equal(order.at(-1), "Phone*");

  assert.equal(await tab.inputValue("#phone"), "+1 909-555-0100", "the widget's own format of the saved number");
  assert.equal(await tab.inputValue("#question_1003"), "Fontana, CA");
  assert.match(await tab.inputValue("#question_1002"), /^I want to help Acme Synthetic/u);
  const resume = await attachedResume(tab);
  assert.ok(resume);
  assert.equal(resume.sha, createHash("sha256").update(harness.resumeBytes).digest("hex"));
  // The react-select dropdowns are left for the user (the next PR).
  assert.equal(await tab.inputValue("#candidate-location"), "");
  assert.equal(await tab.inputValue("#question_1004"), "");
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

test("a phone widget that changes the number fails only the phone; every other answer is still filled", async () => {
  serve({ phoneReaction: "drops-country-code" });
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  assert.deepEqual(results.get("Phone*"), { result: "FAILED", errorCode: "FILL_WRITE_FAILED" });
  for (const question of ["First Name*", "Resume/CV*", "Why do you want to join Acme Synthetic?*", "From where do you intend to work? *"]) {
    assert.equal(results.get(question)?.result, "FILLED", question);
  }
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

test("a phone widget that changes another question still stops the Fill there", async () => {
  serve({ phoneReaction: "touches-email-help" });
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "STOPPED_EARLY");
  assert.equal(finalize.errorCode, "FILL_UNEXPECTED_MUTATION");
  assert.deepEqual(results.get("Phone*"), { result: "FAILED", errorCode: "FILL_UNEXPECTED_MUTATION" });
  // The phone goes last, so the rest was already written before the stop.
  assert.equal(results.get("Resume/CV*")?.result, "FILLED");
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});
