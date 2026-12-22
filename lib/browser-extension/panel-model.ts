import {
  SAVED_ANSWER_FILL_CLASSIFICATIONS,
  WRITTEN_ANSWER_FILL_CLASSIFICATIONS
} from "@/lib/application-runs/saved-answer-fill";
import type { ArmedRun, PublicPacket, PublicPacketAnswer } from "@/lib/browser-extension/api-client";
import type { FieldNote, FieldResult, FillOutcome } from "@/lib/browser-extension/fill-session";
import { saveOnceKind, type SaveOnceKind } from "@/lib/browser-extension/save-once";

// Pure: what the side panel shows for one tab. Bundled into the side panel.

export const AI_WRITTEN_LABEL = "Written by Apply Pilot — check it";
// The location typeahead, or a react-select dropdown (Greenhouse's Country, location, and yes/no
// questions), found no single choice matching the saved answer, so it left the field empty for
// the user.
export const NO_MATCHING_CHOICE_NOTE =
  "None of the form's choices matched your saved answer exactly. Pick yours from the list.";
// Fix 1: Fill filled this field (typed, picked, ticked or attached), but the form's own widget
// changed it afterwards, so Apply Pilot couldn't confirm it. The rest of the form was still filled.
export const CHECK_FIELD_NOTE =
  "Apply Pilot filled this, but the form changed it afterwards, so it couldn't be confirmed. Check it before you submit.";

// RELOADED: the form was filled and then reloaded, so the page no longer holds what Fill typed.
export type ExtensionTabPhase = "ARMED" | "FILLING" | "FILLED" | "RELOADED" | "WAITING" | "WRONG_PAGE" | "FAILED" | "COMPLETED";

// WRONG_PAGE on a page the extension has no access to: the employer moved the form to its own site.
export const COMPANY_SITE = "COMPANY_SITE";

// Whether the tab's stored state is still the same Apply press as a Fill's own copy. A newer press in
// the same tab replaces the stored state, and an older Fill that finishes later must not write over it.
export function isSamePress(
  stored: Pick<ExtensionTabState, "runId" | "ticket" | "armedAt"> | null,
  own: Pick<ExtensionTabState, "runId" | "ticket" | "armedAt">
): boolean {
  return stored !== null && stored.runId === own.runId && stored.ticket === own.ticket && stored.armedAt === own.armedAt;
}

// Whether the tab's press has finished and not yet been answered, which is when Yes can be asked.
export function pressOver(state: Pick<ExtensionTabState, "run" | "phase">): boolean {
  return state.run !== null && state.phase !== "COMPLETED" && state.phase !== "ARMED" && state.phase !== "FILLING";
}

export type ExtensionTabState = {
  runId: string;
  ticket: string;
  phase: ExtensionTabPhase;
  run: ArmedRun | null;
  outcome: FillOutcome | null;
  error: string | null;
  fillStarted: boolean;
  // When Apply was pressed (ms), and whether a failed press has been explained on its form.
  armedAt?: number;
  failureNoted?: boolean;
  // When this tab's Fill started (ms), and the document it went to.
  fillStartedAt?: number;
  documentId?: string;
};

export type PanelRowState = "FILLED" | "KEPT_YOURS" | "LEFT_FOR_YOU" | "READY";

export type PanelRow = Readonly<{
  answerId: string;
  question: string;
  value: string | null;
  source: string;
  aiWritten: boolean;
  required: boolean;
  state: PanelRowState;
  // A plain reason the field is left for the user, when there is one worth saying.
  note: string | null;
  // "Save it once" (save-once.ts): left only because nothing is saved or confirmed for it.
  saveOnce: SaveOnceKind | null;
}>;

