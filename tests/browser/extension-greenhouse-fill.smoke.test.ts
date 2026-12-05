import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS, SYNTHETIC_ANSWERS } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness, type StubRun } from "./extension-harness";
import { greenhouseApplicationHtml, type GreenhouseFormOptions, type GreenhouseTraps } from "./greenhouse-fixtures";
import { greenhouseReactFormHtml, type GreenhouseAppConfig } from "./greenhouse-react-fixtures";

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
    onDocumentRequested: null,
    savedButUnusable: []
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
  // The answers worth most go first, then the phone, whose widget reacts most, and the résumé last
  // (owner, 2026-12-04: a file widget's reaction must never cost another field).
  const order = [...results.keys()];
  assert.ok(order.indexOf("Why do you want to join Acme Synthetic?*") < order.indexOf("Phone*"));
  assert.ok(order.indexOf("Phone*") < order.indexOf("Resume/CV*"));
  assert.equal(order.at(-1), "Resume/CV*");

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
  // The answers before the phone were already written; the résumé, which goes last, was not tried.
  for (const question of ["First Name*", "Why do you want to join Acme Synthetic?*", "From where do you intend to work? *"]) {
    assert.equal(results.get(question)?.result, "FILLED", question);
  }
  assert.deepEqual(results.get("Resume/CV*"), { result: "NOT_ATTEMPTED", errorCode: null });
  assert.equal(await attachedResume(tab), null);
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

