import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WrittenLimitsList } from "@/components/apply-page/written-limits";
import { loadWrittenLimits, type WrittenLimitLine } from "@/lib/apply-page/load-written-limits";
import { prisma } from "@/lib/prisma";

// Step 5, after a fill: each written question that has a length limit, the limit, and whether the
// answer fits or the question was left for the user. Every question and answer is synthetic.

const ANSWER = "I managed 3,000 Salesforce accounts for a nonprofit.";
const RUN = {
  id: "run-1", userId: "user-1", state: "READY_FOR_USER_SUBMISSION", stateVersion: 7,
  currentFormInspectionVersion: 2, currentAnswerPacketVersion: 3, fillAttemptId: "attempt-2"
};

type FieldSpec = { question: string; helpText?: string; maxLength?: number; fieldType?: string; value?: string; result?: string };

function stubRun(t: TestContext, fields: FieldSpec[], run: Record<string, unknown> | null = RUN) {
  const asked: Array<{ table: string; where: Record<string, unknown> }> = [];
  const stub = (table: "applicationRun" | "applicationRunFormInspection" | "applicationRunAnswer" | "applicationRunStep", method: string, answer: (where: Record<string, unknown>) => unknown) => {
    const delegate = prisma[table] as unknown as Record<string, unknown>;
    const original = delegate[method];
    delegate[method] = async ({ where }: { where: Record<string, unknown> }) => {
      asked.push({ table, where });
      return answer(where);
    };
    t.after(() => { delegate[method] = original; });
  };
  stub("applicationRun", "findFirst", (where) =>
    run && Object.entries(where).every(([key, value]) => run[key] === value) ? run : null);
  stub("applicationRunFormInspection", "findFirst", () => ({
    normalizedSnapshot: {
      forms: [{
        sections: [{
          heading: null,
          fields: fields.map((field, index) => ({
            normalizedFieldKey: `field-${index}`, question: field.question, helpText: field.helpText ?? null, autocomplete: null,
            fieldType: field.fieldType ?? "TEXTAREA", constraints: { maxLength: field.maxLength ?? null }
          }))
        }]
      }]
    }
  }));
  stub("applicationRunAnswer", "findMany", () => fields.map((field, index) => ({
    normalizedFieldKey: `field-${index}`, proposal: field.value ? { kind: "SCALAR", value: field.value } : null
  })));
  stub("applicationRunStep", "findMany", () => fields.flatMap((field, index) => field.result
    ? [{ stepKey: `fill:attempt-2:field-${index}`, redactedValueSummary: field.result }]
    : []));
  return asked;
}

test("each written question with a limit is listed with what the filled answer uses, or as left for the user", async (t) => {
  const asked = stubRun(t, [
    { question: "Describe your Salesforce experience", helpText: "200 characters or less", value: ANSWER, result: "FILLED" },
    { question: "Tell us about a project you led.", helpText: "Max 5 words" },
    { question: "Why do you want this job?", maxLength: 500, value: ANSWER, result: "PRESERVED_EXISTING" },
    { question: "Describe your approach to support.", maxLength: 300, value: ANSWER, result: "FAILED" },
    // A long-answer box the drafter leaves alone still has a limit worth knowing.
    { question: "Do you have CRM experience? (100 characters)" },
    { question: "Tell us about yourself.", value: ANSWER, result: "FILLED" },
    { question: "First name", fieldType: "TEXT", maxLength: 255, value: "Alex", result: "FILLED" }
  ]);
  const loaded = await loadWrittenLimits("user-1", "run-1");
  assert.equal(loaded?.stateVersion, 7);
  assert.deepEqual(loaded?.lines.map(({ question, limit, answer }) => ({ question, limit, answer })), [
    { question: "Describe your Salesforce experience", limit: { characters: 200, words: null }, answer: { characters: ANSWER.length, words: 8 } },
    { question: "Tell us about a project you led.", limit: { characters: null, words: 5 }, answer: null },
    { question: "Why do you want this job?", limit: { characters: 500, words: null }, answer: "KEPT" },
    { question: "Describe your approach to support.", limit: { characters: 300, words: null }, answer: null },
    { question: "Do you have CRM experience? (100 characters)", limit: { characters: 100, words: null }, answer: null }
  ]);
  assert.equal(JSON.stringify(loaded).includes("nonprofit"), false, "the answers themselves are not sent to the page");
  // Every read is the user's own, for this run, its current form read, packet and fill.
  assert.deepEqual(asked, [
    { table: "applicationRun", where: { id: "run-1", userId: "user-1", state: "READY_FOR_USER_SUBMISSION" } },
    { table: "applicationRunFormInspection", where: { runId: "run-1", userId: "user-1", version: 2 } },
    { table: "applicationRunAnswer", where: { runId: "run-1", userId: "user-1", answerPacket: { version: 3 } } },
    { table: "applicationRunStep", where: { runId: "run-1", userId: "user-1", stepKey: { startsWith: "fill:attempt-2:" } } }
  ]);
});

