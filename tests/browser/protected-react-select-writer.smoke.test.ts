import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import {
  applicationFormInspectionReportSchema,
  buildNormalizedApplicationFormInspection
} from "@/lib/application-runs/form-inspection";

import { installDirectProtectedWorld, type DirectProtectedWorld } from "./protected-world-direct";
import {
  COUNTRIES,
  LOCATIONS,
  REACT_SELECT_FORM_URL,
  YES_NO,
  YES_NO_DECOYS,
  reactSelectFormHtml,
  type ReactSelectFieldConfig,
  type ReactSelectFormField,
  type ReactSelectFormOptions,
  type ReactSelectTraps
} from "./react-select-fixtures";

// Greenhouse's react-select dropdowns in the sealed protected world itself, driven directly with
// no session in front of it, on synthetic pages whose dropdowns are the real react-select.
// Nothing reaches the network, and nothing is ever submitted.

let browser: Browser;

before(async () => {
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    if (error instanceof Error && /executable.*(doesn'?t exist|missing|not found)|playwright install/i.test(error.message)) {
      throw new Error(MISSING_CHROMIUM_MESSAGE);
    }
    throw error;
  }
});

after(async () => {
  await browser?.close();
});

const WORK_AUTH = "Are you authorized to work in the country for which you applied?";
const WORK_AUTH_READ = `${WORK_AUTH}*`;

type Fixture = Readonly<{
  page: Page;
  context: BrowserContext;
  world: DirectProtectedWorld;
  host: string;
  navigations(): number;
}>;

async function openForm(options: ReactSelectFormOptions): Promise<Fixture> {
  const html = await reactSelectFormHtml(options);
  const context = await browser.newContext();
  const page = await context.newPage();
  let navigations = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) navigations += 1; });
  await page.route("**/*", async (route, request) => {
    if (request.isNavigationRequest() && request.url() === REACT_SELECT_FORM_URL) {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      return;
    }
    await route.abort("blockedbyclient");
  });
  await page.goto(REACT_SELECT_FORM_URL, { waitUntil: "load" });
  // React mounts every dropdown before Fill reads the form.
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll("[data-react-select]")).every((mount) => mount.querySelector("input[role=combobox]") !== null)
  );
  navigations = 0;
  const world = await installDirectProtectedWorld(page);
  return { page, context, world, host: new URL(REACT_SELECT_FORM_URL).hostname, navigations: () => navigations };
}

async function close(fixture: Fixture): Promise<void> {
  await fixture.world.detach();
  await fixture.context.close();
}

async function traps(fixture: Fixture): Promise<ReactSelectTraps> {
  return fixture.page.evaluate(() => {
    const scope = window as unknown as {
      __reactSelect: ReactSelectTraps;
      __reactSelectCounters: Pick<ReactSelectTraps, "pageFocusCalls" | "selections" | "menuSwaps">;
    };
    return { ...scope.__reactSelect, ...scope.__reactSelectCounters };
  });
}

// What the dropdown shows: its chosen value (or null), its typed text, and whether its list is open.
async function shown(fixture: Fixture, id: string): Promise<{ value: string | null; typed: string; open: boolean }> {
  return fixture.page.evaluate((inputId) => {
    const input = document.getElementById(inputId) as HTMLInputElement;
    const container = input.closest(".select__value-container");
    const single = container?.querySelector(".select__single-value") ?? null;
    return { value: single ? single.textContent : null, typed: input.value, open: input.getAttribute("aria-expanded") === "true" };
  }, id);
}

