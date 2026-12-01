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
import { runExtensionFill, type FillOutcome, type FillTabPort } from "@/lib/browser-extension/fill-session";
import {
  FILL_CHANNEL,
  isFromOwnExtensionPage,
  parsePanelRequest,
  type PanelRequest
} from "@/lib/browser-extension/messages";
import type { ExtensionTabPhase as Phase, ExtensionTabState as TabState } from "@/lib/browser-extension/panel-model";
import { isExactRunTarget, parseApplyGoUrl } from "@/lib/browser-extension/targets";

const FILES = ["dist/protected-world.js", "dist/form-filler.js"];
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

async function saveState(tabId: number, state: TabState): Promise<void> {
  await chrome.storage.session.set({ [STATE_KEY(tabId)]: state });
  await showOnAction(tabId, state);
}

function errorCode(error: unknown): string {
  return error instanceof ExtensionApiError ? error.code ?? `HTTP_${error.status}` : "EXTENSION_INTERNAL";
}

async function showOnAction(tabId: number, state: TabState): Promise<void> {
  const left = state.outcome?.phase === "FILLED"
    ? state.outcome.packet.answers.filter((answer) => {
        const result = (state.outcome as Extract<FillOutcome, { phase: "FILLED" }>).fieldResults[answer.normalizedFieldKey];
        return result !== "FILLED" && result !== "PRESERVED_EXISTING";
      }).length
    : null;
  const text = state.phase === "FILLED" ? String(left ?? "") : state.phase === "FILLING" || state.phase === "ARMED" ? "…" : state.phase === "COMPLETED" ? "✓" : "!";
  const titles: Record<Phase, string> = {
    ARMED: "Apply Pilot is getting this form ready",
    FILLING: "Apply Pilot is filling this form",
    FILLED: "Apply Pilot filled this form. Check it, then press the employer's Submit.",
    WAITING: "Apply Pilot needs something from you before it can fill this form",
    WRONG_PAGE: "This isn't the exact form you opened from Apply Pilot",
    FAILED: "Apply Pilot couldn't fill this form",
    COMPLETED: "Recorded as applied"
  };
  await chrome.action.setBadgeText({ tabId, text }).catch(() => undefined);
  await chrome.action.setBadgeBackgroundColor({ tabId, color: state.phase === "FILLED" || state.phase === "COMPLETED" ? "#0f766e" : "#b45309" }).catch(() => undefined);
  await chrome.action.setTitle({ tabId, title: titles[state.phase] }).catch(() => undefined);
}

// A press on the Apply link: the tab committed <appOrigin>/apply-go/<runId>?t=<ticket>.
async function arm(tabId: number, press: { runId: string; ticket: string }): Promise<void> {
  fillsInFlight.delete(tabId);
  const state: TabState = { ...press, phase: "ARMED", run: null, outcome: null, error: null, fillStarted: false };
  await saveState(tabId, state);
  // This tab's side panel shows its answers; the toolbar icon opens it instead of the popup.
  await chrome.sidePanel.setOptions({ tabId, path: "side-panel.html", enabled: true }).catch(() => undefined);
  await chrome.action.setPopup({ tabId, popup: "" }).catch(() => undefined);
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
    return;
  }
  state.fillStarted = true;
  state.phase = "FILLING";
  await saveState(tabId, state);
  try {
    const injected = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: FILES });
    const outcome = await runExtensionFill({ api: await api(), tab: tabPort(tabId, injected[0]?.documentId), run: state.run });
    state.outcome = outcome;
    state.phase = outcome.phase;
    state.error = outcome.phase === "FAILED" ? outcome.code : null;
  } catch (error) {
    state.phase = "FAILED";
    state.error = errorCode(error);
  }
  await saveState(tabId, state);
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
    if (changeInfo.status !== "complete" || !tab.url || tab.url.startsWith(`${origin}/`)) return;
    await arming.get(tabId);
    const state = await loadState(tabId);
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
      if (!isAllowedAppOrigin(request.appOrigin)) return { error: "UNSUPPORTED_APP_ORIGIN" };
      await tokenStore.clear();
      await chrome.storage.local.set({ appOrigin: request.appOrigin });
      return { appOrigin: request.appOrigin };
    case "CAPTURE_JOB":
      return (await api()).captureJob(request.job);
    case "TAB_STATE":
      return { state: await loadState(request.tabId) };
    case "COMPLETE": {
      const state = await loadState(request.tabId);
      if (!state?.run) return { error: "NO_RUN" };
      await (await api()).completeByUser(state.run.id);
      state.phase = "COMPLETED";
      await saveState(request.tabId, state);
      return { state };
    }
    case "APPROVE": {
      // Interim, until QA-5 drops re-approval for extension runs: the user's OK on one answer,
      // through the existing review route. Filling happens on the next Apply press.
      const state = await loadState(request.tabId);
      const outcome = state?.outcome;
      if (!state?.run || !outcome || !("packet" in outcome) || !outcome.packet) return { error: "NO_PACKET" };
      const client = await api();
      await client.reviewAnswer(state.run.id, request.answerId, outcome.packet.answerPacketVersion);
      const refreshed = await client.answerPacket(state.run.id);
      if (refreshed.current) state.outcome = { ...outcome, packet: refreshed.current } as FillOutcome;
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
    (error: unknown) => sendResponse({ error: errorCode(error), message: error instanceof Error ? error.message : null })
  );
  return true;
});
