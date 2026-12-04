import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import { applicationFormInspectionReportSchema } from "@/lib/application-runs/form-inspection";

import {
  GREENHOUSE_FORM_URL,
  greenhouseApplicationHtml,
  type GreenhouseFormOptions,
  type GreenhouseTraps
} from "./greenhouse-fixtures";
import { installDirectProtectedWorld, type DirectProtectedWorld } from "./protected-world-direct";

// Fix 1 (2026-12-03, the owner's Figma run on Greenhouse): one widget's own reaction to Fill's
// write must not stop the whole Fill. The sealed world is driven directly, with no session in
// front of it, on a synthetic Greenhouse-shaped form served locally. Nothing reaches the network.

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

type Fixture = Readonly<{ page: Page; context: BrowserContext; world: DirectProtectedWorld; navigations(): number }>;

async function openForm(options: GreenhouseFormOptions = {}): Promise<Fixture> {
  const context = await browser.newContext();
  const page = await context.newPage();
  let navigations = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) navigations += 1; });
  await page.route("**/*", async (route, request) => {
    if (request.isNavigationRequest() && request.url() === GREENHOUSE_FORM_URL) {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: greenhouseApplicationHtml(options) });
      return;
    }
    await route.abort("blockedbyclient");
  });
  await page.goto(GREENHOUSE_FORM_URL, { waitUntil: "domcontentloaded" });
  navigations = 0;
  return { page, context, world: await installDirectProtectedWorld(page), navigations: () => navigations };
}

async function close(fixture: Fixture): Promise<void> {
  await fixture.world.detach();
  await fixture.context.close();
}

type WriteResult = Readonly<{ status: string; reason?: string }>;

type Sealed = Readonly<{
  write(question: RegExp, proposal: unknown): Promise<WriteResult>;
}>;

async function readAndSeal(fixture: Fixture): Promise<Sealed> {
  const sealed = await fixture.world.readAndSeal(new URL(GREENHOUSE_FORM_URL).hostname);
  const extracted = await fixture.world.call("verifyCandidate", { candidateId: sealed.candidateId }) as { status: string; report: unknown };
  assert.equal(extracted.status, "CURRENT");
  const report = applicationFormInspectionReportSchema.parse(extracted.report);
  return {
    async write(question, proposal) {
      const matches = sealed.bindings.filter((binding) => {
        const { form, section, field } = binding.sourceOrdinal;
        return question.test(report.forms[form]?.sections[section]?.fields[field]?.question ?? "");
      });
      assert.equal(matches.length, 1, `one bound field for ${question}`);
      const binding = matches[0];
      return fixture.world.call("writeCandidateField", {
        candidateId: sealed.candidateId,
        request: {
          normalizedFieldKey: binding.normalizedFieldKey,
          fieldFingerprint: binding.fieldFingerprint,
          fieldType: binding.fieldType,
          proposal
        }
      }) as Promise<WriteResult>;
    }
  };
}

const PHONE = /^Phone\*?$/u;
const WHY = /^Why do you want to join/u;
const SAVED_PHONE = { kind: "SCALAR", value: "+1 909 555 0100" };
const WHY_ANSWER = { kind: "SCALAR", value: "I want to help Acme Synthetic build careful design tools." };

async function value(fixture: Fixture, id: string): Promise<string> {
  return fixture.page.evaluate((elementId) => (document.getElementById(elementId) as HTMLInputElement).value, id);
}

async function traps(fixture: Fixture): Promise<GreenhouseTraps> {
  return fixture.page.evaluate(() => (window as unknown as { __greenhouse: GreenhouseTraps }).__greenhouse);
}

async function assertNothingElse(fixture: Fixture): Promise<void> {
  const snapshot = await traps(fixture);
  assert.equal(snapshot.submit, 0, "nothing was submitted");
  assert.equal(snapshot.requestSubmit, 0);
  assert.equal(snapshot.formSubmit, 0);
  assert.deepEqual(snapshot.clicks, [], "nothing was clicked");
  assert.equal(snapshot.focus, 0, "focus never moved");
  assert.equal(snapshot.keyboard, 0);
  assert.equal(snapshot.navigations, 0);
  assert.equal(fixture.navigations(), 0, "the page never navigated");
}

