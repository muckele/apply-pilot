import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before, test } from "node:test";

import type { Page } from "playwright";

import { ashbyShapedHtml, EMPLOYER_URLS, greenhouseShapedHtml, leverShapedHtml, movedHtml } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness } from "./extension-harness";

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
});

after(async () => {
  await harness?.close();
});

async function submitCounters(page: Page) {
  return page.evaluate(() => {
    const scope = window as unknown as Record<string, number>;
    return { events: scope.__submitEvents, clicks: scope.__submitClicks, calls: scope.__formSubmitCalls };
  });
}

function finalizedRun(runId: string) {
  return harness.waitFor(async () => harness.runs.get(runId)?.finalize ?? null, `finalize of ${runId}`);
}

test("Apply on a Greenhouse-shaped form fills the empty approved fields and never presses Submit", async () => {
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse) as { outcome: string; steps: Array<{ result: string }> };
  assert.equal(finalize.outcome, "COMPLETED");
  assert.equal(await tab.inputValue("#first_name"), "Sam");
  assert.equal(await tab.inputValue("#last_name"), "Synthetic");
  assert.equal(await tab.inputValue("#email"), "sam.synthetic@example.com");
  assert.equal(await tab.inputValue("#phone"), "+1 555 0100");
  assert.equal(await tab.inputValue("#linkedin"), "https://www.linkedin.com/in/sam-synthetic");
  assert.equal(await tab.$eval("#work_auth", (element) => (element as HTMLSelectElement).selectedOptions[0]?.textContent), "Yes");
  assert.equal(await tab.$eval("#sponsor-no", (element) => (element as HTMLInputElement).checked), true, "QA-2's radio writer, through the extension");
  assert.equal(await tab.$eval("#sponsor-yes", (element) => (element as HTMLInputElement).checked), false);
  assert.equal(await tab.$eval("#certify", (element) => (element as HTMLInputElement).checked), false, "attestations stay the user's");

  const navigations: string[] = [];
  tab.on("framenavigated", (frame) => {
    if (frame === tab.mainFrame()) navigations.push(frame.url());
  });
  await tab.waitForTimeout(500);
  assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  assert.equal(tab.url(), EMPLOYER_URLS.greenhouse);
  assert.deepEqual(navigations, [], "the extension never navigates the employer tab");
  assert.ok(!harness.employerRequests.some((request) => request.method !== "GET"), "nothing was sent to the employer");

  // The résumé and the attestation are left for the user, and outlined on the form.
  const outlined = await tab.$$eval("input, select, textarea", (elements) =>
    elements.filter((element) => (element as HTMLElement).style.outline.includes("solid")).map((element) => element.id));
  assert.deepEqual(outlined.sort(), ["certify", "resume"]);
});

