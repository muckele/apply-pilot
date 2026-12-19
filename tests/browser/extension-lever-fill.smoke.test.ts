import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness, type StubRun } from "./extension-harness";
import { leverApplicationHtml, leverCard, type LeverFormOptions } from "./lever-fixtures";

// Lever's real markup through the unpacked extension. On 2026-12-18 six saved copies of public
// Lever forms were all refused whole ("couldn't fill this form"): their questions are tied to
// nothing a browser knows about, and one dropdown can list thousands of schools.

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
});

after(async () => {
  await harness?.close();
});

beforeEach(() => {
  harness.employerOverrides.clear();
  Object.assign(harness.runs.get(RUN_IDS.lever)!, {
    state: "READY", finalize: null, attempt: null, normalized: null, withResume: true, documentOverride: null,
    onDocumentRequested: null, savedButUnusable: []
  } satisfies Partial<StubRun>);
});

type Finalize = { outcome: string; errorCode: string | null; steps: Array<{ stepKey: string; result: string; errorCode: string | null }> };
type ReadField = {
  question: string | null; fieldType: string; required: boolean; normalizedFieldKey: string; semanticFieldKey: string | null;
  choices: Array<{ label: string }>;
};

async function press(options: LeverFormOptions = {}) {
  harness.employerOverrides.set(EMPLOYER_URLS.lever, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: leverApplicationHtml(options)
  });
  const tab = await harness.pressApply(await harness.openApplyPage(), "apply-lever");
  const finalize = await harness.waitFor(
    async () => harness.runs.get(RUN_IDS.lever)?.finalize ?? null,
    "finalize of the Lever run"
  ) as Finalize;
  const fields = harness.runs.get(RUN_IDS.lever)!.normalized!.snapshot.forms
    .flatMap((form) => form.sections.flatMap((section) => section.fields)) as unknown as ReadField[];
  const byQuestion = new Map(fields.map((field) => [field.question ?? "", field]));
  const results = new Map(finalize.steps.map((step) => {
    const key = step.stepKey.slice(step.stepKey.lastIndexOf(":") + 1);
    return [fields.find((field) => field.normalizedFieldKey === key)!.question ?? "", step.result];
  }));
  return { tab, finalize, fields, byQuestion, results };
}

const value = (tab: Page, name: string) => tab.inputValue(`input[name="${name}"], textarea[name="${name}"]`);

async function assertNothingSubmitted(tab: Page) {
  assert.deepEqual(await tab.evaluate(() => {
    const scope = window as unknown as Record<string, number>;
    return [scope.__submitEvents, scope.__submitClicks, scope.__formSubmitCalls];
  }), [0, 0, 0]);
  assert.ok(!harness.employerRequests.some((request) => request.method !== "GET"), "nothing was sent to the employer");
}

test("a Lever form is read by the questions printed beside its fields", async () => {
  const { tab, byQuestion } = await press();
  const shape = (question: string) => {
    const field = byQuestion.get(question);
    // A reading keeps its choices in no particular order, so they are compared as a set.
    const labels = field?.choices.map((choice) => choice.label) ?? [];
    return field ? [field.fieldType, field.required, labels.sort()] : null;
  };
  assert.deepEqual(shape("Full name"), ["TEXT", true, []]);
  assert.deepEqual(shape("Phone"), ["TEXT", true, []]);
  assert.deepEqual(shape("Why this team?"), ["TEXTAREA", true, []]);
  assert.deepEqual(shape("Are you legally authorized to work in the United States?"), ["RADIO_GROUP", true, ["No", "Yes"]]);
  assert.deepEqual(shape("Which languages do you speak?"), ["CHECKBOX_GROUP", true, ["English", "Spanish"]]);
  assert.deepEqual(shape("I acknowledge that interviews must not be recorded."),
    ["SELECT_ONE", true, ["No, I do not acknowledge this.", "Select...", "Yes, I acknowledge this."]]);
  assert.equal(shape("Resume/CV")?.[0], "FILE_UPLOAD");
  assert.equal(byQuestion.get("Gender")?.fieldType, "SELECT_ONE");
  assert.equal(byQuestion.get("Pronouns")?.fieldType, "CHECKBOX_GROUP");
  await tab.close();
});

test("one press fills a Lever form: contact details, links, radio answers, the written answer and the résumé", async () => {
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  for (const question of [
    "Full name", "Email", "Phone", "LinkedIn URL", "Why this team?", "Resume/CV",
    "Are you legally authorized to work in the United States?",
    "Will you now or in the future require visa sponsorship?"
  ]) assert.equal(results.get(question), "FILLED", question);

  assert.equal(await value(tab, "name"), "Sam Synthetic");
  assert.equal(await value(tab, "email"), "sam.synthetic@example.com");
  assert.equal(await value(tab, "urls[LinkedIn]"), "https://www.linkedin.com/in/sam-synthetic");
  assert.equal(await tab.isChecked(`input[name="${leverCard.CARD}[field1]"][value="Yes"]`), true);
  assert.equal(await tab.isChecked(`input[name="${leverCard.CARD}[field2]"][value="No"]`), true);
  const sha = await tab.evaluate(async () => {
    const file = (document.getElementById("resume-upload-input") as HTMLInputElement).files![0];
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  });
  assert.equal(sha, createHash("sha256").update(harness.resumeBytes).digest("hex"));

  // Lever reads the résumé itself and fills only what is still empty.
  await tab.waitForTimeout(600);
  assert.equal(await value(tab, "name"), "Sam Synthetic", "Lever's own résumé reading never replaces an answer");
  assert.equal(await value(tab, "email"), "sam.synthetic@example.com");
  await assertNothingSubmitted(tab);
  await tab.close();
});

test("Lever's location box clears itself without a pick from its own list, so it is left for the user", async () => {
  const { tab, byQuestion, results } = await press({ parsed: {} });
  assert.equal(byQuestion.get("Current location")?.fieldType, "UNSUPPORTED");
  assert.equal(results.has("Current location"), false);
  assert.equal(await value(tab, "location"), "");
  await tab.close();
});

test("a dropdown with thousands of options is left for the user and costs no other field", async () => {
  const { tab, finalize, byQuestion, results } = await press({ schools: 3302 });
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  assert.equal(byQuestion.get("Which school do you attend?")?.fieldType, "UNSUPPORTED");
  assert.equal(results.get("Full name"), "FILLED");
  await tab.close();
});

test("a question that could belong to more than one Lever field is never guessed", async () => {
  const twoLabels = '<li class="application-question custom-question"><div><div class="application-label"><div class="text">First question</div></div><div class="application-label"><div class="text">Second question</div></div><div class="application-field"><input type="text" name="cards[b][field0]"></div></div></li>';
  const { tab, fields } = await press({ extra: twoLabels });
  assert.equal(fields.some((field) => /First question|Second question/u.test(field.question ?? "")), false);
  await tab.close();
});
