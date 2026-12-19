import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, type Browser } from "playwright";

import { buildNormalizedApplicationFormInspection } from "@/lib/application-runs/form-inspection";

import { installDirectProtectedWorld } from "./protected-world-direct";

// Security review, 2026-12-18: whose question a Lever box asks. A card's title, a control's own
// name and any words the employer adds beside the field can each make "Email address" somebody
// else's, so each must reach the reading. Every page here is made up.

const URL_READ = "https://jobs.lever.co/synthetic-co/11111111-2222-4333-8444-555555555555/apply";
let browser: Browser;

before(async () => {
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
});

const question = (label: string, field: string) =>
  `<li class="application-question custom-question"><div><div class="application-label full-width"><div class="text">${label}</div></div><div class="application-field full-width">${field}</div></div></li>`;
const card = (title: string, inner: string) =>
  `<div class="section page-centered application-form" data-qa="additional-cards"><h4 data-qa="card-name">${title}</h4><ul>${inner}</ul></div>`;
const choice = (name: string, label: string) =>
  `<li><label><input type="radio" name="${name}" value="${label}"><span>${label}</span></label></li>`;

async function read(inner: string) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const body = `<!doctype html><html><body><form id="application-form" method="POST">${inner}<button type="button">Submit</button></form></body></html>`;
    await page.route("**/*", (route) => route.request().url() === URL_READ
      ? route.fulfill({ contentType: "text/html; charset=utf-8", body })
      : route.abort());
    await page.goto(URL_READ);
    const world = await installDirectProtectedWorld(page);
    const extraction = await world.call("extract") as { kind: string; code?: string; report?: unknown };
    if (extraction.kind !== "OK") return { error: extraction.code ?? extraction.kind, fields: [] };
    const { snapshot } = buildNormalizedApplicationFormInspection({
      authoritativeApplyHost: "jobs.lever.co",
      report: extraction.report as Parameters<typeof buildNormalizedApplicationFormInspection>[0]["report"]
    });
    const fields = snapshot.forms.flatMap((form) => form.sections.flatMap((section) =>
      section.fields.map((field) => ({
        heading: section.heading, question: field.question, type: field.fieldType,
        help: field.helpText, key: field.semanticFieldKey, can: field.permittedDisposition
      }))));
    return { error: null, fields };
  } finally {
    await context.close();
  }
}

test("a Lever card's title is the heading of its questions, so a reference's details are never the applicant's", async () => {
  for (const title of ["Professional reference", "Emergency contact", "Employee referral"]) {
    const { error, fields } = await read(card(title, [
      question("Email address", '<input type="text" name="cards[a][field0]">'),
      question("Phone", '<input type="text" name="cards[a][field1]">'),
      question("Full name", '<input type="text" name="cards[a][field2]">'),
      question("LinkedIn URL", '<input type="text" name="cards[a][field3]">')
    ].join("")));
    assert.equal(error, null);
    assert.equal(fields.length, 4);
    for (const field of fields) {
      assert.equal(field.heading, title);
      assert.notEqual(field.can, "PROPOSABLE", `${field.question} under "${title}" is not the applicant's`);
    }
  }
});

test("an ordinary card title changes nothing, and each card keeps its own", async () => {
  const { fields } = await read(
    card("General Questions", question("LinkedIn URL", '<input type="text" name="cards[a][field0]">')) +
    card("United States", question("Email address", '<input type="text" name="cards[b][field0]">'))
  );
  assert.deepEqual(fields.map((field) => [field.heading, field.key, field.can]), [
    ["General Questions", "professional.linkedin", "PROPOSABLE"],
    ["United States", "contact.email", "PROPOSABLE"]
  ]);
});

test("a card whose title is too long to read leaves its questions to the applicant, and the rest is read", async () => {
  const { error, fields } = await read(
    card(`${"A long synthetic title. ".repeat(20)}Professional reference`, [
      question("Email address", '<input type="text" name="cards[a][field0]">'),
      question("Are they a manager?", `<ul>${choice("cards[a][field1]", "Yes")}${choice("cards[a][field1]", "No")}</ul>`)
    ].join("")) + question("Email", '<input type="text" name="email">')
  );
  assert.equal(error, null);
  // Two questions nobody can tell apart are left out of the normalized form altogether.
  assert.deepEqual(fields.map((field) => [field.question, field.type]), [["Email", "TEXT"]]);
});

test("a control's own different name wins over the words beside it", async () => {
  const cases = [
    `<label for="m">Manager's phone</label><input id="m" type="text" name="a">`,
    `<input type="text" name="a" aria-label="Manager's phone">`,
    `<span id="n">Manager's phone</span><input type="text" name="a" aria-labelledby="n">`,
    `<label>Manager's phone <input type="text" name="a"></label>`
  ];
  for (const field of cases) {
    const { fields } = await read(question("Phone", field));
    assert.equal(fields.length, 1, field);
    assert.match(fields[0].question ?? "", /^Manager's phone/u, field);
    assert.notEqual(fields[0].can, "PROPOSABLE", field);
  }
  const same = await read(question("Phone", `<label for="m">Phone</label><input id="m" type="text" name="a">`));
  assert.deepEqual(same.fields.map((field) => [field.question, field.can]), [["Phone", "PROPOSABLE"]]);
});

test("choices grouped under their own legend are read by that legend", async () => {
  const { fields } = await read(question("Are you legally authorized to work in the United States?",
    `<fieldset><legend>Is your manager a citizen?</legend><ul>${choice("a", "Yes")}${choice("a", "No")}</ul></fieldset>`));
  assert.deepEqual(fields.map((field) => [field.question, field.type]), [["Is your manager a citizen?", "RADIO_GROUP"]]);
});

test("a box that also shows a custom field names neither, and words beside a field are its help", async () => {
  const mixed = await read(question("Phone",
    `<div contenteditable="true" role="textbox" style="min-height:20px">x</div><span>Extension</span><input type="text" name="a">`));
  assert.ok(mixed.fields.every((field) => field.can !== "PROPOSABLE"));
  const noted = await read(card("A few questions", question("Phone",
    `<p>of your emergency contact</p><input type="text" name="a">`)));
  assert.deepEqual(noted.fields.map((field) => [field.question, field.help]), [["Phone", "of your emergency contact"]]);
  assert.notEqual(noted.fields[0].can, "PROPOSABLE");
});

test("a résumé input that is itself hidden or inert is not a field, and an over-long label is left to the applicant", async () => {
  const css = `<style>.visible-resume-upload{position:relative;display:inline-block;padding:8px 41px}.invisible-resume-upload{position:absolute;inset:0;width:100%;height:100%;opacity:0;display:block !important}</style>`;
  for (const state of ["hidden", "inert"]) {
    const { fields } = await read(`${css}${question("Resume/CV",
      `<a href="#" class="visible-resume-upload"><span>ATTACH</span><input ${state} class="invisible-resume-upload" name="resume" type="file"></a>`)}${question("Email", '<input type="text" name="email">')}`);
    assert.deepEqual(fields.map((field) => field.question), ["Email"], state);
  }
  const long = await read(question("A very long synthetic notice. ".repeat(30), '<input type="text" name="a">') +
    question("Email", '<input type="text" name="email">'));
  assert.equal(long.error, null);
  assert.deepEqual(long.fields.map((field) => [field.question, field.type]), [[null, "UNSUPPORTED"], ["Email", "TEXT"]]);
});
