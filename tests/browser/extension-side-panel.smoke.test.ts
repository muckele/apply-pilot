import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS, type EmployerSite } from "./extension-fixtures";
import { EXTENSION_ID, RUN_IDS, startExtensionHarness, type Harness } from "./extension-harness";
import { greenhouseApplicationHtml } from "./greenhouse-fixtures";

// Screenshots for the PR land in output/qa4/ (gitignored).
const SHOTS = "output/qa4";

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
  await mkdir(SHOTS, { recursive: true });
});

after(async () => {
  await harness?.close();
});

async function applyAndOpenPanel(site: EmployerSite): Promise<{ tab: Page; panel: Page; tabId: number }> {
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, `apply-${site}`);
  await harness.waitFor(async () => harness.runs.get(RUN_IDS[site])?.finalize ?? null, `${site} fill`);
  // The server hears the finalize a moment before the service worker stores the tab's state.
  const entry = await harness.waitFor(async () => Object.entries(await harness.tabStates())
    .find(([, state]) => state.runId === RUN_IDS[site] && state.phase === "FILLED") ?? null, `${site} filled state`);
  const tabId = Number(entry[0].slice("tab:".length));
  const panel = await harness.context.newPage();
  await panel.setViewportSize({ width: 400, height: 1100 });
  await panel.goto(`chrome-extension://${EXTENSION_ID}/side-panel.html?tabId=${tabId}`);
  await panel.waitForSelector(".row");
  return { tab, panel, tabId };
}

test("the side panel lists every answer and its source, and what is left for you", async () => {
  const { panel } = await applyAndOpenPanel("greenhouse");
  assert.equal(await panel.textContent("#title"), "Synthetic greenhouse role at Synthetic Co");
  assert.match(await panel.textContent("#message") ?? "", /Check the form, then press the employer's Submit/);
  const left = await panel.$$eval("#left-list .question", (nodes) => nodes.map((node) => node.textContent));
  assert.deepEqual([...left].sort(), ["I certify that the information above is true *", "Resume/CV *"]);
  const all = await panel.$$eval("#all-list .row", (nodes) => nodes.map((node) => node.textContent ?? ""));
  assert.ok(all.some((text) => text.includes("First Name") && text.includes("Sam") && text.includes("Filled") && text.includes("Your application details")));
  assert.ok(all.some((text) => text.includes("legally authorized") && text.includes("Yes") && text.includes("Your saved answer")));
  assert.equal(await panel.isVisible("#ask"), true);
  await panel.screenshot({ path: `${SHOTS}/side-panel-greenhouse.png`, fullPage: true });
});

// "Save it once" (owner, 2026-12-04): a field left only because nothing is saved or confirmed says
// where to save it once, as a link to Apply Pilot that opens in a new tab and carries no data.
test("fields left because nothing is saved carry a 'save it once' link in the panel; other fields keep their wording", async () => {
  harness.employerOverrides.set(EMPLOYER_URLS.greenhouse, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: greenhouseApplicationHtml({ resumeWidget: "greenhouse", uploadMs: 100 })
  });
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  Object.assign(run, { state: "READY", finalize: null, attempt: null });
  // Only this press's tab may hold the Greenhouse run's filled state.
  for (const page of harness.context.pages()) if (page.url() === EMPLOYER_URLS.greenhouse) await page.close();
  await harness.waitFor(async () => Object.values(await harness.tabStates())
    .some((state) => state.runId === RUN_IDS.greenhouse && state.phase === "FILLED") ? null : true, "no earlier Greenhouse tab");
  try {
    const { panel, tab } = await applyAndOpenPanel("greenhouse");
    const rows = await panel.$$eval("#left-list .row", (nodes) => nodes.map((node) => {
      const link = node.querySelector(".save-once a");
      return {
        question: node.querySelector(".question")?.textContent ?? "",
        link: link ? [link.textContent, link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")] : null
      };
    }));
    const linkFor = (question: RegExp) => rows.find((row) => question.test(row.question))?.link ?? null;
    const location = [
      "Save your city and country once and Apply Pilot fills them on every form.",
      `${harness.origin}/settings/application-details#location`,
      "_blank",
      "noopener noreferrer"
    ];
    assert.deepEqual(linkFor(/^Country/), location);
    assert.deepEqual(linkFor(/^Are you authorized to work/), [
      "Save whether you can work here once.",
      `${harness.origin}/settings/application-details#work-eligibility`,
      "_blank",
      "noopener noreferrer"
    ]);
    // EEO and "worked here before" keep today's wording: no link.
    assert.equal(linkFor(/^Gender/), null);
    assert.equal(linkFor(/^Have you ever worked for/), null);
    await panel.screenshot({ path: `${SHOTS}/side-panel-save-once.png`, fullPage: true });
    await tab.close();
    await panel.close();
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.greenhouse);
  }
});

