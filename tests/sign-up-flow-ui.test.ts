import "@/tests/fixtures/dom-globals";

import assert from "node:assert/strict";
import { test } from "node:test";

import { createElement } from "react";

import { SignUpFlow } from "@/components/sign-up/sign-up-flow";
import { buildApplicationDetailsView } from "@/lib/application-details";
import type { SignUpAnswers } from "@/lib/sign-up/answers";
import type { SignUpServerState } from "@/lib/sign-up/store";
import { createDomHarness, type DomHarness } from "@/tests/fixtures/dom-harness";

type Request = { url: string; method: string; body: unknown };
type Handler = (request: Request) => { status?: number; body: unknown } | undefined;

const LOCAL_KEY = "apply-pilot:sign-up:v1";

function serverState(overrides: Partial<SignUpServerState> = {}, answers: SignUpAnswers = {}): SignUpServerState {
  return {
    answers,
    masterResume: null,
    details: buildApplicationDetailsView({ contactInfo: null, rows: [] }),
    termsAccepted: false,
    account: { name: "Sam Example", email: "sam@example.test" },
    ...overrides
  };
}

async function mountFlow(options: {
  signedIn?: boolean;
  initial?: SignUpServerState | null;
  local?: Record<string, unknown>;
  handler?: Handler;
} = {}) {
  const requests: Request[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = {
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body ?? null
    };
    requests.push(request);
    const reply = options.handler?.(request) ?? { body: { changed: true } };
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "content-type": "application/json" }
    });
  }) as typeof fetch;
  const harness = createDomHarness({ url: "https://app.example.com/signup", fetch: fetchImpl });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: harness.window.localStorage });
  if (options.local) harness.window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ v: 1, answers: {}, ...options.local }));
  const signedIn = options.signedIn ?? false;
  await harness.render(
    createElement(SignUpFlow, {
      initial: signedIn ? options.initial ?? serverState() : null,
      signedIn,
      googleConfigured: true,
      startGoogle: async () => {}
    })
  );
  return { harness, requests };
}

function question(harness: DomHarness) {
  return harness.container.querySelector("h1")?.textContent ?? "";
}

function pressed(harness: DomHarness, name: string) {
  return harness.button(name).getAttribute("aria-pressed");
}

const saves = (requests: Request[]) => requests.filter((request) => request.method === "PATCH").map((request) => request.body);

test("tapping a work status moves straight to the next question", async () => {
  const { harness } = await mountFlow();
  assert.equal(question(harness), "What's your work status right now?");
  await harness.click(harness.button("Employed"));
  assert.equal(question(harness), "Where are you in your job search?");
  await harness.close();
});

test("Back returns to the earlier question with its answer still chosen", async () => {
  const { harness } = await mountFlow();
  await harness.click(harness.button("Employed"));
  await harness.click(harness.button("Back"));
  assert.equal(question(harness), "What's your work status right now?");
  assert.equal(pressed(harness, "Employed"), "true");
  assert.equal(harness.maybeButton("Back"), undefined, "the first screen has no Back");
  await harness.close();
});

test("the progress bar names the four chapters and marks the current one", async () => {
  const { harness } = await mountFlow();
  const steps = [...harness.container.querySelectorAll(".signup-progress li")];
  assert.deepEqual(steps.map((step) => step.textContent), ["Where you are", "What you want", "Your background", "Questions employers ask"]);
  assert.equal(steps[0].getAttribute("aria-current"), "step");
  assert.doesNotMatch(harness.text(), /step \d+ of \d+/iu);
  await harness.close();
});

test("priorities allow at most three", async () => {
  const { harness } = await mountFlow({ local: { step: "priorities" } });
  for (const name of ["Move up", "Higher pay", "Stability"]) await harness.click(harness.button(name));
  await harness.click(harness.button("Remote work"));
  assert.equal(pressed(harness, "Remote work"), "false");
  assert.match(harness.text(), /Pick up to 3/u);
  await harness.close();
});

