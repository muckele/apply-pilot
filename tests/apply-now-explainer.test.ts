import assert from "node:assert/strict";
import test from "node:test";

import {
  APPLY_NOW_EXPLAINER,
  APPLY_NOW_EXPLAINER_KEY,
  APPLY_NOW_EXPLAINER_SHOWS,
  recordApplyNowExplainerShown,
  shouldShowApplyNowExplainer
} from "@/lib/apply-page/apply-now-explainer";

function memory(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [[APPLY_NOW_EXPLAINER_KEY, initial]]);
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

test("the Apply Now note shows for the first few presses, then stops", () => {
  const store = memory();
  for (let shown = 0; shown < APPLY_NOW_EXPLAINER_SHOWS; shown += 1) {
    assert.equal(shouldShowApplyNowExplainer(store), true);
    recordApplyNowExplainerShown(store);
  }
  assert.equal(shouldShowApplyNowExplainer(store), false);
  recordApplyNowExplainerShown(store);
  assert.equal(store.values.get(APPLY_NOW_EXPLAINER_KEY), String(APPLY_NOW_EXPLAINER_SHOWS), "the count stops at the limit");
});

test("without working storage the note still shows, and nothing throws", () => {
  assert.equal(shouldShowApplyNowExplainer(null), true);
  recordApplyNowExplainerShown(null);
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(shouldShowApplyNowExplainer(broken), true);
  assert.doesNotThrow(() => recordApplyNowExplainerShown(broken));
  assert.equal(shouldShowApplyNowExplainer(memory("not a number")), true);
  assert.equal(shouldShowApplyNowExplainer(memory("-4")), true);
});

test("the note says Apply Pilot fills the form and the user checks it and submits", () => {
  assert.match(APPLY_NOW_EXPLAINER.body, /fills it out/u);
  assert.match(APPLY_NOW_EXPLAINER.body, /press the employer's Submit yourself/u);
  assert.match(APPLY_NOW_EXPLAINER.body, /never submits for you/u);
  assert.equal(APPLY_NOW_EXPLAINER.ok, "OK");
});
