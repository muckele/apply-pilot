import { questionsLeftForYou } from "@/lib/browser-extension/fill-session";
import {
  PAGE_NOTE_MAX_LABEL,
  PAGE_NOTE_MAX_LABELS,
  type PageNote
} from "@/lib/browser-extension/messages";
import { buildPanelModel, type ExtensionTabState } from "@/lib/browser-extension/panel-model";

// The note Apply Pilot shows on the employer's form after a Fill, so the user sees what happened
// without opening the side panel (Chrome opens a side panel only on a click). This is the model,
// bundled into the service worker; page-note-dom.ts renders it, in dist/page-note.js.
//
// It carries counts and question labels only, never an answer, and its one button only hides it.
// "Did it go through?" stays in the side panel and the app.

function count(value: number, one: string, many: string): string {
  return `${value} ${value === 1 ? one : many}`;
}

// Text direction controls in a label (which comes from the employer's page) could reorder what
// Apply Pilot's note appears to say.
const DIRECTION_CONTROLS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

function labels(questions: readonly string[]): string[] {
  const trimmed = questions.map((question) => {
    const clean = question.replace(DIRECTION_CONTROLS, "").replace(/\s+/g, " ").trim();
    return clean.length > PAGE_NOTE_MAX_LABEL ? `${clean.slice(0, PAGE_NOTE_MAX_LABEL - 1)}…` : clean;
  });
  if (trimmed.length <= PAGE_NOTE_MAX_LABELS) return trimmed;
  const shown = trimmed.slice(0, PAGE_NOTE_MAX_LABELS - 1);
  return [...shown, `and ${trimmed.length - shown.length} more`];
}

const NONE: readonly string[] = Object.freeze([]);

export function buildPageNote(state: ExtensionTabState | null): PageNote | null {
  if (!state) return null;
  const outcome = state.outcome;
  switch (state.phase) {
    case "FILLED": {
      if (outcome?.phase !== "FILLED") return null;
      const left = questionsLeftForYou(outcome.packet, outcome.fieldResults);
      // The answers Apply Pilot wrote and typed here: named on the form as well as in the side
      // panel, so nobody submits them unchecked for want of opening the panel.
      const written = Object.freeze(labels(buildPanelModel(state).rows
        .filter((row) => row.aiWritten && row.state === "FILLED")
        .map((row) => row.question)));
      if (outcome.stoppedCode) {
        return Object.freeze({
          tone: "wait",
          message: "Apply Pilot stopped partway because the form changed. Check every field, fill in the rest yourself, then press Submit.",
          leftForYou: Object.freeze(labels(left)),
          writtenByApplyPilot: written
        });
      }
      const filled = Object.values(outcome.fieldResults).filter((result) => result === "FILLED").length;
      const opening = filled === 0 ? "Apply Pilot didn't need to fill any answers here." : `Apply Pilot filled ${count(filled, "answer", "answers")}.`;
      const remaining = left.length === 0
        ? ""
        : left.length === 1
          ? " 1 is left for you; it's outlined."
          : ` ${left.length} are left for you; they're outlined.`;
      return Object.freeze({
        tone: "ok",
        message: `${opening}${remaining} Check everything, then press Submit.`,
        leftForYou: Object.freeze(labels(left)),
        writtenByApplyPilot: written
      });
    }
    case "WAITING":
    case "WRONG_PAGE":
      return Object.freeze({ tone: "wait", message: buildPanelModel(state).message, leftForYou: NONE, writtenByApplyPilot: NONE });
    case "FAILED":
      return Object.freeze({ tone: "error", message: buildPanelModel(state).message, leftForYou: NONE, writtenByApplyPilot: NONE });
    default:
      return null;
  }
}
