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
    resumeStep: null,
    completed: false,
    ...overrides
  };
}

async function mountFlow(options: {
  signedIn?: boolean;
  initial?: SignUpServerState | null;
  local?: Record<string, unknown>;
  handler?: Handler;
  confirm?: (message: string) => boolean;
  restart?: boolean;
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
  const harness = createDomHarness({ url: "https://app.example.com/signup", fetch: fetchImpl, confirm: options.confirm });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: harness.window.localStorage });
  if (options.local) harness.window.localStorage.setItem(LOCAL_KEY, JSON.stringify({ v: 1, answers: {}, ...options.local }));
  const signedIn = options.signedIn ?? false;
  await harness.render(
    createElement(SignUpFlow, {
      initial: signedIn ? options.initial ?? serverState() : null,
      signedIn,
      googleConfigured: true,
      startGoogle: async () => {},
      restart: options.restart ?? false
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

const patches = (requests: Request[]) =>
  requests.filter((request) => request.method === "PATCH").map((request) => request.body as { screen: string });
// Answer saves; the step saved on every move and the finish are checked on their own.
const saves = (requests: Request[]) => patches(requests).filter((body) => body.screen !== "step" && body.screen !== "complete");
const steps = (requests: Request[]) =>
  patches(requests).filter((body) => body.screen === "step").map((body) => (body as unknown as { step: string }).step);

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
  // Both open in a new tab, so nothing typed so far is lost, and reading them doesn't tick the box.
  assert.deepEqual([...harness.container.querySelectorAll(".signup-check a")].map((link) =>
    [link.textContent, link.getAttribute("href"), link.getAttribute("target")].join(" ")), ["terms of use /terms _blank", "privacy policy /privacy _blank"]);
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

const savedResume = {
  title: "Master Resume",
  jobs: [{ title: "Analyst", company: "Example Co", dates: "2020 – Present" }],
  education: ["BS, Example University"],
  skills: ["SQL", "Excel"]
};

const signedInAt = (step: string, overrides: Partial<SignUpServerState> = {}, answers: SignUpAnswers = {}) => ({
  signedIn: true,
  initial: serverState({ termsAccepted: true, ...overrides }, answers),
  local: { step }
});

test("the résumé fork offers to keep the current résumé only when one is saved", async () => {
  const withResume = await mountFlow(signedInAt("resume-fork", { masterResume: savedResume }));
  assert.equal(question(withResume.harness), "Got a résumé?");
  assert.ok(withResume.harness.maybeButton("Keep my current résumé"));
  await withResume.harness.close();
  const without = await mountFlow(signedInAt("resume-fork"));
  assert.equal(without.harness.maybeButton("Keep my current résumé"), undefined);
  assert.ok(without.harness.maybeButton("I have one"));
  assert.ok(without.harness.maybeButton("I don't, help me build it"));
  await without.harness.close();
});

test("keeping the saved résumé shows what was read before moving on", async () => {
  const { harness } = await mountFlow(signedInAt("resume-fork", { masterResume: savedResume }));
  await harness.click(harness.button("Keep my current résumé"));
  assert.equal(question(harness), "Here's what we read");
  assert.match(harness.text(), /Analyst · Example Co · 2020 – Present/u);
  assert.match(harness.text(), /BS, Example University/u);
  assert.match(harness.text(), /SQL, Excel/u);
  await harness.click(harness.button("Looks right"));
  assert.equal(question(harness), "Is this you?");
  await harness.close();
});

test("an upload goes through the existing parse with its AI cost question, then shows what was read", async () => {
  const asked: string[] = [];
  let parses = 0;
  const { harness, requests } = await mountFlow({
    ...signedInAt("resume-fork"),
    confirm: (message) => { asked.push(message); return true; },
    handler: (request) => {
      if (request.url === "/api/resumes/parse") {
        parses += 1;
        return parses === 1
          ? { status: 428, body: { code: "AI_COST_CONFIRMATION_REQUIRED", dataType: "resume_text", provider: "gemini", maximumCostMicros: 20_000 } }
          : { body: { resume: { id: "r1", isMaster: true }, replayed: false, parsed: { warnings: [] } } };
      }
      if (request.url === "/api/sign-up" && request.method === "GET") {
        return { body: { state: serverState({ termsAccepted: true, masterResume: savedResume }) } };
      }
      return undefined;
    }
  });
  await harness.click(harness.button("I have one"));
  assert.equal(question(harness), "Upload your résumé");
  const input = harness.container.querySelector<HTMLInputElement>("input[type=file]");
  assert.ok(input);
  const file = new File(["Sam Example\nAnalyst, Example Co"], "resume.txt", { type: "text/plain" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await harness.click(harness.button("Read my résumé"));
  await harness.waitForText(/Here's what we read/u);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Google Gemini/u);
  const parse = requests.filter((request) => request.url === "/api/resumes/parse");
  assert.equal(parse.length, 2);
  const form = parse[1].body as FormData;
  assert.equal(form.get("isMaster"), "true");
  assert.equal((form.get("file") as File).name, "resume.txt");
  await harness.close();
});

test("a refused parse shows the reason and offers to build the résumé instead", async () => {
  const { harness } = await mountFlow({
    ...signedInAt("resume-upload"),
    local: { step: "resume-upload", nav: { resumeChoice: "upload" } },
    handler: (request) =>
      request.url === "/api/resumes/parse" ? { status: 429, body: { error: "AI is paused for this account." } } : undefined
  });
  const input = harness.container.querySelector<HTMLInputElement>("input[type=file]");
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "r.txt", { type: "text/plain" })] });
  await harness.click(harness.button("Read my résumé"));
  await harness.waitForText(/AI is paused for this account\./u);
  await harness.click(harness.button("Build it instead"));
  assert.equal(question(harness), "What's your most recent job?");
  await harness.close();
});

test("the builder keeps the person's own words and saves them through the same parse", async () => {
  const { harness, requests } = await mountFlow({
    ...signedInAt("resume-fork"),
    handler: (request) => {
      if (request.url === "/api/resumes/parse") return { body: { resume: { id: "r2", isMaster: true }, replayed: false } };
      if (request.url === "/api/sign-up" && request.method === "GET") {
        return { body: { state: serverState({ termsAccepted: true, masterResume: savedResume }) } };
      }
      return undefined;
    }
  });
  const field = (name: string) => harness.container.querySelector(`[name=${name}]`);
  await harness.click(harness.button("I don't, help me build it"));
  assert.equal(question(harness), "What's your most recent job?");
  await harness.type(field("title"), "Shift Lead");
  await harness.type(field("company"), "Corner Cafe");
  await harness.type(field("start"), "2023");
  await harness.check(field("current"));
  await harness.click(harness.button("Continue"));
  assert.equal(question(harness), "What did you do there?");
  await harness.type(field("did"), "Kept the weekly schedule in Excel\nTrained new staff");
  await harness.click(harness.button("Continue"));
  assert.equal(question(harness), "Any earlier jobs?");
  await harness.click(harness.button("That's all"));
  assert.equal(question(harness), "Your education");
  await harness.type(field("school"), "Example Community College");
  await harness.click(harness.button("Continue"));
  assert.equal(question(harness), "Your skills");
  assert.ok(harness.maybeButton("Excel"), "suggested from the person's own words");
  assert.equal(harness.maybeButton("Python"), undefined, "nothing suggested that they didn't write");
  await harness.click(harness.button("Excel"));
  await harness.click(harness.button("Continue"));
  assert.equal(question(harness), "Here's your résumé");
  const text = harness.container.querySelector(".signup-resume-text")?.textContent ?? "";
  assert.match(text, /Shift Lead, Corner Cafe\n2023 – Present\n• Kept the weekly schedule in Excel\n• Trained new staff/u);
  assert.match(text, /Education\nExample Community College/u);
  assert.match(text, /Skills\nExcel/u);
  await harness.click(harness.button("Save my résumé"));
  await harness.waitForText(/Is this you\?/u);
  const parse = requests.find((request) => request.url === "/api/resumes/parse");
  assert.equal((parse?.body as FormData).get("pastedText"), text);
  await harness.close();
});

test("details are prefilled and saved with every contact field and where the person lives", async () => {
  const details = buildApplicationDetailsView({ contactInfo: { name: "Sam Example", email: "sam@example.test" }, rows: [] });
  const { harness, requests } = await mountFlow(signedInAt("details", { details }, { city: "Austin", region: "TX" }));
  assert.equal(question(harness), "Is this you?");
  const value = (name: string) => harness.container.querySelector<HTMLInputElement>(`[name=${name}]`)?.value;
  assert.equal(value("firstName"), "Sam");
  assert.equal(value("email"), "sam@example.test");
  assert.equal(value("city"), "Austin");
  assert.equal(value("region"), "TX");
  await harness.type(harness.container.querySelector("[name=phone]"), "+1 555 555 0100");
  await harness.type(harness.container.querySelector("[name=country]"), "United States");
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/How much experience do you have\?/u);
  const [save] = saves(requests) as Array<{ screen: string; details: Record<string, string>; city: string; region: string; country: string }>;
  assert.equal(save.screen, "details");
  assert.deepEqual(Object.keys(save.details).sort(), [
    "email", "firstName", "fullName", "github", "lastName", "linkedin", "phone", "portfolio", "preferredName", "website"
  ]);
  assert.equal(save.details.fullName, "Sam Example");
  assert.equal(save.details.phone, "+1 555 555 0100");
  assert.deepEqual([save.city, save.region, save.country], ["Austin", "TX", "United States"]);
  await harness.close();
});

test("experience is prefilled from the résumé and confirmed with one tap", async () => {
  const { harness, requests } = await mountFlow(signedInAt("experience", {}, { yearsExperience: 6 }));
  assert.equal(harness.container.querySelector<HTMLInputElement>("[name=years]")?.value, "6");
  assert.equal(pressed(harness, "Senior"), "true");
  await harness.click(harness.button("Looks right"));
  await harness.waitForText(/Anything you're proud of/u);
  assert.deepEqual(saves(requests), [{ screen: "experience", yearsExperience: 6, experienceLevel: "SENIOR" }]);
  await harness.close();
});

test("the proud-of line is optional and saved in the person's own words", async () => {
  const skipped = await mountFlow(signedInAt("proud"));
  await skipped.harness.click(skipped.harness.button("Skip"));
  assert.equal(question(skipped.harness), "Questions employers ask");
  assert.deepEqual(saves(skipped.requests), []);
  await skipped.harness.close();
  const answered = await mountFlow(signedInAt("proud"));
  await answered.harness.type(answered.harness.container.querySelector("[name=proud]"), "Ran the cafe's first charity bake sale");
  await answered.harness.click(answered.harness.button("Continue"));
  await answered.harness.waitForText(/Questions employers ask/u);
  assert.deepEqual(saves(answered.requests), [{ screen: "proud", proud: "Ran the cafe's first charity bake sale" }]);
  await answered.harness.close();
});

test("the employer-questions intro offers Answer now or Later, and Later goes to the payoff", async () => {
  const { harness, requests } = await mountFlow(signedInAt("employer-intro"));
  assert.equal(question(harness), "Questions employers ask");
  assert.match(harness.text(), /never to our AI/u);
  assert.ok(harness.maybeButton(/^Answer now/u));
  await harness.click(harness.button("Later"));
  assert.equal(question(harness), "What slows your applications down?");
  assert.deepEqual(saves(requests), []);
  await harness.close();
});

test("work authorization is a Yes or No for the chosen country, saved exactly as tapped", async () => {
  const { harness, requests } = await mountFlow(signedInAt("employer-intro"));
  await harness.click(harness.button(/^Answer now/u));
  assert.equal(question(harness), "Are you legally authorized to work in the United States?");
  assert.equal(harness.container.querySelector<HTMLSelectElement>("select[name=country]")?.value, "United States");
  await harness.type(harness.container.querySelector("select[name=country]"), "Canada");
  assert.equal(question(harness), "Are you legally authorized to work in Canada?");
  assert.deepEqual([...harness.container.querySelectorAll(".signup-option")].map((option) => option.textContent), ["Yes", "No"]);
  await harness.click(harness.button("Yes"));
  await harness.waitForText(/visa sponsorship to work in Canada\?/u);
  assert.deepEqual(saves(requests), [{ screen: "work-auth", country: "Canada", answer: "Yes" }]);
  assert.doesNotMatch(harness.text(), /H-1B|citizen/iu, "no immigration status is asked");
  await harness.close();
});

test("sponsorship, relocation and start date are saved exactly as given", async () => {
  const { harness, requests } = await mountFlow(signedInAt("sponsorship"));
  assert.equal(question(harness), "Will you now or in the future need visa sponsorship to work in the United States?");
  // Yes, then No, as on the work-authorization screen before it (2026-12-04: it was No, Yes).
  assert.deepEqual([...harness.container.querySelectorAll(".signup-option")].map((option) => option.textContent), ["Yes", "No"]);
  await harness.click(harness.button("No"));
  await harness.waitForText(/Would you relocate\?/u);
  await harness.click(harness.button("For the right role"));
  await harness.click(harness.button("In 2 weeks"));
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/What's your gender\?/u);
  assert.deepEqual(saves(requests), [
    { screen: "sponsorship", country: "United States", answer: "No" },
    { screen: "start", relocate: "For the right role", startDate: "In 2 weeks" }
  ]);
  await harness.close();
});

test("\"Prefer not to say\" is saved as the answer, and each voluntary question says it's never used for matching", async () => {
  const { harness, requests } = await mountFlow(signedInAt("gender"));
  for (const [expected, tap] of [
    ["What's your gender?", "Prefer not to say"],
    ["What's your race or ethnicity?", "Asian"],
    ["Are you a protected veteran?", "I am not a protected veteran"],
    ["Do you have a disability?", "Prefer not to say"]
  ] as const) {
    await harness.waitForText(new RegExp(expected.replace(/[?]/gu, "\\?"), "u"));
    assert.match(harness.text(), /Voluntary\. Never used to match or recommend jobs\./u);
    await harness.click(harness.button(tap));
  }
  await harness.waitForText(/What slows your applications down\?/u);
  assert.deepEqual(saves(requests), [
    { screen: "gender", answer: "Prefer not to say" },
    { screen: "race", answer: "Asian" },
    { screen: "veteran", answer: "I am not a protected veteran" },
    { screen: "disability", answer: "Prefer not to say" }
  ]);
  await harness.close();
});

test("one Skip covers all the voluntary questions and saves nothing", async () => {
  const { harness, requests } = await mountFlow({ ...signedInAt("race"), local: { step: "race", nav: { employerChoice: "now" } } });
  await harness.click(harness.button("Skip these questions"));
  assert.equal(question(harness), "What slows your applications down?");
  assert.deepEqual(saves(requests), []);
  await harness.click(harness.button("Back"));
  assert.equal(question(harness), "What's your gender?");
  await harness.close();
});

test("pain points are optional, and the line after them is about what Apply Pilot really does", async () => {
  const { harness, requests } = await mountFlow(signedInAt("pain-points"));
  assert.doesNotMatch(harness.text(), /That's what Apply Pilot is for/u);
  await harness.click(harness.button("Forms take forever"));
  assert.match(harness.text(), /That's what Apply Pilot is for: it tailors your résumé to each job and keeps your answers ready for every form\. You always press Submit\./u);
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/Add Apply Pilot to Chrome/u);
  assert.doesNotMatch(harness.text(), /isn't ready yet/u);
  assert.match(harness.text(), /fills the employer's form/u);
  const getExtension = harness.container.querySelector('a[href="/extension"]');
  assert.equal(getExtension?.getAttribute("target"), "_blank");
  assert.equal(harness.button("Continue").disabled, false, "installing it is never required");
  assert.deepEqual(saves(requests), [{ screen: "pain-points", painPoints: ["SLOW_FORMS"] }]);
  await harness.close();
});

test("finding continues from the boards already checked, then shows the plan for the search status", async () => {
  let batches = 0;
  const { harness, requests } = await mountFlow({
    ...signedInAt("chrome", {}, { roles: ["Data Analyst"] }),
    local: { step: "chrome", boardsChecked: 12, answers: { searchStatus: "ACTIVE" } },
    handler: (request) => {
      if (request.url === "/api/sign-up/matches" && request.method === "POST") {
        batches += 1;
        return { body: batches === 1 ? { checked: 18, total: 24, matchCount: 5 } : { checked: 24, total: 24, matchCount: 7 } };
      }
      return undefined;
    }
  });
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/Your plan/u);
  assert.match(harness.text(), /Checked 24 of 24 company job boards · 7 matches so far/u);
  assert.match(harness.text(), /every day/u);
  assert.match(harness.text(), /apply to the best few/u);
  assert.deepEqual(
    requests.filter((request) => request.url === "/api/sign-up/matches").map((request) => request.body),
    [{ offset: 12 }, { offset: 18 }]
  );
  await harness.close();
});

test("the last screen lists real matches and an honest profile meter", async () => {
  const { harness, requests } = await mountFlow({
    ...signedInAt("finding", { masterResume: savedResume }, { roles: ["Data Analyst"], workStyle: "REMOTE" }),
    local: { step: "jobs", answers: { searchStatus: "ACTIVE" } },
    handler: (request) =>
      request.url.startsWith("/api/sign-up/matches?")
        ? { body: { count: 1, jobs: [{ id: "job-1", title: "Data Analyst", company: "Example Co", location: "Remote" }] } }
        : undefined
  });
  await harness.waitForText(/Example Co · Remote/u);
  assert.equal(question(harness), "Your recommended jobs");
  assert.ok(requests.some((request) => request.url === "/api/sign-up/matches?limit=10"), "an active searcher sees ten");
  assert.equal(harness.container.querySelector("a[href='/jobs/job-1']")?.textContent, "Data AnalystExample Co · Remote");
  assert.match(harness.text(), /Profile ready: 3 of 6/u);
  assert.match(harness.text(), /Still to add: Contact details, Experience, Work authorization/u);
  assert.ok(harness.container.querySelector("a[href='/jobs']"));
  await harness.close();
});

test("a refused save of the built résumé can be skipped, so the person is never stuck", async () => {
  const { harness } = await mountFlow({
    ...signedInAt("build-review"),
    local: {
      step: "build-review",
      nav: { resumeChoice: "build" },
      builder: { jobs: [{ title: "Tutor", company: "", start: "", end: "", current: false, did: "" }], education: null, skills: [] }
    },
    handler: (request) => (request.url === "/api/resumes/parse" ? { status: 429, body: { error: "AI is paused for this account." } } : undefined)
  });
  await harness.click(harness.button("Save my résumé"));
  await harness.waitForText(/AI is paused for this account\./u);
  await harness.click(harness.button("Skip"));
  assert.equal(question(harness), "Is this you?");
  await harness.close();
});

test("signed in, the first answers are saved to the account as they're given", async () => {
  const { harness, requests } = await mountFlow({ signedIn: true, initial: serverState({ termsAccepted: true }) });
  await harness.click(harness.button("Employed"));
  await harness.waitForText(/Where are you in your job search\?/u);
  await harness.click(harness.button("Actively looking"));
  await harness.waitForText(/What are you looking for in your next move\?/u);
  await harness.click(harness.button("Higher pay"));
  await harness.click(harness.button("Continue"));
  await harness.waitForText(/Save your answers/u);
  assert.deepEqual(saves(requests), [
    { screen: "where-you-are", workStatus: "EMPLOYED" },
    { screen: "where-you-are", searchStatus: "ACTIVE" },
    { screen: "where-you-are", priorities: ["HIGHER_PAY"] }
  ]);
  assert.deepEqual(steps(requests), ["work-status", "search-status", "priorities", "save"]);
  await harness.close();
});

test("after Google sign-in, the answers given before signing in are saved to the account", async () => {
  const { harness, requests } = await mountFlow({
    signedIn: true,
    local: { step: "save", termsAcceptedAt: "2026-12-01T10:00:00.000Z", answers: { workStatus: "STUDENT", priorities: ["FIRST_JOB"] } }
  });
  await harness.waitForText(/What roles do you want\?/u);
  assert.deepEqual(saves(requests), [
    { screen: "where-you-are", workStatus: "STUDENT", priorities: ["FIRST_JOB"] },
    { screen: "save", termsAccepted: true }
  ]);
  await harness.close();
});

test("another device resumes on the screen saved to the account", async () => {
  const { harness } = await mountFlow({ signedIn: true, initial: serverState({ termsAccepted: true, resumeStep: "salary" }) });
  assert.equal(question(harness), "What salary are you aiming for?");
  await harness.close();
});

test("going through it again starts at the first question with the answers kept", async () => {
  const { harness } = await mountFlow({
    signedIn: true,
    restart: true,
    initial: serverState({ termsAccepted: true, resumeStep: "jobs", completed: true }, { workStatus: "EMPLOYED" }),
    local: { step: "jobs" }
  });
  assert.equal(question(harness), "What's your work status right now?");
  assert.equal(pressed(harness, "Employed"), "true");
  await harness.close();
});

test("reaching the recommended jobs records that sign-up is finished", async () => {
  const { harness, requests } = await mountFlow({
    ...signedInAt("finding", {}, { roles: [] }),
    handler: (request) => (request.url.startsWith("/api/sign-up/matches?") ? { body: { count: 0, jobs: [] } } : undefined)
  });
  await harness.click(harness.button("See my jobs"));
  await harness.waitForText(/No matches yet/u);
  assert.ok(patches(requests).some((body) => body.screen === "complete"));
  await harness.close();
});