export type PanelModel = Readonly<{
  title: string;
  tone: "ok" | "wait" | "error" | "idle";
  message: string;
  rows: readonly PanelRow[];
  leftForYou: readonly PanelRow[];
  // Asked only in the run states the server accepts a "Yes" from. In any other, once the press is
  // over, the panel says to mark the job applied on its Apply page instead.
  askDidItGoThrough: boolean;
  markAppliedElsewhere: boolean;
  completed: boolean;
}>;

// The attempt stopped only at its last field, a file whose upload shows the file's name: that
// field is the user's to check (Fix 1's wording), not a Fill that stopped partway.
export function stoppedPartway(outcome: FillOutcome | null): boolean {
  return outcome?.phase === "FILLED" && Boolean(outcome.stoppedCode) && outcome.lastFileUnconfirmed !== true;
}

// The form was filled, but the server never confirmed the record of it (fill-session.ts).
export const UNRECORDED_FILL = "Apply Pilot filled this form but couldn't save its record of it. Check every answer, then press";

// The run states the server completes from (state-machine.ts; a test keeps the two in step).
const COMPLETABLE_RUN_STATES: ReadonlySet<string> = new Set(["READY", "READY_FOR_USER_SUBMISSION"]);

// The run's last known state on the server. A recorded Fill leaves it ready for the user's answer.
function runStateOf(state: ExtensionTabState): string | null {
  // A press that was cut off may have left its Fill open on the server.
  if (state.error === "INTERRUPTED") return "FILLING";
  const outcome = state.outcome;
  if (outcome?.phase === "FILLED") return outcome.unrecorded ? "FILLING" : "READY_FOR_USER_SUBMISSION";
  if (outcome && "runState" in outcome) return outcome.runState;
  return state.run?.state ?? null;
}

const SAVED_ANSWER_CLASSES = new Set([
  "WORK_AUTHORIZATION", "SPONSORSHIP", "AVAILABILITY", "RELOCATION", "COMPENSATION", "DEMOGRAPHIC", "DISABILITY", "VETERAN"
]);
const ONLY_YOU_CLASSES = new Set(["LEGAL_ATTESTATION", "CRIMINAL_HISTORY", "CITIZENSHIP_IMMIGRATION"]);
const WRITTEN_CLASSES = new Set(["EXPERIENCE", "EDUCATION", "SKILL", "UNKNOWN"]);

function hasProposal(answer: PublicPacketAnswer): boolean {
  return answer.proposal !== null && answer.proposal !== undefined;
}

// QA-3's drafts arrive as proposals that require review on a written question; that is the
// only way the owner-safe packet shows AI authorship today.
function isAiWritten(answer: PublicPacketAnswer): boolean {
  return hasProposal(answer) && answer.requiresReview && WRITTEN_CLASSES.has(String(answer.classification));
}

function sourceOf(answer: PublicPacketAnswer): string {
  const classification = String(answer.classification);
  if (ONLY_YOU_CLASSES.has(classification)) return "Only you can answer this";
  if (!hasProposal(answer)) return "No saved answer";
  if (isAiWritten(answer)) return AI_WRITTEN_LABEL;
  if (classification === "CONTACT" || classification === "PROFESSIONAL_LINK") return "Your application details";
  if (SAVED_ANSWER_CLASSES.has(classification)) return "Your saved answer";
  if (classification === "DOCUMENT") return "Your approved documents";
  if (classification === "EXPERIENCE" || classification === "EDUCATION" || classification === "SKILL") return "Your master résumé";
  return "Your saved answer";
}

function valueOf(answer: PublicPacketAnswer): string | null {
  if (answer.sensitive || answer.valueRedacted) return "Hidden (your saved answer)";
  const proposal = answer.proposal as { kind?: unknown; value?: unknown; optionKeys?: unknown } | null;
  if (!proposal) return null;
  if (proposal.kind === "SCALAR" && typeof proposal.value === "string") return proposal.value;
  if (proposal.kind === "BOOLEAN") return proposal.value === true ? "Yes" : "No";
  if (proposal.kind === "OPTIONS" && Array.isArray(proposal.optionKeys)) {
    const labels = proposal.optionKeys
      .map((key) => answer.choices.find((choice) => choice.key === key)?.label)
      .filter((label): label is string => typeof label === "string");
    return labels.length ? labels.join(", ") : null;
  }
  if (proposal.kind === "DOCUMENT_REFERENCE") return "Your approved document";
  return null;
}

