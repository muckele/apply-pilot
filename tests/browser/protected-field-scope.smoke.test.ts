import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";

import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import { PROTECTED_ATTACHMENT_SETTLE_QUIET_MS } from "@/lib/application-browser/protected-browser-world";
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
  candidateId: number;
  write(question: RegExp, proposal: unknown): Promise<WriteResult>;
  // As the extension's content script asks: again while the world answers PENDING, waiting on the
  // page's own changes (or 200 ms) between calls, for at most 8 s, then one last time.
  writeUntilSettled(question: RegExp, proposal: unknown): Promise<Readonly<{ result: WriteResult; pendingAnswers: number }>>;
}>;

async function readAndSeal(fixture: Fixture): Promise<Sealed> {
  const sealed = await fixture.world.readAndSeal(new URL(GREENHOUSE_FORM_URL).hostname);
  const extracted = await fixture.world.call("verifyCandidate", { candidateId: sealed.candidateId }) as { status: string; report: unknown };
  assert.equal(extracted.status, "CURRENT");
  const report = applicationFormInspectionReportSchema.parse(extracted.report);
  // A file is sent only once the page has settled (no DOM change or input event for
  // PROTECTED_ATTACHMENT_SETTLE_QUIET_MS): these pages are quiet, so after this wait a file write's
  // first call sends it, and each test sees the widget's own reaction at once.
  await fixture.page.waitForTimeout(PROTECTED_ATTACHMENT_SETTLE_QUIET_MS + 100);
  const write = async (question: RegExp, proposal: unknown): Promise<WriteResult> => {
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
  };
  return {
    candidateId: sealed.candidateId,
    write,
    async writeUntilSettled(question, proposal) {
      let result = await write(question, proposal);
      let pendingAnswers = 0;
      const deadline = Date.now() + 8_000;
      while (result.status === "PENDING") {
        pendingAnswers += 1;
        if (Date.now() >= deadline) {
          result = await write(question, proposal);
          break;
        }
        const fence = await fixture.world.call("snapshot") as Record<string, number>;
        await fixture.world.call("waitForChange", { ...fence, timeoutMs: 200 });
        result = await write(question, proposal);
      }
      return { result, pendingAnswers };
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

// ---------------------------------------------------------------------------------------------
// Greenhouse's upload widget (owner, 2026-12-04, after the Figma run: "Yes, build both"). On the
// real page the résumé was attached, but Greenhouse swapped its input for a progress bar at once
// and then for a chip with the file's name, so the world read a missing field and stopped the Fill
// (FAILED / WRITE_FAILED). A file chip now counts as done when the change stayed inside the field's
// own group, the input is gone or replaced, the group shows exactly the attached file's name, and
// nothing outside the group changed. Anything else fails closed, as before.

const RESUME = /^Resume\/CV\*?$/u;
const COVER_LETTER = /^Cover Letter\*?$/u;
const RESUME_BYTES = Buffer.from("PK\u0003\u0004 synthetic approved résumé for Sam Synthetic", "utf8");
const LETTER_BYTES = Buffer.from("PK\u0003\u0004 synthetic approved cover letter for Sam Synthetic", "utf8");

function fileProposal(bytes: Buffer, fileName: string): Record<string, unknown> {
  return {
    kind: "FILE",
    fileName,
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    base64: bytes.toString("base64")
  };
}

const RESUME_FILE = fileProposal(RESUME_BYTES, "Sam-Synthetic-Resume.docx");
const LETTER_FILE = fileProposal(LETTER_BYTES, "Sam-Synthetic-Cover-Letter.docx");

async function uploads(fixture: Fixture): Promise<Array<{ id: string; name: string; size: number }>> {
  return fixture.page.evaluate(() => (window as unknown as { __greenhouseUploads: Array<{ id: string; name: string; size: number }> }).__greenhouseUploads);
}

async function chipText(fixture: Fixture, id: string): Promise<string | null> {
  return fixture.page.evaluate((groupId) =>
    document.querySelector(`[aria-labelledby="upload-label-${groupId}"] .file-upload__filename p`)?.textContent ?? null, id);
}

test("Greenhouse résumé (reproduction): the widget swaps its input for a chip with the file's name; the résumé is FILLED", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", uploadMs: 600 });
  try {
    const sealed = await readAndSeal(fixture);
    // Before the fix the first answer was FAILED / WRITE_FAILED: the input was gone.
    const { result, pendingAnswers } = await sealed.writeUntilSettled(RESUME, RESUME_FILE);
    assert.deepEqual(result, { status: "FILLED" });
    assert.ok(pendingAnswers >= 1, "the world waited for the upload to finish");
    assert.deepEqual(await uploads(fixture), [{ id: "resume", name: "Sam-Synthetic-Resume.docx", size: RESUME_BYTES.byteLength }]);
    assert.equal(await chipText(fixture, "resume"), "Sam-Synthetic-Resume.docx");
    assert.equal(await fixture.page.locator("#resume").count(), 0, "Greenhouse's input is gone");
    // The world now stands for the form as it reads with the chip.
    const current = await fixture.world.call("verifyCandidate", { candidateId: sealed.candidateId }) as { status: string; report: unknown };
    assert.equal(current.status, "CURRENT");
    const questions = applicationFormInspectionReportSchema.parse(current.report).forms
      .flatMap((form) => form.sections.flatMap((section) => section.fields.map((field) => field.question)));
    assert.equal(questions.includes("Resume/CV*"), false);
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("after a résumé chip, the cover letter's own upload still fills, and the résumé is never written again", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", coverLetter: true, uploadMs: 300 });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual((await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result, { status: "FILLED" });
    assert.deepEqual((await sealed.writeUntilSettled(COVER_LETTER, LETTER_FILE)).result, { status: "FILLED" });
    assert.deepEqual((await uploads(fixture)).map((upload) => upload.name), [
      "Sam-Synthetic-Resume.docx",
      "Sam-Synthetic-Cover-Letter.docx"
    ]);
    assert.equal(await chipText(fixture, "cover_letter"), "Sam-Synthetic-Cover-Letter.docx");
    // The résumé's target went with its input: a second write to it is refused, and attaches nothing.
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "FAILED", reason: "TARGET_INVALID" });
    assert.equal((await uploads(fixture)).length, 2);
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a widget that replaces its input with a fresh one and shows the file's name is FILLED", async () => {
  const fixture = await openForm({
    resumeWidget: "keeps",
    script: `document.getElementById("resume").addEventListener("change", (event) => {
      const input = event.currentTarget;
      const name = input.files[0].name;
      const fresh = document.createElement("input");
      fresh.id = "resume";
      fresh.className = "visually-hidden";
      fresh.type = "file";
      fresh.setAttribute("accept", input.getAttribute("accept"));
      input.replaceWith(fresh);
      const chip = document.createElement("p");
      chip.className = "chosen-file";
      chip.textContent = name;
      document.querySelector('[aria-labelledby="upload-label-resume"] .file-upload__wrapper').append(chip);
      event.stopImmediatePropagation();
    }, true);`
  });
  try {
    const sealed = await readAndSeal(fixture);
    const { result, pendingAnswers } = await sealed.writeUntilSettled(RESUME, RESUME_FILE);
    assert.deepEqual(result, { status: "FILLED" });
    assert.equal(pendingAnswers, 0, "the name was shown at once");
    // The fresh input is never written: Fill sends each document once.
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "FAILED", reason: "TARGET_INVALID" });
    assert.equal(await fixture.page.evaluate(() => (document.getElementById("resume") as HTMLInputElement).files?.length), 0);
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("no chip with the file's name alone (the upload hangs, is refused, names another file, or shows an error or 'Uploading…' beside it) fails the résumé closed after the wait", async () => {
  // Each with the reason the chip rule records (never page text), and whether the name was shown.
  const cases = [
    ["hangs", "a progress bar that never ends", "BUSY", false],
    ["refused", "a new empty input and an error note", "NAME_NOT_SHOWN", false],
    ["other-name", "a chip naming another file", "NAME_NOT_SHOWN", false],
    // Security review F2: the name beside new text the widget added is not done yet.
    ["error-beside-name", "the name beside an error", "BUSY", true],
    ["uploading-beside-name", "the name beside 'Uploading…'", "NEW_TEXT", true],
    // Security re-check R9: text that was there before the write but hidden is new once shown.
    ["reveals-hidden-error", "the name beside an error note that was hidden before the write", "NEW_TEXT", true]
  ] as const;
  await Promise.all(cases.map(async ([upload, label, chipCheck, chipShown]) => {
    const fixture = await openForm({ resumeWidget: "greenhouse", upload, uploadMs: 300 });
    try {
      const sealed = await readAndSeal(fixture);
      const started = Date.now();
      const { result } = await sealed.writeUntilSettled(RESUME, RESUME_FILE);
      assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED", chipCheck, chipShown }, label);
      assert.ok(Date.now() - started < 8_500, `${label}: settled within the wait`);
      // The candidate is gone: nothing more is written on this page.
      assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" }, label);
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }));
});

test("a chip with the right name, while the page also changed something outside the upload's group, fails closed", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", upload: "touches-outside", uploadMs: 300 });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(
      (await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result,
      { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_PAGE", chipShown: true }
    );
    await fixture.page.waitForSelector('[aria-labelledby="upload-label-resume"] .file-upload__filename');
    assert.equal(await chipText(fixture, "resume"), "Sam-Synthetic-Resume.docx", "the page did show the name");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

// The Figma run's OUTSIDE_CHANGE_FORM (2026-12-05): Cloudflare Turnstile at the end of
// Greenhouse's form renders, completes or expires on its own timing, and Submit's disabled state
// follows it. Neither is a change to any answer, control or the form's shape.
async function formEnd(fixture: Fixture): Promise<Readonly<{ submitEnabled: boolean; turnstileRendered: boolean }>> {
  return fixture.page.evaluate(() => {
    const submit = document.querySelector(".application--submit [data-submit]") as HTMLButtonElement;
    const box = document.querySelector(".application--turnstile");
    return {
      submitEnabled: !submit.disabled && submit.getAttribute("aria-disabled") === "false" && !submit.classList.contains("btn__disabled"),
      // Turnstile's light DOM exactly: the box styled, a bare wrapper, a bare and empty closed-shadow
      // iframe host, the hidden response input holding the token, and no light-DOM iframe.
      turnstileRendered: (() => {
        const wrapper = box?.firstElementChild;
        const host = wrapper?.firstElementChild;
        const response = wrapper?.querySelector('input[type="hidden"][name="cf-turnstile-response"]');
        return box?.hasAttribute("style") === true &&
          wrapper instanceof HTMLDivElement && wrapper.attributes.length === 0 &&
          host instanceof HTMLDivElement && host.attributes.length === 0 && host.childNodes.length === 0 &&
          response instanceof HTMLInputElement && response.value === "synthetic-token" &&
          box?.querySelector("iframe") === null;
      })()
    };
  });
}

test("Turnstile rendering at the end of the form, or Submit flipping as it completes, while the file uploads: the résumé is FILLED and Fill goes on", async () => {
  const cases = [
    ["turnstile-enables-submit", "Submit's disabled, aria-disabled and class flip", { submitEnabled: true, turnstileRendered: false }],
    ["turnstile-renders", "Turnstile's widget renders, its token is set and its box restyled", { submitEnabled: false, turnstileRendered: true }],
    ["turnstile-completes", "both, Submit as the chip shows", { submitEnabled: true, turnstileRendered: true }]
  ] as const;
  await Promise.all(cases.map(async ([upload, label, expected]) => {
    const fixture = await openForm({ resumeWidget: "greenhouse", upload, uploadMs: 300 });
    try {
      const sealed = await readAndSeal(fixture);
      assert.deepEqual(await formEnd(fixture), { submitEnabled: false, turnstileRendered: false }, `${label}: before`);
      assert.deepEqual((await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result, { status: "FILLED" }, label);
      assert.equal(await chipText(fixture, "resume"), "Sam-Synthetic-Resume.docx", label);
      assert.deepEqual(await formEnd(fixture), expected, `${label}: the page did change`);
      assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FILLED" }, `${label}: the next answer is still written`);
      assert.equal(await value(fixture, "question_1002"), WHY_ANSWER.value, label);
      assert.deepEqual((await uploads(fixture)).map((upload) => upload.name), ["Sam-Synthetic-Resume.docx"], label);
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }));
});

test("any other change at the end of the form while the file uploads still fails the résumé closed, with where", async () => {
  const cases = [
    ["turnstile-shows-text", "shown text in Turnstile's box", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-adds-input", "a text input in Turnstile's box", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-adds-select", "a <select> in Turnstile's box", "OUTSIDE_CHANGE_FORM"],
    ["submit-formaction", "Submit's formaction", "OUTSIDE_CHANGE_FORM"],
    ["submit-hidden", "Submit hidden", "OUTSIDE_CHANGE_FORM"],
    ["submit-style", "Submit's style", "OUTSIDE_CHANGE_FORM"],
    ["submit-text", "Submit's text", "OUTSIDE_CHANGE_FORM"],
    ["plain-button-disables", "a type=button button disabled", "OUTSIDE_CHANGE_FORM"],
    ["field-shell-attribute", "a text-free box around a field's input", "OUTSIDE_CHANGE_FORM"],
    ["silent-box-holds-upload", "a text-free box around the upload's own group", "OUTSIDE_CHANGE_FORM"],
    // Not Submit-state: whichever outside code it gets.
    ["other-form-submit-disables", "a submit button of another form disabled", /^OUTSIDE_CHANGE_/u],
    ["loose-submit-disables", "a submit button outside every form disabled", /^OUTSIDE_CHANGE_/u]
  ] as const;
  await Promise.all(cases.map(async ([upload, label, chipCheck]) => {
    const fixture = await openForm({ resumeWidget: "greenhouse", upload, uploadMs: 300 });
    try {
      const sealed = await readAndSeal(fixture);
      const { result } = await sealed.writeUntilSettled(RESUME, RESUME_FILE) as { result: WriteResult & { chipCheck?: string; chipShown?: boolean } };
      if (typeof chipCheck === "string") {
        assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED", chipCheck, chipShown: true }, label);
      } else {
        assert.equal(result.status, "FAILED", label);
        assert.equal(result.reason, "WRITE_FAILED", label);
        assert.match(result.chipCheck ?? "", chipCheck, label);
      }
      assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" }, label);
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }));
});

// The security review of 8dc2e54 (2026-12-05, N1–N5): each of its repros that the narrowed rules
// close fails the résumé closed again. One repro stays FILLED by design and has no case here: a
// <div> or <span> showing text from a closed shadow root in Turnstile's box. The world can't see
// into a closed shadow root, or even tell that an element hosts one, and Turnstile's own iframe
// host is such an element (an accepted limit, see silentBox).
test("the security review's repros at the end of the form still fail the résumé closed", async () => {
  const cases = [
    ["turnstile-custom-element-text", "N1: text in a custom (hyphenated) element", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-image-alt", "N1: an image's alt text", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-after-text", "N1: ::after text a page rule shows for an attribute", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-revealed-text", "N1: text added hidden and shown later by a CSS animation", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-slot", "N1: a <slot> added in an open shadow tree shows its host's text", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-busy-spinner", "N3: a busy spinner (role=progressbar, aria-busy)", "OUTSIDE_CHANGE_FORM"],
    ["field-part-button-class", "N2: a typeless button in another field's own part changes its class", "OUTSIDE_CHANGE_FORM"],
    ["submit-after-text", "N2: an enabled Submit's class shows ::after text", "OUTSIDE_CHANGE_FORM"],
    ["submit-disables", "N4: an enabled Submit is disabled", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-answer-name", "N5: a hidden input named like an answer", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-text-cleared", "a text change in Turnstile's box that leaves only white space", "OUTSIDE_CHANGE_FORM"],
    ["second-submit-class", "a second, enabled submit button's class", "OUTSIDE_CHANGE_FORM"],
    // A light-DOM iframe is no part of Turnstile's light DOM. The reader also refuses a shown iframe
    // in the form, so the chip may fail as the form lost instead.
    ["turnstile-light-iframe", "N7: a light-DOM iframe in Turnstile's box", /^(OUTSIDE_CHANGE_FORM|CANDIDATE_LOST)$/u]
  ] as const;
  await Promise.all(cases.map(async ([upload, label, chipCheck]) => {
    const fixture = await openForm({ resumeWidget: "greenhouse", upload, uploadMs: 300 });
    try {
      const sealed = await readAndSeal(fixture);
      const { result } = await sealed.writeUntilSettled(RESUME, RESUME_FILE) as { result: WriteResult & { chipCheck?: string; chipShown?: boolean } };
      if (typeof chipCheck === "string") {
        assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED", chipCheck, chipShown: true }, label);
      } else {
        assert.equal(result.status, "FAILED", label);
        assert.equal(result.reason, "WRITE_FAILED", label);
        assert.match(result.chipCheck ?? "", chipCheck, label);
      }
      assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" }, label);
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }));
});

// The security re-review of faf23ea (2026-12-05, M1–M3): a silent box's elements are also judged
// by their own computed style, a hidden input there may share no name with any of the form's
// controls, and every element from the changed one up to its part of the form is a <div> or
// <span>. A silent element styled to draw anything beyond those checks stays an accepted limit.
test("the security re-review's repros at the end of the form still fail the résumé closed", async () => {
  const cases = [
    ["turnstile-list-marker", "M1: a list-item marker string", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-background-image", "M1: a background image of text", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-content-image", "M1: an image of text as the element's own content", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-list-style-image", "M1: a list style image", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-border-image", "M1: a border image", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-before-marker", "M1: an empty ::before made a list item, its marker a string", "OUTSIDE_CHANGE_FORM"],
    ["turnstile-group-name", "M2: a hidden input named like a control in the upload's own group", "OUTSIDE_CHANGE_FORM"],
    ["submit-spinner", "M3: a text-free span inside Submit restyled as a spinner", "OUTSIDE_CHANGE_FORM"]
  ] as const;
  await Promise.all(cases.map(async ([upload, label, chipCheck]) => {
    const fixture = await openForm({ resumeWidget: "greenhouse", upload, uploadMs: 300 });
    try {
      const sealed = await readAndSeal(fixture);
      assert.deepEqual(
        (await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result,
        { status: "FAILED", reason: "WRITE_FAILED", chipCheck, chipShown: true },
        label
      );
      assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "CANDIDATE_INVALID" }, label);
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }));
});

// Security review F1: an earlier answer rewritten by the page while the file uploads (its own input
// event, no change to the reading's text) must not end in a clean FILLED.
test("an earlier answer the page rewrites while the file uploads fails the résumé closed, and nothing more is written", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", upload: "rewrites-answer", coverLetter: true, uploadMs: 400 });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(
      (await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result,
      { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_EVENT", chipShown: true }
    );
    assert.deepEqual(await sealed.write(COVER_LETTER, LETTER_FILE), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    assert.deepEqual((await uploads(fixture)).map((upload) => upload.name), ["Sam-Synthetic-Resume.docx"]);
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

// Security review F3 and F4: a file that went to the page is reported as possibly delivered
// (WRITE_FAILED) to its own caller whatever became of the candidate, and a wait whose candidate is
// gone never blocks a later candidate.
test("the résumé's own caller gets WRITE_FAILED after its candidate is dropped mid-wait; a stray malformed call changes nothing", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", uploadMs: 600 });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "PENDING" });
    // A malformed call for no candidate fails alone; the résumé's wait goes on and its chip counts.
    assert.deepEqual(await fixture.world.call("writeCandidateField", { candidateId: 9_999, request: {} }), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    assert.deepEqual((await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result, { status: "FILLED" });
  } finally {
    await close(fixture);
  }

  const dropped = await openForm({ resumeWidget: "greenhouse", upload: "hangs", uploadMs: 300 });
  try {
    const sealed = await readAndSeal(dropped);
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "PENDING" });
    // Mid-write, the candidate's reading is in flux: it is not current, and is dropped.
    assert.deepEqual(await dropped.world.call("verifyCandidate", { candidateId: sealed.candidateId }), { status: "INVALID" });
    assert.equal(await dropped.world.call("disposeCandidate", { candidateId: sealed.candidateId }), "MISSING");
    assert.deepEqual(
      await sealed.write(RESUME, RESUME_FILE),
      { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "CANDIDATE_LOST", chipShown: false }
    );
    // A new reading of the page is not held up by the old wait.
    const again = await readAndSeal(dropped);
    assert.deepEqual(await again.write(WHY, WHY_ANSWER), { status: "FILLED" });
    assert.equal((await uploads(dropped)).length, 1, "the file was sent once");
  } finally {
    await close(dropped);
  }

  const stale = await openForm({ resumeWidget: "greenhouse", upload: "hangs", uploadMs: 300 });
  try {
    const sealed = await readAndSeal(stale);
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "PENDING" });
    assert.equal(await stale.world.call("disposeCandidate", { candidateId: sealed.candidateId }), "DISPOSED");
    const again = await readAndSeal(stale);
    assert.deepEqual(await again.write(WHY, WHY_ANSWER), { status: "FILLED" }, "a disposed candidate's wait is gone");
  } finally {
    await close(stale);
  }
});

// The answer is final the moment the change is seen; Fill only waits (inside the same deadline) to
// see whether the widget shows the file's name, which decides how the failure is worded.
test("a widget that also changes another question when it swaps its input fails closed, whatever the chip then shows", async () => {
  const fixture = await openForm({
    resumeWidget: "greenhouse",
    script: `document.getElementById("resume").addEventListener("change", () => {
      const note = document.createElement("p"); note.id = "question_1001-help"; note.textContent = "Add your LinkedIn too.";
      document.getElementById("question_1001").closest(".input-wrapper").append(note);
    });`
  });
  try {
    const sealed = await readAndSeal(fixture);
    const { result } = await sealed.writeUntilSettled(RESUME, RESUME_FILE);
    assert.deepEqual(result, { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_FORM", chipShown: true });
    assert.equal(await chipText(fixture, "resume"), "Sam-Synthetic-Resume.docx");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a group that showed the file's name before the write, or holds another field, gets no chip rule", async () => {
  for (const [label, question, script] of [
    [
      "name shown before",
      RESUME,
      `const early = document.createElement("p"); early.textContent = "Sam-Synthetic-Resume.docx";
       document.querySelector('[aria-labelledby="upload-label-resume"] .file-upload__wrapper').append(early);`
    ],
    [
      // The group then names neither field (#130), so the input reads by its own label.
      "another field in the group",
      /^Attach$/u,
      `const other = document.createElement("input"); other.type = "text"; other.id = "resume_note";
       other.setAttribute("aria-label", "Résumé note");
       document.querySelector('[aria-labelledby="upload-label-resume"]').append(other);`
    ]
  ] as const) {
    const fixture = await openForm({ resumeWidget: "greenhouse", uploadMs: 100, script });
    try {
      const sealed = await readAndSeal(fixture);
      assert.deepEqual(
        (await sealed.writeUntilSettled(question, RESUME_FILE)).result,
        { status: "FAILED", reason: "WRITE_FAILED" },
        label
      );
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("the applicant's own key while Fill waits for the chip fails the résumé closed", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", uploadMs: 2_000 });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "PENDING" });
    await fixture.page.keyboard.press("Shift");
    assert.deepEqual(
      (await sealed.writeUntilSettled(RESUME, RESUME_FILE)).result,
      { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "APPLICANT", chipShown: true }
    );
  } finally {
    await close(fixture);
  }
});

test("another field's write while the résumé waits for its chip fails closed and writes nothing", async () => {
  const fixture = await openForm({ resumeWidget: "greenhouse", uploadMs: 2_000 });
  try {
    const sealed = await readAndSeal(fixture);
    assert.deepEqual(await sealed.write(RESUME, RESUME_FILE), { status: "PENDING" });
    assert.deepEqual(await sealed.write(WHY, WHY_ANSWER), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.equal(await value(fixture, "question_1002"), "");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});
