// The extension's service worker: the only holder of the API token and the only caller of the
// Apply Pilot API. It arms a tab when that tab opens an Apply link on the Apply Pilot origin,
// and fills it once, when the same tab reaches the run's exact form.

import {
  createExtensionApiClient,
  DEFAULT_APP_ORIGIN,
  ExtensionApiError,
  isAllowedAppOrigin,
  type TokenStore
} from "@/lib/browser-extension/api-client";
import { runExtensionFill, type FillTabPort } from "@/lib/browser-extension/fill-session";
import {
  FILL_CHANNEL,
  isFromOwnExtensionPage,
  NOTE_CHANNEL,
  parsePanelRequest,
  type PanelRequest
} from "@/lib/browser-extension/messages";
import { buildPageNote } from "@/lib/browser-extension/page-note";
import { failureMessage, type ExtensionTabState as TabState } from "@/lib/browser-extension/panel-model";
import { applyTabSurface, failedPressNoteDue, restoreTabSurfaceOnLoad, type TabSurfaceChrome } from "@/lib/browser-extension/tab-surface";
import { isExactRunTarget, parseApplyGoUrl } from "@/lib/browser-extension/targets";

const FILES = ["dist/protected-world.js", "dist/form-filler.js"];
const NOTE_FILES = ["dist/page-note.js"];
const STATE_KEY = (tabId: number) => `tab:${tabId}`;

const tokenStore: TokenStore = {
  async get() {
    const stored = await chrome.storage.session.get(["browserToken", "browserTokenExpiresAt"]);
    const token = stored.browserToken;
    const expiresAt = Date.parse(String(stored.browserTokenExpiresAt ?? ""));
    if (typeof token !== "string" || !Number.isFinite(expiresAt) || expiresAt - 60_000 <= Date.now()) return null;
    return token;
  },
  async set(token, expiresAt) {
    await chrome.storage.session.set({ browserToken: token, browserTokenExpiresAt: expiresAt });
  },
  async clear() {
    await chrome.storage.session.remove(["browserToken", "browserTokenExpiresAt"]);
  }
};

async function appOrigin(): Promise<string> {
  const stored = await chrome.storage.local.get("appOrigin");
  const value = stored.appOrigin;
  return typeof value === "string" && isAllowedAppOrigin(value) ? value : DEFAULT_APP_ORIGIN;
}

async function api() {
  return createExtensionApiClient({
    appOrigin: await appOrigin(),
    fetch: (url, init) => fetch(url, init),
    tokenStore
  });
}

async function loadState(tabId: number): Promise<TabState | null> {
  const stored = await chrome.storage.session.get(STATE_KEY(tabId));
  return (stored[STATE_KEY(tabId)] as TabState | undefined) ?? null;
}

const surfaceChrome: TabSurfaceChrome = { action: chrome.action, sidePanel: chrome.sidePanel };

async function saveState(tabId: number, state: TabState): Promise<void> {
  await chrome.storage.session.set({ [STATE_KEY(tabId)]: state });
  await applyTabSurface(surfaceChrome, tabId, state);
}

function errorCode(error: unknown): string {
  return error instanceof ExtensionApiError ? error.code ?? `HTTP_${error.status}` : "EXTENSION_INTERNAL";
}

// What went wrong, for the popup or the side panel, in plain words. Only a job the server can't save
// keeps the server's own sentence, which names the field to fix.
function panelFailure(request: PanelRequest, error: unknown): { error: string; message: string } {
  const code = errorCode(error);
  const fieldToFix = request.request === "CAPTURE_JOB" && error instanceof ExtensionApiError && (code === "HTTP_400" || code === "HTTP_422");
  return { error: code, message: fieldToFix ? error.message : failureMessage(code, request.request === "COMPLETE" ? "RECORD" : "POPUP") };
}

// What happened, shown on the form itself: Chrome opens the side panel only on a click, so the
// user would otherwise see just a badge. Counts and question labels only, never an answer. After a
// Fill, only the very document that was filled gets its note, so another page the tab moved to
// never sees this form's question labels.
async function showNote(tabId: number, state: TabState, documentId?: string): Promise<void> {
  const note = buildPageNote(state, await appOrigin());
  if (!note) return;
  try {
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId, frameIds: [0] };
    const injected = await chrome.scripting.executeScript({ target, files: NOTE_FILES });
    const noteDocument = injected[0]?.documentId;
    await chrome.tabs.sendMessage(tabId, { channel: NOTE_CHANNEL, command: "NOTE", note }, noteDocument ? { documentId: noteDocument } : { frameId: 0 });
  } catch {
    // A page the extension can't reach, or one already gone, simply has no note.
  }
}

// A press on the Apply link: the tab committed <appOrigin>/apply-go/<runId>?t=<ticket>.
async function arm(tabId: number, press: { runId: string; ticket: string }): Promise<void> {
  fillsInFlight.delete(tabId);
  const state: TabState = { ...press, phase: "ARMED", run: null, outcome: null, error: null, fillStarted: false, armedAt: Date.now() };
  // Saving also points this tab's toolbar icon at its side panel instead of the popup.
  await saveState(tabId, state);
  try {
    const confirmed = await (await api()).applies(press.runId, press.ticket);
    state.run = confirmed.run;
  } catch (error) {
    state.phase = "FAILED";
    state.error = errorCode(error);
  }
  await saveState(tabId, state);
}

