import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS, SYNTHETIC_ANSWERS } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness, type StubRun } from "./extension-harness";
import {
  COUNTRIES,
  LOCATIONS,
  YES_NO,
  reactSelectFormHtml,
  type ReactSelectFormOptions,
  type ReactSelectTraps
} from "./react-select-fixtures";

// The owner's Figma trial (2026-12-03) replayed through the unpacked extension on a synthetic
// Greenhouse-shaped form whose dropdowns are the real react-select: one press fills the text
// fields and the phone, keeps the phone's Country the phone widget set, picks the saved location
// from the late search results and the saved answer for the job's country, and leaves "worked
// here before" and the EEO questions for the applicant. Apply Pilot is the local stub; nothing
// leaves this computer, and nothing is submitted.

const WORK_AUTH = "Are you authorized to work in the country for which you applied?";
const WORKED_HERE = "Have you ever worked for Acme Synthetic before, as an employee or a contractor/consultant?";

// What this applicant saved, for this file's dropdowns only (each test file runs in its own process).
Object.assign(SYNTHETIC_ANSWERS as Record<string, { value: string; source: string }>, {
  "Country*": { value: "United States", source: "Your application details" },
  "Location (City)*": { value: "Fontana, CA", source: "Your application details" },
  [`${WORK_AUTH}*`]: { value: "Yes", source: "Your saved answer" }
});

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
    withResume: false,
    documentOverride: null,
    onDocumentRequested: null
  } satisfies Partial<StubRun>);
});

type Finalize = { outcome: string; errorCode: string | null; steps: Array<{ stepKey: string; result: string; errorCode: string | null }> };

function form(overrides: Partial<ReactSelectFormOptions> = {}): ReactSelectFormOptions {
  return {
    countryFocusesPhone: true,
    fields: [
      { kind: "text", id: "first_name", label: "First Name" },
      { kind: "phone", country: { id: "country", kind: "fixed", options: [...COUNTRIES], placeholder: "" } },
      {
        kind: "select",
        label: "Location (City)",
        locateMe: true,
        field: { id: "candidate-location", kind: "async", options: [...LOCATIONS], placeholder: "", hideDropdownIndicator: true, clearable: true, delayMs: 900 }
      },
      { kind: "text", id: "question_1003", label: "From where do you intend to work? ", description: "Please list city and state. (ie: San Francisco, CA)" },
      { kind: "select", label: WORK_AUTH, field: { id: "question_1004", kind: "fixed", options: [...YES_NO] } },
      { kind: "select", label: WORKED_HERE, field: { id: "question_1005", kind: "fixed", options: [...YES_NO] } },
      { kind: "heading", text: "Voluntary Self-Identification" },
      { kind: "select", label: "Gender", field: { id: "gender", kind: "fixed", required: false, options: [{ label: "Female", value: "f" }, { label: "Male", value: "m" }] } },
      { kind: "select", label: "Veteran Status", field: { id: "veteran_status", kind: "fixed", required: false, options: [{ label: "I am not a protected veteran", value: "n" }] } }
    ],
    ...overrides
  };
}

async function serve(options: ReactSelectFormOptions): Promise<void> {
  harness.employerOverrides.set(EMPLOYER_URLS.greenhouse, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: await reactSelectFormHtml(options)
  });
}

async function press(): Promise<{ tab: Page; finalize: Finalize; results: Map<string, { result: string; errorCode: string | null }>; order: string[] }> {
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await harness.waitFor(
    async () => harness.runs.get(RUN_IDS.greenhouse)?.finalize ?? null,
    "finalize of the Greenhouse run",
    40_000
  ) as Finalize;
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  const fields = run.normalized!.snapshot.forms.flatMap((entry) => entry.sections.flatMap((section) => section.fields));
  const results = new Map<string, { result: string; errorCode: string | null }>();
  const order: string[] = [];
  for (const step of finalize.steps) {
    const key = step.stepKey.slice(step.stepKey.lastIndexOf(":") + 1);
    const field = fields.find((candidate) => candidate.normalizedFieldKey === key)!;
    results.set(field.question ?? "", { result: step.result, errorCode: step.errorCode });
    order.push(field.question ?? "");
  }
  return { tab, finalize, results, order };
}

async function traps(tab: Page): Promise<ReactSelectTraps> {
  return tab.evaluate(() => {
    const scope = window as unknown as {
      __reactSelect: ReactSelectTraps;
      __reactSelectCounters: Pick<ReactSelectTraps, "pageFocusCalls" | "selections" | "menuSwaps">;
    };
    return { ...scope.__reactSelect, ...scope.__reactSelectCounters };
  });
}