test("an answer Apply Pilot wrote is marked for the user to check", async () => {
  const { panel, tab } = await applyAndOpenPanel("ashby");
  const marked = await panel.$$eval(".row.ai", (nodes) => nodes.map((node) => node.textContent ?? ""));
  assert.equal(marked.length, 1);
  assert.match(marked[0], /Why this team\?/);
  assert.match(marked[0], /Written by Apply Pilot — check it/);
  // Marked on the form too, for someone who never opens the panel: its label, never its text.
  const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
  assert.match(note, /Written by Apply Pilot — check these: Why this team\?/);
  assert.equal(note.includes("I like building careful tools"), false);
  await panel.screenshot({ path: `${SHOTS}/side-panel-ashby.png`, fullPage: true });
  await tab.setViewportSize({ width: 900, height: 700 });
  await tab.screenshot({ path: `${SHOTS}/form-ashby-filled.png`, fullPage: true });
});

test("Did it go through? Yes records the user's own attestation; Not yet records nothing", async () => {
  const { panel, tab } = await applyAndOpenPanel("lever");
  await tab.setViewportSize({ width: 900, height: 700 });
  await tab.screenshot({ path: `${SHOTS}/form-lever-filled.png`, fullPage: true });
  await panel.screenshot({ path: `${SHOTS}/side-panel-lever.png`, fullPage: true });

  // "Not yet" puts the question aside, not away: the answer can be given later, in this same panel.
  await panel.click("#not-yet");
  assert.equal(await panel.isVisible("#not-yet"), false);
  assert.equal(await panel.textContent("#ask-title"), "Press Yes once it has gone through");
  assert.equal(harness.runs.get(RUN_IDS.lever)!.completedBy, null);
  await panel.waitForTimeout(1_500);
  assert.equal(await panel.isVisible("#yes"), true, "still there after the panel's next refresh");

  // A server that refuses the answer is explained in plain words, and nothing is recorded.
  harness.flags.answer = (method, path) => (method === "POST" && path.endsWith("/complete-by-user")
    ? new Response(JSON.stringify({ error: "An application run in FILLING cannot transition to COMPLETED_BY_USER.", code: "RUN_INVALID_STATE" }), { status: 409 })
    : null);
  try {
    await panel.click("#yes");
    await panel.waitForFunction(() => document.querySelector("#message")?.textContent === "Apply Pilot couldn't record that. Mark it applied on the job's Apply page.");
    assert.equal(await panel.getAttribute("#message", "class"), "message error");
  } finally {
    harness.flags.answer = null;
  }
  assert.equal(harness.runs.get(RUN_IDS.lever)!.completedBy, null);

  await panel.click("#yes");
  await harness.waitFor(async () => harness.runs.get(RUN_IDS.lever)!.completedBy, "completion");
  assert.equal(harness.runs.get(RUN_IDS.lever)!.completedBy, "USER_PERSONALLY_SUBMITTED_ON_EMPLOYER_SITE");
  await panel.waitForFunction(() => document.querySelector("#message")?.textContent?.includes("Recorded as applied"));
  assert.equal(await panel.isVisible("#ask"), false);
  assert.deepEqual(await tab.evaluate(() => (window as unknown as Record<string, number>).__submitEvents), 0);
  await panel.screenshot({ path: `${SHOTS}/side-panel-recorded.png`, fullPage: true });
});

