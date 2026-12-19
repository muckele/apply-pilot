import assert from "node:assert/strict";
import { test } from "node:test";

import type { ExtensionTabState } from "@/lib/browser-extension/panel-model";
import { applyTabSurface, failedPressNoteDue, pressInterrupted, restoreTabSurfaceOnLoad, type TabSurfaceChrome } from "@/lib/browser-extension/tab-surface";

// A stand-in for chrome.action and chrome.sidePanel that behaves like Chrome: per-tab action
// values (popup, badge, title) are cleared whenever the tab commits a new document.
function fakeChrome() {
  const popup = new Map<number, string>();
  const badge = new Map<number, string>();
  const title = new Map<number, string>();
  const panel = new Map<number, { path?: string; enabled?: boolean }>();
  const api: TabSurfaceChrome = {
    action: {
      async setPopup({ tabId, popup: value }) { popup.set(tabId, value); },
      async setBadgeText({ tabId, text }) { badge.set(tabId, text); },
      async setBadgeBackgroundColor() {},
      async setTitle({ tabId, title: value }) { title.set(tabId, value); }
    },
    sidePanel: {
      async setOptions({ tabId, path, enabled }) { panel.set(tabId, { path, enabled }); }
    }
  };
  return {
    api,
    // What the toolbar icon does on this tab: open the per-tab popup, or (popup "") the panel.
    iconOpens(tabId: number) {
      const value = popup.get(tabId);
      return value === undefined ? "popup.html" : value === "" ? "side panel" : value;
    },
    badge,
    title,
    panel,
    commitNewDocument(tabId: number) {
      popup.delete(tabId);
      badge.delete(tabId);
      title.delete(tabId);
    }
  };
}

const RUN = {
  id: "clz8w7m9a0002qwer1234tyui",
  state: "READY",
  stateVersion: 4,
  applyUrl: "https://jobs.ashbyhq.com/synthetic-co/1/application",
  applyHost: "jobs.ashbyhq.com",
  formInspectionVersion: 0,
  answerPacketVersion: 0,
  jobTitle: "Synthetic Role",
  company: "Synthetic Co"
};

function state(phase: ExtensionTabState["phase"], run: typeof RUN | null = RUN): ExtensionTabState {
  return { runId: RUN.id, ticket: "t", phase, run, outcome: null, error: null, fillStarted: phase !== "ARMED" };
}

const APP = "https://apply-pilot.example";
const FORM = RUN.applyUrl;

test("the Apply tab's icon opens the side panel, and says what happened", async () => {
  const chrome = fakeChrome();
  await applyTabSurface(chrome.api, 7, state("WAITING"));
  assert.equal(chrome.iconOpens(7), "side panel");
  assert.deepEqual(chrome.panel.get(7), { path: "side-panel.html", enabled: true });
  assert.equal(chrome.badge.get(7), "!");
  assert.match(chrome.title.get(7) ?? "", /needs something from you/);
  assert.equal(chrome.iconOpens(8), "popup.html", "other tabs keep the Save a job popup");
});

test("after the tab moves from Apply Pilot to the employer's form, the icon still opens the side panel", async () => {
  const chrome = fakeChrome();
  const loadState = async (tabId: number) => (tabId === 7 ? state("ARMED") : null);
  const deps = { chrome: chrome.api, loadState, appOrigin: async () => APP };
  await applyTabSurface(chrome.api, 7, state("ARMED"));

  // The /apply-go page redirects to the employer: Chrome wipes the per-tab popup override.
  chrome.commitNewDocument(7);
  assert.equal(chrome.iconOpens(7), "popup.html");

  await restoreTabSurfaceOnLoad(deps, 7, { status: "loading" }, FORM);
  assert.equal(chrome.iconOpens(7), "popup.html", "only a finished load restores it");
  await restoreTabSurfaceOnLoad(deps, 7, { status: "complete" }, FORM);
  assert.equal(chrome.iconOpens(7), "side panel");
  assert.equal(chrome.badge.get(7), "…");

  // A tab the user never pressed Apply in is left alone.
  await restoreTabSurfaceOnLoad(deps, 8, { status: "complete" }, FORM);
  assert.equal(chrome.iconOpens(8), "popup.html");
  assert.equal(chrome.panel.has(8), false);
});

