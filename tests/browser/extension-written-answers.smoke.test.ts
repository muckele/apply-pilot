import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before, test } from "node:test";

import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";
import type { WrittenAnswersPayload } from "@/lib/ai/written-answers";

import { EMPLOYER_URLS } from "./extension-fixtures";
import { EXTENSION_ID, RUN_IDS, startExtensionHarness, type Harness } from "./extension-harness";

// QA-3 wired into Fill (D039): one Apply press on a synthetic Ashby-shaped form, and its written
// questions open already filled from the applicant's own facts, each marked for them to check.
// The extension, the Apply ticket's consent, the request builder, the truth checks and the packet
// conversion are all real; only Gemini's reply is scripted. Every name and fact is invented, and
// nothing leaves this computer.

const SHOTS = "output/qa3";

const WHY = "Why do you want to work at Synthetic Co?";
const PROJECT = "Describe a project you're proud of.";
const TYPESCRIPT = "What is your experience with TypeScript?";
const BOOK = "What's your favorite book?";
const PRONOUNS = "What are your pronouns?";
const GENDER = "What is your gender?";
const FELONY = "Have you ever been convicted of a felony?";
// A closed question: a résumé sentence would answer it misleadingly, so it is never drafted.
const CLEARANCE = "Do you currently hold an active security clearance?";

const BUILT = "Built reliable TypeScript services for payment teams.";
const LED = "Led incident response for 3 core services.";
const REDUCED = "Reduced deploy time by 30% across 4 teams.";

function writtenQuestionsForm(): string {
  const area = (id: string, label: string) =>
    `<div><label for="${id}">${label}</label><textarea id="${id}" name="${id}" required></textarea></div>`;
  const text = (id: string, label: string) =>
    `<div><label for="${id}">${label}</label><input id="${id}" name="${id}" type="text"></div>`;
  return `<!doctype html><html><head><title>Synthetic Role @ Synthetic Co</title><script>
    window.__submits = 0;
    document.addEventListener("submit", (event) => { window.__submits += 1; event.preventDefault(); }, true);
    HTMLFormElement.prototype.submit = function () { window.__submits += 1; };
    HTMLFormElement.prototype.requestSubmit = function () { window.__submits += 1; };
  </script></head><body><div id="root">
    <h1>Synthetic Role</h1>
    <form id="form" action="/synthetic-co/submit" method="post">
      <div><label for="_systemfield_name">Name</label><input id="_systemfield_name" name="_systemfield_name" type="text" required></div>
      <div><label for="_systemfield_email">Email</label><input id="_systemfield_email" name="_systemfield_email" type="email" required></div>
      ${area("q-why", WHY)}
      ${area("q-project", PROJECT)}
      ${area("q-typescript", TYPESCRIPT)}
      ${area("q-book", BOOK)}
      ${text("q-pronouns", PRONOUNS)}
      ${text("q-gender", GENDER)}
      ${area("q-felony", FELONY)}
      ${area("q-clearance", CLEARANCE)}
      <button type="submit" id="submit-application">Submit Application</button>
    </form>
  </div></body></html>`;
}

function evidence() {
  return buildApplicationDocumentPayload(
    {
      title: "Synthetic ashby role",
      company: "Synthetic Co",
      location: "Remote",
      description: "We build reliable payment infrastructure.",
      requirements: ["TypeScript services", "Incident response experience"],
      preferredQualifications: [],
      detectedTechStack: ["TypeScript"]
    },
    {
      rawText: [
        "Sam Synthetic",
        "sam.synthetic@example.com | +1 555 0100",
        "",
        "EXPERIENCE",
        "Platform Engineer | Prior Co | 2021 – Present",
        `• ${BUILT}`,
        `• ${LED}`
      ].join("\n"),
      summary: "Platform engineer focused on reliable services.",
      skills: ["TypeScript"],
      achievements: [REDUCED],
      workHistory: [{
        sourceText: `Platform Engineer | Prior Co | 2021 – Present\n• ${BUILT}\n• ${LED}`,
        company: "Prior Co",
        title: "Platform Engineer",
        location: null,
        startDate: "2021",
        endDate: "Present",
        bullets: [BUILT, LED]
      }],
      projects: [],
      education: [],
      certifications: []
    },
    { skillsToEmphasize: ["TypeScript"], skillsNotToExaggerate: [] },
    null
  );
}

