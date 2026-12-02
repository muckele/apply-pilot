// The side panel: every answer for this tab's form and where it came from, the fields left for
// the user, and "Did it go through?". It never sees the token; it asks the service worker.

import { PANEL_CHANNEL } from "@/lib/browser-extension/messages";
import { buildPanelModel, type ExtensionTabState, type PanelRow } from "@/lib/browser-extension/panel-model";

const STATE_LABELS: Record<PanelRow["state"], string> = {
  FILLED: "Filled",
  KEPT_YOURS: "Kept your answer",
  LEFT_FOR_YOU: "Left for you",
  NEEDS_APPROVAL: "Needs your OK",
  READY: "Ready to fill"
};

const byId = (id: string) => document.getElementById(id) as HTMLElement;
let tabId: number | null = null;
let lastRendered = "";
let askDismissed = false;

async function ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await chrome.runtime.sendMessage({ channel: PANEL_CHANNEL, ...request }) as Record<string, unknown> | undefined;
  if (response?.error) throw new Error(String(response.message ?? response.error));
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

function renderRow(row: PanelRow, approvable: boolean): HTMLLIElement {
  const item = element("li", `row${row.state === "LEFT_FOR_YOU" || row.state === "NEEDS_APPROVAL" ? " left" : ""}${row.aiWritten ? " ai" : ""}`);
  item.append(element("p", "question", `${row.question}${row.required ? " *" : ""}`));
  if (row.value) item.append(element("p", "value", row.value));
  const meta = element("div", "meta");
  meta.append(element("span", `chip state-${row.state}`, STATE_LABELS[row.state]));
  meta.append(element("span", row.aiWritten ? "chip ai" : "chip", row.source));
  item.append(meta);
  if (approvable && row.state === "NEEDS_APPROVAL") {
    const approve = element("button", "approve", "Use this answer");
    approve.type = "button";
    approve.addEventListener("click", () => {
      approve.disabled = true;
      void ask({ request: "APPROVE", tabId, answerId: row.answerId }).then(refresh, (error: Error) => {
        approve.disabled = false;
        byId("message").textContent = error.message;
      });
    });
    item.append(approve);
  }
  return item;
}

function render(state: ExtensionTabState | null): void {
  const model = buildPanelModel(state);
  const fingerprint = JSON.stringify({ model, askDismissed });
  if (fingerprint === lastRendered) return;
  lastRendered = fingerprint;

  byId("title").textContent = model.title;
  const message = byId("message");
  message.textContent = model.message;
  message.className = `message ${model.tone}`;
  byId("ask").classList.toggle("hidden", !model.askDidItGoThrough || askDismissed);

  const approvable = state?.phase === "WAITING";
  const leftList = byId("left-list");
  leftList.replaceChildren(...model.leftForYou.map((row) => renderRow(row, approvable)));
  byId("left").classList.toggle("hidden", model.leftForYou.length === 0);
  const allList = byId("all-list");
  allList.replaceChildren(...model.rows.filter((row) => row.state !== "LEFT_FOR_YOU").map((row) => renderRow(row, approvable)));
  byId("all").classList.toggle("hidden", model.rows.length === model.leftForYou.length);
}

async function refresh(): Promise<void> {
  tabId = await currentTabId();
  if (tabId === null) return render(null);
  const response = await ask({ request: "TAB_STATE", tabId });
  render((response.state as ExtensionTabState | null) ?? null);
}

byId("yes").addEventListener("click", () => {
  const button = byId("yes") as HTMLButtonElement;
  button.disabled = true;
  void ask({ request: "COMPLETE", tabId }).then(refresh, (error: Error) => {
    button.disabled = false;
    byId("message").textContent = error.message;
  });
});

byId("not-yet").addEventListener("click", () => {
  askDismissed = true;
  void refresh();
});

void refresh();
setInterval(() => void refresh().catch(() => undefined), 1000);
