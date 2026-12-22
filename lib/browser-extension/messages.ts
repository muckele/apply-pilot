// The extension's only message contract. There is no channel to page scripts: no
// externally_connectable matches, no web_accessible_resources, no window.postMessage, no
// main-world code. These checks run on the receiving side of every chrome.runtime message.

import { isSaveOnceHref, SAVE_ONCE_KINDS, type SaveOnceLink } from "@/lib/browser-extension/save-once";

export const FILL_CHANNEL = "apply-pilot-fill/v1";
export const PANEL_CHANNEL = "apply-pilot-panel/v1";
export const NOTE_CHANNEL = "apply-pilot-note/v1";

export type FillCommand =
  | Readonly<{ channel: typeof FILL_CHANNEL; command: "READ" }>
  | Readonly<{ channel: typeof FILL_CHANNEL; command: "SEAL"; bindings: readonly unknown[] }>
  | Readonly<{ channel: typeof FILL_CHANNEL; command: "WRITE"; writes: readonly unknown[] }>
  | Readonly<{ channel: typeof FILL_CHANNEL; command: "HIGHLIGHT"; questions: readonly string[] }>
  | Readonly<{ channel: typeof FILL_CHANNEL; command: "DISPOSE" }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// How a HIGHLIGHT question is matched to a label on the page: the same words, whatever the spacing,
// the case or the required mark after them ("*", or Lever's "✱").
export function questionKey(text: string | null | undefined): string {
  return (text ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/(?:\s*[*✱])+\s*$/u, "")
    .trim()
    .toLowerCase();
}

export function parseFillCommand(value: unknown): FillCommand | null {
  if (!isRecord(value) || value.channel !== FILL_CHANNEL) return null;
  switch (value.command) {
    case "READ":
    case "DISPOSE":
      return exactKeys(value, ["channel", "command"]) ? value as FillCommand : null;
    case "SEAL":
      return exactKeys(value, ["channel", "command", "bindings"]) && Array.isArray(value.bindings) && value.bindings.length <= 200
        ? value as FillCommand
        : null;
    case "WRITE":
      return exactKeys(value, ["channel", "command", "writes"]) && Array.isArray(value.writes) && value.writes.length <= 200
        ? value as FillCommand
        : null;
    case "HIGHLIGHT":
      return exactKeys(value, ["channel", "command", "questions"]) &&
        Array.isArray(value.questions) &&
        value.questions.length <= 200 &&
        value.questions.every((question) => typeof question === "string" && question.length <= 1000)
        ? value as FillCommand
        : null;
    default:
      return null;
  }
}

export type MessageSenderLike = Readonly<{ id?: string; tab?: unknown; url?: string; origin?: string }>;

// A content script accepts commands only from its own extension's service worker: same
// extension ID and no tab (a content script or page would carry one).
export function isFromOwnServiceWorker(sender: MessageSenderLike, runtimeId: string): boolean {
  return sender.id === runtimeId && sender.tab === undefined;
}

// The service worker accepts requests only from its own extension pages (popup, side panel),
// never from a content script or another extension. Chrome sets sender.url to the sending
// document's URL, so a content script (whose URL is the web page) can never pass.
export function isFromOwnExtensionPage(sender: MessageSenderLike, runtimeId: string): boolean {
  const origin = `chrome-extension://${runtimeId}`;
  return sender.id === runtimeId &&
    typeof sender.url === "string" &&
    sender.url.startsWith(`${origin}/`) &&
    (sender.origin === undefined || sender.origin === origin);
}

export type PanelRequest =
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "CONNECT" }>
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "STATUS" }>
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "SIGN_OUT" }>
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "SET_APP_ORIGIN"; appOrigin: string }>
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "CAPTURE_JOB"; job: Record<string, unknown> }>
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "TAB_STATE"; tabId: number }>
  // armedAt names the Apply press the panel showed when the user pressed Yes.
  | Readonly<{ channel: typeof PANEL_CHANNEL; request: "COMPLETE"; tabId: number; armedAt: number }>;