async function readFields(fixture: Fixture) {
  const extracted = await fixture.world.call("extract") as { kind: string; candidateId: number; report: unknown };
  assert.equal(extracted.kind, "OK", JSON.stringify(extracted));
  await fixture.world.call("disposeCandidate", { candidateId: extracted.candidateId });
  const report = applicationFormInspectionReportSchema.parse(extracted.report);
  const raw = report.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
  const normalized = buildNormalizedApplicationFormInspection({ authoritativeApplyHost: fixture.host, report })
    .snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
  const byQuestion = <T extends { question: string | null }>(fields: readonly T[], question: string): T => {
    const matches = fields.filter((field) => field.question === question);
    assert.equal(matches.length, 1, `one field for ${question}: ${JSON.stringify(fields.map((field) => field.question))}`);
    return matches[0];
  };
  return {
    raw: (question: string) => byQuestion(raw, question),
    normalized: (question: string) => byQuestion(normalized, question),
    questions: raw.map((field) => field.question)
  };
}

type WriteResult = Readonly<{ status: string; reason?: string }>;

// What the session and the content script do: ask again, waiting on the page's own changes in
// between, until the world gives a final answer.
async function writeSelect(
  fixture: Fixture,
  question: string,
  saved: string,
  between?: (calls: number) => Promise<void>
): Promise<{ result: WriteResult; calls: number; elapsedMs: number; candidateId: number }> {
  const sealed = await fixture.world.readAndSeal(fixture.host);
  const binding = sealed.bindingFor(question);
  assert.equal(binding.fieldType, "TEXT");
  const request = {
    normalizedFieldKey: binding.normalizedFieldKey,
    fieldFingerprint: binding.fieldFingerprint,
    fieldType: "TEXT",
    proposal: { kind: "SCALAR", value: saved }
  };
  const started = Date.now();
  let calls = 1;
  let result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as WriteResult;
  while (result.status === "PENDING" && Date.now() - started < 10_000) {
    await between?.(calls);
    const fence = await fixture.world.call("snapshot") as { semanticRevision: number; applicantStateEpoch: number };
    await fixture.world.call("waitForChange", { ...fence, timeoutMs: 200 });
    result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as WriteResult;
    calls += 1;
  }
  return { result, calls, elapsedMs: Date.now() - started, candidateId: sealed.candidateId };
}

// Fill's own events: keys only on the one dropdown's input, only ArrowDown to open its list and
// Escape to close it, never Enter; nothing trusted; no pointer event anywhere.
function assertOnlyFillKeys(snapshot: ReactSelectTraps, inputId: string, keys: readonly string[]): void {
  assert.deepEqual(
    snapshot.keys.map((key) => `${key.type}:${key.key}:${key.target}:${key.trusted}`),
    keys.map((key) => `${key}:${inputId}:false`)
  );
}

const OPEN_KEYS = ["keydown:ArrowDown", "keyup:ArrowDown"] as const;
const CLOSE_KEYS = ["keydown:Escape", "keyup:Escape"] as const;

function assertNothingElse(snapshot: ReactSelectTraps, fixture: Fixture, options: { focus?: number } = {}): void {
  assert.equal(snapshot.submit, 0, "nothing was submitted");
  assert.equal(snapshot.submitClicks, 0, "Submit was never clicked");
  assert.equal(snapshot.requestSubmit, 0, "requestSubmit was never called");
  assert.equal(snapshot.formSubmit, 0);
  assert.equal(snapshot.pointer, 0, "no pointer or mouse button event anywhere");
  assert.equal(snapshot.focus, options.focus ?? 0, "focus never moved");
  assert.equal(snapshot.navigations, 0);
  assert.equal(fixture.navigations(), 0, "the page never navigated");
}

function workAuthField(overrides: Partial<ReactSelectFieldConfig> = {}): ReactSelectFormField {
  return { kind: "select", label: WORK_AUTH, field: { id: "question_1004", kind: "fixed", options: [...YES_NO], ...overrides } };
}

