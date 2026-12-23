import { APPLY_PAGE_GONE } from "@/lib/apply-page/apply-page-check";
import { isPreparedAndUnfilled } from "@/lib/apply-page/prepared-run-currentness";
import { comingSoonPlatform } from "@/lib/browser-extension/coming-soon-platforms";

// The Apply page's guide is the one-press flow (Quick Apply, D039): press Apply, the extension
// fills the form, the user checks it and presses the employer's Submit. The companion's ten-step
// guide stays on its own control page (lib/assisted-apply/control-steps.ts), folded away here.
export const APPLY_STEP_NAMES = {
  1: "Your match",
  2: "Your experience",
  3: "Your documents",
  4: "Prepare",
  5: "Apply",
  6: "Record it",
} as const;

export type ApplyStepNumber = keyof typeof APPLY_STEP_NAMES;

export const APPLY_STEP_NUMBERS: readonly ApplyStepNumber[] = [1, 2, 3, 4, 5, 6];

export function applyStepHeading(step: ApplyStepNumber): string {
  return `Step ${step} of ${APPLY_STEP_NUMBERS.length} · ${APPLY_STEP_NAMES[step]}`;
}

export type ApplyProgressInput = {
  hasMasterResume: boolean;
  /** The job has a shown fit estimate (any basis but OUT_OF_DATE). */
  hasCurrentMatch: boolean;
  /** The shown estimate is out of date (basis OUT_OF_DATE): step 1 says Update my score. */
  matchOutOfDate?: boolean;
  /** That estimate is bound to the user's saved review (basis REVIEWED_EVIDENCE). */
  reviewSaved: boolean;
  resumeAttached: boolean;
  coverAttached: boolean;
  coverRequired: boolean;
  /** This server runs application automation. Without it, steps 4 to 10 are "Apply on my own". */
  automationAvailable: boolean;
  run: { state: string; companionState: string | null; stateVersion?: number } | null;
  /** The prepared run's résumé, cover letter or job link changed after Prepare, so it has to be prepared again. */
  runOutOfDate: boolean;
  /** The employer's form page answered 404 or 410, so Apply can't open it (only the Apply page checks). */
  applyPageGone?: boolean;
  /** False when the employer's form is on a site the extension can't fill, so nothing promises it will. */
  siteSupported?: boolean;
  /** The employer form's host, so step 5 can name a site that's coming soon (Workday, iCIMS, Taleo). */
  applyHost?: string;
  applied: boolean;
};

export type ApplyProgress = {
  current: ApplyStepNumber;
  steps: Array<{ number: ApplyStepNumber; name: string; state: "done" | "now" | "later" }>;
  now: string;
  next: string | null;
  /** Without application automation, from step 4 on the way to apply is "Apply on my own". */
  applyOnYourOwn: boolean;
};

const NOW_TEXT: Record<ApplyStepNumber, string> = {
  1: "Check my match",
  2: "Write a line for anything your résumé doesn't show, then Update my score",
  3: "Write my résumé and cover letter, review them",
  4: "Fix anything on the ready list, then Allow and prepare",
  5: "Press Apply. The employer's form opens in a new tab and fills itself. Check it, then press the employer's Submit.",
  6: "Confirm what you sent.",
};

const CANT_FILL_NOW =
  "Apply Pilot can't fill this site yet. Press Apply to open the employer's form, copy your answers from Apply on my own, then press the employer's Submit.";

// A site on the roadmap: say which one, that it's coming, and to apply directly for now.
function cantFillNow(applyHost: string | undefined): string {
  const platform = comingSoonPlatform(applyHost);
  return platform
    ? `Apply Pilot can't fill ${platform} forms yet. ${platform} is coming soon, so apply directly for now: press Apply to open the employer's form, copy your answers from Apply on my own, then press the employer's Submit.`
    : CANT_FILL_NOW;
}

