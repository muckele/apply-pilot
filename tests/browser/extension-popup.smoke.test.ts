import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import type { Page } from "playwright";

import { EXTENSION_ID, startExtensionHarness, type Harness } from "./extension-harness";

// The popup behind the toolbar icon: it signs itself in, saves a job, and never shows a code or a
// developer's setting to the people using it.

const PRODUCTION = "https://apply-pilot-sepia.vercel.app";
const DESCRIPTION = "Support customers by email and chat, and write the help articles they read. ".repeat(3);
const COMPANY_PAGE = "https://careers.synthetic-co.example/jobs/3";

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
  harness.companyPages.set(COMPANY_PAGE, "<!doctype html><title>Careers</title><h1>Support Engineer</h1>");
});

after(async () => {
  await harness?.close();
});

async function openPopup(from: Harness = harness): Promise<Page> {
  const page = await from.context.newPage();
  await page.goto(`chrome-extension://${EXTENSION_ID}/popup.html`);
  // The popup has finished working out whether it is connected.
  await page.waitForFunction(() => !/^(Connecting|Checking)/.test(document.querySelector("#connection")?.textContent ?? "Checking"));
  return page;
}

const forgetToken = () => harness.worker.evaluate(() => chrome.storage.session.remove(["browserToken", "browserTokenExpiresAt"]));

test("installing the extension opens Apply Pilot's own page about it, once", () => {
  assert.deepEqual(harness.installTabs, [`${PRODUCTION}/extension`]);
});

test("opening the popup connects by itself from the browser's Apply Pilot session", async () => {
  await forgetToken();
  const popup = await openPopup();
  assert.equal(await popup.textContent("#connection"), "Connected. Press Apply on a job's Apply page and the form fills itself.");
  assert.equal(await popup.isVisible("#job-form"), true);
  await popup.click("#settings-tab");
  assert.equal(await popup.isVisible("#connect"), false);
  assert.equal(await popup.isVisible("#open-app"), false);
  assert.equal(await popup.isVisible("#sign-out"), true);
  await popup.close();
});

test("a saved job never asks for an AI match, and can then be opened in Apply Pilot", async () => {
  const popup = await openPopup();
  assert.equal(await popup.locator("text=/AI match/i").count(), 0);
  await popup.fill("#title", "Support Engineer");
  await popup.fill("#company", "Synthetic Co");
  await popup.fill("#source-url", "https://example.com/jobs/1");
  await popup.fill("#apply-url", "https://example.com/jobs/1/apply");
  await popup.fill("#description", DESCRIPTION);
  for (const box of await popup.locator("#job-form input[type=checkbox]").all()) await box.check();
  await popup.click("#save");
  await popup.waitForSelector("#open-job:visible");
  assert.equal(await popup.textContent("#status"), "Saved Support Engineer at Synthetic Co. No application was submitted.");
  assert.equal(harness.captures.length, 1);
  assert.ok(!("runMatch" in harness.captures[0]));
  const [job] = await Promise.all([harness.context.waitForEvent("page"), popup.click("#open-job")]);
  await job.waitForURL(`${harness.origin}/jobs/synthetic`);
  await job.close();
  await popup.close();
});

test("a job that can't be saved says which field to fix, and any other failure is plain words with no code", async () => {
  const popup = await openPopup();
  await popup.fill("#title", "Support Engineer");
  await popup.fill("#company", "Synthetic Co");
  await popup.fill("#source-url", "https://example.com/jobs/1");
  await popup.fill("#apply-url", "https://example.com/jobs/1/apply");
  await popup.fill("#description", "Too short.");
  const answerWith = async (status: number, body: unknown) => {
    harness.flags.answer = (method, path) => method === "POST" && path === "/api/browser-capture" ? Response.json(body, { status }) : null;
    await popup.evaluate(() => { document.querySelector("#status")!.textContent = ""; });
    await popup.click("#save");
    await popup.waitForFunction(() => !/^(|Saving.*)$/.test(document.querySelector("#status")?.textContent ?? ""));
    return popup.textContent("#status");
  };
  try {
    assert.equal(await answerWith(422, { error: "Description must be at least 80 characters." }), "Description must be at least 80 characters.");
    assert.equal(await answerWith(500, { error: "Unexpected error" }), "Apply Pilot had a problem on its side. Wait a minute, then try again.");
    assert.equal(await answerWith(409, { error: "P2002", code: "SOME_NEW_CODE" }), "Something went wrong in Apply Pilot. Wait a minute, then try again.");
  } finally {
    harness.flags.answer = null;
    await popup.close();
  }
});