async function shownValue(tab: Page, id: string): Promise<string | null> {
  return tab.evaluate((inputId) => {
    const container = document.getElementById(inputId)?.closest(".select__value-container");
    return container?.querySelector(".select__single-value")?.textContent ?? null;
  }, id);
}

function assertNothingSubmitted(snapshot: ReactSelectTraps): void {
  assert.equal(snapshot.submit, 0, "nothing was submitted");
  assert.equal(snapshot.submitClicks, 0);
  assert.equal(snapshot.requestSubmit + snapshot.formSubmit, 0);
  assert.equal(snapshot.pointer, 0, "no pointer or mouse button event");
  assert.equal(snapshot.navigations, 0);
  // Keys only on a dropdown's own input: ArrowDown to open, Escape to close; never Enter.
  for (const key of snapshot.keys) {
    assert.ok(["ArrowDown", "Escape"].includes(key.key), JSON.stringify(key));
    assert.ok(["candidate-location", "question_1004", "country"].includes(key.target), JSON.stringify(key));
    assert.equal(key.trusted, false);
  }
  // Clicks only on a dropdown's own options.
  for (const click of snapshot.clicks) assert.match(click, /^react-select-[a-z0-9_-]+-option-\d+$/u);
  assert.ok(!harness.employerRequests.some((request) => request.method !== "GET"), "nothing was sent to the employer");
}

test("Greenhouse-shaped form with real react-select: one press fills the dropdowns Fill may fill, and leaves the rest", async () => {
  await serve(form());
  const { tab, finalize, results, order } = await press();
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  assert.equal(results.get("First Name*")?.result, "FILLED");
  assert.equal(results.get("Phone*")?.result, "FILLED");
  assert.equal(results.get("From where do you intend to work? *")?.result, "FILLED");
  // The phone widget set the Country from "+1": it is kept.
  assert.equal(results.get("Country*")?.result, "PRESERVED_EXISTING");
  assert.equal(results.get("Location (City)*")?.result, "FILLED");
  assert.equal(results.get(`${WORK_AUTH}*`)?.result, "FILLED");
  // "Worked here before" and the EEO questions are never offered to Fill.
  for (const question of [`${WORKED_HERE}*`, "Gender", "Veteran Status"]) assert.equal(results.has(question), false, question);
  // The dropdowns go after the phone.
  assert.ok(order.indexOf("Phone*") < order.indexOf("Country*"));
  assert.ok(order.indexOf("Phone*") < order.indexOf("Location (City)*"));

  assert.equal(await tab.inputValue("#phone"), "+1 909-555-0100");
  assert.equal(await tab.inputValue("#question_1003"), "Fontana, CA");
  assert.equal(await shownValue(tab, "country"), "+1");
  assert.equal(await shownValue(tab, "candidate-location"), "Fontana, California, United States");
  assert.equal(await shownValue(tab, "question_1004"), "Yes");
  for (const id of ["question_1005", "gender", "veteran_status"]) assert.equal(await shownValue(tab, id), null, id);
  const snapshot = await traps(tab);
  assert.deepEqual(snapshot.selections, [
    { id: "candidate-location", value: "fontana-ca" },
    { id: "question_1004", value: "yes" }
  ]);
  assert.equal(snapshot.pageFocusCalls, 0, "the Country was never picked, so the page never moved the cursor");
  assertNothingSubmitted(snapshot);
  await tab.close();
});

test("no exact option: the dropdown is left empty for the user and the Fill still completes", async () => {
  await serve(form({
    fields: [
      { kind: "text", id: "first_name", label: "First Name" },
      { kind: "select", label: WORK_AUTH, field: { id: "question_1004", kind: "fixed", options: [{ label: "Yes, with sponsorship", value: "ys" }, { label: "No", value: "no" }] } }
    ]
  }));
  const { tab, finalize, results } = await press();
  assert.equal(finalize.outcome, "COMPLETED", JSON.stringify(finalize));
  assert.equal(results.get("First Name*")?.result, "FILLED");
  assert.equal(results.get(`${WORK_AUTH}*`)?.result, "MANUAL");
  assert.equal(await shownValue(tab, "question_1004"), null);
  assert.equal(await tab.inputValue("#question_1004"), "", "Fill undid its own search");
  const snapshot = await traps(tab);
  assert.deepEqual(snapshot.selections, []);
  assert.deepEqual(snapshot.clicks, []);
  assertNothingSubmitted(snapshot);
  await tab.close();
});
