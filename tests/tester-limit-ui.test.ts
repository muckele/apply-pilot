import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { TesterFeedbackForm } from "@/components/tester-limit/tester-feedback-form";
import { TesterLimitNotice } from "@/components/tester-limit/tester-limit-notice";
import { TesterThankYou } from "@/components/tester-limit/tester-thank-you";
import { readTesterLimitConfig } from "@/lib/tester-limit/config";
import { TESTER_FEEDBACK_QUESTIONS, TESTER_FINAL_NOTE_LABEL } from "@/lib/tester-limit/questions";
import { resolveTesterLimitState } from "@/lib/tester-limit/state";

const config = readTesterLimitConfig({});

function state(applied: number, feedback = false) {
  return resolveTesterLimitState({
    config, exempt: false, applied, feedbackSubmittedAt: feedback ? new Date() : null, finishedAt: null
  });
}

// Text as the browser shows it, entities decoded.
function text(html: string) {
  return html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
}

test("the thank-you screen thanks the tester and links to their applications and the feedback form", () => {
  const html = renderToStaticMarkup(createElement(TesterThankYou, { state: state(20, true) }));
  assert.match(html, /<h1[^>]*>Thank you for your assistance<\/h1>/);
  assert.match(text(html), /You finished your 20 test applications/);
  assert.match(text(html), /Apply Pilot has stopped finding new jobs and filling in new applications\./);
  // The free month at launch is earned (draft wording for review), and nothing says Apply Pilot submits applications.
  assert.match(text(html), /You've earned one free month when Apply Pilot launches\./);
  assert.doesNotMatch(text(html), /starting new applications for you/);
  assert.match(html, /href="\/applications"/);
  assert.match(html, /href="\/feedback"/);
});

test("at 10 without feedback, the notice asks for the form; otherwise it shows the progress line", () => {
  const paused = text(renderToStaticMarkup(createElement(TesterLimitNotice, { state: state(10) })));
  assert.match(paused, /You've used your first 10 test applications\. Answer a few quick questions to unlock 10 more\./);
  assert.match(paused, /10 of 20 test applications used/);
  assert.match(renderToStaticMarkup(createElement(TesterLimitNotice, { state: state(10) })), /href="\/feedback"/);

  assert.equal(text(renderToStaticMarkup(createElement(TesterLimitNotice, { state: state(12, true) }))), "12 of 20 test applications used.");
  const off = resolveTesterLimitState({ config, exempt: true, applied: 12, feedbackSubmittedAt: null, finishedAt: null });
  assert.equal(renderToStaticMarkup(createElement(TesterLimitNotice, { state: off })), "");
});

test("the feedback form asks every configured question, and the final note only when shown", () => {
  const props = { initialAnswers: null, submitted: false, initialFinalNote: null };
  const router = { refresh() {}, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
  const render = (showFinalNote: boolean) => text(renderToStaticMarkup(createElement(
    AppRouterContext.Provider, { value: router as never }, createElement(TesterFeedbackForm, { ...props, showFinalNote })
  )));
  const form = render(false);
  for (const question of TESTER_FEEDBACK_QUESTIONS) assert.ok(form.includes(question.label), question.label);
  assert.equal(form.includes(TESTER_FINAL_NOTE_LABEL), false);
  assert.equal(TESTER_FINAL_NOTE_LABEL, "Anything else you want to tell us now that you've finished?");
  assert.doesNotMatch(TESTER_FINAL_NOTE_LABEL, /\d/);
  const finished = render(true);
  assert.ok(finished.includes(TESTER_FINAL_NOTE_LABEL));
});

test("the Jobs page shows the thank-you in place of jobs, and the Apply page shows the notice", () => {
  const jobs = readFileSync("app/(product)/jobs/page.tsx", "utf8");
  assert.match(jobs, /if \(testerLimit\.status === "finished"\) return <TesterThankYou state=\{testerLimit\} \/>;/);
  assert.match(jobs, /<TesterLimitNotice state=\{testerLimit\} \/>/);
  const apply = readFileSync("app/(product)/jobs/[id]/apply/page.tsx", "utf8");
  assert.match(apply, /<TesterLimitNotice state=\{testerLimit\} \/>/);
});

test("the Apply page's Prepare step explains the tester limit's refusals instead of asking to sign in again", () => {
  const prepare = readFileSync("components/apply-page/prepare-step.tsx", "utf8");
  assert.match(prepare, /if \(code !== null && TESTER_LIMIT_COPY\[code\]\) return TESTER_LIMIT_COPY\[code\];/);
});
