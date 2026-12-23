// The side panel: every answer for this tab's form and where it came from, the fields left for
// the user, and "Did it go through?". It never sees the token; it asks the service worker.

import { PANEL_CHANNEL } from "@/lib/browser-extension/messages";
import { buildPanelModel, failureMessage, type ExtensionTabState, type PanelRow } from "@/lib/browser-extension/panel-model";
import { SAVE_ONCE_COPY, saveOnceHref } from "@/lib/browser-extension/save-once";

const STATE_LABELS: Record<PanelRow["state"], string> = {
  FILLED: "Filled",
  KEPT_YOURS: "Kept your answer",
  LEFT_FOR_YOU: "Left for you",
  READY: "Ready to fill"
};

const byId = (id: string) => document.getElementById(id) as HTMLElement;
let tabId: number | null = null;
// The Apply press the panel last showed: Yes answers for that press only.
let shownArmedAt: number | null = null;
let lastRendered = "";
// "Not yet" puts the question aside: it shrinks to the one button that answers it later.
let answerLater = false;

async function ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await chrome.runtime.sendMessage({ channel: PANEL_CHANNEL, ...request }) as Record<string, unknown> | undefined;
  // The service worker says what went wrong in plain words; a code never reaches the user.
  if (response?.error) throw new Error(typeof response.message === "string" ? response.message : failureMessage(null, "RECORD"));
  return response ?? {};
}

async function currentTabId(): Promise<number | null> {
  const fixed = new URLSearchParams(location.search).get("tabId");
  if (fixed !== null && /^\d+$/.test(fixed)) return Number(fixed);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// "Save it once": a fixed line, as a link to Apply Pilot's application details that opens in a new
// tab and carries no data (save-once.ts). No link without an allowed Apply Pilot origin.
function saveOnceLine(row: PanelRow, appOrigin: string | null): HTMLParagraphElement | null {
  if (row.saveOnce === null || appOrigin === null) return null;
  const href = saveOnceHref(row.saveOnce, appOrigin);
  if (href === null) return null;
  const line = element("p", "save-once");
  const link = element("a", undefined, SAVE_ONCE_COPY[row.saveOnce]);
  link.setAttribute("href", href);
  link.setAttribute("target", "_blank");
  link.setAttribute("rel", "noopener noreferrer");
  line.append(link);
  return line;
}

function renderRow(row: PanelRow, appOrigin: string | null): HTMLLIElement {
  const item = element("li", `row${row.state === "LEFT_FOR_YOU" ? " left" : ""}${row.aiWritten ? " ai" : ""}`);
  item.append(element("p", "question", `${row.question}${row.required ? " *" : ""}`));
  if (row.value) item.append(element("p", "value", row.value));
  if (row.note) item.append(element("p", "note", row.note));
  const saveOnce = saveOnceLine(row, appOrigin);
  if (saveOnce) item.append(saveOnce);
  const meta = element("div", "meta");
  meta.append(element("span", `chip state-${row.state}`, STATE_LABELS[row.state]));
  meta.append(element("span", row.aiWritten ? "chip ai" : "chip", row.source));
  item.append(meta);
  return item;
}

function render(state: ExtensionTabState | null, appOrigin: string | null): void {
  shownArmedAt = state?.armedAt ?? null;
  const model = buildPanelModel(state);
  const fingerprint = JSON.stringify({ model, answerLater, appOrigin });
  if (fingerprint === lastRendered) return;
  lastRendered = fingerprint;

  byId("title").textContent = model.title;
  const message = byId("message");
  message.textContent = model.message;
  message.className = `message ${model.tone}`;
  byId("ask").classList.toggle("hidden", !model.askDidItGoThrough);
  byId("ask-title").textContent = answerLater ? "Press Yes once it has gone through" : "Did it go through?";
  byId("not-yet").classList.toggle("hidden", answerLater);
  byId("mark-applied").classList.toggle("hidden", !model.markAppliedElsewhere);

  const leftList = byId("left-list");
  leftList.replaceChildren(...model.leftForYou.map((row) => renderRow(row, appOrigin)));
  byId("left").classList.toggle("hidden", model.leftForYou.length === 0);
  const allList = byId("all-list");
  allList.replaceChildren(...model.rows.filter((row) => row.state !== "LEFT_FOR_YOU").map((row) => renderRow(row, appOrigin)));
  byId("all").classList.toggle("hidden", model.rows.length === model.leftForYou.length);
}

async function refresh(): Promise<void> {
  tabId = await currentTabId();
  if (tabId === null) return render(null, null);
  const response = await ask({ request: "TAB_STATE", tabId });
  render(
    (response.state as ExtensionTabState | null) ?? null,
    typeof response.appOrigin === "string" ? response.appOrigin : null
  );
}

byId("yes").addEventListener("click", () => {
  const button = byId("yes") as HTMLButtonElement;
  button.disabled = true;
  void ask({ request: "COMPLETE", tabId, armedAt: shownArmedAt }).then(refresh, (error: Error) => {
    button.disabled = false;
    byId("message").textContent = error.message;
    byId("message").className = "message error";
  });
});

byId("not-yet").addEventListener("click", () => {
  answerLater = true;
  void refresh();
});

void refresh();
setInterval(() => void refresh().catch(() => undefined), 1000);
