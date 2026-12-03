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
  ASHBY_URL,
  GREENHOUSE_URL,
  ashbyTypeaheadHtml,
  greenhouseTypeaheadHtml,
  type TypeaheadPageOptions,
  type TypeaheadTraps
} from "./typeahead-fixtures";

// The location typeahead in the sealed protected world itself, driven directly with no session
// in front of it. Synthetic pages only, served locally; nothing reaches the network.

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

type Fixture = Readonly<{
  page: Page;
  context: BrowserContext;
  world: DirectProtectedWorld;
  host: string;
  inputId: string;
  navigations(): number;
}>;

async function openForm(kind: "ashby" | "greenhouse", options: TypeaheadPageOptions = {}): Promise<Fixture> {
  const url = kind === "ashby" ? ASHBY_URL : GREENHOUSE_URL;
  const html = kind === "ashby" ? ashbyTypeaheadHtml(options) : greenhouseTypeaheadHtml(options);
  const context = await browser.newContext();
  const page = await context.newPage();
  let navigations = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) navigations += 1; });
  await page.route("**/*", async (route, request) => {
    if (request.isNavigationRequest() && request.url() === url) {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      return;
    }
    await route.abort("blockedbyclient");
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  navigations = 0;
  const world = await installDirectProtectedWorld(page);
  return {
    page,
    context,
    world,
    host: new URL(url).hostname,
    inputId: kind === "ashby" ? "downshift-0-input" : "candidate-location",
    navigations: () => navigations
  };
}

async function close(fixture: Fixture): Promise<void> {
  await fixture.world.detach();
  await fixture.context.close();
}

async function traps(fixture: Fixture): Promise<TypeaheadTraps> {
  return fixture.page.evaluate(() => (window as unknown as { __typeahead: TypeaheadTraps }).__typeahead);
}

async function inputValue(fixture: Fixture): Promise<string> {
  return fixture.page.evaluate((id) => (document.getElementById(id) as HTMLInputElement).value, fixture.inputId);
}

async function locationField(fixture: Fixture, question: string) {
  const extracted = await fixture.world.call("extract") as { kind: string; candidateId: number; report: unknown };
  assert.equal(extracted.kind, "OK", JSON.stringify(extracted));
  await fixture.world.call("disposeCandidate", { candidateId: extracted.candidateId });
  const report = applicationFormInspectionReportSchema.parse(extracted.report);
  const raw = report.forms.flatMap((form) => form.sections.flatMap((section) => section.fields))
    .filter((field) => field.question === question);
  assert.equal(raw.length, 1, `one raw field for ${question}`);
  const normalized = buildNormalizedApplicationFormInspection({ authoritativeApplyHost: fixture.host, report })
    .snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields))
    .filter((field) => field.question === question);
  assert.equal(normalized.length, 1, `one normalized field for ${question}`);
  return { raw: raw[0], normalized: normalized[0] };
}

type WriteResult = Readonly<{ status: string; reason?: string }>;

// What the session and the content script do: ask again, waiting on the page's own changes in
// between, until the world gives a final answer. Returns the answer and how many calls it took.
async function writeLocation(fixture: Fixture, question: string, saved: string): Promise<{ result: WriteResult; calls: number; elapsedMs: number }> {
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
    const fence = await fixture.world.call("snapshot") as { semanticRevision: number; applicantStateEpoch: number };
    await fixture.world.call("waitForChange", { ...fence, timeoutMs: 200 });
    result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as WriteResult;
    calls += 1;
  }
  return { result, calls, elapsedMs: Date.now() - started };
}

function assertNothingElse(snapshot: TypeaheadTraps, fixture: Fixture): void {
  assert.equal(snapshot.submit, 0, "nothing was submitted");
  assert.equal(snapshot.submitClicks, 0, "Submit was never clicked");
  assert.equal(snapshot.requestSubmit, 0);
  assert.equal(snapshot.focus, 0, "focus never moved");
  assert.equal(snapshot.keyboard, 0);
  assert.equal(snapshot.navigations, 0);
  assert.equal(fixture.navigations(), 0, "the page never navigated");
}

