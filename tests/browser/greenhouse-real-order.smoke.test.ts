import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";

import { chromium, type Browser, type BrowserContext, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import {
  PROTECTED_ATTACHMENT_MAX_MS,
  PROTECTED_ATTACHMENT_SETTLE_QUIET_MS
} from "@/lib/application-browser/protected-browser-world";
import { applicationFormInspectionReportSchema } from "@/lib/application-runs/form-inspection";

import { installDirectProtectedWorld, type DirectProtectedWorld } from "./protected-world-direct";
import {
  GREENHOUSE_REACT_FORM_URL,
  greenhouseReactFormHtml,
  type GreenhouseAppConfig,
  type GreenhouseReactTraps,
  type OutsideRecord
} from "./greenhouse-react-fixtures";

// The owner's Figma run on production fdd487b (2026-12-04): every answer filled, then the résumé
// (last, under "files last") ended FAILED / WRITE_FAILED although Greenhouse showed its chip with
// the file's name. This replays Fill's real order (text, phone, the kept Country, the location,
// work authorization, then the file) on a synthetic page built as Greenhouse builds its own: one
// React form state, the real react-select, the phone widget, the location search and the upload
// widget, as the job board's public bundle runs them. The sealed world is driven directly, asked
// again while it answers PENDING exactly as the content script asks. Nothing reaches the network,
// and nothing is ever submitted.
//
// What reproduced (each failed on main as WRITE_FAILED, chip shown):
// - (b) a debounced reload of the location's search after the pick (react-select-async-paginate
//   style, 300 ms) re-rendering the location's loading indicator during the upload;
// - (b') the place's details arriving after the pick and renaming the shown place;
// - (d) the phone widget settling late (its maxlength, then the Country it sets);
// - (a) a filled dropdown's own aria-live region speaking during the upload (only when it is
//   focused: react-select's log is empty otherwise);
// - (c) the form validating every answer when the file is set (a real reading change: it must and
//   does still fail).
// Greenhouse's own code as its bundle has it reproduces none of them: the faithful page fills.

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

async function openForm(overrides: Partial<GreenhouseAppConfig> = {}): Promise<Fixture> {
  const html = await greenhouseReactFormHtml(overrides);
  const context = await browser.newContext();
  const page = await context.newPage();
  let navigations = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) navigations += 1; });
  await page.route("**/*", async (route, request) => {
    if (request.isNavigationRequest() && request.url() === GREENHOUSE_REACT_FORM_URL) {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
      return;
    }
    await route.abort("blockedbyclient");
  });
  await page.goto(GREENHOUSE_REACT_FORM_URL, { waitUntil: "load" });
  await page.waitForSelector("#question_1004");
  navigations = 0;
  return { page, context, world: await installDirectProtectedWorld(page), navigations: () => navigations };
}

async function close(fixture: Fixture): Promise<void> {
  await fixture.world.detach();
  await fixture.context.close();
}

const RESUME_BYTES = Buffer.from("PK\u0003\u0004 synthetic approved résumé for Sam Synthetic", "utf8");
const RESUME_NAME = "Sam-Synthetic-Resume.docx";
const RESUME_FILE = {
  kind: "FILE",
  fileName: RESUME_NAME,
  mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  byteLength: RESUME_BYTES.byteLength,
  sha256: createHash("sha256").update(RESUME_BYTES).digest("hex"),
  base64: RESUME_BYTES.toString("base64")
};

const WORK_AUTH = "Are you authorized to work in the country for which you applied? *";
const RESUME = "Resume/CV*";

// Fill's real order on Greenhouse (fill-attempt-domain.ts): text and written answers, the phone,
// the react-select dropdowns (the Country, kept; the location; work authorization), then the file.
const REAL_ORDER: ReadonlyArray<readonly [string, unknown]> = [
  ["First Name*", { kind: "SCALAR", value: "Sam" }],
  ["Last Name*", { kind: "SCALAR", value: "Synthetic" }],
  ["Email*", { kind: "SCALAR", value: "sam.synthetic@example.com" }],
  ["LinkedIn Profile*", { kind: "SCALAR", value: "https://www.linkedin.com/in/sam-synthetic" }],
  ["Why do you want to join Acme Synthetic?*", { kind: "SCALAR", value: "I want to help Acme Synthetic build careful design tools." }],
  ["From where do you intend to work? *", { kind: "SCALAR", value: "Fontana, CA" }],
  ["Phone*", { kind: "SCALAR", value: "+1 9095550100" }],
  ["Country*", { kind: "SCALAR", value: "United States" }],
  ["Location (City)*", { kind: "SCALAR", value: "Fontana, CA" }],
  [WORK_AUTH, { kind: "SCALAR", value: "Yes" }],
  [RESUME, RESUME_FILE]
];