// Step 5's status line, as the run moves while the user is in the employer's tab.
const FILLING_NOW = "Apply Pilot is filling the employer's form in the other tab.";
const FILLED_NOW = "Filled. Check the form in the other tab, finish anything left, then press the employer's Submit yourself.";

const STOPPED_NOW = "This application was stopped. Prepare it again to start over.";
const OUT_OF_DATE_NOW = "Your résumé, cover letter or this job's link changed after Prepare. Press Prepare again.";
const ON_YOUR_OWN_NOW = "Apply on your own with your documents: open Apply on my own.";
const UPDATE_MATCH_NOW = "Update my score";

// Runs that are prepared or further along. CANCELLED is handled before this (it sends the user back to step 4).
const PREPARED_STATES: ReadonlySet<string> = new Set([
  "READY",
  "REVIEW_REQUIRED",
  "FILLING",
  "READY_FOR_USER_SUBMISSION",
  "COMPLETED_BY_USER"
]);

function applyStepNow(run: NonNullable<ApplyProgressInput["run"]>, siteSupported: boolean, applyHost?: string): string {
  if (run.state === "READY_FOR_USER_SUBMISSION" || run.companionState === "HUMAN_ONLY") return FILLED_NOW;
  if (run.state === "FILLING") return FILLING_NOW;
  return siteSupported ? NOW_TEXT[5] : cantFillNow(applyHost);
}

// A prepared run waiting for Apply whose documents changed since: back to step 4 to prepare again.
function preparedButOutOfDate(input: ApplyProgressInput): boolean {
  return input.runOutOfDate && isPreparedAndUnfilled(input.run?.state);
}

function currentStep(input: ApplyProgressInput): ApplyStepNumber {
  if (!input.hasMasterResume || !input.hasCurrentMatch) return 1;
  if (!input.reviewSaved) return 2;
  if (!(input.resumeAttached && (input.coverAttached || !input.coverRequired))) return 3;
  if (!input.run || !PREPARED_STATES.has(input.run.state) || preparedButOutOfDate(input)) return 4;
  return 5;
}

function allDone(now: string): ApplyProgress {
  return {
    current: 6,
    steps: APPLY_STEP_NUMBERS.map((number) => ({
      number,
      name: APPLY_STEP_NAMES[number],
      state: "done" as const,
    })),
    now,
    next: null,
    applyOnYourOwn: false,
  };
}

export function deriveApplyProgress(input: ApplyProgressInput): ApplyProgress {
  if (input.applied) return allDone("You applied. Nothing left to do.");
  if (input.run?.state === "COMPLETED_BY_USER") return allDone("You applied. Nothing left to do.");
  const current = currentStep(input);
  const applyOnYourOwn = !input.automationAvailable && current >= 4;
  const nextNumber = applyOnYourOwn ? undefined : APPLY_STEP_NUMBERS.find((n) => n === current + 1);
  return {
    current,
    steps: APPLY_STEP_NUMBERS.map((number) => ({
      number,
      name: APPLY_STEP_NAMES[number],
      state: number < current ? ("done" as const) : number === current ? ("now" as const) : ("later" as const),
    })),
    now: !input.hasMasterResume
      ? "Add your master résumé first, so Apply Pilot can check your match."
      : input.applyPageGone && current >= 4
        ? APPLY_PAGE_GONE
      : applyOnYourOwn
        ? ON_YOUR_OWN_NOW
        : current === 4 && input.run?.state === "CANCELLED"
          ? STOPPED_NOW
          : current === 4 && preparedButOutOfDate(input)
            ? OUT_OF_DATE_NOW
          : current === 5 && input.run
            ? applyStepNow(input.run, input.siteSupported ?? true, input.applyHost)
            : current === 1 && input.matchOutOfDate
              ? UPDATE_MATCH_NOW
              : NOW_TEXT[current],
    next: nextNumber ? APPLY_STEP_NAMES[nextNumber] : null,
    applyOnYourOwn,
  };
}
