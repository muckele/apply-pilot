import assert from "node:assert/strict";
import { test } from "node:test";

import type { ExtensionTabState } from "@/lib/browser-extension/panel-model";
import { applyTabSurface, restoreTabSurfaceOnLoad, type TabSurfaceChrome } from "@/lib/browser-extension/tab-surface";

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

function state(phase: ExtensionTabState["phase"]): ExtensionTabState {
  return { runId: RUN.id, ticket: "t", phase, run: RUN, outcome: null, error: null, fillStarted: phase !== "ARMED" };
}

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
  await applyTabSurface(chrome.api, 7, state("ARMED"));

  // The /apply-go page redirects to the employer: Chrome wipes the per-tab popup override.
  chrome.commitNewDocument(7);
  assert.equal(chrome.iconOpens(7), "popup.html");

  await restoreTabSurfaceOnLoad({ chrome: chrome.api, loadState }, 7, { status: "loading" });
  assert.equal(chrome.iconOpens(7), "popup.html", "only a finished load restores it");
  await restoreTabSurfaceOnLoad({ chrome: chrome.api, loadState }, 7, { status: "complete" });
  assert.equal(chrome.iconOpens(7), "side panel");
  assert.equal(chrome.badge.get(7), "…");

  // A tab the user never pressed Apply in is left alone.
  await restoreTabSurfaceOnLoad({ chrome: chrome.api, loadState }, 8, { status: "complete" });
  assert.equal(chrome.iconOpens(8), "popup.html");
  assert.equal(chrome.panel.has(8), false);
});