test("another user's run, or one that isn't filled, loads nothing", async (t) => {
  const asked = stubRun(t, [{ question: "Why us?", maxLength: 200 }]);
  assert.equal(await loadWrittenLimits("user-2", "run-1"), null);
  assert.deepEqual(asked.map(({ table }) => table), ["applicationRun"]);
  stubRun(t, [{ question: "Why us?", maxLength: 200 }], { ...RUN, state: "REVIEW_REQUIRED" });
  assert.equal(await loadWrittenLimits("user-1", "run-1"), null);
});

const line = (extra: Partial<WrittenLimitLine> = {}): WrittenLimitLine => ({
  key: "field-0", question: "Describe your Salesforce experience", limit: { characters: 200, words: null }, answer: { characters: 164, words: 30 }, ...extra
});
const shown = (...lines: WrittenLimitLine[]) => [...renderToStaticMarkup(createElement(WrittenLimitsList, { lines })).matchAll(/<li>(.*?)<\/li>/gu)].map((match) => match[1]);

test("the list says the limit, and that the answer fits, is too long, was the user's own or was left for them", () => {
  assert.deepEqual(shown(
    line(),
    line({ key: "1", limit: { characters: null, words: 150 }, answer: { characters: 700, words: 120 } }),
    line({ key: "2", limit: { characters: 1_000, words: 150 }, answer: { characters: 700, words: 120 } }),
    line({ key: "3", answer: { characters: 240, words: 40 } }),
    line({ key: "4", answer: "KEPT" }),
    line({ key: "5", answer: null })
  ), [
    "“Describe your Salesforce experience” takes up to 200 characters. Your answer uses 164.",
    "“Describe your Salesforce experience” takes up to 150 words. Your answer uses 120.",
    "“Describe your Salesforce experience” takes up to 150 words and 1,000 characters. Your answer uses 120 words and 700 characters.",
    "“Describe your Salesforce experience” takes up to 200 characters. Your answer uses 240, so shorten it before you submit.",
    "“Describe your Salesforce experience” takes up to 200 characters. It already had an answer, so nothing was changed.",
    "“Describe your Salesforce experience” takes up to 200 characters. It was left for you."
  ]);
  const html = renderToStaticMarkup(createElement(WrittenLimitsList, { lines: [line()] }));
  assert.match(html, /Apply Pilot keeps whole sentences and never cuts one\./u);
  assert.equal(renderToStaticMarkup(createElement(WrittenLimitsList, { lines: [] })), "");
});

test("a very long question is shortened for the list", async (t) => {
  stubRun(t, [{ question: `Describe ${"your many projects ".repeat(40)}`, maxLength: 200 }]);
  const question = (await loadWrittenLimits("user-1", "run-1"))!.lines[0].question;
  assert.ok(question.length <= 161, String(question.length));
  assert.match(question, /(?:your|many|projects)…$/u);
});
