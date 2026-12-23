// The extension's service worker: the only holder of the API token and the only caller of the
// Apply Pilot API. It arms a tab when that tab opens an Apply link on the Apply Pilot origin,
// and fills it once, when the same tab reaches the run's exact form.

import {
  createExtensionApiClient,
  DEFAULT_APP_ORIGIN,
  ExtensionApiError,
  type TokenStore
} from "@/lib/browser-extension/api-client";
import { isDevelopmentCopy, isSelectableAppOrigin } from "@/lib/browser-extension/app-origin";
import { keepingAwake, runExtensionFill, type FillTabPort } from "@/lib/browser-extension/fill-session";
import {
  FILL_CHANNEL,
  isFromOwnExtensionPage,
  NOTE_CHANNEL,
  parsePanelRequest,
  type PanelRequest
} from "@/lib/browser-extension/messages";
import { buildPageNote } from "@/lib/browser-extension/page-note";
import { COMPANY_SITE, failureMessage, isSamePress, pressOver, type ExtensionTabState as TabState } from "@/lib/browser-extension/panel-model";
import {
  applyTabSurface,
  failedPressNoteDue,
  pressInterrupted,
  restoreTabSurfaceOnLoad,
  type TabSurfaceChrome
} from "@/lib/browser-extension/tab-surface";
import { isExactRunTarget, parseApplyGoUrl } from "@/lib/browser-extension/targets";

const FILES = ["dist/protected-world.js", "dist/form-filler.js"];
const NOTE_FILES = ["dist/page-note.js"];
const TAB_PREFIX = "tab:";
const STATE_KEY = (tabId: number) => `${TAB_PREFIX}${tabId}`;
// How long a page the extension can't see must stay loaded before it counts as where the form opened.
const UNSEEN_PAGE_SETTLE_MS = 1_000;

// Set when the user signs the extension out themselves, so the popup doesn't sign it straight back in,
// even after Chrome restarts. Connect, Apply and saving a job each sign it in again.
const SIGNED_OUT_KEY = "signedOut";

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
    await chrome.storage.local.remove(SIGNED_OUT_KEY);
  },
  async clear() {
    await chrome.storage.session.remove(["browserToken", "browserTokenExpiresAt"]);
  }
};