function greenhouseForm(overrides: Partial<ReactSelectFormOptions> = {}): ReactSelectFormOptions {
  return {
    countryFocusesPhone: true,
    fields: [
      { kind: "text", id: "first_name", label: "First Name" },
      { kind: "phone", country: { id: "country", kind: "fixed", options: [...COUNTRIES], placeholder: "" } },
      {
        kind: "select",
        label: "Location (City)",
        locateMe: true,
        field: { id: "candidate-location", kind: "async", options: [...LOCATIONS], placeholder: "", hideDropdownIndicator: true, clearable: true, delayMs: 700 }
      },
      workAuthField(),
      { kind: "select", label: "Have you ever worked for Acme Synthetic before, as an employee or a contractor/consultant?", field: { id: "question_1005", kind: "fixed", options: [...YES_NO] } },
      { kind: "heading", text: "Voluntary Self-Identification" },
      { kind: "select", label: "Gender", field: { id: "gender", kind: "fixed", required: false, options: [{ label: "Female", value: "f" }, { label: "Male", value: "m" }] } },
      { kind: "select", label: "Are you Hispanic/Latino?", field: { id: "hispanic_ethnicity", kind: "fixed", required: false, options: [...YES_NO] } },
      { kind: "select", label: "Veteran Status", field: { id: "veteran_status", kind: "fixed", required: false, options: [{ label: "I am not a protected veteran", value: "n" }] } }
    ],
    ...overrides
  };
}

test("the reader reads each closed react-select as a text field marked as a react-select, labelled by its own label", async () => {
  const fixture = await openForm(greenhouseForm());
  try {
    const fields = await readFields(fixture);
    for (const question of [
      "Country*",
      "Location (City)*",
      WORK_AUTH_READ,
      "Have you ever worked for Acme Synthetic before, as an employee or a contractor/consultant?*",
      "Gender",
      "Are you Hispanic/Latino?",
      "Veteran Status"
    ]) {
      const raw = fields.raw(question);
      assert.equal(raw.fieldType, "TEXT", question);
      assert.equal(raw.unsupportedReason, null, question);
      assert.equal(raw.constraints.customSelect, "SEARCHABLE", question);
      assert.equal("typeahead" in raw.constraints, false, question);
      // react-select's own placeholder ("Select...") is not the question's help.
      assert.equal(raw.helpText, null, question);
    }
    assert.equal(fields.raw("Country*").required, true);
    assert.equal(fields.raw("Gender").required, false);

    // The server keeps the marker for the applicant's saved Country, location and work
    // authorization; everything else is the unsupported combobox it always was.
    assert.equal(fields.normalized("Country*").semanticFieldKey, "contact.address.country");
    assert.equal(fields.normalized("Country*").constraints.customSelect, "SEARCHABLE");
    assert.equal(fields.normalized("Location (City)*").semanticFieldKey, "contact.location");
    assert.equal(fields.normalized(WORK_AUTH_READ).semanticFieldKey, "eligibility.work_authorization");
    assert.equal(fields.normalized(WORK_AUTH_READ).permittedDisposition, "PROPOSABLE");
    for (const question of [
      "Have you ever worked for Acme Synthetic before, as an employee or a contractor/consultant?*",
      "Gender",
      "Are you Hispanic/Latino?",
      "Veteran Status"
    ]) {
      assert.equal(fields.normalized(question).fieldType, "UNSUPPORTED", question);
      assert.equal(fields.normalized(question).unsupportedReason, "CUSTOM_COMBOBOX", question);
    }
    assert.equal(fields.normalized("Gender").permittedDisposition, "EXCLUDED");
    assert.equal(fields.normalized("Veteran Status").permittedDisposition, "EXCLUDED");
  } finally {
    await close(fixture);
  }
});

test("a fixed-option react-select that can't be typed into is marked FIXED; a chosen one is still read", async () => {
  const fixture = await openForm({
    fields: [
      workAuthField({ searchable: false }),
      { kind: "select", label: "Will you now or in the future require sponsorship to work in the United States?", field: { id: "q_sponsor", kind: "fixed", options: [...YES_NO], initial: "no" } }
    ]
  });
  try {
    const fields = await readFields(fixture);
    assert.equal(fields.raw(WORK_AUTH_READ).constraints.customSelect, "FIXED");
    // react-select hides its input once a value is chosen; the dropdown is still read.
    assert.equal(fields.raw("Will you now or in the future require sponsorship to work in the United States?*").constraints.customSelect, "SEARCHABLE");
  } finally {
    await close(fixture);
  }
});

