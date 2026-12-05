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

export type ExtensionTabPhase = "ARMED" | "FILLING" | "FILLED" | "WAITING" | "WRONG_PAGE" | "FAILED" | "COMPLETED";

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
  askDidItGoThrough: boolean;
  completed: boolean;
  // Developer details, folded away below the answers: the stop's code, and why a sent file's chip
  // didn't count (closed codes, never an answer). Empty when there is nothing to say.
  developerDetails: readonly string[];
}>;

// The attempt stopped only at its last field, a file whose upload shows the file's name: that
// field is the user's to check (Fix 1's wording), not a Fill that stopped partway.
export function stoppedPartway(outcome: FillOutcome | null): boolean {
  return outcome?.phase === "FILLED" && Boolean(outcome.stoppedCode) && outcome.lastFileUnconfirmed !== true;
}

function developerDetailsFor(outcome: FillOutcome | null, packet: PublicPacket | null): string[] {
  if (outcome?.phase !== "FILLED") return [];
  const details: string[] = [];
  if (outcome.stoppedCode) details.push(`Stopped: ${outcome.stoppedCode}`);
  for (const [key, check] of Object.entries(outcome.fieldChecks ?? {})) {
    const question = packet?.answers.find((answer) => answer.normalizedFieldKey === key)?.question?.trim() || "A file";
    details.push(`${question}: file check ${check}`);
  }
  return details;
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
  FILL_ALREADY_IN_PROGRESS: "Apply Pilot is already filling this job's form in another tab. Check that tab. If you closed it, press Apply again in about 10 minutes.",
  FILL_STALE: "This job's documents or answers changed. Check them on the Apply page, then press Apply again."
};

const FAILURE_COPY: Record<string, string> = {
  SIGNED_OUT: "Sign in to Apply Pilot in this browser, then press Apply again.",
  APPLY_TICKET_INVALID: "This Apply link has expired. Press Apply again on the job's Apply page.",
  RUN_NOT_FOUND: "This application isn't in your Apply Pilot account.",
  RUN_HOST_UNSUPPORTED: "Apply Pilot fills forms on Greenhouse, Lever and Ashby only. Use the copy-and-paste answers on the Apply page.",
  // QA-2c: a write the page couldn't confirm after the résumé was sent to it.
  FILL_WRITE_UNCONFIRMED: "Apply Pilot couldn't confirm what it filled. Check every answer and the attached résumé before you press Submit. Nothing was submitted."
};

export function buildPanelModel(state: ExtensionTabState | null): PanelModel {
  if (!state) {
    return Object.freeze({
      title: "Apply Pilot",
      tone: "idle",
      message: "On a job's Apply page in Apply Pilot, press Apply. The form opens here, filled, and this panel shows every answer and where it came from.",
      rows: [],
      leftForYou: [],
      askDidItGoThrough: false,
      completed: false,
      developerDetails: []
    });
  }

  const title = state.run ? `${state.run.jobTitle} at ${state.run.company}` : "Apply Pilot";
  const outcome = state.outcome;
  const packet = outcome && "packet" in outcome ? outcome.packet : null;
  const results = outcome?.phase === "FILLED" ? outcome.fieldResults : null;
  const notes = outcome?.phase === "FILLED" ? outcome.fieldNotes ?? {} : {};
  const rows = packet ? rowsFor(packet, results, notes) : [];
  const leftForYou = rows.filter((entry) => entry.state === "LEFT_FOR_YOU");
  const armed = state.run !== null;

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
      } else {
        tone = "ok";
        message = leftForYou.length
          ? `Filled. ${leftForYou.length === 1 ? "One field is" : `${leftForYou.length} fields are`} left for you, outlined on the form. Check the form, then press the employer's Submit.`
          : "Filled. Check the form, then press the employer's Submit.";
      }
      break;
    case "WAITING":
      message = GATE_COPY[outcome?.phase === "WAITING" ? outcome.gate : ""] ?? "Apply Pilot needs something from you before it can fill this form.";
      break;
    case "WRONG_PAGE":
      message = "This isn't the exact form you opened from Apply Pilot, so nothing was filled. The employer may have moved it; use the copy-and-paste answers on the Apply page.";
      break;
    case "COMPLETED":
      tone = "ok";
      message = "Recorded as applied. Good luck!";
      break;
    case "FAILED":
    default:
      tone = "error";
      message = FAILURE_COPY[state.error ?? ""] ??
        `Apply Pilot couldn't fill this form (${state.error ?? "unknown"}). Nothing was submitted. Use the copy-and-paste answers on the Apply page.`;
      break;
  }

  return Object.freeze({
    title,
    tone,
    message,
    rows: Object.freeze(rows),
    leftForYou: Object.freeze(leftForYou),
    askDidItGoThrough: armed && state.phase !== "COMPLETED" && state.phase !== "ARMED" && state.phase !== "FILLING",
    completed: state.phase === "COMPLETED",
    developerDetails: Object.freeze(developerDetailsFor(outcome, packet))
  });
}