async function appOrigin(): Promise<string> {
  const stored = await chrome.storage.local.get("appOrigin");
  const value = stored.appOrigin;
  return typeof value === "string" && isSelectableAppOrigin(value, chrome.runtime.getManifest()) ? value : DEFAULT_APP_ORIGIN;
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

// Each tab's competing writes run one at a time, so a check and the write it allows can't have a
// new press's write land between them.
const tabWrites = new Map<number, Promise<unknown>>();
function inTabOrder<T>(tabId: number, work: () => Promise<T>): Promise<T> {
  const turn = (tabWrites.get(tabId) ?? Promise.resolve()).then(work, work);
  tabWrites.set(tabId, turn.catch(() => undefined));
  return turn;
}

// Saves a press's state only while the tab still holds that press. Apply pressed again in the same
// tab replaces it, and the older press's work, finishing later, is then dropped instead of written
// over the new one (so "Yes, it went through" can't record the wrong application). A press the
// user has already answered Yes to stays answered.
function saveIfCurrent(tabId: number, state: TabState): Promise<boolean> {
  return inTabOrder(tabId, async () => {
    const stored = await loadState(tabId);
    if (!isSamePress(stored, state) || stored?.phase === "COMPLETED") return false;
    await saveState(tabId, state);
    return true;
  });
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
  await inTabOrder(tabId, () => saveState(tabId, state));
  try {
    const confirmed = await (await api()).applies(press.runId, press.ticket);
    state.run = confirmed.run;
  } catch (error) {
    state.phase = "FAILED";
    state.error = errorCode(error);
  }
  await saveIfCurrent(tabId, state);
}

const arming = new Map<number, Promise<void>>();
// Set synchronously before any await, so two quick "complete" events for one tab (an SPA's
// replaceState during load, say) can never start two Fills for one Apply press.
const fillsInFlight = new Set<number>();
// Which press took a tab's in-flight mark, so a Fill that a newer press replaced can give back only
// its own mark (and never the newer Fill's).
const fillOwner = new Map<number, number | undefined>();
function releaseFill(tabId: number, state: TabState): void {
  if (fillOwner.get(tabId) !== state.armedAt) return;
  fillOwner.delete(tabId);
  fillsInFlight.delete(tabId);
}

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
  fillOwner.set(tabId, state.armedAt);
  if (!isExactRunTarget(url, state.run.applyUrl)) {
    state.phase = "WRONG_PAGE";
    if (await saveIfCurrent(tabId, state)) await showNote(tabId, state);
    else releaseFill(tabId, state);
    return;
  }
  state.fillStarted = true;
  state.fillStartedAt = Date.now();
  state.phase = "FILLING";
  if (!(await saveIfCurrent(tabId, state))) return releaseFill(tabId, state);
  const run = state.run;
  let filledDocumentId: string | undefined;
  try {
    const injected = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: FILES });
    filledDocumentId = injected[0]?.documentId;
    state.documentId = filledDocumentId;
    if (!(await saveIfCurrent(tabId, state))) return releaseFill(tabId, state);
    const client = await api();
    const outcome = await keepingAwake(
      () => void chrome.runtime.getPlatformInfo(),
      () => runExtensionFill({ api: client, tab: tabPort(tabId, filledDocumentId), run })
    );
    state.outcome = outcome;
    state.phase = outcome.phase;
    state.error = outcome.phase === "FAILED" ? outcome.code : null;
  } catch (error) {
    state.phase = "FAILED";
    state.error = errorCode(error);
  }
  // The page may have been reloaded under the Fill, after its own "complete" event was handled.
  if (await markReloaded(tabId, state)) return;
  if (await saveIfCurrent(tabId, state)) await showNote(tabId, state, filledDocumentId);
}

// Whether the document a Fill went to is still the tab's page: its script there answers.
function stillThere(tabId: number, documentId: string): Promise<boolean> {
  return chrome.tabs.sendMessage(tabId, { channel: FILL_CHANNEL, command: "DISPOSE" }, { documentId }).then(() => true, () => false);
}

// The same form in a new document: the page was reloaded (or left and opened again), so what Fill
// typed is gone. It is never filled again by itself; the user is told to press Apply again. A press
// that a newer one replaced in the meantime is left alone (true: nothing more to save for it).
async function markReloaded(tabId: number, state: TabState): Promise<boolean> {
  if (!state.run || !state.documentId || await stillThere(tabId, state.documentId)) return false;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.url || !isExactRunTarget(tab.url, state.run.applyUrl)) return false;
  state.phase = "RELOADED";
  state.error = null;
  if (await saveIfCurrent(tabId, state)) await showNote(tabId, state);
  return true;
}

// The tab finished loading a page Chrome won't name, because the extension has no access to it. If it
// stays there, the employer opened the form on its own site.
async function openedOnCompanySite(tabId: number, armedAt: number | undefined): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, UNSEEN_PAGE_SETTLE_MS));
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.url || tab.status !== "complete") return;
  const state = await loadState(tabId);
  if (state?.phase !== "ARMED" || state.armedAt !== armedAt) return;
  state.phase = "WRONG_PAGE";
  state.error = COMPANY_SITE;
  await saveIfCurrent(tabId, state);
}

// A tab left at "Filling the form…" by a worker Chrome stopped: say so, on the form too when the
// document it was filling is still there.
async function settleInterrupted(tabId: number, state: TabState): Promise<TabState> {
  if (!pressInterrupted(state, fillsInFlight.has(tabId), Date.now())) return state;
  state.phase = "FAILED";
  state.error = "INTERRUPTED";
  if (!(await saveIfCurrent(tabId, state))) return (await loadState(tabId)) ?? state;
  if (state.documentId) await showNote(tabId, state, state.documentId);
  return state;
}