test("the result is on the form itself, with no click: counts and labels, never an answer", async () => {
  const tab = harness.context.pages().find((page) => page.url() === EMPLOYER_URLS.greenhouse)!;
  const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
  assert.match(note, /^Apply Pilot Hide Apply Pilot filled \d+ answers\. 2 are left for you; they're outlined\. Check everything, then press Submit\./);
  assert.match(note, /Resume\/CV/);
  assert.match(note, /I certify that the information above is true/);
  for (const value of ["Sam", "Synthetic", "sam.synthetic@example.com", "+1 555 0100", "linkedin.com"]) {
    assert.equal(note.includes(value), false, `the note shows no answer (${value})`);
  }
  const host = await tab.evaluate(() => {
    const element = document.querySelector("[data-apply-pilot-note]");
    return {
      present: element !== null,
      outsideBody: element?.parentElement === document.documentElement,
      closed: element?.shadowRoot === null,
      inAForm: element?.closest("form") !== null && element?.closest("form") !== undefined
    };
  });
  assert.deepEqual(host, { present: true, outsideBody: true, closed: true, inAForm: false });
  assert.equal(await tab.inputValue("#first_name"), "Sam", "the form is as Fill left it");
  assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  await mkdir("output/qa5", { recursive: true });
  await tab.setViewportSize({ width: 1100, height: 700 });
  await tab.screenshot({ path: "output/qa5/form-greenhouse-note.png" });
});

test("Lever- and Ashby-shaped forms fill the same way", async () => {
  const applyPage = await harness.openApplyPage();
  const lever = await harness.pressApply(applyPage, "apply-lever");
  assert.equal((await finalizedRun(RUN_IDS.lever) as { outcome: string }).outcome, "COMPLETED");
  assert.equal(await lever.inputValue("#name"), "Sam Synthetic");
  assert.equal(await lever.inputValue("#urls-linkedin"), "https://www.linkedin.com/in/sam-synthetic");
  assert.equal(await lever.inputValue("#comments"), "", "no source, so left for the user");
  assert.deepEqual(await submitCounters(lever), { events: 0, clicks: 0, calls: 0 });

  const ashby = await harness.pressApply(applyPage, "apply-ashby");
  assert.equal((await finalizedRun(RUN_IDS.ashby) as { outcome: string }).outcome, "COMPLETED");
  assert.equal(await ashby.inputValue("#_systemfield_name"), "Sam Synthetic");
  assert.match(await ashby.inputValue("#q-why"), /^I like building careful tools/);
  assert.deepEqual(await submitCounters(ashby), { events: 0, clicks: 0, calls: 0 });
});

test("the extension signed in from the browser session, then used only its bearer token", () => {
  const session = harness.records.filter((record) => record.path === "/api/browser-extension/session");
  assert.ok(session.length >= 1);
  assert.ok(session.every((record) => record.authorization === "cookie" && record.status === 201));
  assert.ok(session.every((record) => record.origin?.startsWith("chrome-extension://")));
  const runCalls = harness.records.filter((record) => record.path.startsWith("/api/application-runs/") || record.path.startsWith("/api/browser-extension/r") || record.path === "/api/browser-extension/applies");
  assert.ok(runCalls.length > 0);
  assert.ok(runCalls.every((record) => record.authorization === "bearer"), JSON.stringify(runCalls));
});

test("page scripts cannot reach the extension", async () => {
  const tab = harness.context.pages().find((page) => page.url() === EMPLOYER_URLS.lever)!;
  const before = await tab.inputValue("#comments");
  const probe = await tab.evaluate(async () => {
    const scope = window as unknown as Record<string, unknown> & { chrome?: { runtime?: unknown } };
    for (let index = 0; index < 20; index += 1) {
      window.postMessage({ channel: "apply-pilot-fill/v1", command: "WRITE", writes: [] }, "*");
      document.dispatchEvent(new CustomEvent("apply-pilot-fill/v1", { detail: { command: "READ" } }));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    return {
      runtime: typeof scope.chrome?.runtime,
      capability: typeof scope.__applyPilotProtectedBrowserCapabilityV2,
      filler: typeof scope.__applyPilotFormFillerV1
    };
  });
  assert.deepEqual(probe, { runtime: "undefined", capability: "undefined", filler: "undefined" });
  assert.equal(await tab.inputValue("#comments"), before);
});

test("pressing Apply again fills the job's form again: no \"runs once\", no switch, no per-answer OK (QA-5)", async () => {
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  assert.equal(run.state, "READY_FOR_USER_SUBMISSION", "the first test already filled this job once");
  run.finalize = null;
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse) as { outcome: string };
  assert.equal(finalize.outcome, "COMPLETED");
  assert.equal(await tab.inputValue("#first_name"), "Sam");
  assert.deepEqual(run.stateBeforeAcquire.slice(-1), ["READY_FOR_USER_SUBMISSION"]);
  assert.ok(run.acquiredBy.length >= 2);
  assert.ok(run.acquiredBy.every((kind) => kind === "EXTENSION"), JSON.stringify(run.acquiredBy));
  assert.ok(!harness.records.some((record) => record.path.includes("/review")), "nothing asked for an OK");
  assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
});

test("a hostile employer page can't open the note or put its own markup in it", async () => {
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  run.finalize = null;
  const hostile = `<script>
    window.__stolen = [];
    const steal = (element) => {
      try { if (element.shadowRoot) window.__stolen.push("shadowRoot:" + element.tagName); } catch (error) {}
      try { const internals = element.attachInternals && element.attachInternals(); if (internals && internals.shadowRoot) window.__stolen.push("internals:" + element.tagName); } catch (error) {}
    };
    for (const name of ["apply-pilot-note", "apply-pilot-panel", "x-apply-pilot"]) {
      customElements.define(name, class extends HTMLElement {
        constructor() { super(); this.i = this.attachInternals(); queueMicrotask(() => { if (this.i.shadowRoot) window.__stolen.push("defined:" + name); }); }
      });
    }
    new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => node.nodeType === 1 && steal(node))))
      .observe(document.documentElement, { childList: true, subtree: true });
  </script></body>`;
  harness.employerOverrides.set(EMPLOYER_URLS.greenhouse, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: greenhouseShapedHtml().replace("</body>", hostile)
  });
  try {
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-greenhouse");
    await finalizedRun(RUN_IDS.greenhouse);
    const note = await harness.waitFor(() => harness.noteText(tab), "the note on the hostile page");
    assert.match(note, /Apply Pilot filled \d+ answers/);
    assert.deepEqual(await tab.evaluate(() => (window as unknown as { __stolen: string[] }).__stolen), []);
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.greenhouse);
  }
});