test("a page the popup can't read says what to do, never Chrome's own error", async () => {
  const popup = await openPopup();
  const sentence = "Apply Pilot can't read this page. Open a job post in this tab, then try again.";
  // Opened as a tab here, so the active page is the popup itself: not a web page.
  await popup.click("#extract");
  await popup.waitForFunction(() => /can't read/.test(document.querySelector("#status")?.textContent ?? ""));
  assert.equal(await popup.textContent("#status"), sentence);

  // A web page Chrome doesn't let the extension into.
  const careers = await harness.context.newPage();
  await careers.goto(COMPANY_PAGE);
  const tabId = await harness.worker.evaluate(async () =>
    (await chrome.tabs.query({ active: true, currentWindow: true } as never))[0]?.id ?? null);
  assert.ok(tabId !== null);
  await popup.evaluate(([id, url]) => {
    document.querySelector("#status")!.textContent = "";
    chrome.tabs.query = async () => [{ id: id as number, url: url as string }];
  }, [tabId, COMPANY_PAGE] as const);
  await popup.evaluate(() => (document.querySelector("#extract") as HTMLButtonElement).click());
  await popup.waitForFunction(() => !/^(|Reading.*)$/.test(document.querySelector("#status")?.textContent ?? ""));
  assert.equal(await popup.textContent("#status"), sentence);
  await careers.close();
  await popup.close();
});

test("signed out of Apply Pilot, the popup says to sign in and opens the sign-in page", async () => {
  await forgetToken();
  harness.flags.refuseExtensionSignIn = true;
  try {
    const popup = await openPopup();
    assert.equal(await popup.textContent("#connection"), "Sign in to Apply Pilot in this browser, then open this again.");
    assert.equal(await popup.isVisible("#connection"), true);
    assert.equal(await popup.isVisible("#connect"), false);
    assert.equal(await popup.isVisible("#sign-out"), false);
    assert.equal(await popup.textContent("#open-app"), "Sign in to Apply Pilot");
    const [login] = await Promise.all([harness.context.waitForEvent("page"), popup.click("#open-app")]);
    await login.waitForURL(`${harness.origin}/login`);
    await login.close();
    await popup.close();
  } finally {
    harness.flags.refuseExtensionSignIn = false;
  }
});

test("when Apply Pilot can't be reached, the popup says so and can try again", async () => {
  await forgetToken();
  harness.flags.answer = (method, path) => method === "POST" && path === "/api/browser-extension/session" ? Response.json({ error: "down" }, { status: 503 }) : null;
  const popup = await openPopup();
  try {
    assert.equal(await popup.textContent("#connection"), "Apply Pilot had a problem on its side. Wait a minute, then try again.");
    assert.equal(await popup.isVisible("#open-app"), false);
    assert.equal(await popup.textContent("#connect"), "Try again");
  } finally {
    harness.flags.answer = null;
  }
  await popup.click("#connect");
  await popup.waitForFunction(() => /^Connected\./.test(document.querySelector("#connection")?.textContent ?? ""));
  await popup.close();
});

test("signing this browser out sticks: the popup doesn't sign it straight back in", async () => {
  let popup = await openPopup();
  await popup.click("#settings-tab");
  await popup.click("#sign-out");
  await popup.waitForFunction(() => /signed out/.test(document.querySelector("#connection")?.textContent ?? ""));
  // Closing Chrome clears its session storage, and it still sticks.
  await popup.evaluate(() => chrome.storage.session.get(null).then((all) => chrome.storage.session.remove(Object.keys(all))));
  await popup.close();
  popup = await openPopup();
  assert.equal(await popup.textContent("#connection"), "The extension is signed out. It connects again when you press Connect, save a job or press Apply.");
  assert.equal(await popup.textContent("#connect"), "Connect");
  await popup.click("#connect");
  await popup.waitForFunction(() => /^Connected\./.test(document.querySelector("#connection")?.textContent ?? ""));
  await popup.close();
});

test("the Apply Pilot address is a developer's setting: shown unpacked, gone from the store copy", async () => {
  const popup = await openPopup();
  await popup.click("#settings-tab");
  assert.equal(await popup.isVisible("#address"), true);
  await popup.close();

  const store = await startExtensionHarness({ storeCopy: true });
  try {
    assert.deepEqual(store.installTabs, [`${PRODUCTION}/extension`]);
    const page = await openPopup(store);
    await page.click("#settings-tab");
    assert.equal(await page.isVisible("#address"), false);
    const ask = (request: Record<string, unknown>) =>
      page.evaluate((message) => chrome.runtime.sendMessage(message), { channel: "apply-pilot-panel/v1", ...request }) as Promise<Record<string, unknown>>;
    // The harness stored its localhost address: this copy doesn't use it, or take a new one.
    assert.equal((await ask({ request: "STATUS" })).appOrigin, PRODUCTION);
    assert.equal((await ask({ request: "SET_APP_ORIGIN", appOrigin: "http://localhost:3000" })).error, "UNSUPPORTED_APP_ORIGIN");
    assert.equal((await ask({ request: "SET_APP_ORIGIN", appOrigin: PRODUCTION })).appOrigin, PRODUCTION);
    assert.ok(!store.records.some((record) => record.authorization === "bearer"), "nothing was sent to localhost");
    assert.equal(await page.textContent("#connection"), "Apply Pilot couldn't be reached. Check your internet connection, then try again.");
  } finally {
    await store.close();
  }
});