test("Greenhouse phone (reproduction): the widget reformats the number and sets its Country; the phone is FILLED and Fill goes on", async () => {
  const fixture = await openForm({ phoneReaction: "reformat" });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FILLED" });
    assert.equal(await value(fixture, "phone"), "+1 909-555-0100", "the widget's own format, same digits");
    assert.equal((await traps(fixture)).countryChanges, 1, "the widget set its Country");
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" }, "the next answer is still written");
    assert.equal(await value(fixture, "question_1002"), WHY_ANSWER.value);
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("the Country combobox's own reading changing with the phone stays the phone's (its fieldset is the phone's box)", async () => {
  const fixture = await openForm({ phoneReaction: "reformat", countryPlaceholder: "Select..." });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FILLED" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a validation note the phone names as its own help is the phone's; it is judged by its value", async () => {
  const fixture = await openForm({ phoneReaction: "error-note" });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FILLED" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a number the widget changed (different digits) fails only the phone; Fill goes on", async () => {
  const fixture = await openForm({ phoneReaction: "drops-country-code" });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "FIELD_UNVERIFIED" });
    assert.equal(await value(fixture, "phone"), "(909) 555-0100", "nothing undoes the widget's own text");
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("only a phone field gets the digits rule: a reformatted text answer is unverified", async () => {
  const fixture = await openForm({
    script: `document.getElementById("question_1001").addEventListener("input", (event) => {
      event.currentTarget.value = event.currentTarget.value.toUpperCase();
    });`
  });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(
      await sealed.write(/^LinkedIn Profile/u, { kind: "SCALAR", value: "https://www.linkedin.com/in/sam-synthetic" }),
      { status: "FAILED", reason: "FIELD_UNVERIFIED" }
    );
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a reaction outside the phone's box (another question's help) still stops everything", async () => {
  const fixture = await openForm({ phoneReaction: "touches-email-help" });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    assert.equal(await value(fixture, "question_1002"), "", "nothing more is written");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a field added, even inside the phone's own fieldset, still stops everything", async () => {
  const fixture = await openForm({ phoneReaction: "adds-field" });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a fieldset that also holds another field Fill may write is not the phone's box", async () => {
  // The Country dropdown is itself a field Fill may write (a react-select, read since the
  // react-select PR), and so is the Extension: the phone fieldset is never the phone's box here.
  const fixture = await openForm({ phoneReaction: "reformat", countryErrorOnChange: true, phoneGroupHoldsWritableField: true });
  try {
    const sealed = await readAndSeal(fixture);
    // The Country dropdown's reading changed (its new error note), outside the phone's own box.
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

// An element the phone names with aria-controls is part of its box, unless it holds another field
// Fill may write.
function hintsPanelScript(holdsWritableField: boolean): string {
  return `
    const panel = document.createElement("div");
    panel.id = "phone-hints";
    panel.innerHTML = '<p id="phone-hints-help">Mobile numbers are best.</p>' +
      '<select multiple aria-label="Phone kind" aria-describedby="phone-hints-help"><option>Mobile</option><option>Home</option></select>' +
      ${JSON.stringify(holdsWritableField ? '<label for="phone-note">Phone note</label><input id="phone-note" type="text">' : "")};
    document.querySelectorAll(".application--questions")[1].append(panel);
    const phone = document.getElementById("phone");
    phone.setAttribute("aria-controls", "phone-hints");
    phone.addEventListener("input", () => { document.getElementById("phone-hints-help").textContent = "Saved as a mobile number."; });
  `;
}

test("an element the phone names with aria-controls is the phone's own", async () => {
  const fixture = await openForm({ phoneReaction: "reformat", script: hintsPanelScript(false) });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FILLED" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("an element the phone names that holds another field Fill may write is not the phone's own", async () => {
  const fixture = await openForm({ phoneReaction: "reformat", script: hintsPanelScript(true) });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a reaction that only changes another field's help, after a field-only failure, is still caught on the next write", async () => {
  // The phone's widget changes its digits (field-only), then the written answer's own widget
  // rewrites the phone's help: outside the written answer's box, so the Fill stops there.
  const fixture = await openForm({
    phoneReaction: "drops-country-code",
    script: `document.getElementById("question_1002").addEventListener("input", () => {
      const note = document.createElement("p"); note.id = "phone-help"; note.textContent = "Changed by another question.";
      document.getElementById("phone").closest(".input-wrapper").append(note);
    });`
  });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "FIELD_UNVERIFIED" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a swapped form or a replaced control after the write still stops everything", async () => {
  for (const [label, script] of [
    [
      "replaced control",
      `document.getElementById("phone").addEventListener("input", (event) => {
        const replacement = event.currentTarget.cloneNode(); event.currentTarget.replaceWith(replacement);
      });`
    ],
    [
      "swapped form",
      `document.getElementById("phone").addEventListener("input", () => {
        const form = document.getElementById("application-form"); form.replaceWith(form.cloneNode(true));
      });`
    ]
  ] as const) {
    const fixture = await openForm({ phoneReaction: "none", script });
    try {
      const sealed = await readAndSeal(fixture);
      assert.deepEqual(await sealed.write(PHONE, SAVED_PHONE), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" }, label);
      assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" }, label);
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }
});
