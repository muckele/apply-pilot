import assert from "node:assert/strict";
import { test } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ApplyButton } from "@/components/apply-page/apply-button";
import { APPLY_SENDS_TO_GEMINI } from "@/lib/apply-page/ai-data-copy";

// The Apply press is the user's confirmation for drafting the form's written questions with
// Gemini (D039, QA-3 follow-up item 3), so the button says what it sends before it is pressed.

test("the Apply button says what pressing it sends to Google Gemini, and that it costs nothing extra", () => {
  const html = renderToStaticMarkup(createElement(ApplyButton, { href: "/apply-go/run?t=1.x", jobId: "job-1", onOpened: () => {} }));
  const text = html.replace(/<[^>]+>/gu, "").replace(/&#x27;|&apos;/gu, "'");
  assert.ok(text.includes(APPLY_SENDS_TO_GEMINI), text);
  assert.match(text, /Google Gemini/u);
  assert.match(text, /no extra charge/u);
  // The marker is in the side panel, so that is where the copy says it is.
  assert.match(text, /side panel marks each one/u);
  assert.match(text, /Written by Apply Pilot — check it/u);
});

test("what Apply sends names the form's written questions, the user's own facts and the saved experience answers that match", () => {
  assert.match(APPLY_SENDS_TO_GEMINI, /written questions/u);
  assert.match(APPLY_SENDS_TO_GEMINI, /résumé/u);
  assert.match(APPLY_SENDS_TO_GEMINI, /lines you added for this job/u);
  assert.match(APPLY_SENDS_TO_GEMINI, /skills you chose to stress/u);
  // D041: a saved answer goes only when it is about experience and a question on the form names its skill.
  assert.match(APPLY_SENDS_TO_GEMINI, /saved experience answers that match/u);
  assert.equal(APPLY_SENDS_TO_GEMINI.match(/saved/gu)?.length, 1, "no other saved answers");
  // Contact details and the personal answers are never sent.
  assert.doesNotMatch(APPLY_SENDS_TO_GEMINI, /contact|email|phone|authori[sz]ation|sponsor|salary|\bpay\b|gender|race|disab|veteran/iu);
});

test("the Apply button says the user's other saved answers stay out", () => {
  const html = renderToStaticMarkup(createElement(ApplyButton, { href: "/apply-go/run?t=1.x", jobId: "job-1", onOpened: () => {} }));
  assert.match(html, /Your other saved answers aren&#x27;t sent\./u);
});
