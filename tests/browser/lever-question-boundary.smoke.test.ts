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

test("a control whose own name differs from the words beside it is left to the applicant", async () => {
  const named = (name: string) => [
    `<label for="m">${name}</label><input id="m" type="text" name="a">`,
    `<input type="text" name="a" aria-label="${name}">`,
    `<span id="n">${name}</span><input type="text" name="a" aria-labelledby="n">`,
    `<label>${name} <input type="text" name="a"></label>`
  ];
  // Either name can be the one that says whose it is.
  for (const [label, name] of [["Phone", "Manager's phone"], ["Your reference's email", "Email address"]]) {
    for (const field of named(name)) {
      const { error, fields } = await read(question(label, field));
      assert.equal(error, null, field);
      assert.deepEqual(fields.map((one) => [one.question, one.type, one.can]), [[null, "UNSUPPORTED", "UNSUPPORTED"]], `${label} | ${field}`);
    }
  }
  const same = await read(question("Phone", `<label for="m">Phone</label><input id="m" type="text" name="a">`));
  assert.deepEqual(same.fields.map((field) => [field.question, field.can]), [["Phone", "PROPOSABLE"]]);
});

test("a card whose title is too long leaves every question in it to the applicant, however it is laid out", async () => {
  const title = `Professional reference. ${"A long synthetic title. ".repeat(15)}`;
  for (const inner of [
    question("Their email", '<input type="text" name="a" aria-label="Email address">'),
    '<li><label for="e">Email address</label><input id="e" type="text" name="a"></li>',
    '<li><fieldset><legend>Contact</legend><label for="e">Email address</label><input id="e" type="text" name="a"></fieldset></li>',
    `<li><fieldset><legend>Are you over 18?</legend>${choice("a", "Yes")}${choice("a", "No")}</fieldset></li>`,
    `<li><fieldset><legend>Which apply?</legend>${["One", "Two"].map((one) => `<label><input type="checkbox" name="a" value="${one}">${one}</label>`).join("")}</fieldset></li>`
  ]) {
    const { error, fields } = await read(card(title, inner) + question("Email", '<input type="text" name="email">'));
    assert.equal(error, null, inner);
    const inCard = fields.filter((field) => field.question !== "Email");
    assert.ok(inCard.every((field) => field.type === "UNSUPPORTED" && field.question === null), JSON.stringify(inCard));
    assert.deepEqual(fields.filter((field) => field.question === "Email").map((field) => field.can), ["PROPOSABLE"], inner);
  }
});

test("what a card says above its questions counts for each of them", async () => {
  const intro = (words: string, inner: string) =>
    `<div class="section page-centered application-form" data-qa="additional-cards"><h4 data-qa="card-name">A few questions</h4><p>${words}</p><ul>${inner}</ul></div>`;
  const asked = question("Email address", '<input type="text" name="a">') + question("LinkedIn URL", '<input type="text" name="b">');
  const { fields } = await read(intro("Please tell us how to reach your professional reference.", asked));
  assert.equal(fields.length, 2);
  for (const field of fields) {
    assert.equal(field.help, "Please tell us how to reach your professional reference.");
    assert.notEqual(field.can, "PROPOSABLE", field.question ?? "");
  }
  const plain = await read(intro("Thanks for your interest.", asked));
  assert.deepEqual(plain.fields.map((field) => field.can), ["PROPOSABLE", "PROPOSABLE"]);
  const long = await read(intro("A long synthetic introduction. ".repeat(50), question("Email address", '<input type="text" name="a">')));
  assert.equal(long.error, null);
  assert.deepEqual(long.fields.map((field) => field.type), ["UNSUPPORTED"]);
});

