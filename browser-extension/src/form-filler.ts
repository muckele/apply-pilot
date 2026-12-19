// Content script, injected by the service worker into the one tab the user opened with Apply,
// in Chrome's isolated world, right after dist/protected-world.js. It drives the protected
// world's capability and nothing else touches the employer's form. It never clicks, submits,
// focuses, navigates or posts messages to the page, and it never sees the API token.

import {
  isFromOwnServiceWorker,
  parseFillCommand,
  questionKey,
  type FillCommand
} from "@/lib/browser-extension/messages";

type Fence = { semanticRevision: number; applicantStateEpoch: number };

type ProtectedCapability = {
  handshake(): { version: number; state: string };
  extract(): { kind: "OK"; candidateId: number; report: unknown } | { kind: "ERROR"; code: string };
  sealCandidateWriterTargets(input: { candidateId: number; bindings: readonly unknown[] }): string;
  verifyCandidate(input: { candidateId: number }): { status: "CURRENT"; report: unknown } | { status: "INVALID" };
  writeCandidateField(input: { candidateId: number; request: unknown }): unknown;
  disposeCandidate(input: { candidateId: number }): string;
  snapshot(): Fence;
  waitForChange(input: Fence & { timeoutMs: number }): Promise<Fence>;
  dispose(): string;
};

const INSTALLED = "__applyPilotFormFillerV1";
const CAPABILITY = "__applyPilotProtectedBrowserCapabilityV2";
const QUIET_MS = 400;
const QUIET_DEADLINE_MS = 8000;
// How long a page with no form on it yet (its scripts are still loading one, say) is read again.
const FORM_APPEARS_MS = 10_000;
// What a person fills in. Only whether one is showing is asked, never its value.
const FORM_FIELDS = "input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=image]), select, textarea";
// The location typeahead: the world answers PENDING while it waits for the form's suggestions
// (at most 5 s) and then for the input to show the chosen one (at most 2 s). Equal to the world's
// PROTECTED_TYPEAHEAD_MAX_MS (tests/browser-extension-policy.test.ts keeps them in step).
const TYPEAHEAD_MAX_MS = 8_000;
// A file write: the page settles before the file is sent (at most 3 s), then the upload widget's
// chip (at most 7 s). Equal to the world's PROTECTED_ATTACHMENT_MAX_MS (the same policy test).
const ATTACHMENT_MAX_MS = 11_000;
const TYPEAHEAD_POLL_MS = 200;
const HIGHLIGHT = "3px solid #d97706";