async function uploadedByGreenhouse(page: Page) {
  return page.evaluate(async () => {
    const files = (window as unknown as { __greenhouseUploadFiles: File[] }).__greenhouseUploadFiles;
    return Promise.all(files.map(async (file) => {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      return { name: file.name, sha: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") };
    }));
  });
}

// The owner's Figma run on production (2026-12-03): Greenhouse's own upload widget took the résumé,
// swapped its input for a chip with the file's name, and the Fill stopped there (FAILED /
// FILL_WRITE_FAILED), so the phone was never tried. Now the résumé goes last and its chip counts.
test("Greenhouse's own upload widget: one press fills every answer and the résumé's chip counts as filled", async () => {
  serve({ resumeWidget: "greenhouse", uploadMs: 900 });
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  assert.equal(finalize.errorCode, null);
  for (const question of [
    "First Name*",
    "Last Name*",
    "Email*",
    "Phone*",
    "LinkedIn Profile*",
    "Why do you want to join Acme Synthetic?*",
    "From where do you intend to work? *",
    "Resume/CV*"
  ]) {
    assert.deepEqual(results.get(question), { result: "FILLED", errorCode: null }, question);
  }
  assert.equal([...results.keys()].at(-1), "Resume/CV*");
  assert.equal(await tab.inputValue("#phone"), "+1 909-555-0100");
  assert.deepEqual(await uploadedByGreenhouse(tab), [{
    name: "Ada-Example-Resume.docx",
    sha: createHash("sha256").update(harness.resumeBytes).digest("hex")
  }]);
  assert.equal(
    await tab.locator('[aria-labelledby="upload-label-resume"] .file-upload__filename p').textContent(),
    "Ada-Example-Resume.docx"
  );
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

// "Save it once" (owner, 2026-12-04): on the owner's form, Location (City), Country and work
// authorization were left because nothing was saved. The note on the form says where to save each
// once, as a link to Apply Pilot that opens in a new tab and carries no data.
test("the note on the form adds one 'save it once' link per kind for fields left because nothing is saved", async () => {
  serve({ resumeWidget: "greenhouse", uploadMs: 200 });
  const { tab, results } = await press();
  // The fields this synthetic owner has nothing saved for, as on the owner's form.
  assert.equal(results.has("Location (City)*"), false, "never offered to Fill");
  const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
  assert.match(note, /Location \(City\)/);
  const links = await harness.waitFor(async () => {
    const found = await harness.noteLinks(tab);
    return found.length > 0 ? found : null;
  }, "the note's links");
  assert.deepEqual(links, [
    [
      "Save your city and country once and Apply Pilot fills them on every form.",
      `${harness.origin}/settings/application-details#location`,
      "_blank",
      "noopener noreferrer"
    ],
    [
      "Save whether you can work here once.",
      `${harness.origin}/settings/application-details#work-eligibility`,
      "_blank",
      "noopener noreferrer"
    ]
  ]);
  // The employer's own page holds no link of Apply Pilot's: the note's root is closed.
  assert.equal(await tab.evaluate(() => document.querySelectorAll('a[href*="application-details"]').length), 0);
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

// 2026-12-04, the owner's next Figma run: the work-authorization answers were saved, but Fill
// couldn't tell the job's country, and the note still said "Save whether you can work here once.".
// Saved answers that don't fit this job keep the plain "left for you" wording, with no link.
test("a question whose saved answers don't fit this job gets no 'save it once' link; one with nothing saved still does", async () => {
  serve({ resumeWidget: "greenhouse", uploadMs: 200 });
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  const fields = () => run.normalized?.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields)) ?? [];
  run.savedButUnusable = ["Are you authorized to work in the country for which you applied?"];
  const { tab } = await press();
  assert.ok(fields().some((field) => (field.question ?? "").startsWith(run.savedButUnusable![0])), "the form asks it");
  const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
  assert.match(note, /Are you authorized to work in the country for which you applied\?/, "still left for the applicant");
  const links = await harness.waitFor(async () => {
    const found = await harness.noteLinks(tab);
    return found.length > 0 ? found : null;
  }, "the note's links");
  assert.deepEqual(links.map(([text]) => text), ["Save your city and country once and Apply Pilot fills them on every form."]);
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

test("Greenhouse's upload widget that never shows the file: only the résumé is left to check, and every other answer is filled", async () => {
  serve({ resumeWidget: "greenhouse", upload: "hangs" });
  const { tab, finalize, results } = await press();
  // Honest: the résumé's step failed ("check this field"), and nothing after it was lost.
  assert.equal(finalize.outcome, "STOPPED_EARLY");
  assert.equal(finalize.errorCode, "FILL_WRITE_FAILED");
  assert.deepEqual(results.get("Resume/CV*"), { result: "FAILED", errorCode: "FILL_WRITE_FAILED" });
  for (const question of ["First Name*", "Phone*", "Why do you want to join Acme Synthetic?*", "From where do you intend to work? *"]) {
    assert.equal(results.get(question)?.result, "FILLED", question);
  }
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});

// 2026-12-04, the owner's Figma run on production fdd487b: every answer and dropdown filled, then
// the résumé (last) ended FAILED / FILL_WRITE_FAILED although Greenhouse showed its chip, and the
// note said Fill "stopped partway because the form changed". Replayed through the unpacked
// extension on the synthetic page built as Greenhouse builds its own (greenhouse-react-fixtures.ts:
// one React form state, the real react-select, the phone widget, the location search and the upload
// widget).
const DROPDOWN_ANSWERS = {
  "Country*": { value: "United States", source: "Your application details" },
  "Location (City)*": { value: "Fontana, CA", source: "Your application details" },
  "Are you authorized to work in the country for which you applied? *": { value: "Yes", source: "Your saved answer" }
} as const;

async function withDropdownAnswers<T>(run: () => Promise<T>): Promise<T> {
  const answers = SYNTHETIC_ANSWERS as Record<string, { value: string; source: string }>;
  Object.assign(answers, DROPDOWN_ANSWERS);
  try {
    return await run();
  } finally {
    for (const question of Object.keys(DROPDOWN_ANSWERS)) delete answers[question];
  }
}

async function serveReact(overrides: Partial<GreenhouseAppConfig>): Promise<void> {
  harness.employerOverrides.set(EMPLOYER_URLS.greenhouse, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: await greenhouseReactFormHtml(overrides)
  });
}

test("Greenhouse built as Greenhouse builds it, with a location that reloads right after its pick: one press fills every answer and the résumé's chip", async () => {
  await withDropdownAnswers(async () => {
    await serveReact({ locationDebounceMs: 300 });
    const { tab, finalize, results } = await press();
    assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
    for (const question of ["First Name*", "Phone*", "Location (City)*", "Are you authorized to work in the country for which you applied? *", "Resume/CV*"]) {
      assert.deepEqual(results.get(question), { result: "FILLED", errorCode: null }, question);
    }
    assert.equal([...results.keys()].at(-1), "Resume/CV*");
    assert.equal(
      await tab.locator('[aria-labelledby="upload-label-resume"] .file-upload__filename p').textContent(),
      "Ada-Example-Resume.docx"
    );
    const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
    assert.doesNotMatch(note, /stopped partway/);
    await tab.close();
  });
});

test("another widget's shown value changing while the résumé uploads still fails the résumé, says why on the step, and still says Fill stopped", async () => {
  await withDropdownAnswers(async () => {
    await serveReact({ locationDetailsMs: 2_500, locationDetailsName: "Fontana, CA, USA", uploadMs: 2_500, uploadSteps: 5 });
    const { tab, finalize, results } = await press();
    assert.equal(finalize.outcome, "STOPPED_EARLY");
    assert.equal(finalize.errorCode, "FILL_WRITE_FAILED");
    assert.deepEqual(results.get("Resume/CV*"), { result: "FAILED", errorCode: "FILL_WRITE_FAILED" });
    const resumeStep = (finalize.steps as Array<Record<string, unknown>>).at(-1);
    assert.equal(resumeStep?.chipCheck, "OUTSIDE_CHANGE_WIDGET", "the step says which check failed");
    for (const question of ["First Name*", "Phone*", "Location (City)*"]) assert.equal(results.get(question)?.result, "FILLED", question);
    // Another answer's shown value changed: the user is told to check every field.
    const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
    assert.match(note, /stopped partway because the form changed/);
    assert.doesNotMatch(note, /OUTSIDE_CHANGE/, "no code on the employer's page");
    await tab.close();
  });
});

// A change outside the form (a third-party script in <head>) still says Fill stopped: the world keeps
// only the first outside change, so it can't vouch for what came after (security re-check R1).
test("a third-party script landing in <head> while the résumé uploads: the step says why, and the note still says Fill stopped", async () => {
  await withDropdownAnswers(async () => {
    await serveReact({ headScriptDuringUpload: true, uploadMs: 1_200, uploadSteps: 3 });
    const { tab, finalize, results } = await press();
    assert.equal(finalize.outcome, "STOPPED_EARLY");
    assert.equal(finalize.errorCode, "FILL_WRITE_FAILED");
    assert.deepEqual(results.get("Resume/CV*"), { result: "FAILED", errorCode: "FILL_WRITE_FAILED" });
    assert.equal((finalize.steps as Array<Record<string, unknown>>).at(-1)?.chipCheck, "OUTSIDE_CHANGE_HEAD");
    const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
    assert.match(note, /stopped partway because the form changed/);
    assert.doesNotMatch(note, /OUTSIDE_CHANGE/, "no code on the employer's page");
    await tab.close();
  });
});

// The upload itself not done (its name beside "Uploading…" at the deadline) is the one case the
// world can vouch nothing else changed: the résumé is left to check, with no "stopped partway".
test("a résumé chip showing its name beside 'Uploading…' at the deadline: the résumé is left to check, with no 'stopped partway'", async () => {
  serve({ resumeWidget: "greenhouse", upload: "uploading-beside-name", uploadMs: 300 });
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "STOPPED_EARLY");
  assert.equal(finalize.errorCode, "FILL_WRITE_FAILED");
  assert.deepEqual(results.get("Resume/CV*"), { result: "FAILED", errorCode: "FILL_WRITE_FAILED" });
  assert.equal((finalize.steps as Array<Record<string, unknown>>).at(-1)?.chipCheck, "NEW_TEXT");
  const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
  assert.doesNotMatch(note, /stopped partway/);
  assert.match(note, /Resume\/CV/);
  assert.doesNotMatch(note, /NEW_TEXT/, "no code on the employer's page");
  await assertNothingSubmittedOrClicked(tab);
  await tab.close();
});
