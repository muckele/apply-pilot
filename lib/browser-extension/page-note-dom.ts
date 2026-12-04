import type { PageNote } from "@/lib/browser-extension/messages";
import { isSaveOnceHref, SAVE_ONCE_COPY } from "@/lib/browser-extension/save-once";

// Renders Apply Pilot's note on the employer's page (dist/page-note.js, Chrome's isolated world).
// It only adds its own element: it never reads the page, its forms or their values.

// A plain element, never a custom one: a page could register a custom element under any
// hyphenated name first and so get hold of the closed shadow root through its internals.
const HOST_MARKER = "data-apply-pilot-note";

const STYLE = `
:host { all: initial; }
.note { position: fixed; top: 12px; right: 12px; z-index: 2147483647; box-sizing: border-box; width: min(360px, calc(100vw - 24px));
  padding: 12px 14px; border: 1px solid #cbd5e1; border-left-width: 4px; border-radius: 10px; background: #fff; color: #0f172a;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18); font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
.note.ok { border-left-color: #0f766e; }
.note.wait { border-left-color: #b45309; }
.note.error { border-left-color: #b91c1c; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 4px; }
.brand { font-weight: 800; }
.message { margin: 0; }
.left { margin: 8px 0 0; padding-left: 18px; color: #334155; }
.written { margin: 8px 0 0; font-weight: 700; color: #b45309; }
.save-once { margin: 8px 0 0; }
.save-once a { color: #0f766e; font-weight: 700; text-decoration: underline; }
button { min-height: 28px; border: 1px solid #cbd5e1; border-radius: 7px; padding: 2px 10px; background: #fff; color: #334155;
  font: 700 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif; cursor: pointer; }
button:hover { background: #f1f5f9; }
`;

function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The note this script put on each page, so a second note replaces the first without searching
// the page.
const shown = new WeakMap<Document, Element>();

// Renders the note at the top of the page, outside the page's body and forms, in a closed shadow
// root, as text only. A second note replaces the first. Returns the shadow root for tests.
export function renderPageNote(doc: Document, note: PageNote): ShadowRoot {
  shown.get(doc)?.remove();
  const host = doc.createElement("div");
  host.setAttribute(HOST_MARKER, "");
  shown.set(doc, host);
  const root = host.attachShadow({ mode: "closed" });

  const style = element(doc, "style");
  style.textContent = STYLE;
  const box = element(doc, "section", `note ${note.tone}`);
  box.setAttribute("role", note.tone === "error" ? "alert" : "status");
  box.setAttribute("aria-label", "Apply Pilot");
  const head = element(doc, "div", "head");
  head.append(element(doc, "span", "brand", "Apply Pilot"));
  const hide = element(doc, "button", undefined, "Hide");
  hide.type = "button";
  hide.addEventListener("click", () => host.remove());
  head.append(hide);
  box.append(head, element(doc, "p", "message", note.message));
  if (note.leftForYou.length > 0) {
    const list = element(doc, "ul", "left");
    for (const label of note.leftForYou) list.append(element(doc, "li", undefined, label));
    box.append(list);
  }
  if (note.writtenByApplyPilot.length > 0) {
    box.append(element(doc, "p", "written", "Written by Apply Pilot — check these:"));
    const list = element(doc, "ul", "left");
    for (const label of note.writtenByApplyPilot) list.append(element(doc, "li", undefined, label));
    box.append(list);
  }
  // "Save it once": a fixed line per kind, as a link to Apply Pilot that opens in a new tab and
  // carries no data. Only the one reviewed address for the kind is ever a link.
  for (const { kind, href } of note.saveOnce) {
    if (!isSaveOnceHref(kind, href)) continue;
    const line = element(doc, "p", "save-once");
    const link = element(doc, "a", undefined, SAVE_ONCE_COPY[kind]);
    link.setAttribute("href", href);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    line.append(link);
    box.append(line);
  }
  root.append(style, box);
  doc.documentElement.append(host);
  return root;
}
