import { PREPARE_BLOCKER_COPY, type ReadyFix } from "@/lib/application-runs/blocker-copy";
import { APPLY_PAGE_GONE } from "@/lib/apply-page/apply-page-check";
import type { AttachedDocument } from "@/lib/apply-page/attached-documents";
import { FILL_MINIMUM_FIT_SCORE, type PreparationBlockingReason } from "@/lib/application-runs/preparation";
import { NOT_A_GOOD_FIT } from "@/lib/jobs/grade";

export type { ReadyFix };

export type ReadyLine = {
  key: PreparationBlockingReason | "fill_on" | "apply_page_gone" | "application_details";
  ok: boolean;
  text: string;
  fix: ReadyFix | null;
  blocking: boolean;
};

export type ReadyListInput = {
  fitScore: number | null;
  /** Whether the shown match is the current reviewed one, the only match Prepare accepts. */
  hasCurrentMatch: boolean;
  /** The application's attached résumé and cover letter, against Prepare's readiness rule. */
  resume: AttachedDocument;
  cover: AttachedDocument;
  coverRequired: boolean;
  fillMode: "PREPARE_ONLY" | "FILL_AND_REVIEW";
  hostBlocked: boolean;
  /** The employer's form page answered 404 or 410 (only the Apply page checks). */
  applyPageGone?: boolean;
  details: { confirmed: number; total: number; missing: string[] };
};

const STEP_3: ReadyFix = { label: "Go to step 3", target: "step-3" };
const JOBS: ReadyFix = { label: "Go to Jobs", target: "jobs" };

// What an attached document that isn't ready says; the blocker copy covers "nothing attached".
const NOT_READY_TEXT: Record<"out_of_date" | "needs_review", (noun: string) => string> = {
  out_of_date: (noun) => `Your attached ${noun} is out of date. Write a new one in step 3.`,
  needs_review: (noun) => `Your attached ${noun} needs your review before it can be used. Review it in step 3.`
};

function list(items: string[]) {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

// D040: Fill works on A and B matches, so the fit line asks for the B boundary on the current
// reviewed match, as Prepare does. A reviewed C or D gets D037's message. Confidence isn't listed:
// Prepare doesn't check it, and step 1 shows it.
function fitLine(input: ReadyListInput): ReadyLine {
  const key = "fit_below_threshold";
  const fit = input.hasCurrentMatch ? input.fitScore : null;
  if (fit !== null && fit >= FILL_MINIMUM_FIT_SCORE) {
    return { key, ok: true, text: `Fit ${fit} (needs ${FILL_MINIMUM_FIT_SCORE})`, fix: null, blocking: false };
  }
  return fit === null
    ? { key, ok: false, text: PREPARE_BLOCKER_COPY[key].text, fix: PREPARE_BLOCKER_COPY[key].fix, blocking: true }
    : { key, ok: false, text: NOT_A_GOOD_FIT, fix: JOBS, blocking: true };
}

export function buildReadyList(input: ReadyListInput): ReadyLine[] {
  const copyLine = (key: PreparationBlockingReason, ok: boolean, okText: string): ReadyLine => ({
    key,
    ok,
    text: ok ? okText : PREPARE_BLOCKER_COPY[key].text,
    fix: ok ? null : PREPARE_BLOCKER_COPY[key].fix,
    blocking: !ok
  });

  const documentLine = (key: "resume_required" | "cover_letter_required", state: AttachedDocument, noun: string, okText: string): ReadyLine =>
    state === "ready" || state === "none"
      ? copyLine(key, state === "ready", okText)
      : { key, ok: false, text: NOT_READY_TEXT[state](noun), fix: STEP_3, blocking: true };

  const lines: ReadyLine[] = [
    fitLine(input),
    documentLine("resume_required", input.resume, "résumé", "A résumé is attached.")
  ];
  if (input.coverRequired) lines.push(documentLine("cover_letter_required", input.cover, "cover letter", "A cover letter is attached."));
  lines.push(copyLine("host_blocked", !input.hostBlocked, "This site is not on your block list."));
  if (input.applyPageGone) lines.push({ key: "apply_page_gone", ok: false, text: APPLY_PAGE_GONE, fix: null, blocking: true });
  if (input.fillMode === "FILL_AND_REVIEW") {
    lines.push({
      key: "fill_on",
      ok: false,
      text: "Assisted Fill is still on from an earlier application. Turn it off to prepare this one.",
      fix: { label: "Turn off", target: "turn-off-fill" },
      blocking: true
    });
  }
  const missing = input.details.missing;
  const complete = missing.length === 0;
  lines.push({
    key: "application_details",
    ok: complete,
    text: complete
      ? "Your application details are confirmed."
      : `We couldn't find your ${list(missing)}. Add them on Your application details.`,
    fix: null,
    blocking: false
  });
  return lines;
}