export function parsePanelRequest(value: unknown): PanelRequest | null {
  if (!isRecord(value) || value.channel !== PANEL_CHANNEL || typeof value.request !== "string") return null;
  const tabId = value.tabId;
  const validTab = typeof tabId === "number" && Number.isSafeInteger(tabId) && tabId >= 0;
  switch (value.request) {
    case "CONNECT":
    case "STATUS":
    case "SIGN_OUT":
      return exactKeys(value, ["channel", "request"]) ? value as PanelRequest : null;
    case "SET_APP_ORIGIN":
      return exactKeys(value, ["channel", "request", "appOrigin"]) && typeof value.appOrigin === "string" ? value as PanelRequest : null;
    case "CAPTURE_JOB":
      return exactKeys(value, ["channel", "request", "job"]) && isRecord(value.job) ? value as PanelRequest : null;
    case "TAB_STATE":
      return exactKeys(value, ["channel", "request", "tabId"]) && validTab ? value as PanelRequest : null;
    case "COMPLETE":
      return exactKeys(value, ["channel", "request", "tabId", "armedAt"]) && validTab &&
        typeof value.armedAt === "number" && Number.isSafeInteger(value.armedAt) && value.armedAt > 0
        ? value as PanelRequest
        : null;
    default:
      return null;
  }
}

// The note shown on the employer's page (dist/page-note.js): a tone, one message, and at most eight
// question labels for what is left and for what Apply Pilot wrote. Text only, apart from at most
// one "save it once" link per kind, each exactly one of two reviewed Apply Pilot addresses that
// opens in a new tab (save-once.ts). Nothing in it can act on the page.
export type PageNoteTone = "ok" | "wait" | "error";

export type PageNote = Readonly<{
  tone: PageNoteTone;
  message: string;
  leftForYou: readonly string[];
  writtenByApplyPilot: readonly string[];
  saveOnce: readonly SaveOnceLink[];
}>;

export const PAGE_NOTE_MAX_MESSAGE = 600;
export const PAGE_NOTE_MAX_LABELS = 8;
export const PAGE_NOTE_MAX_LABEL = 200;

export type NoteCommand = Readonly<{ channel: typeof NOTE_CHANNEL; command: "NOTE"; note: PageNote }>;

const NOTE_TONES = new Set(["ok", "wait", "error"]);

export function parseNoteCommand(value: unknown): NoteCommand | null {
  if (!isRecord(value) || value.channel !== NOTE_CHANNEL || value.command !== "NOTE") return null;
  if (!exactKeys(value, ["channel", "command", "note"]) || !isRecord(value.note)) return null;
  const note = value.note;
  const labelList = (value: unknown) => Array.isArray(value) && value.length <= PAGE_NOTE_MAX_LABELS &&
    value.every((label) => typeof label === "string" && label.length <= PAGE_NOTE_MAX_LABEL);
  // At most one link per kind, each exactly its reviewed address.
  const saveOnceList = (value: unknown) => Array.isArray(value) && value.length <= SAVE_ONCE_KINDS.length &&
    new Set(value.map((link) => (isRecord(link) ? link.kind : null))).size === value.length &&
    value.every((link) => isRecord(link) && exactKeys(link, ["kind", "href"]) && isSaveOnceHref(link.kind, link.href));
  const valid = exactKeys(note, ["tone", "message", "leftForYou", "writtenByApplyPilot", "saveOnce"]) &&
    typeof note.tone === "string" && NOTE_TONES.has(note.tone) &&
    typeof note.message === "string" && note.message.length > 0 && note.message.length <= PAGE_NOTE_MAX_MESSAGE &&
    labelList(note.leftForYou) && labelList(note.writtenByApplyPilot) && saveOnceList(note.saveOnce);
  return valid ? value as NoteCommand : null;
}