(() => {
  const scope = globalThis as unknown as Record<string, unknown>;
  if (scope[INSTALLED]) return;
  Object.defineProperty(scope, INSTALLED, { value: true, configurable: false, enumerable: false, writable: false });

  const capability = scope[CAPABILITY] as ProtectedCapability | undefined;
  let candidateId: number | null = null;
  let readReport: string | null = null;

  function ready(): ProtectedCapability | null {
    if (!capability) return null;
    try {
      const shake = capability.handshake();
      return shake.version === 2 && shake.state === "READY" ? capability : null;
    } catch {
      return null;
    }
  }

  // Wait until the form has stopped changing (a React form may still be rendering).
  async function quiet(world: ProtectedCapability): Promise<void> {
    let fence = world.snapshot();
    const deadline = Date.now() + QUIET_DEADLINE_MS;
    while (Date.now() < deadline) {
      const next = await world.waitForChange({ ...fence, timeoutMs: QUIET_MS });
      if (next.semanticRevision === fence.semanticRevision && next.applicantStateEpoch === fence.applicantStateEpoch) return;
      fence = next;
    }
  }

  function noFormYet(): boolean {
    return !Array.from(document.querySelectorAll(FORM_FIELDS)).some((field) => field.checkVisibility({ checkVisibilityCSS: true }));
  }

  function releaseCandidate(world: ProtectedCapability): void {
    if (candidateId !== null) world.disposeCandidate({ candidateId });
    candidateId = null;
    readReport = null;
  }

  // Outline each question the user still has to answer. Visual only: no value is read.
  function highlight(questions: readonly string[]): number {
    const wanted = new Set(questions.map(questionKey));
    let marked = 0;
    for (const label of Array.from(document.querySelectorAll("label, legend"))) {
      if (!wanted.has(questionKey(label.textContent))) continue;
      const target = label instanceof HTMLLabelElement
        ? label.control ?? label
        : label.closest("fieldset") ?? label;
      if (target instanceof HTMLElement) {
        target.style.setProperty("outline", HIGHLIGHT, "important");
        target.style.setProperty("outline-offset", "2px", "important");
        marked += 1;
      }
    }
    return marked;
  }

  async function handle(command: FillCommand): Promise<unknown> {
    const world = ready();
    if (!world) return { kind: "ERROR", code: "PROTECTED_WORLD_UNAVAILABLE" };
    switch (command.command) {
      case "READ": {
        releaseCandidate(world);
        const giveUpAt = Date.now() + FORM_APPEARS_MS;
        // A page with no form yet is read until one shows or the time is up. A form that is there
        // but can't be read gets one more look, in case it was half drawn, and then fails.
        for (let formReads = 0; ;) {
          await quiet(world);
          const extracted = world.extract();
          if (extracted.kind === "OK") {
            candidateId = extracted.candidateId;
            readReport = JSON.stringify(extracted.report);
            return { kind: "OK", report: extracted.report, url: location.href };
          }
          if (noFormYet()) {
            if (Date.now() >= giveUpAt) return { kind: "ERROR", code: "FORM_NOT_FOUND" };
            continue;
          }
          formReads += 1;
          if (formReads === 2) return { kind: "ERROR", code: extracted.code };
        }
      }
      case "SEAL":
        if (candidateId === null) return "INVALID";
        return world.sealCandidateWriterTargets({ candidateId, bindings: command.bindings });
      case "WRITE": {
        if (candidateId === null || readReport === null) return { verified: false, results: [] };
        // Stop if the form is no longer exactly the one that was read and published.
        const current = world.verifyCandidate({ candidateId });
        if (current.status !== "CURRENT" || JSON.stringify(current.report) !== readReport) {
          return { verified: false, results: [] };
        }
        const results: unknown[] = [];
        for (const request of command.writes) {
          let result = world.writeCandidateField({ candidateId, request });
          // Wait on the page's own changes (or a short tick) and ask again. The world bounds its
          // own waits; past this limit something is wrong, and the field is reported as failed.
          const isFile = (request as { fieldType?: unknown }).fieldType === "FILE_UPLOAD";
          const typeaheadDeadline = Date.now() + (isFile ? ATTACHMENT_MAX_MS : TYPEAHEAD_MAX_MS);
          while ((result as { status?: unknown } | null)?.status === "PENDING") {
            if (Date.now() >= typeaheadDeadline) {
              // One last answer: the world's own deadlines have passed, so it settles (and undoes
              // a typed city that found no match). Still waiting would be a fault.
              result = world.writeCandidateField({ candidateId, request });
              if ((result as { status?: unknown } | null)?.status === "PENDING") result = { status: "FAILED", reason: "WRITE_FAILED" };
              break;
            }
            await world.waitForChange({ ...world.snapshot(), timeoutMs: TYPEAHEAD_POLL_MS });
            result = world.writeCandidateField({ candidateId, request });
          }
          results.push(result);
          // Go on only after a known answer: filled, kept, left to the user, or a field-only
          // failure (FIELD_UNVERIFIED: the world proved nothing outside that field changed, so
          // the field is left for the user to check). Anything else stops here.
          const outcome = result as { status?: unknown; reason?: unknown } | null;
          const goesOn = outcome?.status === "FILLED" ||
            outcome?.status === "PRESERVED_EXISTING" ||
            (outcome?.status === "MANUAL" && (outcome.reason === "UNWRITABLE" || outcome.reason === "NO_MATCHING_OPTION")) ||
            (outcome?.status === "FAILED" && outcome.reason === "FIELD_UNVERIFIED");
          if (!goesOn) break;
        }
        return { verified: true, results };
      }
      case "HIGHLIGHT":
        return { marked: highlight(command.questions) };
      case "DISPOSE":
        releaseCandidate(world);
        world.dispose();
        return "DISPOSED";
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isFromOwnServiceWorker(sender, chrome.runtime.id)) return false;
    const command = parseFillCommand(message);
    if (!command) return false;
    handle(command).then(sendResponse, () => sendResponse({ kind: "ERROR", code: "CONTENT_SCRIPT_FAILED" }));
    return true;
  });
})();