// Before a Fill, the rows an extension Fill would type (QA-5, mirroring saved-answer-fill.ts): an
// answer the user approved, a pending one from their own saved answers, a pending AI-written one
// (still marked for them to check), or the run's own approved document (QA-2c). The server has
// the last word: what it leaves shows as "Left for you" after the Fill.
function readyToFill(answer: PublicPacketAnswer): boolean {
  const kind = (answer.proposal as { kind?: unknown } | null)?.kind;
  if (!hasProposal(answer)) return false;
  if (answer.status === "APPROVED") return true;
  if (answer.status !== "PENDING") return false;
  const classification = String(answer.classification);
  if (kind === "DOCUMENT_REFERENCE") return classification === "DOCUMENT" && answer.fieldType === "FILE_UPLOAD";
  return SAVED_ANSWER_FILL_CLASSIFICATIONS.has(classification) ||
    (WRITTEN_ANSWER_FILL_CLASSIFICATIONS.has(classification) && kind === "SCALAR" &&
      (answer.fieldType === "TEXT" || answer.fieldType === "TEXTAREA"));
}

function rowsFor(
  packet: PublicPacket,
  results: Readonly<Record<string, FieldResult>> | null,
  notes: Readonly<Record<string, FieldNote>>
): PanelRow[] {
  return packet.answers.map((answer) => {
    let state: PanelRowState;
    if (results) {
      const result = results[answer.normalizedFieldKey];
      state = result === "FILLED" ? "FILLED" : result === "PRESERVED_EXISTING" ? "KEPT_YOURS" : "LEFT_FOR_YOU";
    } else if (readyToFill(answer)) {
      state = "READY";
    } else {
      state = "LEFT_FOR_YOU";
    }
    return Object.freeze({
      answerId: answer.id,
      question: answer.question?.trim() || "Unlabelled question",
      value: valueOf(answer),
      source: sourceOf(answer),
      aiWritten: isAiWritten(answer),
      required: answer.required,
      state,
      note: state !== "LEFT_FOR_YOU"
        ? null
        : notes[answer.normalizedFieldKey] === "NO_MATCHING_OPTION"
          ? NO_MATCHING_CHOICE_NOTE
          : notes[answer.normalizedFieldKey] === "FIELD_UNVERIFIED"
            ? CHECK_FIELD_NOTE
            : null,
      saveOnce: state === "LEFT_FOR_YOU" ? saveOnceKind(answer) : null
    });
  });
}

// The gates an extension Fill still has after QA-5. Nothing was typed in any of them.
const GATE_COPY: Record<string, string> = {
  FILL_POLICY_DENIED: "Apply Pilot can't fill forms on this site for your account, so nothing was typed. Use the copy-and-paste answers on the Apply page.",
  FILL_REVIEW_REQUIRED: "Apply Pilot hasn't read this form's questions yet, so nothing was typed. Press Apply again on the job's Apply page.",
  FILL_NO_ELIGIBLE_FIELDS: "Apply Pilot has no saved answers for this form, so nothing was typed. The questions are outlined for you. Fill them in, then press the employer's Submit.",
  FILL_ALREADY_IN_PROGRESS: "Apply Pilot is already filling this job's form in another tab. Check that tab. If you closed it, or it was interrupted, press Apply again in about 10 minutes.",
  FILL_STALE: "This job's documents or answers changed. Check them on the Apply page, then press Apply again."
};