type WriteResult = Readonly<{ status: string; reason?: string; chipCheck?: string; chipShown?: boolean }>;

type Hooks = Readonly<{
  // Before a field's first write.
  before?: Partial<Record<string, () => Promise<void>>>;
  // Once, after the file has reached the page (the upload started), between two calls.
  whileUploading?: () => Promise<void>;
}>;

type Run = Readonly<{
  results: Map<string, WriteResult>;
  // How many PENDING answers the file write gave before it was sent (the page settling).
  settlingAnswers: number;
}>;

async function uploadsStarted(fixture: Fixture): Promise<number> {
  return fixture.page.evaluate(() => (window as unknown as { __greenhouseCounters: { uploads: unknown[] } }).__greenhouseCounters.uploads.length);
}

async function fillInRealOrder(fixture: Fixture, hooks: Hooks = {}): Promise<Run> {
  const sealed = await fixture.world.readAndSeal(new URL(GREENHOUSE_REACT_FORM_URL).hostname);
  const current = await fixture.world.call("verifyCandidate", { candidateId: sealed.candidateId }) as { status: string; report: unknown };
  assert.equal(current.status, "CURRENT");
  const report = applicationFormInspectionReportSchema.parse(current.report);
  const results = new Map<string, WriteResult>();
  let settlingAnswers = 0;
  for (const [question, proposal] of REAL_ORDER) {
    await hooks.before?.[question]?.();
    const matches = sealed.bindings.filter((binding) => {
      const { form, section, field } = binding.sourceOrdinal;
      return report.forms[form]?.sections[section]?.fields[field]?.question === question;
    });
    assert.equal(matches.length, 1, `one bound field for ${question}`);
    const binding = matches[0];
    const request = { normalizedFieldKey: binding.normalizedFieldKey, fieldFingerprint: binding.fieldFingerprint, fieldType: binding.fieldType, proposal };
    const write = () => fixture.world.call("writeCandidateField", { candidateId: sealed.candidateId, request }) as Promise<WriteResult>;
    let result = await write();
    // As the content script: the file waits up to PROTECTED_ATTACHMENT_MAX_MS, anything else 8 s.
    const deadline = Date.now() + (question === RESUME ? PROTECTED_ATTACHMENT_MAX_MS : 8_000);
    let uploading = false;
    while (result.status === "PENDING") {
      if (question === RESUME && !uploading) {
        if (await uploadsStarted(fixture) > 0) {
          uploading = true;
          await hooks.whileUploading?.();
        } else {
          settlingAnswers += 1;
        }
      }
      if (Date.now() >= deadline) {
        result = await write();
        break;
      }
      const fence = await fixture.world.call("snapshot") as Record<string, number>;
      await fixture.world.call("waitForChange", { ...fence, timeoutMs: 200 });
      result = await write();
    }
    results.set(question, result);
    if (result.status === "FAILED" && result.reason !== "FIELD_UNVERIFIED") break;
  }
  return { results, settlingAnswers };
}

async function outside(fixture: Fixture): Promise<OutsideRecord[]> {
  return fixture.page.evaluate(() => (window as unknown as { __outside: OutsideRecord[] }).__outside);
}

async function chipText(fixture: Fixture): Promise<string | null> {
  return fixture.page.evaluate(() => document.querySelector('[aria-labelledby="upload-label-resume"] .file-upload__filename p')?.textContent ?? null);
}