const arming = new Map<number, Promise<void>>();
// Set synchronously before any await, so two quick "complete" events for one tab (an SPA's
// replaceState during load, say) can never start two Fills for one Apply press.
const fillsInFlight = new Set<number>();

function tabPort(tabId: number, documentId: string | undefined): FillTabPort {
  const send = (message: Record<string, unknown>) =>
    chrome.tabs.sendMessage(tabId, { channel: FILL_CHANNEL, ...message }, documentId ? { documentId } : { frameId: 0 });
  return {
    read: () => send({ command: "READ" }) as ReturnType<FillTabPort["read"]>,
    seal: (bindings) => send({ command: "SEAL", bindings }) as Promise<string>,
    write: (writes) => send({ command: "WRITE", writes }) as ReturnType<FillTabPort["write"]>,
    highlight: async (questions) => {
      await send({ command: "HIGHLIGHT", questions });
    },
    dispose: async () => {
      await send({ command: "DISPOSE" });
    }
  };
}

// One Fill per Apply press: a tab is filled at most once per arming.
async function fill(tabId: number, state: TabState, url: string): Promise<void> {
  if (!state.run || state.fillStarted || fillsInFlight.has(tabId)) return;
  fillsInFlight.add(tabId);
  if (!isExactRunTarget(url, state.run.applyUrl)) {
    state.phase = "WRONG_PAGE";
    await saveState(tabId, state);
    await showNote(tabId, state);
    return;
  }
  state.fillStarted = true;
  state.phase = "FILLING";
  await saveState(tabId, state);
  let filledDocumentId: string | undefined;
  try {
    const injected = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: FILES });
    filledDocumentId = injected[0]?.documentId;
    const outcome = await runExtensionFill({ api: await api(), tab: tabPort(tabId, filledDocumentId), run: state.run });
    state.outcome = outcome;
    state.phase = outcome.phase;
    state.error = outcome.phase === "FAILED" ? outcome.code : null;
  } catch (error) {
    state.phase = "FAILED";
    state.error = errorCode(error);
  }
  await saveState(tabId, state);
  await showNote(tabId, state, filledDocumentId);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  void (async () => {
    const origin = await appOrigin();
    if (changeInfo.url) {
      const press = parseApplyGoUrl(changeInfo.url, origin);
      if (press) {
        const pending = arm(tabId, press);
        arming.set(tabId, pending);
        await pending;
        return;
      }
    }
    if (changeInfo.status !== "complete" || !tab.url) return;
    await arming.get(tabId);
    const state = await loadState(tabId);
    // The extension couldn't confirm this press (its own sign-in, say) after the form opened:
    // say so on the form, once, with the icon on the side panel.
    if (state && failedPressNoteDue(state, tab.url, origin, Date.now())) {
      state.failureNoted = true;
      await saveState(tabId, state);
      await showNote(tabId, state);
      return;
    }
    // Chrome clears this tab's icon settings on every new page: put them back once it loads, but
    // only on Apply Pilot or the run's own site.
    await restoreTabSurfaceOnLoad({ chrome: surfaceChrome, loadState, appOrigin: async () => origin }, tabId, changeInfo, tab.url);
    if (tab.url.startsWith(`${origin}/`)) return;
    if (!state || state.fillStarted || state.phase !== "ARMED") return;
    await fill(tabId, state, tab.url);
  })();
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) void chrome.sidePanel.open({ tabId: tab.id }).catch(() => undefined);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  arming.delete(tabId);
  fillsInFlight.delete(tabId);
  void chrome.storage.session.remove(STATE_KEY(tabId));
});

async function handlePanel(request: PanelRequest): Promise<unknown> {
  switch (request.request) {
    case "STATUS": {
      const origin = await appOrigin();
      return { appOrigin: origin, connected: (await tokenStore.get()) !== null };
    }
    case "CONNECT":
      await (await api()).mintToken();
      return { connected: true };
    case "SIGN_OUT":
      await (await api()).signOut();
      return { connected: false };
    case "SET_APP_ORIGIN":
      if (!isAllowedAppOrigin(request.appOrigin)) throw new ExtensionApiError(400, "UNSUPPORTED_APP_ORIGIN", "Unsupported Apply Pilot address.");
      await tokenStore.clear();
      await chrome.storage.local.set({ appOrigin: request.appOrigin });
      return { appOrigin: request.appOrigin };
    case "CAPTURE_JOB":
      return (await api()).captureJob(request.job);
    case "TAB_STATE":
      // The origin too, for the panel's "save it once" links (save-once.ts).
      return { state: await loadState(request.tabId), appOrigin: await appOrigin() };
    case "COMPLETE": {
      const state = await loadState(request.tabId);
      if (!state?.run) throw new ExtensionApiError(404, "NO_RUN", "No application in this tab.");
      await (await api()).completeByUser(state.run.id);
      state.phase = "COMPLETED";
      await saveState(request.tabId, state);
      return { state };
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isFromOwnExtensionPage(sender, chrome.runtime.id)) return false;
  const request = parsePanelRequest(message);
  if (!request) return false;
  handlePanel(request).then(
    sendResponse,
    (error: unknown) => sendResponse(panelFailure(request, error))
  );
  return true;
});