// The scripted stand-in for Gemini. It also tries to slip in a claim the résumé doesn't support.
function respond(payload: WrittenAnswersPayload) {
  const fact = (text: string) => {
    const found = payload.applicantFacts.find((entry) => entry.text === text);
    assert.ok(found, `the request lists the applicant fact: ${text}`);
    return found.factId;
  };
  const wire = (question: string) => payload.questions.find((entry) => entry.question === question)?.questionId;
  return {
    answers: [
      { questionId: wire(WHY), status: "DRAFTED", sentences: [{ text: "I built reliable TypeScript services for payment teams.", factId: fact(BUILT) }] },
      {
        questionId: wire(PROJECT),
        status: "DRAFTED",
        sentences: [
          { text: "I reduced deploy time by 30% across 4 teams.", factId: fact(REDUCED) },
          { text: "I led a team of 40 engineers at a famous company.", factId: fact(LED) }
        ]
      },
      {
        questionId: wire(TYPESCRIPT),
        status: "DRAFTED",
        sentences: [
          { text: "I built reliable TypeScript services for payment teams.", factId: fact(BUILT) },
          { text: "I led incident response for 3 core services.", factId: fact(LED) }
        ]
      },
      // Sent only if the screen ever let it through: Gemini would find no fact to answer it.
      { questionId: wire(BOOK), status: "NO_ANSWER", sentences: [] }
    ].filter((entry) => entry.questionId)
  };
}

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness({ writtenAnswers: { evidence: evidence(), respond } });
  harness.employerOverrides.set(EMPLOYER_URLS.ashby, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: writtenQuestionsForm()
  });
  await mkdir(SHOTS, { recursive: true });
});

after(async () => {
  await harness?.close();
});

test("one Apply press fills an Ashby-shaped form's written questions from the applicant's own facts, marked, never the sensitive ones", async () => {
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-ashby");
  const run = harness.runs.get(RUN_IDS.ashby)!;
  await harness.waitFor(async () => run.finalize, "the Ashby Fill");

  // The press's ticket reached the server, which treated it as the consent to draft.
  assert.deepEqual(run.writtenAnswersConsented, [true]);

  // What went to "Gemini": only the three open written questions, the job and the applicant's facts.
  assert.equal(run.geminiPayloads?.length, 1);
  const sent = run.geminiPayloads![0];
  assert.deepEqual(sent.questions.map((entry) => entry.question).sort(), [PROJECT, TYPESCRIPT, WHY].sort());
  const wire = JSON.stringify(sent);
  for (const never of [BOOK, PRONOUNS, GENDER, FELONY, CLEARANCE, "sam.synthetic@example.com", "555 0100", "Sam Synthetic"]) {
    assert.equal(wire.includes(never), false, `never sent: ${never}`);
  }

  // The written questions open filled with the applicant's own facts, and nothing invented.
  assert.equal(await tab.inputValue("#q-why"), "I built reliable TypeScript services for payment teams.");
  assert.equal(await tab.inputValue("#q-project"), "I reduced deploy time by 30% across 4 teams.");
  assert.equal(
    await tab.inputValue("#q-typescript"),
    "I built reliable TypeScript services for payment teams. I led incident response for 3 core services."
  );
  // What the facts can't answer, and what only the applicant answers, stay empty for them.
  for (const selector of ["#q-book", "#q-pronouns", "#q-gender", "#q-felony", "#q-clearance"]) {
    assert.equal(await tab.inputValue(selector), "", selector);
  }
  // The applicant's own saved details are filled as before.
  assert.equal(await tab.inputValue("#_systemfield_name"), "Sam Synthetic");
  assert.equal(await tab.inputValue("#_systemfield_email"), "sam.synthetic@example.com");
  // Apply Pilot never submits.
  assert.equal(await tab.evaluate(() => (window as unknown as { __submits: number }).__submits), 0);

  // The side panel marks each written answer for the applicant to check. The extension saves its
  // FILLED state just after the server records the Fill, so wait for it.
  const entry = await harness.waitFor(async () => Object.entries(await harness.tabStates())
    .find(([, state]) => state.runId === RUN_IDS.ashby && state.phase === "FILLED"), "the extension's FILLED state");
  const panel = await harness.context.newPage();
  await panel.setViewportSize({ width: 400, height: 1300 });
  await panel.goto(`chrome-extension://${EXTENSION_ID}/side-panel.html?tabId=${Number(entry[0].slice("tab:".length))}`);
  await panel.waitForSelector(".row");
  const marked = await panel.$$eval(".row.ai", (nodes) => nodes.map((node) => node.textContent ?? ""));
  assert.equal(marked.length, 3);
  for (const question of [WHY, PROJECT, TYPESCRIPT]) {
    assert.ok(marked.some((text) => text.includes(question) && text.includes("Written by Apply Pilot — check it")), question);
  }
  const left = await panel.$$eval("#left-list .question", (nodes) => nodes.map((node) => node.textContent ?? ""));
  for (const question of [BOOK, PRONOUNS, GENDER, FELONY, CLEARANCE]) {
    assert.ok(left.some((text) => text.startsWith(question)), `left for the user: ${question}`);
  }

  await panel.screenshot({ path: `${SHOTS}/side-panel-written-answers.png`, fullPage: true });
  await tab.setViewportSize({ width: 900, height: 900 });
  await tab.screenshot({ path: `${SHOTS}/form-written-answers-filled.png`, fullPage: true });
});
