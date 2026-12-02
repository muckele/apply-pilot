// Content script, injected by the service worker into the top frame of the one tab the user
// opened with Apply, in Chrome's isolated world, once that tab's Fill has an outcome. It shows
// Apply Pilot's note on the page and does nothing else: it never reads the page or its forms,
// and it takes commands only from its own service worker.

import { isFromOwnServiceWorker, parseNoteCommand } from "@/lib/browser-extension/messages";
import { renderPageNote } from "@/lib/browser-extension/page-note-dom";

const INSTALLED = "__applyPilotPageNoteV1";

(() => {
  const scope = globalThis as unknown as Record<string, unknown>;
  if (scope[INSTALLED]) return;
  Object.defineProperty(scope, INSTALLED, { value: true, configurable: false, enumerable: false, writable: false });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isFromOwnServiceWorker(sender, chrome.runtime.id)) return false;
    const command = parseNoteCommand(message);
    if (!command) return false;
    renderPageNote(document, command.note);
    sendResponse("SHOWN");
    return false;
  });
})();