async function assertNothingElse(fixture: Fixture): Promise<void> {
  const traps = await fixture.page.evaluate(() => (window as unknown as { __greenhouseTraps: GreenhouseReactTraps }).__greenhouseTraps);
  assert.equal(traps.submit, 0, "nothing was submitted");
  assert.equal(traps.submitClicks, 0);
  assert.equal(traps.requestSubmit + traps.formSubmit, 0);
  assert.equal(traps.pointer, 0, "no pointer or mouse button event");
  assert.equal(traps.navigations, 0);
  assert.equal(fixture.navigations(), 0, "the page never navigated");
  // Keys only on a dropdown's own input: ArrowDown to open, Escape to close; never Enter.
  for (const key of traps.keys) {
    assert.ok(["ArrowDown", "Escape"].includes(key.key), JSON.stringify(key));
    assert.ok(["candidate-location", "question_1004"].includes(key.target), JSON.stringify(key));
    assert.equal(key.trusted, false);
  }
  // Clicks only on a dropdown's own options.
  for (const click of traps.clicks) assert.match(click, /^react-select-[a-z0-9_-]+-option-\d+$/u);
  const uploads = await fixture.page.evaluate(() => (window as unknown as { __greenhouseCounters: { uploads: Array<{ name: string }> } }).__greenhouseCounters.uploads);
  assert.ok(uploads.length <= 1, "the file was sent at most once");
}

function assertEveryAnswerFilled(results: Map<string, WriteResult>): void {
  for (const [question] of REAL_ORDER) {
    if (question === RESUME) continue;
    assert.deepEqual(results.get(question), { status: question === "Country*" ? "PRESERVED_EXISTING" : "FILLED" }, question);
  }
}