test("once the tab leaves Apply Pilot and the run's own site, the icon is the Save a job popup again", async () => {
  const chrome = fakeChrome();
  const loadState = async () => state("COMPLETED");
  const deps = { chrome: chrome.api, loadState, appOrigin: async () => APP };
  await applyTabSurface(chrome.api, 7, state("COMPLETED"));

  chrome.commitNewDocument(7);
  await restoreTabSurfaceOnLoad(deps, 7, { status: "complete" }, "https://news.example.org/today");
  assert.equal(chrome.iconOpens(7), "popup.html");
  assert.deepEqual(chrome.panel.get(7), { path: "side-panel.html", enabled: false }, "the old run's panel is off here");

  // The employer's own pages (a thank-you page, say) and Apply Pilot keep the panel.
  for (const url of ["https://jobs.ashbyhq.com/synthetic-co/1/application/thanks", `${APP}/jobs/1/apply`]) {
    chrome.commitNewDocument(7);
    await restoreTabSurfaceOnLoad(deps, 7, { status: "complete" }, url);
    assert.equal(chrome.iconOpens(7), "side panel", url);
  }
  // A press that failed before its run was known keeps the panel only on Apply Pilot.
  const failed = { ...deps, loadState: async () => state("FAILED", null) };
  chrome.commitNewDocument(7);
  await restoreTabSurfaceOnLoad(failed, 7, { status: "complete" }, FORM);
  assert.equal(chrome.iconOpens(7), "popup.html");
});

test("a press the extension couldn't confirm is explained on the employer page that opens right after it", () => {
  const now = 1_000_000;
  // /apply-go checked the site's sign-in and redirected, but the extension's own check failed.
  const failed: ExtensionTabState = { ...state("FAILED", null), error: "SIGNED_OUT", fillStarted: false, armedAt: now - 5_000 };
  assert.equal(failedPressNoteDue(failed, FORM, APP, now), true);
  assert.equal(failedPressNoteDue(failed, `${APP}/apply-go/x?t=y`, APP, now), false, "Apply Pilot's own pages say it themselves");
  assert.equal(failedPressNoteDue({ ...failed, armedAt: now - 61_000 }, FORM, APP, now), false, "never much later, on some other page");
  assert.equal(failedPressNoteDue({ ...failed, failureNoted: true }, FORM, APP, now), false, "once");
  assert.equal(failedPressNoteDue({ ...failed, armedAt: undefined }, FORM, APP, now), false);
  assert.equal(failedPressNoteDue({ ...failed, fillStarted: true }, FORM, APP, now), false, "a Fill's own outcome has its note");
  assert.equal(failedPressNoteDue({ ...state("WAITING"), armedAt: now }, FORM, APP, now), false);
  // A page Chrome won't name (one the extension has no access to) is not Apply Pilot either.
  assert.equal(failedPressNoteDue(failed, undefined, APP, now), true);
});

test("a press whose worker was stopped is interrupted; one still going, or over, is not", () => {
  const now = 10_000_000;
  const filling = { ...state("FILLING"), armedAt: now - 300_000, fillStartedAt: now - 60_000 };
  assert.equal(pressInterrupted(filling, false, now), true);
  assert.equal(pressInterrupted(filling, true, now), false, "this worker is filling it: written answers can take minutes");
  assert.equal(pressInterrupted({ ...filling, fillStartedAt: now - 5_000 }, false, now), false);
  // An armed tab may only be loading slowly.
  assert.equal(pressInterrupted({ ...state("ARMED"), armedAt: now - 60_000 }, false, now), false);
  assert.equal(pressInterrupted({ ...state("ARMED"), armedAt: now - 180_000 }, false, now), true);
  for (const phase of ["FILLED", "WAITING", "WRONG_PAGE", "FAILED", "COMPLETED", "RELOADED"] as const) {
    assert.equal(pressInterrupted({ ...state(phase), armedAt: 0, fillStartedAt: 0 }, false, now), false, phase);
  }
});