test("words an employer puts elsewhere in a card still reach its questions, and nothing typed does", async () => {
  const card = (inner: string) => `<div data-qa="additional-cards"><h4 data-qa="card-name">A few questions</h4>${inner}</div>`;
  const asked = `<ul>${question("Email address", '<input type="text" name="a">')}</ul>`;
  const words = "Details of your professional reference";
  for (const inner of [
    `<ul><li class="application-question"><div class="application-label">${words}</div></li></ul>${asked}`,
    `<label>${words}</label>${asked}`,
    `<fieldset><p>${words}</p></fieldset>${asked}`
  ]) {
    const { fields } = await read(card(inner));
    assert.deepEqual(fields.map((field) => [field.help, field.can === "PROPOSABLE"]), [[words, false]], inner);
  }
  for (const typed of [
    '<div contenteditable="true" style="min-height:20px">My private words</div>',
    '<div role="combobox" tabindex="0">My private words</div>',
    '<div role="textbox" tabindex="0">My private words</div>',
    '<label>Notes <textarea name="n">My private words</textarea></label>'
  ]) {
    assert.doesNotMatch(JSON.stringify(await read(card(typed + asked))), /private/u, typed);
  }
});

test("a legend around a whole card and the card's own title both head its questions", async () => {
  for (const [legend, title] of [["Professional reference", "Contact details"], ["Contact details", "Professional reference"]]) {
    const { fields } = await read(`<fieldset><legend>${legend}</legend>${card(title, question("Email address", '<input type="text" name="a">'))}</fieldset>`);
    assert.equal(fields.length, 1);
    assert.equal(fields[0].heading, `${legend} ${title}`);
    assert.notEqual(fields[0].can, "PROPOSABLE");
  }
});

test("one label over several fields, or several labels in one box, is the applicant's to sort out", async () => {
  const several = question("Your reference's contact details",
    '<input type="text" name="a" aria-label="Email address"><input type="text" name="b" aria-label="Phone">');
  const labels = `<li class="application-question"><div class="application-label">Your reference</div><div class="application-label">Email address</div><input type="text" name="a" aria-label="Email address"></li>`;
  for (const inner of [several, labels]) {
    const { error, fields } = await read(inner + question("Full name", '<input type="text" name="name">'));
    assert.equal(error, null);
    assert.ok(fields.every((field) => field.question === "Full name" || field.type === "UNSUPPORTED"), JSON.stringify(fields));
    assert.deepEqual(fields.filter((field) => field.question === "Full name").map((field) => field.can), ["PROPOSABLE"]);
  }
});

const choices = (type: string) => `<ul>${["United States", "Canada"].map((label) =>
  `<li><label><input type="${type}" name="a" value="${label}"><span>${label}</span></label></li>`).join("")}</ul>`;
const about = "of your professional reference";

test("what a card says reaches its choice questions too", async () => {
  for (const type of ["radio", "checkbox"]) {
    const cardWords = `<div data-qa="additional-cards"><h4 data-qa="card-name">A few questions</h4><p>${about}</p><ul>${question("Country", choices(type))}</ul></div>`;
    const besideIt = card("A few questions", question("Country", `<p>${about}</p>${choices(type)}`));
    for (const inner of [cardWords, besideIt]) {
      const { error, fields } = await read(inner);
      assert.equal(error, null);
      assert.deepEqual(fields.map((field) => [field.question, field.help]), [["Country", about]], inner);
      assert.notEqual(fields[0].can, "PROPOSABLE");
    }
  }
  const { fields } = await read(card("A few questions", question("Country", choices("radio"))));
  assert.deepEqual(fields.map((field) => [field.question, field.help]), [["Country", null]], "a choice's own words are not a note");
});