test("screen 4 echoes the priorities, and Google stays off until the person ticks the terms box", async () => {
  const { harness } = await mountFlow({ local: { step: "priorities" } });
  await harness.click(harness.button("Move up"));
  await harness.click(harness.button("Higher pay"));
  await harness.click(harness.button("Continue"));
  assert.equal(question(harness), "Save your answers and see your matches.");
  assert.match(harness.text(), /Got it: a move up and higher pay\./u);
  const terms = harness.container.querySelector<HTMLInputElement>("input[type=checkbox]");
  assert.equal(terms?.checked, false);
  assert.equal(harness.button("Continue with Google").disabled, true);
  await harness.check(terms);
  assert.equal(harness.button("Continue with Google").disabled, false);
  assert.equal(harness.maybeButton("Skip"), undefined, "the email is the one answer that can't be skipped");
  assert.equal(harness.container.querySelectorAll("input[type=checkbox]").length, 1, "no newsletter box");
  await harness.close();
});

test("a reload resumes on the same screen with the answers kept", async () => {
  const { harness } = await mountFlow({ local: { step: "priorities", answers: { workStatus: "STUDENT", priorities: ["FIRST_JOB"] } } });
  assert.equal(question(harness), "What are you looking for in your next move?");
  assert.equal(pressed(harness, "First full-time job"), "true");
  await harness.click(harness.button("Back"));
  await harness.click(harness.button("Back"));
  assert.equal(pressed(harness, "Student / first job"), "true");
  await harness.close();
});

test("after Google sign-in, the ticked terms box is saved and the flow moves on to roles", async () => {
  const { harness, requests } = await mountFlow({
    signedIn: true,
    local: { step: "save", termsAcceptedAt: "2026-12-01T10:00:00.000Z" }
  });
  await harness.waitForText(/What roles do you want\?/u);
  assert.deepEqual(saves(requests), [{ screen: "save", termsAccepted: true }]);
  await harness.close();
});

test("the saved roles appear in their saved order, and confirming them moves on", async () => {
  const { harness, requests } = await mountFlow({
    signedIn: true,
    initial: serverState({ termsAccepted: true }, { roles: ["Data Analyst", "Analytics Engineer"] }),
    local: { step: "roles" }
  });
  const chips = [...harness.container.querySelectorAll(".signup-chip-selected")].map((chip) => chip.textContent?.replace(/Remove.*$/u, ""));
  assert.deepEqual(chips, ["Data Analyst", "Analytics Engineer"]);
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/Where do you want to work\?/u);
  assert.deepEqual(saves(requests), [{ screen: "roles", roles: ["Data Analyst", "Analytics Engineer"] }]);
  await harness.close();
});

test("salary starts empty for a new user", async () => {
  const { harness } = await mountFlow({ signedIn: true, initial: serverState({ termsAccepted: true }), local: { step: "salary" } });
  const inputs = [...harness.container.querySelectorAll<HTMLInputElement>("input[inputmode=numeric]")];
  assert.equal(inputs.length, 2);
  assert.ok(inputs.every((input) => input.value === ""));
  await harness.close();
});

test("a failed save keeps the person on the screen with the server's reason", async () => {
  const { harness } = await mountFlow({
    signedIn: true,
    initial: serverState({ termsAccepted: true }, { salaryMin: 120_000, salaryMax: 100_000 }),
    local: { step: "salary" },
    handler: (request) =>
      request.method === "PATCH" ? { status: 422, body: { error: "The lowest salary can't be more than the highest." } } : undefined
  });
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/The lowest salary can't be more than the highest\./u);
  assert.equal(question(harness), "What salary are you aiming for?");
  await harness.close();
});

test("the job count is real: boards checked, then the number found, with the person's answers repeated back", async () => {
  let batches = 0;
  const { harness, requests } = await mountFlow({
    signedIn: true,
    initial: serverState({ termsAccepted: true }, { roles: ["Data Analyst"], workStyle: "REMOTE" }),
    local: { step: "salary" },
    handler: (request) => {
      if (request.url === "/api/sign-up/matches" && request.method === "POST") {
        batches += 1;
        return { body: batches === 1 ? { checked: 6, total: 12, matchCount: 1 } : { checked: 12, total: 12, matchCount: 4 } };
      }
      return undefined;
    }
  });
  await harness.type(harness.container.querySelector("input[name=salaryMin]"), "70000");
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/We found 4 jobs that match/u);
  assert.match(harness.text(), /Checked 12 of 12 company job boards/u);
  assert.match(harness.text(), /Data Analyst · Remote · \$70,000\+/u);
  assert.deepEqual(saves(requests), [{ screen: "salary", salaryMin: 70_000, salaryMax: null }]);
  assert.deepEqual(
    requests.filter((request) => request.url === "/api/sign-up/matches").map((request) => request.body),
    [{ offset: 0 }, { offset: 6 }]
  );
  await harness.close();
});