// What went wrong, in plain words: what happened, and the one thing to do next. The note on the
// form, the side panel and the popup all say failures through failureMessage, so a code (or the
// browser's own error text) never reaches the user. Nothing was typed in any FILL failure except
// FILL_WRITE_UNCONFIRMED and, perhaps, INTERRUPTED.
export type FailedAction = "FILL" | "RECORD" | "POPUP";

const NEXT_TRY: Record<FailedAction, string> = {
  FILL: "press Apply again",
  RECORD: "press Yes again",
  POPUP: "try again"
};

const COPY_YOUR_ANSWERS = "Use the copy-and-paste answers on the job's Apply page.";
const CANT_READ_FORM = `Apply Pilot can't read this form yet, so nothing was filled. ${COPY_YOUR_ANSWERS}`;
const JOB_CHANGED = "This job changed in Apply Pilot after you opened its Apply page. Refresh that page first, then press Apply again.";

const ANY_FAILURE: Record<string, (next: string) => string> = {
  SIGNED_OUT: (next) => `Sign in to Apply Pilot in this browser, then ${next}.`,
  NOT_INVITED: () => "This account isn't on Apply Pilot's invite list yet. Ask the person who invited you to add your email address.",
  EXTENSION_ORIGIN_REFUSED: () => "Apply Pilot doesn't recognize this copy of the extension. Remove it from Chrome, then add it again from Apply Pilot's website.",
  UNREACHABLE: (next) => `Apply Pilot couldn't be reached. Check your internet connection, then ${next}.`,
  HTTP_429: (next) => `That was too many tries in a short time. Wait a minute, then ${next}.`,
  PRESS_CHANGED: () => "This tab has moved on to another application, so nothing was recorded. Check the panel, then answer again."
};

const FILL_FAILURE: Record<string, string> = {
  // The link carries a 12-hour ticket, so the same link would fail again until the page is refreshed.
  APPLY_TICKET_INVALID: "This Apply link has expired. Refresh the job's Apply page first, then press Apply.",
  RUN_NOT_FOUND: "This application isn't in the Apply Pilot account you're signed in to. Sign in to the account you saved this job with, then press Apply again.",
  RUN_HOST_UNSUPPORTED: `Apply Pilot fills forms on Greenhouse, Lever and Ashby only. ${COPY_YOUR_ANSWERS}`,
  RUN_INVALID_STATE: JOB_CHANGED,
  FORM_NOT_FOUND: "Apply Pilot found no application form on this page, so nothing was filled. Check that the job is still open, then press Apply again.",
  EMPLOYER_AUTH_REQUIRED_UNSUPPORTED: `This page asks for a password, so Apply Pilot left it alone. ${COPY_YOUR_ANSWERS}`,
  FORM_STRUCTURE_UNSUPPORTED: CANT_READ_FORM,
  FORM_INSPECTION_OVERSIZE: CANT_READ_FORM,
  FORM_INSPECTION_INVALID: CANT_READ_FORM,
  FORM_CORRELATION_INVALID: CANT_READ_FORM,
  INTERRUPTED: "Apply Pilot was interrupted before it finished this form. Press Apply again on the job's Apply page.",
  // QA-2c: a write the page couldn't confirm after the résumé was sent to it.
  FILL_WRITE_UNCONFIRMED: "Apply Pilot couldn't confirm what it filled. Check every answer and the attached résumé before you press Submit. Nothing was submitted."
};

const OTHER_FAILURE: Record<FailedAction, string> = {
  FILL: `Apply Pilot couldn't fill this form. Nothing was submitted. ${COPY_YOUR_ANSWERS}`,
  RECORD: "Apply Pilot couldn't record that. Mark it applied on the job's Apply page.",
  POPUP: "Something went wrong in Apply Pilot. Wait a minute, then try again."
};

