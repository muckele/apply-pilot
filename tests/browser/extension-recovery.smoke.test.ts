import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS, movedHtml, type EmployerSite } from "./extension-fixtures";
import { EXTENSION_ID, RUN_IDS, startExtensionHarness, type Harness } from "./extension-harness";

// What the extension says when a press doesn't end on the form: the job opened somewhere else, the
// page was reloaded, or Chrome stopped the extension partway.

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
});

after(async () => {
  await harness?.close();
});

async function press(site: EmployerSite): Promise<Page> {
  Object.assign(harness.runs.get(RUN_IDS[site])!, { state: "READY", finalize: null, attempt: null });
  return harness.pressApply(await harness.openApplyPage(), `apply-${site}`);
}

async function stateOf(runId: string, phase: string): Promise<{ tabId: number; error: string | null }> {
  const entry = await harness.waitFor(async () => Object.entries(await harness.tabStates())
    .find(([, state]) => state.runId === runId && state.phase === phase) ?? null, `${runId} ${phase}`);
  return { tabId: Number(entry[0].slice("tab:".length)), error: entry[1].error };
}

async function panelMessage(tabId: number): Promise<string | null> {
  const panel = await harness.context.newPage();
  await panel.goto(`chrome-extension://${EXTENSION_ID}/side-panel.html?tabId=${tabId}`);
  await panel.waitForFunction(() => Boolean(document.querySelector("#message")?.textContent));
  const message = await panel.textContent("#message");
  await panel.close();
  return message;
}

test("a job that opens on the company's own site says so in the panel, and nothing is asked of that site", async () => {
  const moved = "https://careers.synthetic-co.example/jobs/1";
  harness.companyPages.set(moved, "<!doctype html><title>Careers</title><form><label>Name <input id=name></label></form>");
  harness.employerOverrides.set(EMPLOYER_URLS.lever, { headers: { "content-type": "text/html" }, body: movedHtml(moved) });
  try {
    const tab = await press("lever");
    const { tabId, error } = await stateOf(RUN_IDS.lever, "WRONG_PAGE");
    assert.equal(tab.url(), moved);
    assert.equal(error, "COMPANY_SITE");
    assert.equal(
      await panelMessage(tabId),
      "The form opened on the company's own site, which Apply Pilot can't fill yet. Your answers are on the job's Apply page."
    );
    // The icon there opens the panel that says so.
    const popup = await harness.worker.evaluate(async (id) =>
      (chrome.action as unknown as { getPopup(details: { tabId: number }): Promise<string> }).getPopup({ tabId: id }), tabId);
    assert.equal(popup, "");
    assert.equal(await tab.inputValue("#name"), "");
    assert.equal(await tab.evaluate(() => document.querySelector("[data-apply-pilot-note]")), null);
    await tab.close();
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.lever);
  }
});

test("a press the extension couldn't confirm is explained in the panel on the company's own site too", async () => {
  const moved = "https://careers.synthetic-co.example/jobs/2";
  harness.companyPages.set(moved, "<!doctype html><title>Careers</title>");
  harness.employerOverrides.set(EMPLOYER_URLS.lever, { headers: { "content-type": "text/html" }, body: movedHtml(moved) });
  harness.flags.refuseExtensionSignIn = true;
  await harness.worker.evaluate(() => chrome.storage.session.remove(["browserToken", "browserTokenExpiresAt"]));
  try {
    const tab = await press("lever");
    const { tabId } = await stateOf(RUN_IDS.lever, "FAILED");
    await tab.waitForURL(moved);
    await harness.waitFor(async () => await harness.worker.evaluate(async (id) =>
      (chrome.action as unknown as { getPopup(details: { tabId: number }): Promise<string> }).getPopup({ tabId: id }), tabId) === "", "the icon to open the panel");
    assert.equal(await panelMessage(tabId), "Sign in to Apply Pilot in this browser, then press Apply again.");
    await tab.close();
  } finally {
    harness.flags.refuseExtensionSignIn = false;
    harness.employerOverrides.delete(EMPLOYER_URLS.lever);
  }
});

test("the moments on Apply Pilot's own page are never taken for the company's site", async () => {
  // The employer answers slowly: the tab sits on /apply-go, finished, well past the settling time.
  let release!: () => void;
  harness.holdEmployer.set(EMPLOYER_URLS.lever, new Promise<void>((resolve) => { release = resolve; }));
  try {
    const tab = await press("lever");
    await stateOf(RUN_IDS.lever, "ARMED");
    await tab.waitForTimeout(3_000);
    await stateOf(RUN_IDS.lever, "ARMED");
    release();
    await stateOf(RUN_IDS.lever, "FILLED");
    assert.equal(await tab.inputValue("#name"), "Sam Synthetic");
    await tab.close();
  } finally {
    release();
    harness.holdEmployer.delete(EMPLOYER_URLS.lever);
  }
});

test("reloading a filled form says it was reloaded, on the form and in the panel, and never fills it again by itself", async () => {
  const tab = await press("greenhouse");
  const { tabId } = await stateOf(RUN_IDS.greenhouse, "FILLED");
  const acquired = harness.runs.get(RUN_IDS.greenhouse)!.acquiredBy.length;
  // The page's own in-place changes are not a reload.
  await tab.evaluate(() => history.replaceState(null, "", "#section"));
  await tab.waitForTimeout(700);
  await stateOf(RUN_IDS.greenhouse, "FILLED");

  await tab.reload();
  await stateOf(RUN_IDS.greenhouse, "RELOADED");
  const sentence = "This page was reloaded, so the form may be empty again. To fill it again, press Apply again on the job's Apply page.";
  assert.ok((await harness.waitFor(() => harness.noteText(tab), "the note")).includes(sentence));
  assert.equal(await panelMessage(tabId), sentence);
  assert.equal(await tab.inputValue("#first_name"), "");
  assert.equal(harness.runs.get(RUN_IDS.greenhouse)!.acquiredBy.length, acquired);
  await tab.close();
});

test("a Fill whose worker was stopped is reported as interrupted, not left at \"Filling\"", async () => {
  const tab = await press("ashby");
  const { tabId } = await stateOf(RUN_IDS.ashby, "FILLED");
  // Leave the tab as a stopped worker does: still FILLING, long ago.
  await harness.worker.evaluate(async (id) => {
    const key = `tab:${id}`;
    const stored = (await chrome.storage.session.get(key))[key] as Record<string, unknown>;
    await chrome.storage.session.set({ [key]: { ...stored, phase: "FILLING", outcome: null, armedAt: Date.now() - 600_000, fillStartedAt: Date.now() - 600_000 } });
  }, tabId);
  await harness.restartWorker();
  await stateOf(RUN_IDS.ashby, "FAILED");
  const sentence = "Apply Pilot was interrupted before it finished this form. Press Apply again on the job's Apply page.";
  assert.equal(await panelMessage(tabId), sentence);
  assert.ok((await harness.waitFor(async () => {
    const note = await harness.noteText(tab);
    return note?.includes("interrupted") ? note : null;
  }, "the note")).includes(sentence));
  assert.match(await tab.inputValue("#_systemfield_name"), /Sam Synthetic/, "what was typed stays");
});