test("the reader reads Ashby's unlabelled Location typeahead as the applicant's location", async () => {
  for (const describedHelp of [false, true]) {
    const fixture = await openForm("ashby", { describedHelp });
    try {
      const { raw, normalized } = await locationField(fixture, "Location");
      assert.equal(raw.fieldType, "TEXT");
      assert.equal(raw.constraints.typeahead, true);
      assert.equal(raw.helpText, describedHelp ? "City, State, Country" : null);
      assert.equal(normalized.semanticFieldKey, "contact.location");
      assert.equal(normalized.permittedDisposition, "PROPOSABLE");
    } finally {
      await close(fixture);
    }
  }
});

test("the reader reads Greenhouse's Location (City) typeahead as the applicant's location", async () => {
  const fixture = await openForm("greenhouse");
  try {
    const { raw, normalized } = await locationField(fixture, "Location (City)");
    assert.equal(raw.fieldType, "TEXT");
    assert.equal(raw.constraints.typeahead, true);
    assert.equal(normalized.semanticFieldKey, "contact.location");
    assert.equal(normalized.permittedDisposition, "PROPOSABLE");
  } finally {
    await close(fixture);
  }
});

test("Fill types the city, waits for late suggestions, and picks the one saved location", async () => {
  for (const kind of ["ashby", "greenhouse"] as const) {
    const question = kind === "ashby" ? "Location" : "Location (City)";
    const fixture = await openForm(kind, { delayMs: 1_500 });
    try {
      const { result, calls, elapsedMs } = await writeLocation(fixture, question, "Fontana, CA");
      assert.deepEqual(result, { status: "FILLED" }, kind);
      assert.ok(calls > 1, "the suggestions arrived after the first call");
      assert.ok(elapsedMs >= 1_400 && elapsedMs < 5_000, `${kind} took ${elapsedMs} ms`);
      assert.equal(await inputValue(fixture), "Fontana, CA");
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.picked, ["Fontana, CA"]);
      const listId = kind === "ashby" ? "downshift-0-menu" : "candidate-location-listbox";
      // Exactly the four activation events, on the chosen option only, all untrusted.
      assert.deepEqual(snapshot.pointer, [
        `pointerdown:${listId}-item-0:false`,
        `mousedown:${listId}-item-0:false`,
        `mouseup:${listId}-item-0:false`
      ]);
      assert.deepEqual(snapshot.clicks, [`${listId}-item-0`]);
      // One input event: the typed city. The widget wrote the choice itself.
      assert.deepEqual(snapshot.inputs, [`${fixture.inputId}:false`]);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("decoys: Fontana, Italy and Fontanafredda are never the saved Fontana, CA", async () => {
  const cases: Array<[string, string]> = [
    ["Fontana, CA", "Fontana, CA"],
    ["Fontana, Italy", "Fontana, Italy"],
    // Another name for the same region still matches, and the most exact suggestion wins.
    ["Fontana, California", "Fontana, CA"],
    // City and country only: the one suggestion holding both, in order.
    ["Fontana, United States", "Fontana, California, United States"],
    ["São Paulo, Brazil", "São Paulo, Brazil"],
    ["sao paulo, brazil", "São Paulo, Brazil"]
  ];
  for (const [saved, picked] of cases) {
    const fixture = await openForm("greenhouse");
    try {
      const { result } = await writeLocation(fixture, "Location (City)", saved);
      assert.deepEqual(result, { status: "FILLED" }, saved);
      assert.deepEqual((await traps(fixture)).picked, [picked], saved);
      assert.equal(await inputValue(fixture), picked);
    } finally {
      await close(fixture);
    }
  }
});

test("no match, or more than one, restores the input to empty and leaves the field for the user", async () => {
  const cases: Array<[string, TypeaheadPageOptions]> = [
    // Two Springfields: ambiguous.
    ["Springfield", {}],
    // No suggestion holds the saved location.
    ["Fontana, Texas", {}],
    // The list renders hidden.
    ["Fontana, CA", { hiddenList: true }],
    // The widget renders into a list the input doesn't name.
    ["Fontana, CA", { orphanList: true }]
  ];
  for (const [saved, options] of cases) {
    const fixture = await openForm("ashby", options);
    try {
      const { result, elapsedMs } = await writeLocation(fixture, "Location", saved);
      assert.deepEqual(result, { status: "MANUAL", reason: "NO_MATCHING_OPTION" }, `${saved} ${JSON.stringify(options)}`);
      assert.ok(elapsedMs >= 4_900 && elapsedMs < 7_000, `waited ${elapsedMs} ms, bounded by five seconds`);
      assert.equal(await inputValue(fixture), "", "the typed city was undone");
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.picked, []);
      assert.deepEqual(snapshot.pointer, []);
      assert.deepEqual(snapshot.clicks, []);
      // The typed city, then the undo: two untrusted input events.
      assert.deepEqual(snapshot.inputs, [`${fixture.inputId}:false`, `${fixture.inputId}:false`]);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("an occupied location is kept: nothing is typed or clicked", async () => {
  const fixture = await openForm("ashby", { initialValue: "Berlin, Germany" });
  try {
    const { result, calls } = await writeLocation(fixture, "Location", "Fontana, CA");
    assert.deepEqual(result, { status: "PRESERVED_EXISTING" });
    assert.equal(calls, 1);
    assert.equal(await inputValue(fixture), "Berlin, Germany");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.inputs, []);
    assert.deepEqual(snapshot.pointer, []);
    assert.deepEqual(snapshot.clicks, []);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

test("an option with a Submit button inside it, or a list inside a link, is never clicked", async () => {
  for (const options of [{ buttonInsideOption: true }, { listInsideLink: true }] as const) {
    const fixture = await openForm("ashby", options);
    try {
      const { result } = await writeLocation(fixture, "Location", "Fontana, CA");
      assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" }, JSON.stringify(options));
      assert.equal(await inputValue(fixture), "");
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.pointer, []);
      assert.deepEqual(snapshot.clicks, []);
      assert.deepEqual(snapshot.picked, []);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("a widget that chooses on mousedown and closes its list is sent nothing more", async () => {
  const fixture = await openForm("greenhouse", { choosesOn: "mousedown" });
  try {
    const { result } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "FILLED" });
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.picked, ["Fontana, CA"]);
    assert.deepEqual(snapshot.pointer, [
      "pointerdown:candidate-location-listbox-item-0:false",
      "mousedown:candidate-location-listbox-item-0:false"
    ]);
    assert.deepEqual(snapshot.clicks, [], "no click after the list closed");
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

test("a page that swaps the list mid-fill gets nothing more, and the field ends FAILED", async () => {
  const fixture = await openForm("ashby", { swapListOnPointerDown: true });
  try {
    const { result, elapsedMs } = await writeLocation(fixture, "Location", "Fontana, CA");
    assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED" });
    assert.ok(elapsedMs < 4_000, `${elapsedMs} ms`);
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.pointer, ["pointerdown:downshift-0-menu-item-0:false"]);
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.picked, []);
    // Nothing else touched: the typed city stays, as the user will see when they check the field.
    assert.equal(await inputValue(fixture), "Fontana");
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

test("a widget that doesn't show the choice in the input ends FAILED, with nothing else touched", async () => {
  for (const showsChoice of ["nothing", "city"] as const) {
    const fixture = await openForm("greenhouse", { showsChoice });
    try {
      const { result } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
      assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED" }, showsChoice);
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.picked, ["Fontana, CA"]);
      assert.deepEqual(snapshot.clicks, ["candidate-location-listbox-item-0"]);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("a write for another field while a typeahead waits undoes it and fails", async () => {
  const fixture = await openForm("greenhouse", { delayMs: 3_000 });
  try {
    const sealed = await fixture.world.readAndSeal(fixture.host);
    const location = sealed.bindingFor("Location (City)");
    const email = sealed.bindingFor("Email");
    const first = await fixture.world.call("writeCandidateField", {
      candidateId: sealed.candidateId,
      request: {
        normalizedFieldKey: location.normalizedFieldKey,
        fieldFingerprint: location.fieldFingerprint,
        fieldType: "TEXT",
        proposal: { kind: "SCALAR", value: "Fontana, CA" }
      }
    });
    assert.deepEqual(first, { status: "PENDING" });
    assert.equal(await inputValue(fixture), "Fontana");
    const other = await fixture.world.call("writeCandidateField", {
      candidateId: sealed.candidateId,
      request: {
        normalizedFieldKey: email.normalizedFieldKey,
        fieldFingerprint: email.fieldFingerprint,
        fieldType: "EMAIL",
        proposal: { kind: "SCALAR", value: "sam@example.test" }
      }
    });
    assert.deepEqual(other, { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.equal(await inputValue(fixture), "", "the typed city was undone");
    assert.equal(await fixture.page.evaluate(() => (document.getElementById("email") as HTMLInputElement).value), "");
    assertNothingElse(await traps(fixture), fixture);
  } finally {
    await close(fixture);
  }
});

test("the applicant typing while Fill waits stops it, and their text is never erased", async () => {
  const fixture = await openForm("greenhouse", { delayMs: 3_000 });
  try {
    const sealed = await fixture.world.readAndSeal(fixture.host);
    const location = sealed.bindingFor("Location (City)");
    const request = {
      normalizedFieldKey: location.normalizedFieldKey,
      fieldFingerprint: location.fieldFingerprint,
      fieldType: "TEXT",
      proposal: { kind: "SCALAR", value: "Fontana, CA" }
    };
    assert.deepEqual(await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }), { status: "PENDING" });
    // The applicant's own (trusted) typing in the field.
    await fixture.page.click("#candidate-location");
    await fixture.page.keyboard.type(" Hills");
    const result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request });
    assert.deepEqual(result, { status: "FAILED", reason: "CANDIDATE_INVALID" });
    assert.equal(await inputValue(fixture), "Fontana Hills");
  } finally {
    await close(fixture);
  }
});

// Security review (finding 1): the input's "list" must be its own closed popup. A visible list
// that is a question of its own, or one whose id is shared, is never excused or clicked; the form
// is read exactly as before this change (unsupported).
test("a visible list that is another question is never taken for the typeahead's popup", async () => {
  for (const options of [{ decoyQuestionList: true }, { duplicateListId: true }] as const) {
    const fixture = await openForm("greenhouse", options);
    try {
      const extracted = await fixture.world.call("extract") as { kind: string; code?: string };
      assert.deepEqual(extracted, { kind: "ERROR", code: "FORM_STRUCTURE_UNSUPPORTED" }, JSON.stringify(options));
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.inputs, []);
      assert.deepEqual(snapshot.pointer, []);
      assert.deepEqual(snapshot.clicks, []);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

// Security review (finding 2): a link hidden in a closed shadow root around the options. Fill's
// click is cancelled before it is sent, so nothing the option sits in is ever activated.
test("a link hidden in a closed shadow root around the option is never followed", async () => {
  const fixture = await openForm("ashby", { closedShadowLink: true });
  try {
    const { result } = await writeLocation(fixture, "Location", "Fontana, CA");
    assert.deepEqual(result, { status: "FILLED" });
    assert.equal(await fixture.page.evaluate(() => location.hash), "", "the hidden link was not followed");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.picked, ["Fontana, CA"]);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

// Security review (finding 3): the applicant picking from the list themselves while Fill waits.
test("the applicant's own pick while Fill waits stops it, and their pick is never undone or overridden", async () => {
  const fixture = await openForm("greenhouse", { showsChoice: "city" });
  try {
    const sealed = await fixture.world.readAndSeal(fixture.host);
    const location = sealed.bindingFor("Location (City)");
    const request = {
      normalizedFieldKey: location.normalizedFieldKey,
      fieldFingerprint: location.fieldFingerprint,
      fieldType: "TEXT",
      proposal: { kind: "SCALAR", value: "Fontana, CA" }
    };
    assert.deepEqual(await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }), { status: "PENDING" });
    await fixture.page.waitForSelector("#candidate-location-listbox [role=option]");
    // The applicant's own (trusted) click on another suggestion.
    await fixture.page.click("text=Fontana, Italy");
    const result = await fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request });
    assert.deepEqual(result, { status: "FAILED", reason: "CANDIDATE_INVALID" });
    // The widget shows only the city, which is what Fill typed: it is still not undone.
    assert.equal(await inputValue(fixture), "Fontana");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.picked, ["Fontana, Italy"], "only the applicant picked");
    assert.equal(snapshot.pointer.filter((entry) => entry.endsWith(":false")).length, 0, "Fill sent no pointer event");
  } finally {
    await close(fixture);
  }
});

// Security review (finding 4): a typed city left behind when a caller goes away mid-wait.
test("a city Fill typed and never confirmed is undone by the next Fill, never reported as the applicant's", async () => {
  const fixture = await openForm("greenhouse", { delayMs: 200 });
  try {
    const first = await fixture.world.readAndSeal(fixture.host);
    const binding = first.bindingFor("Location (City)");
    const request = {
      normalizedFieldKey: binding.normalizedFieldKey,
      fieldFingerprint: binding.fieldFingerprint,
      fieldType: "TEXT",
      proposal: { kind: "SCALAR", value: "Fontana, CA" }
    };
    assert.deepEqual(await fixture.world.call("writeCandidateField", { candidateId: first.candidateId, request }), { status: "PENDING" });
    assert.equal(await fixture.world.call("disposeCandidate", { candidateId: first.candidateId }), "DISPOSED");
    assert.equal(await inputValue(fixture), "Fontana", "the caller went away mid-wait");
    // Close the list the page opened, as it would after a while.
    await fixture.page.evaluate(() => document.getElementById("candidate-location-listbox")!.replaceChildren());
    const { result } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "FILLED" });
    assert.equal(await inputValue(fixture), "Fontana, CA");
  } finally {
    await close(fixture);
  }

  // If the applicant touched the page since, the leftover is theirs to check: MANUAL, not "kept".
  const touched = await openForm("greenhouse", { delayMs: 3_000 });
  try {
    const first = await touched.world.readAndSeal(touched.host);
    const binding = first.bindingFor("Location (City)");
    const request = {
      normalizedFieldKey: binding.normalizedFieldKey,
      fieldFingerprint: binding.fieldFingerprint,
      fieldType: "TEXT",
      proposal: { kind: "SCALAR", value: "Fontana, CA" }
    };
    assert.deepEqual(await touched.world.call("writeCandidateField", { candidateId: first.candidateId, request }), { status: "PENDING" });
    await touched.world.call("disposeCandidate", { candidateId: first.candidateId });
    await touched.page.click("h2");
    const { result } = await writeLocation(touched, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" });
    assert.equal(await inputValue(touched), "Fontana");
  } finally {
    await close(touched);
  }
});

// Security review (findings 7 and 8).
test("a saved city alone, a place in another script, or a match after the wait never picks", async () => {
  const cases: Array<[string, TypeaheadPageOptions, number]> = [
    // One saved part: "Berlin, Germany" would add a country the applicant never saved.
    ["Berlin", {}, 4_900],
    // Nothing comparable in the saved place: not even typed.
    ["東京, Japan", {}, 0],
    // The only matching suggestion arrives after the five-second wait.
    ["Fontana, CA", { delayMs: 5_600 }, 4_900]
  ];
  for (const [saved, options, minimumMs] of cases) {
    const fixture = await openForm("greenhouse", options);
    try {
      const { result, elapsedMs } = await writeLocation(fixture, "Location (City)", saved);
      assert.deepEqual(result, { status: "MANUAL", reason: "NO_MATCHING_OPTION" }, saved);
      assert.ok(elapsedMs >= minimumMs && elapsedMs < 7_000, `${saved}: ${elapsedMs} ms`);
      assert.equal(await inputValue(fixture), "");
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.clicks, [], saved);
      assert.deepEqual(snapshot.pointer, [], saved);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

// Security re-check R1 (probe C5): the input names a listbox question of the form whose options
// are aria-disabled or aria-hidden when the form is read, and the page enables them once a city
// is typed. A list holding options in any state is not the input's closed popup: the form is read
// exactly as before this change (unsupported), and nothing is typed or clicked.
test("a list the input names that already holds options, even disabled or hidden ones, is never excused", async () => {
  for (const state of ["shown", "disabled", "hidden"] as const) {
    const fixture = await openForm("greenhouse", { foreignList: { place: "form", state } });
    try {
      const extracted = await fixture.world.call("extract") as { kind: string; code?: string };
      assert.deepEqual(extracted, { kind: "ERROR", code: "FORM_STRUCTURE_UNSUPPORTED" }, state);
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.inputs, [], state);
      assert.deepEqual(snapshot.pointer, [], state);
      assert.deepEqual(snapshot.clicks, [], state);
      assert.deepEqual(snapshot.picked, [], state);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

// Security re-check R1 (probe C6, and probe A of its review): the input names a list that already
// holds items before Fill types: options shown, disabled or hidden, or plain items the page marks
// as options only once a city is typed. The form reads, but before typing Fill finds the input's
// list is not empty: the field is the user's, and nothing is typed or clicked.
test("a list the input names that already holds items is never typed for or clicked", async () => {
  const cases = [
    ...(["shown", "disabled", "hidden", "roleless", "unlisted"] as const).map((state) => ({ place: "outside" as const, state })),
    { place: "form" as const, state: "roleless" as const },
    // Probe E of the review: not a listbox until typing, then fresh options.
    { place: "form" as const, state: "unlisted" as const }
  ];
  for (const foreignList of cases) {
    const state = `${foreignList.place}/${foreignList.state}`;
    const fixture = await openForm("greenhouse", { foreignList });
    try {
      const { result, calls } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
      assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" }, state);
      assert.equal(calls, 1, state);
      assert.equal(await inputValue(fixture), "", state);
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.inputs, [], `${state}: nothing was typed`);
      assert.deepEqual(snapshot.pointer, [], state);
      assert.deepEqual(snapshot.clicks, [], state);
      assert.deepEqual(snapshot.picked, [], state);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

// Security re-check R1: an element that was on the page before Fill typed is never activated,
// even when the page moves it into the input's own (empty) list after typing: an option by role,
// one whose role attribute is in another namespace (probe B of the review), or one from an open
// shadow root (probe G). The typed city is undone.
test("an option that existed before typing is never activated, even moved into the input's own list", async () => {
  for (const kind of ["role", "namespaced-role", "shadow"] as const) {
    const fixture = await openForm("greenhouse", { movesExistingOption: kind, places: [] });
    try {
      const { result } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
      assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" }, kind);
      assert.equal(
        await fixture.page.evaluate(() => (window as unknown as { __movedExistingOption?: boolean }).__movedExistingOption),
        true,
        `${kind}: the page did move the old option into the input's list`
      );
      assert.equal(await inputValue(fixture), "", `${kind}: the typed city was undone`);
      const snapshot = await traps(fixture);
      assert.deepEqual(snapshot.pointer, [], kind);
      assert.deepEqual(snapshot.clicks, [], kind);
      assert.deepEqual(snapshot.picked, [], kind);
      assertNothingElse(snapshot, fixture);
    } finally {
      await close(fixture);
    }
  }
});

// Security re-check R2: once Fill has sent an activation to an input's list, a later Fill never
// tries that input again. A widget that toggles its choice (a chip) and never shows it in the
// input would otherwise be sent a second pick that turns the first one off.
test("after an activation that was never confirmed, a later Fill leaves the field to the user", async () => {
  for (const showsChoice of ["city", "nothing"] as const) {
    const fixture = await openForm("greenhouse", { showsChoice });
    try {
      const first = await writeLocation(fixture, "Location (City)", "Fontana, CA");
      assert.deepEqual(first.result, { status: "FAILED", reason: "WRITE_FAILED" }, showsChoice);
      const before = await traps(fixture);
      assert.deepEqual(before.picked, ["Fontana, CA"], showsChoice);
      const valueBefore = await inputValue(fixture);
      const second = await writeLocation(fixture, "Location (City)", "Fontana, CA");
      assert.deepEqual(second.result, { status: "MANUAL", reason: "UNWRITABLE" }, showsChoice);
      assert.equal(second.calls, 1, showsChoice);
      assert.equal(await inputValue(fixture), valueBefore, `${showsChoice}: the input was not touched again`);
      const after = await traps(fixture);
      assert.deepEqual(after.picked, ["Fontana, CA"], `${showsChoice}: no second pick`);
      assert.deepEqual(after.pointer, before.pointer, showsChoice);
      assert.deepEqual(after.clicks, before.clicks, showsChoice);
      assert.deepEqual(after.inputs, before.inputs, showsChoice);
      assertNothingElse(after, fixture);
    } finally {
      await close(fixture);
    }
  }
});

// Security re-check R5: a widget that ignores a cancelled click (Fill's click always is) never
// takes the pick. The field ends FAILED, and nothing else is touched.
test("a widget that ignores cancelled clicks ends FAILED, with nothing else touched", async () => {
  const fixture = await openForm("greenhouse", { ignoresCancelledClicks: true });
  try {
    const { result, elapsedMs } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED" });
    assert.ok(elapsedMs >= 1_900 && elapsedMs < 4_000, `waited ${elapsedMs} ms for the pick to show`);
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.picked, [], "the widget took no pick");
    assert.deepEqual(snapshot.pointer, [
      "pointerdown:candidate-location-listbox-item-0:false",
      "mousedown:candidate-location-listbox-item-0:false",
      "mouseup:candidate-location-listbox-item-0:false"
    ]);
    assert.deepEqual(snapshot.clicks, ["candidate-location-listbox-item-0"]);
    // Only the typed city: no undo, no other write.
    assert.deepEqual(snapshot.inputs, ["candidate-location:false"]);
    assert.equal(await inputValue(fixture), "Fontana");
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

// Security re-check, review finding 3: a city Fill typed and never confirmed is undone first,
// even when the page keeps its suggestions in the list after the input is cleared. Only then does
// Fill find the list is not empty and leave the field to the user, with the input empty.
test("a leftover city is undone even when the list keeps its suggestions, and the field is left empty", async () => {
  const fixture = await openForm("greenhouse", { keepsOptionsWhenCleared: true, delayMs: 50 });
  try {
    const first = await fixture.world.readAndSeal(fixture.host);
    const binding = first.bindingFor("Location (City)");
    const request = {
      normalizedFieldKey: binding.normalizedFieldKey,
      fieldFingerprint: binding.fieldFingerprint,
      fieldType: "TEXT",
      proposal: { kind: "SCALAR", value: "Fontana, CA" }
    };
    assert.deepEqual(await fixture.world.call("writeCandidateField", { candidateId: first.candidateId, request }), { status: "PENDING" });
    await fixture.page.waitForSelector("#candidate-location-listbox [role=option]");
    assert.equal(await fixture.world.call("disposeCandidate", { candidateId: first.candidateId }), "DISPOSED");
    // The page closes its list, but keeps the options in it.
    await fixture.page.evaluate(() => { document.getElementById("candidate-location-listbox")!.style.display = "none"; });
    const { result, calls } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" });
    assert.equal(calls, 1);
    assert.equal(await inputValue(fixture), "", "Fill's own city was undone");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.inputs, ["candidate-location:false", "candidate-location:false"], "typed once, undone once");
    assert.deepEqual(snapshot.pointer, []);
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.picked, []);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});

// Security re-check, review finding 4: the memory that an activation was sent belongs to the
// field, not only to the input element. A widget that toggles its choice and replaces the input
// after each pick is never sent a second pick.
test("a widget that replaces its input after a pick is never sent a second pick", async () => {
  const fixture = await openForm("greenhouse", { recreatesInputOnPick: true });
  try {
    const first = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(first.result, { status: "FAILED", reason: "WRITE_FAILED" });
    const before = await traps(fixture);
    assert.deepEqual(before.picked, ["Fontana, CA"]);
    const second = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(second.result, { status: "MANUAL", reason: "UNWRITABLE" });
    assert.equal(second.calls, 1);
    const after = await traps(fixture);
    assert.deepEqual(after.picked, ["Fontana, CA"], "no second pick");
    assert.deepEqual(after.pointer, before.pointer);
    assert.deepEqual(after.clicks, before.clicks);
    assert.deepEqual(after.inputs, before.inputs, "nothing typed into the new input");
    assertNothingElse(after, fixture);
  } finally {
    await close(fixture);
  }
});

// Security re-check, review finding 5: the record of what was on the page before typing parses no
// roles and has its own bound, so a large page, or a long role attribute outside the form, does
// not stop the Fill. A page beyond the bound leaves the field to the user, with nothing typed.
test("a large page, or a long role outside the form, still fills; a page beyond the bound is left alone", async () => {
  for (const options of [{ bulkElements: 20_000 }, { oversizedRoleOutsideForm: true }] as const) {
    const fixture = await openForm("greenhouse", options);
    try {
      const { result } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
      assert.deepEqual(result, { status: "FILLED" }, JSON.stringify(options));
      assert.equal(await inputValue(fixture), "Fontana, CA");
      assertNothingElse(await traps(fixture), fixture);
    } finally {
      await close(fixture);
    }
  }
  const huge = await openForm("greenhouse", { bulkElements: 50_001 });
  try {
    const { result, calls } = await writeLocation(huge, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "MANUAL", reason: "UNWRITABLE" });
    assert.equal(calls, 1);
    assert.equal(await inputValue(huge), "");
    const snapshot = await traps(huge);
    assert.deepEqual(snapshot.inputs, [], "nothing was typed");
    assert.deepEqual(snapshot.pointer, []);
    assertNothingElse(snapshot, huge);
  } finally {
    await close(huge);
  }
});

// Security re-check, review finding 1: Fill picks only from a list the input named before it typed
// (then empty), or from one the page made after typing. A widget that gives its own empty list
// the listbox role only when it opens still works.
test("a list that takes its listbox role only when it opens still works", async () => {
  const fixture = await openForm("greenhouse", { listRoleOnOpen: true });
  try {
    const { result } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "FILLED" });
    assert.equal(await inputValue(fixture), "Fontana, CA");
    assert.deepEqual((await traps(fixture)).picked, ["Fontana, CA"]);
    assertNothingElse(await traps(fixture), fixture);
  } finally {
    await close(fixture);
  }
});

// Security re-check, review finding 1: an input the page points, after typing, at another list
// that was already on the page is never picked from, even once that list holds fresh suggestions.
test("an input re-pointed after typing at a list already on the page is never picked from", async () => {
  const fixture = await openForm("greenhouse", { retargetsList: true, places: [] });
  try {
    const { result, elapsedMs } = await writeLocation(fixture, "Location (City)", "Fontana, CA");
    assert.deepEqual(result, { status: "MANUAL", reason: "NO_MATCHING_OPTION" });
    assert.ok(elapsedMs >= 4_900 && elapsedMs < 7_000, `waited ${elapsedMs} ms`);
    assert.equal(
      await fixture.page.evaluate(() => document.getElementById("candidate-location")!.getAttribute("aria-controls")),
      "elsewhere-list",
      "the page did re-point the input"
    );
    assert.equal(await inputValue(fixture), "", "the typed city was undone");
    const snapshot = await traps(fixture);
    assert.deepEqual(snapshot.pointer, []);
    assert.deepEqual(snapshot.clicks, []);
    assert.deepEqual(snapshot.picked, []);
    assertNothingElse(snapshot, fixture);
  } finally {
    await close(fixture);
  }
});
