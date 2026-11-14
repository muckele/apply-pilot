import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { build, type Plugin } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";

// G-7 in a real browser: "Did you apply?" in the page's one large window, built from the
// production components and served from a synthetic origin. The APIs are mocked; nothing leaves
// the test. All data is synthetic.

const ORIGIN = "https://apply-pilot.test";
const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));

// The prompt reads next/navigation's router; outside Next a stub records refreshes.
const nextNavigationStub: Plugin = {
  name: "next-navigation-stub",
  setup(builder) {
    // esbuild filters are Go regular expressions, which reject JavaScript's "u" flag.
    builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "next-navigation", namespace: "stub" }));
    builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: `export function useRouter() {
        return { refresh() { window.__refreshes = (window.__refreshes || 0) + 1; }, push() {}, replace() {}, back() {}, forward() {}, prefetch() {} };
      }`,
      loader: "js"
    }));
  }
};

let browser: Browser;
let bundle: string;
let styles: string;

before(async () => {
  const result = await build({
    absWorkingDir: REPOSITORY_ROOT,
    bundle: true,
    define: { "process.env": JSON.stringify({ NODE_ENV: "test" }), "process.env.NODE_ENV": JSON.stringify("test") },
    format: "iife",
    logLevel: "silent",
    platform: "browser",
    plugins: [nextNavigationStub],
    target: "chrome123",
    tsconfig: "tsconfig.json",
    write: false,
    jsx: "automatic",
    stdin: {
      loader: "tsx",
      resolveDir: REPOSITORY_ROOT,
      contents: `
        import { createRoot } from "react-dom/client";
        import { JobApplyReturnPrompt } from "@/components/job-workspace/job-apply-return-prompt";

        const pending = { openedEventId: "event-opened", openedAt: "2026-11-13T10:00:00.000Z" };
        createRoot(document.getElementById("root")).render(
          <div className="product-shell">
            <main className="product-page-themed">
              <button type="button">Somewhere on the job page</button>
              <JobApplyReturnPrompt jobId="job-1" company="Example Co" pending={pending} declined={null} />
            </main>
          </div>
        );
      `
    }
  });
  bundle = result.outputFiles[0].text;
  styles = await readFile(new URL("../../app/(product)/product.css", import.meta.url), "utf8");
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
});

type AppliedRequest = { method: string; body: unknown };

async function openHarness(options: { viewport?: { width: number; height: number }; appliedStatus?: number } = {}) {
  const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 900 } });
  const page = await context.newPage();
  const appliedRequests: AppliedRequest[] = [];
  const outside: string[] = [];
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) {
      outside.push(url.href);
      return route.abort();
    }
    if (url.pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/product.css"></head><body><div id="root"></div><script src="/harness.js"></script></body></html>`
      });
    }
    if (url.pathname === "/product.css") return route.fulfill({ contentType: "text/css", body: styles });
    if (url.pathname === "/harness.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    if (url.pathname === "/api/applications") {
      appliedRequests.push({ method: route.request().method(), body: route.request().postDataJSON() });
      if (options.appliedStatus === 409) {
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: "Regenerate documents.", code: "APPLICATION_DOCUMENT_EVIDENCE_STALE" })
        });
      }
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ application: { id: "application-1", status: "APPLIED" } }) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(`${ORIGIN}/`);
  await page.locator("dialog[data-apply-return]").waitFor();
  return { page, context, appliedRequests, outside };
}

// Set APPLY_WINDOW_SCREENSHOT_DIR to look at the window.
async function screenshot(page: Page, name: string) {
  const directory = process.env.APPLY_WINDOW_SCREENSHOT_DIR;
  if (directory) await page.screenshot({ path: `${directory}/${name}` });
}

async function isModal(page: Page, selector: string) {
  return page.locator(selector).evaluate((element) => element.matches(":modal"));
}

// Focus starts inside the window, on its heading: never on a button a stray Enter would press.
async function focusIsInside(page: Page, selector: string) {
  return page.locator(selector).evaluate((element) =>
    element.contains(document.activeElement) && document.activeElement?.tagName === "H2");
}

test("'Did you apply?' is the page's one large window: Esc is Not yet, and Yes records Applied in one click", async () => {
  {
    const { page, context, appliedRequests, outside } = await openHarness();
    try {
      const question = page.locator("dialog[data-apply-return]");
      assert.equal(await isModal(page, "dialog[data-apply-return]"), true, "a real modal: the page behind is inert");
      assert.equal(await focusIsInside(page, "dialog[data-apply-return]"), true);
      assert.match(await question.innerText(), /Did you submit your application to Example Co\?/u);
      const box = await question.boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0, "the window is laid out where it can be seen");
      await screenshot(page, "did-you-apply-desktop.png");
      await page.keyboard.press("Escape");
      await question.waitFor({ state: "detached" });
      assert.deepEqual(appliedRequests, [], "Esc records nothing");
      assert.deepEqual(outside, [], "nothing leaves the synthetic origin");
    } finally {
      await context.close();
    }
  }
  {
    const { page, context, appliedRequests } = await openHarness();
    try {
      await page.locator("dialog[data-apply-return]").getByRole("button", { name: "Yes, I applied" }).click();
      const recorded = page.locator("[data-applied-recorded]");
      await recorded.waitFor();
      assert.deepEqual(appliedRequests, [{ method: "POST", body: { jobPostingId: "job-1", status: "APPLIED" } }]);
      assert.equal(await recorded.getByRole("link").getAttribute("href"), "/applications?status=APPLIED");
      assert.equal(await page.locator("dialog[data-apply-return]").count(), 0);
    } finally {
      await context.close();
    }
  }
});

test("a refused Yes keeps the window open, says why, and links to the full confirmation", async () => {
  const { page, context, appliedRequests } = await openHarness({ appliedStatus: 409 });
  try {
    const question = page.locator("dialog[data-apply-return]");
    await question.getByRole("button", { name: "Yes, I applied" }).click();
    await question.locator("[data-apply-return-error]").waitFor();
    assert.match(await question.innerText(), /master résumé or reviewed evidence changed/u);
    assert.equal(await question.getByRole("link", { name: "Choose what I sent" }).getAttribute("href"), "/jobs/job-1/apply?didYouApply=yes");
    assert.equal(await question.getByRole("button", { name: "Yes, I applied" }).count(), 0);
    assert.equal(appliedRequests.length, 1);
    assert.equal(await page.locator("[data-applied-recorded]").count(), 0);
  } finally {
    await context.close();
  }
});

test("on a phone the window fills the screen, with no sideways scroll and thumb-sized buttons", async () => {
  const { page, context } = await openHarness({ viewport: { width: 390, height: 844 } });
  try {
    const question = page.locator("dialog[data-apply-return]");
    const box = await question.boundingBox();
    assert.ok(box, "the window is laid out");
    assert.equal(Math.round(box.width), 390);
    assert.equal(Math.round(box.height), 844);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await screenshot(page, "did-you-apply-phone.png");
    const yes = await question.getByRole("button", { name: "Yes, I applied" }).boundingBox();
    assert.ok(yes && yes.height >= 44, "a thumb-sized Yes button");
  } finally {
    await context.close();
  }
});