export function failureMessage(code: string | null, action: FailedAction): string {
  const key = code ?? "";
  // Only a development copy shows the address setting this refuses.
  if (key === "UNSUPPORTED_APP_ORIGIN") return "That isn't an Apply Pilot address. Use Apply Pilot's own address, or one on this computer.";
  const next = NEXT_TRY[action];
  if (ANY_FAILURE[key]) return ANY_FAILURE[key](next);
  if (/^HTTP_5\d\d$/.test(key) || key === "FILL_INTERNAL") return `Apply Pilot had a problem on its side. Wait a minute, then ${next}.`;
  if (action === "FILL" && FILL_FAILURE[key]) return FILL_FAILURE[key];
  if (action === "FILL" && key.endsWith("_STALE")) return JOB_CHANGED;
  return OTHER_FAILURE[action];
}

export function buildPanelModel(state: ExtensionTabState | null): PanelModel {
  if (!state) {
    return Object.freeze({
      title: "Apply Pilot",
      tone: "idle",
      message: "On a job's Apply page in Apply Pilot, press Apply. The form opens here, filled, and this panel shows every answer and where it came from.",
      rows: [],
      leftForYou: [],
      askDidItGoThrough: false,
      markAppliedElsewhere: false,
      completed: false
    });
  }

  const title = state.run ? `${state.run.jobTitle} at ${state.run.company}` : "Apply Pilot";
  const outcome = state.outcome;
  const packet = outcome && "packet" in outcome ? outcome.packet : null;
  // After a reload the page holds none of it, so the rows read as they did before the Fill.
  const done = outcome?.phase === "FILLED" && state.phase !== "RELOADED" ? outcome : null;
  const results = done?.fieldResults ?? null;
  const notes = done?.fieldNotes ?? {};
  const rows = packet ? rowsFor(packet, results, notes) : [];
  const leftForYou = rows.filter((entry) => entry.state === "LEFT_FOR_YOU");
  const over = pressOver(state);
  const completable = COMPLETABLE_RUN_STATES.has(runStateOf(state) ?? "");

  let tone: PanelModel["tone"] = "wait";
  let message: string;
  switch (state.phase) {
    case "ARMED":
    case "FILLING":
      message = "Filling the form…";
      break;
    case "FILLED":
      if (stoppedPartway(outcome)) {
        message = "Apply Pilot stopped partway because the form changed. Check every field, and fill in the rest yourself.";
      } else if (outcome?.phase === "FILLED" && outcome.unrecorded) {
        message = `${UNRECORDED_FILL} the employer's Submit.`;
      } else {
        tone = "ok";
        message = leftForYou.length
          ? `Filled. ${leftForYou.length === 1 ? "One field is" : `${leftForYou.length} fields are`} left for you, outlined on the form. Check the form, then press the employer's Submit.`
          : "Filled. Check the form, then press the employer's Submit.";
      }
      break;
    case "RELOADED":
      message = "This page was reloaded, so the form may be empty again. To fill it again, press Apply again on the job's Apply page.";
      break;
    case "WAITING":
      message = GATE_COPY[outcome?.phase === "WAITING" ? outcome.gate : ""] ?? "Apply Pilot needs something from you before it can fill this form.";
      break;
    case "WRONG_PAGE":
      message = state.error === COMPANY_SITE
        ? "The form opened on the company's own site, which Apply Pilot can't fill yet. Your answers are on the job's Apply page."
        : `This isn't the exact form you opened from Apply Pilot, so nothing was filled. ${COPY_YOUR_ANSWERS}`;
      break;
    case "COMPLETED":
      tone = "ok";
      message = "Recorded as applied. Good luck!";
      break;
    case "FAILED":
    default:
      tone = "error";
      message = failureMessage(state.error, "FILL");
      break;
  }

  return Object.freeze({
    title,
    tone,
    message,
    rows: Object.freeze(rows),
    leftForYou: Object.freeze(leftForYou),
    askDidItGoThrough: over && completable,
    markAppliedElsewhere: over && !completable,
    completed: state.phase === "COMPLETED"
  });
}