void (async () => {
  for (const [key, state] of Object.entries(await chrome.storage.session.get(null))) {
    if (key.startsWith(TAB_PREFIX)) await settleInterrupted(Number(key.slice(TAB_PREFIX.length)), state as TabState);
  }
})();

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
    if (changeInfo.status !== "complete") return;
    await arming.get(tabId);
    const state = await loadState(tabId);
    // The extension couldn't confirm this press (its own sign-in, say) after the form opened:
    // say so on the form, once, with the icon on the side panel. A page the extension has no access
    // to can't show a note, so there the icon alone leads to the reason.
    if (state && failedPressNoteDue(state, tab.url, origin, Date.now())) {
      state.failureNoted = tab.url !== undefined;
      if (await saveIfCurrent(tabId, state)) await showNote(tabId, state);
      return;
    }
    if (!tab.url) {
      if (state?.phase === "ARMED") await openedOnCompanySite(tabId, state.armedAt);
      return;
    }
    // Chrome clears this tab's icon settings on every new page: put them back once it loads, but
    // only on Apply Pilot or the run's own site.
    await restoreTabSurfaceOnLoad({ chrome: surfaceChrome, loadState, appOrigin: async () => origin }, tabId, changeInfo, tab.url);
    if (tab.url.startsWith(`${origin}/`)) return;
    if (state?.phase === "FILLED") await markReloaded(tabId, state);
    if (!state || state.fillStarted || state.phase !== "ARMED") return;
    await fill(tabId, state, tab.url);
  })();
});

// A new install opens Apply Pilot's own page about the extension; an update opens nothing.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void appOrigin().then((origin) => chrome.tabs.create({ url: `${origin}/extension` }));
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) void chrome.sidePanel.open({ tabId: tab.id }).catch(() => undefined);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  arming.delete(tabId);
  fillsInFlight.delete(tabId);
  fillOwner.delete(tabId);
  tabWrites.delete(tabId);
  void chrome.storage.session.remove(STATE_KEY(tabId));
});

async function handlePanel(request: PanelRequest): Promise<unknown> {
  switch (request.request) {
    case "STATUS": {
      return {
        appOrigin: await appOrigin(),
        connected: (await tokenStore.get()) !== null,
        signedOut: (await chrome.storage.local.get(SIGNED_OUT_KEY))[SIGNED_OUT_KEY] === true,
        development: isDevelopmentCopy(chrome.runtime.getManifest())
      };
    }
    case "CONNECT":
      await (await api()).mintToken();
      return { connected: true };
    case "SIGN_OUT":
      await (await api()).signOut();
      await chrome.storage.local.set({ [SIGNED_OUT_KEY]: true });
      return { connected: false };
    case "SET_APP_ORIGIN":
      if (!isSelectableAppOrigin(request.appOrigin, chrome.runtime.getManifest())) throw new ExtensionApiError(400, "UNSUPPORTED_APP_ORIGIN", "Unsupported Apply Pilot address.");
      await tokenStore.clear();
      await chrome.storage.local.set({ appOrigin: request.appOrigin });
      return { appOrigin: request.appOrigin };
    case "CAPTURE_JOB":
      return (await api()).captureJob(request.job);
    case "TAB_STATE": {
      const state = await loadState(request.tabId);
      // The origin too, for the panel's "save it once" links (save-once.ts).
      return { state: state && await settleInterrupted(request.tabId, state), appOrigin: await appOrigin() };
    }
    case "COMPLETE": {
      const state = await loadState(request.tabId);
      if (!state?.run) throw new ExtensionApiError(404, "NO_RUN", "No application in this tab.");
      // A second Yes for the same press (another panel, or a quick second click): already recorded.
      if (state.phase === "COMPLETED" && state.armedAt === request.armedAt) return { state };
      // Yes answers only for the press the panel showed, and only once that press has finished:
      // a newer Apply in this tab since then means the user hasn't seen its job yet.
      if (state.armedAt !== request.armedAt || !pressOver(state)) {
        throw new ExtensionApiError(409, "PRESS_CHANGED", "This tab moved on to another application.");
      }
      await (await api()).completeByUser(state.run.id);
      state.phase = "COMPLETED";
      await saveIfCurrent(request.tabId, state);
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
