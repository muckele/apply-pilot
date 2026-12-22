import "@/tests/fixtures/dom-globals";
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";

import { ApplicationAnswerVault } from "@/components/application-answer-vault";
import { createDomHarness } from "@/tests/fixtures/dom-harness";

const base = { sensitive: false, isActive: true };
const answers = [
  { ...base, id: "a", category: "EXPERIENCE", question: "Experience with Salesforce", answer: "Ran Salesforce reports.", skills: ["Salesforce", "CRM"] },
  { ...base, id: "b", category: "GENERAL", question: "Why us?", answer: "I like reliable systems.", skills: ["Leftover"] }
];

async function withVault(run: (harness: ReturnType<typeof createDomHarness>, sent: Array<{ method: string; body: Record<string, unknown> }>) => Promise<void>) {
  const sent: Array<{ method: string; body: Record<string, unknown> }> = [];
  const harness = createDomHarness({
    fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ method: String(init?.method), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return new Response("{}", { status: 200 });
    }) as typeof fetch
  });
  Object.assign(harness.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  try {
    await harness.render(React.createElement(ApplicationAnswerVault, { initialAnswers: answers }));
    await run(harness, sent);
  } finally {
    await harness.close();
  }
}
const field = (harness: ReturnType<typeof createDomHarness>, label: string) =>
  [...harness.container.querySelectorAll("label")].find((node) => node.textContent?.startsWith(label))?.querySelector("input, select, textarea") ?? null;

test("an experience answer shows its skills; other answers don't", async () => {
  await withVault(async (harness) => {
    const [experience, general] = [...harness.container.querySelectorAll("article")];
    assert.deepEqual([...experience!.querySelectorAll("[data-skill]")].map((node) => node.textContent), ["Salesforce", "CRM"]);
    assert.equal(general!.querySelectorAll("[data-skill]").length, 0);
    assert.match(harness.text(), /Apply Pilot uses experience answers as facts about you, so write only what's true\. Editing or deleting one doesn't change applications you've already prepared\./u);
  });
});

test("the Skills field is there only for an experience answer, and only then sent", async () => {
  await withVault(async (harness, sent) => {
    assert.equal(field(harness, "Skills") === null, true);
    await harness.click(harness.container.querySelectorAll('[aria-label="Edit answer"]')[0]);
    assert.equal((field(harness, "Skills") as HTMLInputElement).value, "Salesforce, CRM");
    await harness.type(field(harness, "Skills"), "Salesforce,  Sales Cloud, ");
    await harness.click(harness.button("Save changes"));
    await harness.waitForText(/Answer updated\./u);
    await harness.click(harness.container.querySelectorAll('[aria-label="Edit answer"]')[1]);
    assert.equal(field(harness, "Skills") === null, true);
    await harness.click(harness.button("Save changes"));
    assert.deepEqual(sent.map(({ method, body }) => [method, body.category, body.skills]), [
      ["PATCH", "EXPERIENCE", ["Salesforce", "Sales Cloud"]], ["PATCH", "GENERAL", undefined]
    ]);
  });
});