test("nothing typed, picked or attached in a card is read as the card's words", async () => {
  const fill = 'style="min-height:20px"';
  for (const answer of [
    `<div contenteditable="true" aria-label="Notes" ${fill}>My private words</div>`,
    `<div contenteditable="true" role="textbox" aria-label="Notes" ${fill}><p>My private words</p></div>`,
    `<div role="combobox" aria-label="Which" tabindex="0">My private words</div>`,
    `<label><span>My private words.pdf</span><input type="file" name="f" style="opacity:0"></label>`,
    `<span>My private words.pdf</span><input type="file" name="f" style="display:none">`,
    `<select name="s" style="display:none"><option>One</option></select><span>My private words</span>`
  ]) {
    for (const inner of [
      question("Country", choices("radio") + answer),
      question("Country", choices("checkbox") + answer),
      question("Country", `<input type="text" name="a">${answer}`),
      `<li>${answer}</li>${question("Country", choices("radio"))}`
    ]) {
      const { error, fields } = await read(card("A few questions", inner) + question("Full name", '<input type="text" name="name">'));
      assert.equal(error, null, inner);
      assert.doesNotMatch(JSON.stringify(fields), /private/u, inner);
      assert.deepEqual(fields.filter((field) => field.can === "PROPOSABLE").map((field) => field.question), ["Full name"], inner);
    }
  }
});

test("a box in a card whose question can't be settled is the applicant's", async () => {
  const email = '<input type="text" name="a" aria-label="Email address">';
  const box = (inner: string) => `<li class="application-question">${inner}</li>`;
  const label = (words: string, style = "") => `<div class="application-label" style="${style}">${words}</div>`;
  for (const inner of [
    box(`<p>${about}</p>${email}`),
    box(`${label("Reference", "display:none")}<p>${about}</p>${email}`),
    box(`${label("Your professional reference")}<div class="application-question">${label("Email address")}<input type="text" name="a"></div>`),
    box(`${label("Your professional reference")}<div role="radiogroup" aria-label="Country">${choices("radio")}</div>`)
  ]) {
    const { error, fields } = await read(card("A few questions", inner));
    assert.equal(error, null, inner);
    assert.ok(fields.length > 0);
    assert.ok(fields.every((field) => field.can !== "PROPOSABLE"), `${inner} ${JSON.stringify(fields)}`);
  }
});

test("a custom dropdown in a card is the applicant's, whatever the card says", async () => {
  const combobox = '<input type="text" name="a" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="l" aria-label="Current location"><ul id="l" role="listbox" hidden></ul>';
  const { error, fields } = await read(card("A few questions", question("Current location", `<p>${about}</p>${combobox}`)));
  assert.equal(error, null);
  assert.deepEqual(fields.map((field) => field.can), ["UNSUPPORTED"]);
});

test("a card of forty Yes/No questions is read within the budget", async () => {
  const { error, fields } = await read(card("A few questions", Array.from({ length: 40 }, (_, index) =>
    question(`Question ${index}`, `<ul>${choice(`c${index}`, "Yes")}${choice(`c${index}`, "No")}</ul>`)).join("")));
  assert.equal(error, null);
  assert.equal(fields.length, 40);
});

test("a question with a choice for every country is read within the budget", async () => {
  for (const type of ["radio", "checkbox"]) {
    const places = Array.from({ length: 195 }, (_, index) =>
      `<li><label><input type="${type}" name="a" value="${index}"><span>Place ${index}</span></label></li>`).join("");
    const { error, fields } = await read(card("A few questions", question("Where?", `<p>Pick one</p><ul>${places}</ul>`)));
    assert.equal(error, null);
    assert.deepEqual(fields.map((field) => [field.question, field.help]), [["Where?", "Pick one"]]);
  }
});

test("text that fills thousands of lines is paid for, so a page can't hold the reader up", async () => {
  const nested = `${"<span>".repeat(150)}${"word ".repeat(40_000)}${"</span>".repeat(150)}`;
  const started = Date.now();
  const { error } = await read(`<div style="opacity:0">${nested}</div>${question("Email address", '<input type="text" name="a">')}`);
  assert.equal(error, "FORM_INSPECTION_OVERSIZE");
  assert.ok(Date.now() - started < 2_000);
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