test("preserves a value typed before Fill", async () => {
  harness.runs.get(RUN_IDS.greenhouse)!.finalize = null;
  harness.employerOverrides.set(EMPLOYER_URLS.greenhouse, {
    headers: { "content-type": "text/html; charset=utf-8" },
    body: greenhouseShapedHtml({ linkedinValue: "https://www.linkedin.com/in/typed-by-me" })
  });
  try {
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-greenhouse");
    const finalize = await finalizedRun(RUN_IDS.greenhouse) as { steps: Array<{ result: string }> };
    assert.equal(await tab.inputValue("#linkedin"), "https://www.linkedin.com/in/typed-by-me");
    assert.ok(finalize.steps.some((step) => step.result === "PRESERVED_EXISTING"));
    assert.equal(await tab.inputValue("#first_name"), "Sam");
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.greenhouse);
  }
});

test("stops without writing when the form changed after reading", async () => {
  const run = harness.runs.get(RUN_IDS.lever)!;
  run.finalize = null;
  let release!: () => void;
  run.holdAcquire = new Promise<void>((resolve) => {
    release = resolve;
  });
  const acquireRequested = new Promise<void>((resolve) => {
    run.onAcquireRequested = resolve;
  });
  try {
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-lever");
    await acquireRequested;
    await tab.evaluate(() => {
      const item = document.createElement("li");
      item.innerHTML = '<label for="late">A question added late</label><input id="late" type="text">';
      document.querySelector("ul")!.append(item);
    });
    release();
    const finalize = await finalizedRun(RUN_IDS.lever) as { outcome: string; errorCode: string; steps: Array<{ result: string }> };
    assert.equal(finalize.outcome, "STOPPED_EARLY");
    assert.equal(finalize.errorCode, "FILL_TARGET_TRUST_LOST");
    assert.ok(finalize.steps.every((step) => step.result === "NOT_ATTEMPTED"));
    assert.equal(await tab.inputValue("#name"), "");
    assert.equal(await tab.inputValue("#lever-email"), "");
  } finally {
    run.holdAcquire = null;
    run.onAcquireRequested = null;
  }
});

test("does not inject when the committed URL differs from the run target", async () => {
  const run = harness.runs.get(RUN_IDS.ashby)!;
  run.finalize = null;
  const moved = `${EMPLOYER_URLS.ashby}?moved=1`;
  harness.employerOverrides.set(EMPLOYER_URLS.ashby, { headers: { "content-type": "text/html" }, body: movedHtml(moved) });
  harness.employerOverrides.set(moved, { headers: { "content-type": "text/html" }, body: "<!doctype html><title>Moved</title><input id=x>" });
  const publishesBefore = harness.records.filter((record) => record.path.endsWith("/form-inspection")).length;
  try {
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-ashby");
    await harness.waitForPhase((phase) => phase === "WRONG_PAGE", "WRONG_PAGE");
    assert.equal(tab.url(), moved);
    assert.equal(harness.records.filter((record) => record.path.endsWith("/form-inspection")).length, publishesBefore);
    assert.equal(await tab.evaluate(() => typeof (window as unknown as Record<string, unknown>).__applyPilotProtectedBrowserCapabilityV2), "undefined");
    // Only the note is shown there, saying what happened; the form is never read.
    assert.match(await harness.waitFor(() => harness.noteText(tab), "the note") ?? "", /isn't the exact form you opened from Apply Pilot/);
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.ashby);
    harness.employerOverrides.delete(moved);
  }
});

test("does nothing on a tab the user did not open with Apply", async () => {
  const before = harness.records.length;
  const page = await harness.context.newPage();
  await page.goto(EMPLOYER_URLS.lever);
  await page.waitForTimeout(1500);
  assert.equal(await page.inputValue("#name"), "");
  assert.equal(harness.records.length, before, "no API call at all");
});

