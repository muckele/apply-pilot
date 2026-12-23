import type { ExtensionTabPhase, ExtensionTabState } from "@/lib/browser-extension/panel-model";

// What the toolbar icon shows and opens on a tab the user pressed Apply in. Chrome resets a tab's
// own action values (popup, badge, title) every time the tab commits a new document, and the
// Apply link's /apply-go page redirects to the employer's form, so these are applied again on
// every saved change and every finished page load. Without that, the icon opens the "Save a
// job" popup instead of the side panel.

export type TabSurfaceChrome = {
  action: {
    setPopup(details: { tabId: number; popup: string }): Promise<void>;
    setBadgeText(details: { tabId: number; text: string }): Promise<void>;
    setBadgeBackgroundColor(details: { tabId: number; color: string }): Promise<void>;
    setTitle(details: { tabId: number; title: string }): Promise<void>;
  };
  sidePanel: {
    setOptions(options: { tabId: number; path: string; enabled: boolean }): Promise<void>;
  };
};

const TITLES: Record<ExtensionTabPhase, string> = {
  ARMED: "Apply Pilot is getting this form ready",
  FILLING: "Apply Pilot is filling this form",
  FILLED: "Apply Pilot filled this form. Check it, then press the employer's Submit.",
  RELOADED: "This page was reloaded. Press Apply again to fill it.",
  WAITING: "Apply Pilot needs something from you before it can fill this form",
  WRONG_PAGE: "Apply Pilot didn't fill this page",
  FAILED: "Apply Pilot couldn't fill this form",
  COMPLETED: "Recorded as applied"
};

function badgeText(state: ExtensionTabState): string {
  if (state.phase === "FILLED" && state.outcome?.phase === "FILLED") {
    const results = state.outcome.fieldResults;
    const left = state.outcome.packet.answers.filter((answer) => {
      const result = results[answer.normalizedFieldKey];
      return result !== "FILLED" && result !== "PRESERVED_EXISTING";
    }).length;
    return String(left);
  }
  if (state.phase === "FILLING" || state.phase === "ARMED") return "…";
  if (state.phase === "COMPLETED") return "✓";
  return "!";
}

export async function applyTabSurface(chromeApi: TabSurfaceChrome, tabId: number, state: ExtensionTabState): Promise<void> {
  const quietly = (promise: Promise<void>) => promise.catch(() => undefined);
  await quietly(chromeApi.sidePanel.setOptions({ tabId, path: "side-panel.html", enabled: true }));
  await quietly(chromeApi.action.setPopup({ tabId, popup: "" }));
  await quietly(chromeApi.action.setBadgeText({ tabId, text: badgeText(state) }));
  await quietly(chromeApi.action.setBadgeBackgroundColor({
    tabId,
    color: state.phase === "FILLED" || state.phase === "COMPLETED" ? "#0f766e" : "#b45309"
  }));
  await quietly(chromeApi.action.setTitle({ tabId, title: TITLES[state.phase] }));
}

// /apply-go checks the site's sign-in and the Apply link, then opens the form; the extension's own
// check of the press (its sign-in, a supported site) can still fail after that. Such a press is
// explained on the first employer page that loads soon after it, once. Apply Pilot's own pages
// explain their failures themselves, and a page loaded much later is never told.
export const FAILED_PRESS_NOTE_WINDOW_MS = 60_000;

// `url` is undefined on a page the extension has no access to: Chrome doesn't name it.
export function failedPressNoteDue(state: ExtensionTabState, url: string | undefined, appOrigin: string, now: number): boolean {
  return state.phase === "FAILED" &&
    !state.fillStarted &&
    state.failureNoted !== true &&
    typeof state.armedAt === "number" &&
    now - state.armedAt >= 0 &&
    now - state.armedAt <= FAILED_PRESS_NOTE_WINDOW_MS &&
    !url?.startsWith(`${appOrigin}/`);
}

// Chrome can stop the extension's worker while a tab still reads "Filling the form…". A Fill this
// worker isn't running itself is over; a tab still waiting for its form may only be loading slowly.
const INTERRUPTED_AFTER_MS = { FILLING: 30_000, ARMED: 120_000 };

export function pressInterrupted(state: ExtensionTabState, fillingHere: boolean, now: number): boolean {
  if (fillingHere) return false;
  if (state.phase === "FILLING") return now - (state.fillStartedAt ?? state.armedAt ?? 0) > INTERRUPTED_AFTER_MS.FILLING;
  return state.phase === "ARMED" && now - (state.armedAt ?? 0) > INTERRUPTED_AFTER_MS.ARMED;
}

function onRunSite(url: string, state: ExtensionTabState, appOrigin: string): boolean {
  if (url.startsWith(`${appOrigin}/`)) return true;
  try {
    return state.run !== null && new URL(url).hostname === state.run.applyHost;
  } catch {
    return false;
  }
}

// On a finished load in a tab the user pressed Apply in: the icon opens the run's side panel
// while the tab is on Apply Pilot or the run's own site. Anywhere else the panel is turned off for
// the tab, and the icon is the "Save a job" popup again (Chrome has already reset the rest).
export async function restoreTabSurfaceOnLoad(
  dependencies: {
    chrome: TabSurfaceChrome;
    loadState(tabId: number): Promise<ExtensionTabState | null>;
    appOrigin(): Promise<string>;
  },
  tabId: number,
  changeInfo: { status?: string },
  url: string
): Promise<void> {
  if (changeInfo.status !== "complete") return;
  const state = await dependencies.loadState(tabId);
  if (!state) return;
  if (onRunSite(url, state, await dependencies.appOrigin())) {
    await applyTabSurface(dependencies.chrome, tabId, state);
  } else {
    await dependencies.chrome.sidePanel.setOptions({ tabId, path: "side-panel.html", enabled: false }).catch(() => undefined);
  }
}