test("a gate the server still keeps is named, with what to do", async () => {
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  run.finalize = null;
  run.gate = "FILL_POLICY_DENIED";
  try {
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-greenhouse");
    await harness.waitForPhase((phase) => phase === "WAITING", "WAITING");
    const states = await harness.tabStates();
    const tabId = Number(Object.entries(states).find(([, state]) => state.phase === "WAITING")![0].slice(4));
    const panel = await harness.context.newPage();
    await panel.setViewportSize({ width: 400, height: 900 });
    await panel.goto(`chrome-extension://${EXTENSION_ID}/side-panel.html?tabId=${tabId}`);
    await panel.waitForFunction(() => document.querySelector("#message")?.textContent?.includes("can't fill forms on this site"));
    assert.doesNotMatch(await panel.textContent("body") ?? "", /Assisted Fill|Use this answer|Needs your OK/);
    assert.equal(await panel.$$eval("button.approve", (nodes) => nodes.length), 0);
    assert.equal(await panel.isVisible("#ask"), true, "the server takes a yes from READY");
    assert.equal(await panel.isVisible("#mark-applied"), false);
    // The orange "!" alone said nothing: the reason is on the form too.
    assert.match(await harness.waitFor(() => harness.noteText(tab), "the note") ?? "", /can't fill forms on this site/);
    assert.equal(await tab.inputValue("#first_name"), "", "nothing was typed");
    assert.equal(tab.url(), EMPLOYER_URLS.greenhouse);
    await panel.screenshot({ path: `${SHOTS}/side-panel-fill-off.png`, fullPage: true });
  } finally {
    run.gate = null;
  }
});

test("after the move from Apply Pilot to the employer's form, the Apply tab's icon still opens the side panel", async () => {
  const { tabId } = await applyAndOpenPanel("ashby");
  const popups = await harness.worker.evaluate(async (id) => {
    const action = chrome.action as unknown as { getPopup(details: { tabId?: number }): Promise<string> };
    return { applyTab: await action.getPopup({ tabId: id }), everywhereElse: await action.getPopup({}) };
  }, tabId);
  assert.equal(popups.applyTab, "", "an empty popup makes the icon open the side panel");
  assert.match(popups.everywhereElse, /popup\.html$/, "other tabs keep the Save a job popup");
});

test("when the server would refuse \"Yes, it went through\", the panel says where to mark the job applied instead", async () => {
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  for (const page of harness.context.pages()) if (page.url() === EMPLOYER_URLS.greenhouse) await page.close();
  Object.assign(run, { state: "REVIEW_REQUIRED", gate: "FILL_STALE", finalize: null });
  try {
    const applyPage = await harness.openApplyPage();
    await harness.pressApply(applyPage, "apply-greenhouse");
    const entry = await harness.waitFor(async () => Object.entries(await harness.tabStates())
      .find(([, state]) => state.runId === RUN_IDS.greenhouse && state.phase === "WAITING") ?? null, "the gate");
    const panel = await harness.context.newPage();
    await panel.goto(`chrome-extension://${EXTENSION_ID}/side-panel.html?tabId=${entry[0].slice(4)}`);
    await panel.waitForSelector("#mark-applied:not(.hidden)");
    assert.equal(await panel.textContent("#mark-applied"), "If you send this application yourself, mark it applied on the job's Apply page.");
    assert.equal(await panel.isVisible("#ask"), false);
    assert.doesNotMatch(await panel.content(), /Developer details/);
  } finally {
    Object.assign(run, { state: "READY", gate: null });
  }
});