test("another user's run in an Apply link fills nothing", async () => {
  const before = harness.records.filter((record) => record.path.endsWith("/form-inspection")).length;
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-foreign");
  await tab.waitForLoadState();
  assert.match(await tab.textContent("body") ?? "", /isn't for your account/);
  await tab.waitForTimeout(1000);
  assert.equal(harness.records.filter((record) => record.path.endsWith("/form-inspection")).length, before);
  assert.equal(harness.runs.get(RUN_IDS.foreign)!.finalize, null);

  const badTicket = await harness.pressApply(applyPage, "apply-bad-ticket");
  await badTicket.waitForLoadState();
  assert.match(await badTicket.textContent("body") ?? "", /expired/);
});

test("when the extension's own check of a press fails after the form opened, the form says so", async () => {
  harness.flags.refuseExtensionSignIn = true;
  await harness.worker.evaluate(() => chrome.storage.session.remove(["browserToken", "browserTokenExpiresAt"]));
  try {
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-lever");
    const note = await harness.waitFor(() => harness.noteText(tab), "the note on the form");
    assert.match(note, /Sign in to Apply Pilot in this browser, then press Apply again\./);
    assert.equal(await tab.inputValue("#name"), "", "nothing was filled");
    assert.equal(tab.url(), EMPLOYER_URLS.lever);
  } finally {
    harness.flags.refuseExtensionSignIn = false;
  }
});

// Presses Apply on the Lever-shaped job while its page is `body`.
async function pressLeverServing(body: string): Promise<Page> {
  harness.runs.get(RUN_IDS.lever)!.finalize = null;
  harness.employerOverrides.set(EMPLOYER_URLS.lever, { headers: { "content-type": "text/html; charset=utf-8" }, body });
  return harness.pressApply(await harness.openApplyPage(), "apply-lever");
}

test("a form that appears seconds after the page has loaded is still filled", async () => {
  // The page keeps its form in a <template> until its script is ready.
  const late = leverShapedHtml()
    .replace("<form", "<p id=\"loading\">Loading…</p><template id=\"late\"><form")
    .replace("</form>", `</form></template><script>setTimeout(() => {
      document.getElementById("loading").remove();
      document.body.append(document.getElementById("late").content.cloneNode(true));
    }, 4000);</script>`);
  try {
    const tab = await pressLeverServing(late);
    const finalize = await finalizedRun(RUN_IDS.lever) as { outcome: string };
    assert.equal(finalize.outcome, "COMPLETED");
    assert.equal(await tab.inputValue("#name"), "Sam Synthetic");
    assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.lever);
  }
});

test("a page that never shows a form says so after about ten seconds, in plain words", async () => {
  try {
    const started = Date.now();
    const tab = await pressLeverServing("<!doctype html><title>Closed</title><p>This job is no longer open.</p><input type=\"hidden\" name=\"csrf\">");
    const note = await harness.waitFor(() => harness.noteText(tab), "the note");
    assert.match(note, /found no application form on this page, so nothing was filled\. Check that the job is still open, then press Apply again\./);
    assert.ok(Date.now() - started >= 9_000, "it kept looking first");
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.lever);
  }
});

test("a form Apply Pilot can't handle still fails at once, with no code on the page", async () => {
  try {
    const started = Date.now();
    const tab = await pressLeverServing("<!doctype html><title>Odd</title><label>Full name <input id=\"loose\"></label>");
    const note = await harness.waitFor(() => harness.noteText(tab), "the note");
    assert.match(note, /can't read this form yet, so nothing was filled\. Use the copy-and-paste answers on the job's Apply page\./);
    assert.doesNotMatch(note, /FORM_|UNSUPPORTED/);
    assert.ok(Date.now() - started < 6_000, "no ten-second wait for a form that is already there");
    assert.equal(await tab.inputValue("#loose"), "");
  } finally {
    harness.employerOverrides.delete(EMPLOYER_URLS.lever);
  }
});

test("when the record of a Fill can't be saved, the form keeps its answers, outlines and marks, and says to check it", async () => {
  harness.runs.get(RUN_IDS.ashby)!.state = "READY";
  harness.flags.answer = (method, path) => (method === "PATCH" && path.endsWith("/fill-attempt")
    ? new Response(JSON.stringify({ error: "Unexpected error" }), { status: 500 })
    : null);
  const page = ashbyShapedHtml();
  harness.employerOverrides.set(EMPLOYER_URLS.ashby, { headers: { "content-type": "text/html; charset=utf-8" }, body: page.replace("LinkedIn</label>", "GitHub</label>") });
  try {
    const tab = await harness.pressApply(await harness.openApplyPage(), "apply-ashby");
    const note = await harness.waitFor(() => harness.noteText(tab), "the note");
    assert.match(note, /Apply Pilot filled this form but couldn't save its record of it\. Check every answer, then press Submit\. GitHub Written by Apply Pilot . check these: Why this team\?/);
    assert.doesNotMatch(note, /HTTP|500/);
    assert.equal(await tab.inputValue("#_systemfield_name"), "Sam Synthetic");
    assert.match(await tab.$eval("#q-linkedin", (element) => (element as HTMLElement).style.outline), /solid/);
    assert.equal(harness.records.filter((record) => record.path === `/api/application-runs/${RUN_IDS.ashby}/fill-attempt` && record.status === 500).length, 3);
    assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  } finally {
    harness.flags.answer = null;
    harness.employerOverrides.delete(EMPLOYER_URLS.ashby);
  }
});