test("faithful Greenhouse page in Fill's real order: every answer, then the résumé's chip, all filled, nothing outside the upload changed", async () => {
  const fixture = await openForm();
  try {
    const { results } = await fillInRealOrder(fixture);
    assertEveryAnswerFilled(results);
    assert.deepEqual(results.get(RESUME), { status: "FILLED" });
    assert.equal(await chipText(fixture), RESUME_NAME);
    assert.deepEqual(await outside(fixture), [], "Greenhouse's own code changed nothing outside the upload's group");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("(b) the location's debounced reload right after its pick lands while the page settles; the résumé's chip is filled", async () => {
  const fixture = await openForm({ locationDebounceMs: 300 });
  try {
    const { results, settlingAnswers } = await fillInRealOrder(fixture);
    assertEveryAnswerFilled(results);
    // On main the reload re-rendered the location's loading indicator during the upload: WRITE_FAILED.
    assert.deepEqual(results.get(RESUME), { status: "FILLED" });
    assert.ok(settlingAnswers >= 1, "the file waited for the page to settle");
    assert.deepEqual(await outside(fixture), [], "the reload was over before the file was sent");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("(b') the place's details renaming the shown place soon after the pick land while the page settles; the résumé is filled", async () => {
  const fixture = await openForm({ locationDetailsMs: 600, locationDetailsName: "Fontana, CA, USA" });
  try {
    const { results } = await fillInRealOrder(fixture);
    assertEveryAnswerFilled(results);
    assert.deepEqual(results.get(RESUME), { status: "FILLED" });
    assert.deepEqual(await outside(fixture), []);
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("(b') still fails closed when another field's shown value changes during the upload: WRITE_FAILED, with where, and the chip shown", async () => {
  const fixture = await openForm({ locationDetailsMs: 2_200, locationDetailsName: "Fontana, CA, USA", uploadMs: 2_500, uploadSteps: 5 });
  try {
    const { results } = await fillInRealOrder(fixture);
    assertEveryAnswerFilled(results);
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_WIDGET", chipShown: true });
    assert.equal(await chipText(fixture), RESUME_NAME);
    assert.ok((await outside(fixture)).some((record) => record.kind === "characterData" && record.where.includes("select__single-value")));
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("(d) a phone widget that settles while the upload runs still fails closed, as a change elsewhere in the form", async () => {
  const fixture = await openForm({ phoneSettleMs: 3_000, uploadMs: 3_000, uploadSteps: 6 });
  try {
    const { results } = await fillInRealOrder(fixture);
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_FORM", chipShown: true });
    assert.equal((await outside(fixture))[0]?.where, "input#phone");
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

// react-select's two live regions (the announcer, id "react-select-<id>-live-region", and its log).
function announce(id: string, text: string): string {
  return `const region = document.getElementById("react-select-${id}-live-region");
    region.textContent = ${JSON.stringify(text)};
    region.nextElementSibling.replaceChildren(Object.assign(document.createElement("span"), { textContent: ${JSON.stringify(text)} }));`;
}

test("(a) a filled dropdown's own live regions speaking during the upload don't count; the résumé is filled", async () => {
  const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
  try {
    const { results } = await fillInRealOrder(fixture, {
      whileUploading: async () => {
        await fixture.page.evaluate((code) => { new Function(code)(); }, announce("question_1004", "option Yes, selected."));
      }
    });
    assertEveryAnswerFilled(results);
    const records = await outside(fixture);
    assert.deepEqual(results.get(RESUME), { status: "FILLED" }, JSON.stringify(records));
    assert.ok(records.length > 0, "the live regions did change during the upload");
    assert.ok(records.every((record) => record.where.includes("question_1004-live-region") || record.where.includes("a11yText")), JSON.stringify(records));
  } finally {
    await close(fixture);
  }
});

test("(a) live-region text still counts in a dropdown Fill didn't fill, or when what it adds holds a control", async () => {
  for (const [label, script] of [
    ["a dropdown Fill didn't fill", announce("question_1005", "option No, selected.")],
    ["a control added inside a filled dropdown's live region", `document.getElementById("react-select-question_1004-live-region").append(document.createElement("input"))`]
  ] as const) {
    const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
    try {
      const { results } = await fillInRealOrder(fixture, {
        whileUploading: async () => {
          await fixture.page.evaluate((code) => { new Function(code)(); }, script);
        }
      });
      const resume = results.get(RESUME);
      assert.equal(resume?.status, "FAILED", label);
      assert.equal(resume?.reason, "WRITE_FAILED", label);
    } finally {
      await close(fixture);
    }
  }
});

// The cursor in a filled dropdown right before the file (the page, or the applicant earlier):
// react-select speaks on its next render, which the upload's end causes, and also rewires its
// input's aria-describedby to its announcer and back. An attribute on a control is not one of the
// two exceptions, so this still fails closed; the reason says where.
test("(a) a filled dropdown focused right before the file rewires its own input during the upload: still fails closed", async () => {
  const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
  try {
    const { results } = await fillInRealOrder(fixture, {
      before: {
        [RESUME]: async () => {
          await fixture.page.evaluate(() => (document.getElementById("question_1004") as HTMLInputElement).focus());
        }
      }
    });
    assertEveryAnswerFilled(results);
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_WIDGET", chipShown: true });
    assert.ok((await outside(fixture)).some((record) => record.where === "input#question_1004" && record.detail === "aria-describedby"));
  } finally {
    await close(fixture);
  }
});

test("(a) the same focus in a dropdown Fill didn't fill still fails closed", async () => {
  const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
  try {
    const { results } = await fillInRealOrder(fixture, {
      before: {
        [RESUME]: async () => {
          await fixture.page.evaluate(() => (document.getElementById("question_1005") as HTMLInputElement).focus());
        }
      }
    });
    const resume = results.get(RESUME);
    assert.equal(resume?.status, "FAILED");
    assert.equal(resume?.reason, "WRITE_FAILED");
    assert.equal(resume?.chipCheck, "OUTSIDE_CHANGE_FORM");
  } finally {
    await close(fixture);
  }
});

test("attribute churn on a non-control part of another sealed field's widget doesn't count; on a control, or elsewhere on the page, it does", async () => {
  const cases = [
    ["the location's control box gets a class", `document.querySelector("#candidate-location").closest(".select__control").classList.add("select__control--menu-is-open")`, { status: "FILLED" }],
    ["the location's input gets an attribute", `document.getElementById("candidate-location").setAttribute("data-touched", "1")`, "OUTSIDE_CHANGE_WIDGET"],
    ["the page's body gets a class", `document.body.classList.add("busy")`, "OUTSIDE_CHANGE_PAGE"],
    ["a script is added to <head>", `document.head.append(Object.assign(document.createElement("script"), { type: "application/json", textContent: "{}" }))`, "OUTSIDE_CHANGE_HEAD"],
    ["the location's shown value is re-rendered as an element", `document.querySelector("#candidate-location").closest(".select__control").querySelector(".select__single-value").append(document.createElement("span"))`, "OUTSIDE_CHANGE_WIDGET"]
  ] as const;
  for (const [label, script, expected] of cases) {
    const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
    try {
      const { results } = await fillInRealOrder(fixture, {
        whileUploading: async () => {
          await fixture.page.evaluate((code) => { new Function(code)(); }, script);
        }
      });
      const resume = results.get(RESUME);
      if (typeof expected === "string") {
        assert.deepEqual(resume, { status: "FAILED", reason: "WRITE_FAILED", chipCheck: expected, chipShown: true }, label);
      } else {
        assert.deepEqual(resume, expected, label);
      }
    } finally {
      await close(fixture);
    }
  }
});

// The Figma run's next failure (read from production, 2026-12-05: OUTSIDE_CHANGE_FORM, chip shown):
// Cloudflare Turnstile at the end of Greenhouse's form completes on its own timing, which can fall
// inside the upload. Its widget, and Submit's disabled state that the form's own re-render then
// flips, are no answer, control or shape of the form: the résumé is filled.
async function turnstile(fixture: Fixture, step: "render" | "complete"): Promise<void> {
  await fixture.page.evaluate((name) => { window.__greenhouseTurnstile?.[name](); }, step);
}

async function submitEnabled(fixture: Fixture): Promise<boolean> {
  return fixture.page.evaluate(() => {
    const submit = document.querySelector(".application--submit [data-submit]") as HTMLButtonElement;
    return !submit.disabled && submit.getAttribute("aria-disabled") === "false" && !submit.classList.contains("btn__disabled");
  });
}

test("Turnstile completing while the file uploads (its widget, and Submit enabled by the form's re-render): every answer and the résumé are filled", async () => {
  for (const label of ["rendered before Fill", "rendered during the upload"] as const) {
    const fixture = await openForm({ turnstile: true, uploadMs: 1_200, uploadSteps: 3 });
    try {
      assert.equal(await submitEnabled(fixture), false, `${label}: Submit waits for Turnstile`);
      const { results } = await fillInRealOrder(fixture, {
        before: label === "rendered before Fill" ? { "First Name*": () => turnstile(fixture, "render") } : {},
        whileUploading: async () => {
          await turnstile(fixture, "render");
          await turnstile(fixture, "complete");
        }
      });
      assertEveryAnswerFilled(results);
      const records = await outside(fixture);
      assert.deepEqual(results.get(RESUME), { status: "FILLED" }, `${label}: ${JSON.stringify(records)}`);
      assert.equal(await chipText(fixture), RESUME_NAME, label);
      assert.equal(await submitEnabled(fixture), true, `${label}: Turnstile completed`);
      assert.ok(records.some((record) => record.where.includes("application--submit")), `${label}: Submit changed during the upload`);
      assert.ok(records.some((record) => record.where.includes("application--turnstile")), `${label}: Turnstile changed during the upload`);
      assert.ok(
        records.every((record) => record.where.includes("application--submit") || record.where.includes("application--turnstile")),
        `${label}: nothing else changed: ${JSON.stringify(records)}`
      );
      await assertNothingElse(fixture);
    } finally {
      await close(fixture);
    }
  }
});

test("(c) a form that validates every answer when the file is set still fails closed", async () => {
  const fixture = await openForm({ revalidateOnFile: true });
  try {
    const { results } = await fillInRealOrder(fixture);
    const resume = results.get(RESUME);
    assert.equal(resume?.status, "FAILED");
    assert.equal(resume?.reason, "WRITE_FAILED");
    assert.ok(resume?.chipCheck === "OUTSIDE_CHANGE_FORM" || resume?.chipCheck === "OUTSIDE_CHANGE_WIDGET", JSON.stringify(resume));
  } finally {
    await close(fixture);
  }
});

test("a page that never settles: the file is sent after the settling cap and the chip rule judges", async () => {
  const fixture = await openForm({ uploadMs: 400, uploadSteps: 2 });
  try {
    // A ticker elsewhere on the page changes the DOM every 100 ms, before and during the upload.
    await fixture.page.evaluate(() => {
      const ticker = document.createElement("span");
      ticker.id = "ticker";
      document.body.append(ticker);
      setInterval(() => { ticker.textContent = String(Date.now()); }, 100);
    });
    const started = Date.now();
    const { results, settlingAnswers } = await fillInRealOrder(fixture);
    assert.ok(settlingAnswers >= 1);
    assert.ok(Date.now() - started >= 3_000, "Fill waited up to the cap before sending");
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_PAGE", chipShown: true });
    await assertNothingElse(fixture);
  } finally {
    await close(fixture);
  }
});

test("a page input event while the file waits to be sent stops the write before anything is sent", async () => {
  const fixture = await openForm();
  try {
    const { results } = await fillInRealOrder(fixture, {
      before: {
        [RESUME]: async () => {
          // A late reaction that rewrites an earlier answer with its own input event, right before
          // the file is due: the page hasn't settled, and an earlier answer may have changed.
          await fixture.page.evaluate((quiet) => {
            document.body.setAttribute("data-still-rendering", "1");
            setTimeout(() => {
              const input = document.getElementById("question_1003") as HTMLInputElement;
              input.dispatchEvent(new Event("input", { bubbles: true }));
            }, quiet / 2);
          }, PROTECTED_ATTACHMENT_SETTLE_QUIET_MS);
        }
      }
    });
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "CANDIDATE_INVALID" });
    assert.equal(await uploadsStarted(fixture), 0, "nothing was sent");
  } finally {
    await close(fixture);
  }
});

// The independent security review's repros (R-A to R-D), kept as regression tests.
async function runInPage(fixture: Fixture, code: string): Promise<void> {
  await fixture.page.evaluate((source) => { new Function(source)(); }, code);
}

test("review F2: the applicant's own click while the file waits for the page to settle stops the write before anything is sent", async () => {
  const fixture = await openForm({ uploadMs: 400, uploadSteps: 2 });
  try {
    const { results } = await fillInRealOrder(fixture, {
      before: {
        [RESUME]: async () => {
          await runInPage(fixture, `
            const ticker = document.createElement("span");
            ticker.id = "ticker";
            document.body.append(ticker);
            const handle = setInterval(() => { ticker.textContent = String(Date.now()); }, 100);
            setTimeout(() => { clearInterval(handle); ticker.remove(); }, 1200);
          `);
          setTimeout(() => { void fixture.page.mouse.click(2, 2); }, 300);
        }
      }
    });
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" });
    assert.equal(await uploadsStarted(fixture), 0, "nothing was sent");
  } finally {
    await close(fixture);
  }
});

test("review F3: a control inside a filled dropdown's live region takes the region out of the exception", async () => {
  const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
  try {
    await runInPage(fixture, `
      const log = document.getElementById("react-select-question_1004-live-region").nextElementSibling;
      const area = document.createElement("textarea");
      area.id = "inside-log";
      area.setAttribute("aria-label", "Anything else?");
      area.textContent = "original";
      log.append(area);
    `);
    const { results } = await fillInRealOrder(fixture, {
      whileUploading: async () => {
        await runInPage(fixture, `document.getElementById("inside-log").firstChild.data = "rewritten by the page"`);
      }
    });
    const resume = results.get(RESUME);
    assert.equal(resume?.status, "FAILED");
    assert.equal(resume?.reason, "WRITE_FAILED");
  } finally {
    await close(fixture);
  }
});

test("review F4: an element outside the form a field names with aria-controls is no widget box; <head> stays <head>", async () => {
  const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
  try {
    await runInPage(fixture, `
      const style = document.createElement("style");
      style.id = "late-style";
      style.media = "not all";
      style.textContent = ".helper-text--error{display:none}";
      document.head.append(style);
      document.head.id = "page-head";
      document.getElementById("first_name").setAttribute("aria-controls", "page-head");
    `);
    const { results } = await fillInRealOrder(fixture, {
      whileUploading: async () => {
        await runInPage(fixture, `document.getElementById("late-style").media = "all"`);
      }
    });
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_HEAD", chipShown: true });
  } finally {
    await close(fixture);
  }
});

test("review F5: hiding another dropdown's shown answer with an attribute during the upload fails closed", async () => {
  const fixture = await openForm({ uploadMs: 1_200, uploadSteps: 3 });
  try {
    const { results } = await fillInRealOrder(fixture, {
      whileUploading: async () => {
        await runInPage(fixture, `document.querySelector("#candidate-location").closest(".select__control").querySelector(".select__single-value").setAttribute("hidden", "")`);
      }
    });
    assert.deepEqual(results.get(RESUME), { status: "FAILED", reason: "WRITE_FAILED", chipCheck: "OUTSIDE_CHANGE_WIDGET", chipShown: true });
  } finally {
    await close(fixture);
  }
});