test("a react-select with no label of its own takes its group's label", async () => {
  const legend = "Are you legally authorized to work in the United States?";
  const fixture = await openForm({
    fields: [
      { kind: "grouped-select", legend, field: { id: "q_grouped", kind: "fixed", options: [...YES_NO] } },
      { kind: "text", id: "first_name", label: "First Name" }
    ]
  });
  try {
    const fields = await readFields(fixture);
    assert.equal(fields.raw(legend).constraints.customSelect, "SEARCHABLE");
    assert.equal(fields.normalized(legend).semanticFieldKey, "eligibility.work_authorization");
  } finally {
    await close(fixture);
  }
});

test("Fill types the saved answer, opens the list with ArrowDown, and picks the one matching option with one click", async () => {
  for (const platform of ["mac", "other"] as const) {
    const fixture = await openForm({ platform, fields: [workAuthField()] });
    try {
      const { result, calls } = await writeSelect(fixture, WORK_AUTH_READ, "Yes");
      assert.deepEqual(result, { status: "FILLED" }, platform);
      assert.ok(calls > 1, "the list opens after the first call");
      assert.deepEqual(await shown(fixture, "question_1004"), { value: "Yes", typed: "", open: false });
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.selections, [{ id: "question_1004", value: "yes" }]);
      assert.deepEqual(snapshot.clicks, ["react-select-question_1004-option-0"], "one click, on the chosen option only");
      assertOnlyFillKeys(snapshot, "question_1004", OPEN_KEYS);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("decoys: only the option that is exactly the saved answer is picked", async () => {
  const cases: Array<[string, string]> = [["No", "No"], ["Yes", "Yes"], ["yes", "Yes"], ["NO", "No"]];
  for (const [saved, picked] of cases) {
    const fixture = await openForm({ fields: [workAuthField({ options: [...YES_NO_DECOYS] })] });
    try {
      const { result } = await writeSelect(fixture, WORK_AUTH_READ, saved);
      assert.deepEqual(result, { status: "FILLED" }, saved);
      assert.equal((await shown(fixture, "question_1004")).value, picked, saved);
      assertNothingElse(await traps(fixture), fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("no exact match: Fill closes the list it opened, undoes its typing and leaves the field to the user", async () => {
  for (const saved of ["Maybe", "Yes, but", "Not"]) {
    const fixture = await openForm({ fields: [workAuthField({ options: [...YES_NO_DECOYS] })] });
    try {
      const { result, elapsedMs } = await writeSelect(fixture, WORK_AUTH_READ, saved);
      assert.deepEqual(result, { status: "MANUAL", reason: "NO_MATCHING_OPTION" }, saved);
      assert.ok(elapsedMs < 7_500, `bounded: ${elapsedMs} ms`);
      assert.deepEqual(await shown(fixture, "question_1004"), { value: null, typed: "", open: false }, saved);
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.clicks, [], "nothing was clicked");
      assert.deepEqual(snapshot.selections, []);
      assertOnlyFillKeys(snapshot, "question_1004", [...OPEN_KEYS, ...CLOSE_KEYS]);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("the async location search: Fill types the city, waits for late options and picks the saved place", async () => {
  const fixture = await openForm(greenhouseForm());
  try {
    const { result, calls, elapsedMs } = await writeSelect(fixture, "Location (City)*", "Fontana, CA");
    assert.deepEqual(result, { status: "FILLED" });
    assert.ok(calls > 2, "the options arrived late");
    assert.ok(elapsedMs >= 600, `waited for the search: ${elapsedMs} ms`);
    assert.equal((await shown(fixture, "candidate-location")).value, "Fontana, California, United States");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.selections, [{ id: "candidate-location", value: "fontana-ca" }]);
    assert.deepEqual(snapshot.clicks, ["react-select-candidate-location-option-0"]);
    assertOnlyFillKeys(snapshot, "candidate-location", OPEN_KEYS);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

test("the phone's Country, already set by the phone widget, is kept; Fill sends it nothing", async () => {
  const fixture = await openForm(greenhouseForm());
  try {
    // The applicant (or Fill's phone write) types a number starting "+1": the phone widget sets
    // the Country.
    await fixture.page.evaluate(() => {
      const phone = document.getElementById("phone") as HTMLInputElement;
      phone.value = "+1 909 555 0100";
      phone.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fixture.page.waitForFunction(() => document.querySelector("#country")?.closest(".select__value-container")?.querySelector(".select__single-value") !== null);
    const { result } = await writeSelect(fixture, "Country*", "United States");
    assert.deepEqual(result, { status: "PRESERVED_EXISTING" });
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.keys, [], "no key was sent");
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.selections, []);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

// Security review 2: choosing a Country in Greenhouse's phone fieldset makes the page move the
// cursor into the phone box. So Fill never picks the phone's own Country: it is kept when the phone
// widget set it, and otherwise left for the applicant.
test("an empty phone Country is left for the applicant: Fill sends it nothing, so the cursor never moves", async () => {
  const fixture = await openForm(greenhouseForm());
  try {
    await fixture.page.focus("#first_name");
    const before = await traps(fixture);
    const { result } = await writeSelect(fixture, "Country*", "United States");
    assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" });
    assert.deepEqual(await shown(fixture, "country"), { value: null, typed: "", open: false });
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.keys, []);
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.selections, []);
    assert.equal(snapshot.pageFocusCalls, 0);
    assert.equal(snapshot.focus, before.focus, "focus never moved");
    assert.equal(await fixture.page.evaluate(() => document.activeElement?.id), "first_name");
  } finally {
    await close(fixture);
  }
});

// Security review 7: a dropdown that can't be typed into, outside the application form, stays as
// unseen as it always was; the page still reads.
test("a hidden dropdown input outside the form doesn't stop the form from being read", async () => {
  const fixture = await openForm({
    fields: [
      workAuthField(),
      { kind: "select", label: "Sort jobs by", field: { id: "outside_sort", kind: "fixed", searchable: false, options: [{ label: "Newest", value: "n" }] } }
    ],
    script: `document.body.prepend(document.querySelector('[data-react-select="outside_sort"]').closest(".field-wrapper"));`
  });
  try {
    const fields = await readFields(fixture);
    assert.deepEqual(fields.questions, [WORK_AUTH_READ]);
  } finally {
    await close(fixture);
  }
});

test("an occupied dropdown is kept as it is, with no event at all", async () => {
  const fixture = await openForm({ fields: [workAuthField({ initial: "no" })] });
  try {
    const { result } = await writeSelect(fixture, WORK_AUTH_READ, "Yes");
    assert.deepEqual(result, { status: "PRESERVED_EXISTING" });
    assert.equal((await shown(fixture, "question_1004")).value, "No");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.keys, []);
    assert.deepEqual(snapshot.clicks, []);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

test("Submit beside the field and a page that submits on Enter: Fill never sends Enter, so nothing is submitted", async () => {
  const fixture = await openForm({ submitsOnEnter: true, fields: [workAuthField()] });
  try {
    const { result } = await writeSelect(fixture, WORK_AUTH_READ, "No");
    assert.deepEqual(result, { status: "FILLED" });
    const snapshot = await traps(fixture);
    assert.ok(!snapshot.keys.some((key) => key.key === "Enter"), "no Enter key");
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

test("a menu rendered in a portal outside the form is still the dropdown's own list", async () => {
  const fixture = await openForm({ fields: [workAuthField({ portal: true })] });
  try {
    const { result } = await writeSelect(fixture, WORK_AUTH_READ, "Yes");
    assert.deepEqual(result, { status: "FILLED" });
    assert.equal((await shown(fixture, "question_1004")).value, "Yes");
    assertNothingElse(await traps(fixture), fixture);
  } finally {
    await close(fixture);
  }
});

test("react-select managing its own menu (typing opens it) and a fixed list that can't be typed into both fill", async () => {
  for (const field of [{ greenhouse: false }, { searchable: false }, { searchable: false, greenhouse: false }] as const) {
    const fixture = await openForm({ fields: [workAuthField(field)] });
    try {
      const { result } = await writeSelect(fixture, WORK_AUTH_READ, "No");
      assert.deepEqual(result, { status: "FILLED" }, JSON.stringify(field));
      assert.equal((await shown(fixture, "question_1004")).value, "No", JSON.stringify(field));
      const snapshot = await traps(fixture);
      assert.ok(snapshot.keys.every((key) => ["ArrowDown", "Escape"].includes(key.key) && key.target === "question_1004" && !key.trusted));
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("a menu the page swaps while Fill waits: Fill picks only from the list as it is, and never a stale option", async () => {
  // Swapped for decoys only: nothing matches any more, so the field is left to the user.
  const decoys = await openForm({
    fields: [workAuthField({ options: [...YES_NO], swapMenuAfterMs: 0, swapOptions: [{ label: "Yes, but I will need sponsorship", value: "yes-sponsor" }] })]
  });
  try {
    const { result } = await writeSelect(decoys, WORK_AUTH_READ, "Yes");
    assert.deepEqual(result, { status: "MANUAL", reason: "NO_MATCHING_OPTION" });
    const snapshot = await traps(decoys);
    assert.ok(snapshot.menuSwaps >= 1);
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.selections, []);
    assertNothingElse(snapshot, decoys);
  } finally {
    await close(decoys);
  }
  // Swapped for a fresh list that still holds the saved answer: that fresh option is picked.
  const fresh = await openForm({
    fields: [workAuthField({ options: [...YES_NO], swapMenuAfterMs: 0, swapOptions: [{ label: "No", value: "no-2" }, { label: "Yes", value: "yes-2" }] })]
  });
  try {
    const { result } = await writeSelect(fresh, WORK_AUTH_READ, "Yes");
    assert.deepEqual(result, { status: "FILLED" });
    assert.deepEqual((await traps(fresh)).selections, [{ id: "question_1004", value: "yes-2" }]);
  } finally {
    await close(fresh);
  }
});

test("the applicant's own key while Fill waits stops the Fill there, as with the typeahead, and nothing is picked", async () => {
  const fixture = await openForm(greenhouseForm());
  try {
    const { result } = await writeSelect(fixture, "Location (City)*", "Fontana, CA", async (calls) => {
      if (calls === 1) await fixture.page.keyboard.press("Shift");
    });
    // As the location typeahead: the applicant is using the page, so the Fill stops here, touching
    // nothing more (what they see is theirs).
    assert.deepEqual(result, { status: "FAILED", reason: "CANDIDATE_INVALID" });
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.selections, []);
    assert.deepEqual(snapshot.clicks, []);
  } finally {
    await close(fixture);
  }
});

test("a dropdown that ignores the pick fails only its own field, and the next field still fills", async () => {
  const fixture = await openForm({
    fields: [
      workAuthField(),
      { kind: "select", label: "Will you now or in the future require sponsorship to work in the United States?", field: { id: "q_sponsor", kind: "fixed", options: [...YES_NO] } }
    ],
    // The page swallows clicks on the work-authorization options before react-select sees them.
    script: `document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("#react-select-question_1004-listbox")) event.stopPropagation();
    }, true);`
  });
  try {
    const sealed = await fixture.world.readAndSeal(fixture.host);
    const ask = async (question: string, value: string) => {
      const binding = sealed.bindingFor(question);
      const request = { normalizedFieldKey: binding.normalizedFieldKey, fieldFingerprint: binding.fieldFingerprint, fieldType: "TEXT", proposal: { kind: "SCALAR", value } };
      const started = Date.now();
      let result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as WriteResult;
      while (result.status === "PENDING" && Date.now() - started < 10_000) {
        const fence = await fixture.world.call("snapshot") as { semanticRevision: number; applicantStateEpoch: number };
        await fixture.world.call("waitForChange", { ...fence, timeoutMs: 200 });
        result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as WriteResult;
      }
      return result;
    };
    assert.deepEqual(await ask(WORK_AUTH_READ, "Yes"), { status: "FAILED", reason: "FIELD_UNVERIFIED" });
    // Fill closed the list it opened.
    assert.equal((await shown(fixture, "question_1004")).open, false);
    assert.deepEqual(await ask("Will you now or in the future require sponsorship to work in the United States?*", "No"), { status: "FILLED" });
    assert.equal((await shown(fixture, "q_sponsor")).value, "No");
    // One try per field: a second Fill never picks again where a pick was already sent.
    const again = await writeSelect(fixture, WORK_AUTH_READ, "Yes");
    assert.deepEqual(again.result, { status: "MANUAL", reason: "UNWRITABLE" });
    assertNothingElse(await traps(fixture), fixture);
  } finally {
    await close(fixture);
  }
});

test("an option that was on the page before Fill typed is never picked, even if the page moves it into the list", async () => {
  const fixture = await openForm({
    fields: [workAuthField({ portal: true })],
    script: `
      (() => {
        const old = document.createElement("div");
        old.setAttribute("role", "option");
        old.id = "recent-yes";
        old.textContent = "Yes";
        document.body.append(old);
        const watch = new MutationObserver(() => {
          const list = document.getElementById("react-select-question_1004-listbox");
          if (list && !list.contains(old)) { list.prepend(old); }
        });
        watch.observe(document.body, { childList: true, subtree: true });
      })();
    `
  });
  try {
    const { result } = await writeSelect(fixture, WORK_AUTH_READ, "Yes");
    assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" });
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.selections, []);
  } finally {
    await close(fixture);
  }
});

// Re-check R1: a caller that asks late (here after every wait has passed) gets a final answer at
// once, never PENDING: the session gives up after PROTECTED_TYPEAHEAD_MAX_MS.
test("a call after every wait has passed settles at once, closing the list Fill opened", async () => {
  const fixture = await openForm({
    fields: [
      {
        kind: "select",
        label: "Location (City)",
        field: { id: "candidate-location", kind: "async", options: [...LOCATIONS], placeholder: "", hideDropdownIndicator: true, clearable: true, delayMs: 4_700 }
      }
    ],
    // The page swallows clicks in the list, so the pick never shows.
    script: `document.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest("#react-select-candidate-location-listbox")) event.stopPropagation();
    }, true);`
  });
  try {
    const sealed = await fixture.world.readAndSeal(fixture.host);
    const binding = sealed.bindingFor("Location (City)*");
    const request = {
      normalizedFieldKey: binding.normalizedFieldKey,
      fieldFingerprint: binding.fieldFingerprint,
      fieldType: "TEXT",
      proposal: { kind: "SCALAR", value: "Fontana, CA" }
    };
    const started = Date.now();
    const ask = async () => await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as WriteResult;
    let result = await ask();
    // Polled as the session polls, until 6.3 s: the pick was sent and is still unconfirmed.
    while (result.status === "PENDING" && Date.now() - started < 6_300) {
      const fence = await fixture.world.call("snapshot") as { semanticRevision: number; applicantStateEpoch: number };
      await fixture.world.call("waitForChange", { ...fence, timeoutMs: 200 });
      result = await ask();
    }
    assert.deepEqual(result, { status: "PENDING" });
    assert.equal((await shown(fixture, "candidate-location")).open, true);
    // Then a long gap, past every wait (5 s + 2 s + 0.5 s), and one more call.
    await fixture.page.waitForTimeout(Math.max(0, 8_250 - (Date.now() - started)));
    assert.deepEqual(await ask(), { status: "FAILED", reason: "FIELD_UNVERIFIED" });
    assert.equal((await shown(fixture, "candidate-location")).open, false, "Fill closed the list it opened");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.selections, []);
    assertOnlyFillKeys(snapshot, "candidate-location", [...OPEN_KEYS, ...CLOSE_KEYS]);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

// Re-check R6: a Country dropdown beside a phone box in the same section, even with no phone
// fieldset around them, is the phone's own Country picker: never picked (the page moves the cursor
// into the phone box when one is chosen). The other dropdowns still fill.
test("a Country dropdown in the same section as a phone box, with no phone fieldset, is never picked", async () => {
  // Focused review 5: a yes/no question about working in a country is no Country picker, even
  // worded without "Are you…".
  for (const [wrapInFieldset, workLabel] of [
    [false, WORK_AUTH],
    [true, WORK_AUTH],
    [false, "Legally authorized to work in this country?"]
  ] as const) {
    const fixture = await openForm(greenhouseForm({
      wrapInFieldset,
      fields: [
        { kind: "text", id: "first_name", label: "First Name" },
        { kind: "phone", group: "div", country: { id: "country", kind: "fixed", options: [...COUNTRIES], placeholder: "" } },
        {
          kind: "select",
          label: "Location (City)",
          field: { id: "candidate-location", kind: "async", options: [...LOCATIONS], placeholder: "", hideDropdownIndicator: true, clearable: true, delayMs: 300 }
        },
        { kind: "select", label: workLabel, field: { id: "question_1004", kind: "fixed", options: [...YES_NO] } }
      ]
    }));
    try {
      await fixture.page.focus("#first_name");
      const before = await traps(fixture);
      const country = await writeSelect(fixture, "Country*", "United States");
      assert.deepEqual(country.result, { status: "MANUAL", reason: "UNWRITABLE" }, String(wrapInFieldset));
      const afterCountry = await traps(fixture);
      assert.deepEqual(afterCountry.keys, [], "nothing was sent to the Country");
      assert.equal(afterCountry.pageFocusCalls, 0);
      assert.equal(afterCountry.focus, before.focus, "focus never moved");
      assert.equal(await fixture.page.evaluate(() => document.activeElement?.id), "first_name");
      // A yes/no question about the job's country, and the location, are not Country pickers.
      assert.deepEqual((await writeSelect(fixture, "Location (City)*", "Fontana, CA")).result, { status: "FILLED" }, String(wrapInFieldset));
      assert.deepEqual((await writeSelect(fixture, `${workLabel}*`, "Yes")).result, { status: "FILLED" }, workLabel);
      assert.equal((await shown(fixture, "country")).value, null);
      assertNothingElse(await traps(fixture), fixture, { focus: before.focus });
    } finally {
      await close(fixture);
    }
  }
});

// Re-check R7: one fieldset around the whole form, holding the phone's own fieldset among the
// other questions, is not the phone's group: only the phone's own Country stays the applicant's.
test("a fieldset around the whole form doesn't make every dropdown the phone's Country", async () => {
  const fixture = await openForm(greenhouseForm({ wrapInFieldset: true }));
  try {
    await fixture.page.focus("#first_name");
    assert.deepEqual((await writeSelect(fixture, "Country*", "United States")).result, { status: "MANUAL", reason: "UNWRITABLE" });
    assert.deepEqual((await writeSelect(fixture, "Location (City)*", "Fontana, CA")).result, { status: "FILLED" });
    assert.deepEqual((await writeSelect(fixture, WORK_AUTH_READ, "Yes")).result, { status: "FILLED" });
    assert.equal((await shown(fixture, "candidate-location")).value, "Fontana, California, United States");
    assert.equal((await shown(fixture, "question_1004")).value, "Yes");
    const snapshot = await traps(fixture);
    assert.equal(snapshot.pageFocusCalls, 0);
    assertNothingElse(snapshot, fixture, { focus: 1 });
  } finally {
    await close(fixture);
  }
});
