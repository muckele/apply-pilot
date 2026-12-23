// The short "what happens next" note shown before Apply Now opens the employer's form, for the
// first few presses only: Apply Pilot fills the form; the user checks it and presses Submit.
// The count lives in this browser's storage; change APPLY_NOW_EXPLAINER_SHOWS to show it more or less.

export const APPLY_NOW_EXPLAINER_SHOWS = 3;
export const APPLY_NOW_EXPLAINER_KEY = "apply-pilot:apply-now-explainer-shown";

export const APPLY_NOW_EXPLAINER = Object.freeze({
  title: "Here's what happens",
  body: "Apply Pilot opens the employer's form and fills it out with your answers. Then you check every answer and press the employer's Submit yourself. Apply Pilot never submits for you.",
  ok: "OK"
});

type CountStore = Pick<Storage, "getItem" | "setItem">;

function shownCount(storage: CountStore | null): number {
  if (!storage) return 0;
  try {
    const count = Number.parseInt(storage.getItem(APPLY_NOW_EXPLAINER_KEY) ?? "0", 10);
    return Number.isFinite(count) && count > 0 ? count : 0;
  } catch {
    return 0;
  }
}

// Without storage the note can't be counted, so it shows every time rather than never.
export function shouldShowApplyNowExplainer(storage: CountStore | null): boolean {
  return shownCount(storage) < APPLY_NOW_EXPLAINER_SHOWS;
}

export function recordApplyNowExplainerShown(storage: CountStore | null): void {
  if (!storage) return;
  try {
    storage.setItem(APPLY_NOW_EXPLAINER_KEY, String(Math.min(shownCount(storage) + 1, APPLY_NOW_EXPLAINER_SHOWS)));
  } catch {
    // Storage full or blocked: the note shows again next time, which is harmless.
  }
}
