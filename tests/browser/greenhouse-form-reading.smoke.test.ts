import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, type Browser } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import {
  applicationFormInspectionReportSchema,
  buildNormalizedApplicationFormInspection
} from "@/lib/application-runs/form-inspection";

import { GREENHOUSE_FORM_URL, greenhouseApplicationHtml, type GreenhouseFormOptions } from "./greenhouse-fixtures";
import { installDirectProtectedWorld } from "./protected-world-direct";

// Fixes 2 and 3 (2026-12-03, the owner's Figma run): how the sealed world reads a synthetic
// Greenhouse-shaped form, and how the server classifies what it read. Local page only.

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

async function read(options: GreenhouseFormOptions = {}, html?: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("**/*", async (route, request) => {
    if (request.isNavigationRequest() && request.url() === GREENHOUSE_FORM_URL) {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html ?? greenhouseApplicationHtml(options) });
      return;
    }
    await route.abort("blockedbyclient");
  });
  await page.goto(GREENHOUSE_FORM_URL, { waitUntil: "domcontentloaded" });
  const world = await installDirectProtectedWorld(page);
  try {
    const extracted = await world.call("extract") as { kind: string; report: unknown };
    assert.equal(extracted.kind, "OK", JSON.stringify(extracted));
    const report = applicationFormInspectionReportSchema.parse(extracted.report);
    const raw = report.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
    const normalized = buildNormalizedApplicationFormInspection({
      authoritativeApplyHost: new URL(GREENHOUSE_FORM_URL).hostname,
      report
    }).snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
    return { raw, normalized };
  } finally {
    await world.detach();
    await context.close();
  }
}

test("the résumé field is read by its group's label (Resume/CV), not its button's (Attach), and proposes the résumé", async () => {
  const { raw, normalized } = await read();
  const uploads = raw.filter((field) => field.fieldType === "FILE_UPLOAD");
  assert.deepEqual(uploads.map((field) => field.question), ["Resume/CV*"]);
  assert.ok(!raw.some((field) => field.question === "Attach"), "no field is called Attach");
  const resume = normalized.find((field) => field.fieldType === "FILE_UPLOAD");
  assert.ok(resume);
  assert.equal(resume.semanticFieldKey, "document.resume");
  assert.equal(resume.classification, "DOCUMENT");
  assert.equal(resume.permittedDisposition, "PROPOSABLE");
  assert.deepEqual(resume.constraints.acceptedFileTypes, ["DOC", "DOCX", "PDF", "RTF", "TXT"]);
});

test("the cover letter's group is read the same way", async () => {
  const { raw, normalized } = await read({ coverLetter: true });
  assert.deepEqual(raw.filter((field) => field.fieldType === "FILE_UPLOAD").map((field) => field.question), ["Resume/CV*", "Cover Letter*"]);
  const cover = normalized.filter((field) => field.fieldType === "FILE_UPLOAD")[1];
  assert.equal(cover.semanticFieldKey, "document.cover_letter");
  assert.equal(cover.permittedDisposition, "PROPOSABLE");
});

test("a file input's own label still wins when it names the upload, or its group holds another field", async () => {
  const html = `<!doctype html><html><body><form id="f" action="/submit">
    <fieldset><legend>Documents</legend>
      <label for="r">Resume</label><input id="r" type="file" accept=".docx">
      <label for="c">Cover letter</label><input id="c" type="file" accept=".docx">
    </fieldset>
    <div role="group" aria-labelledby="g-label"><div id="g-label">Writing sample</div>
      <label for="w">Portfolio PDF</label><input id="w" type="file" accept=".pdf">
      <label for="w-note">Note</label><input id="w-note" type="text">
    </div>
    <fieldset><legend>Resume/CV</legend>
      <label for="p">Portfolio or writing sample (PDF, DOCX)</label><input id="p" type="file" accept=".pdf,.docx">
    </fieldset>
    <div role="group" aria-label="Resume">
      <label for="t">Unofficial transcript</label><input id="t" type="file" accept=".pdf,.docx">
    </div>
    <div role="group" aria-label="Resume">
      <input id="hidden-resume" type="file" style="display:none">
      <button type="button">Upload</button><label for="u">Upload</label><input id="u" type="file" accept=".docx">
    </div>
    <div role="group" aria-labelledby="cl-label"><div id="cl-label">Cover Letter</div>
      <button type="button">Choose file</button><label for="cl">Choose file</label><input id="cl" type="file" accept=".docx">
    </div>
    <button type="submit">Submit</button>
  </form></body></html>`;
  const { raw } = await read({}, html);
  assert.deepEqual(
    raw.filter((field) => field.fieldType === "FILE_UPLOAD").map((field) => field.question),
    // In report order: fields outside any fieldset, then each fieldset's section.
    [
      "Resume",
      "Cover letter",
      "Portfolio PDF",
      "Unofficial transcript",
      // Its group also holds a hidden file input: another field, so the input keeps "Upload".
      "Upload",
      // Only button text of its own: named by its group.
      "Cover Letter",
      "Portfolio or writing sample (PDF, DOCX)"
    ]
  );
});

test("the phone, written answer and work-location questions are read with their own labels and help", async () => {
  const { raw, normalized } = await read();
  const phone = normalized.find((field) => field.fieldType === "TEL");
  assert.ok(phone);
  assert.equal(phone.semanticFieldKey, "contact.phone");
  const workFrom = raw.find((field) => field.question?.startsWith("From where do you intend to work?"));
  assert.ok(workFrom);
  assert.equal(workFrom.fieldType, "TEXT");
  assert.equal(workFrom.helpText, "Please list city and state. (ie: San Francisco, CA)");
  const workFromNormalized = normalized.find((field) => field.question?.startsWith("From where do you intend to work?"));
  assert.ok(workFromNormalized);
  assert.equal(workFromNormalized.classification, "CONTACT");
  assert.equal(workFromNormalized.semanticFieldKey, "contact.location");
  assert.equal(workFromNormalized.permittedDisposition, "PROPOSABLE");
  // The react-select dropdowns are read as react-selects. The Country, the location and the work
  // authorization keep the marker; "worked here before" and the EEO question are the unsupported
  // comboboxes they always were.
  for (const [question, semanticFieldKey] of [
    ["Country*", "contact.address.country"],
    ["Location (City)*", "contact.location"],
    ["Are you authorized to work in the country for which you applied? *", "eligibility.work_authorization"]
  ] as const) {
    const field = raw.find((candidate) => candidate.question === question);
    assert.ok(field, question);
    assert.equal(field.fieldType, "TEXT", question);
    assert.equal(field.constraints.customSelect, "SEARCHABLE", question);
    const kept = normalized.find((candidate) => candidate.question === question);
    assert.ok(kept, question);
    assert.equal(kept.semanticFieldKey, semanticFieldKey, question);
    assert.equal(kept.constraints.customSelect, "SEARCHABLE", question);
  }
  for (const question of ["Have you ever worked for Acme Synthetic before? *", "Gender"]) {
    const field = normalized.find((candidate) => candidate.question === question);
    assert.ok(field, question);
    assert.equal(field.fieldType, "UNSUPPORTED", question);
    assert.equal(field.unsupportedReason, "CUSTOM_COMBOBOX", question);
  }
});
