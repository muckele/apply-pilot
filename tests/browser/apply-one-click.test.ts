import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { build, type Plugin } from "esbuild";
import { chromium, type Browser, type Page } from "playwright";

// G-6 in a real browser: the Apply page's one-time Gemini notice and the one-click score, built from
// the production components and served from a synthetic origin. The match API is mocked; nothing
// leaves the test. All data is synthetic.

const ORIGIN = "https://apply-pilot.test";
const REPOSITORY_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const NOTICE_KEY = "apply-pilot:gemini-notice:v1:0123456789abcdef";
const MONEY = /¢|\$|\bcost\b|charged/u;

// ScoreJobButton reads next/navigation's router; outside Next a stub records refreshes.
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
        import { ScoreJobButton } from "@/components/job-workspace/score-job-button";
        import { useGeminiNotice } from "@/components/apply-page/use-gemini-notice";

        function Harness() {
          const notice = useGeminiNotice("0123456789abcdef");
          return (
            <div className="product-shell">
              <main className="product-page-themed apply-page">
                <section className="job-card" id="step-1">
                  <ScoreJobButton jobId="job-1" label="Check my match" beforeRun={notice.ensure} />
                </section>
                {notice.window}
              </main>
            </div>
          );
        }

        createRoot(document.getElementById("root")).render(<Harness />);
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

type MatchRequest = { costConfirmed: string | null; dataConfirmed: string | null };

async function openHarness(options: { viewport?: { width: number; height: number }; noticeSeen?: boolean } = {}) {
  const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 900 } });
  const page = await context.newPage();
  const matchRequests: MatchRequest[] = [];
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
    if (url.pathname === "/api/jobs/job-1/match") {
      const headers = route.request().headers();
      matchRequests.push({ costConfirmed: headers["x-ai-cost-confirmed"] ?? null, dataConfirmed: headers["x-ai-data-confirmed"] ?? null });
      return route.fulfill({ contentType: "application/json", body: "{}" });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  if (options.noticeSeen) {
    await context.addInitScript(([key]) => { window.localStorage.setItem(key, "seen"); }, [NOTICE_KEY]);
  }
  await page.goto(`${ORIGIN}/`);
  await page.getByRole("button", { name: "Check my match" }).waitFor();
  return { page, context, matchRequests, outside };
}

// Set APPLY_WINDOW_SCREENSHOT_DIR to look at the windows.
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

test("the first paid click shows the Gemini notice once; Esc sends nothing; Continue scores in one click", async () => {
  const { page, context, matchRequests, outside } = await openHarness();
  try {
    assert.doesNotMatch(await page.locator("body").innerText(), MONEY, "no prices");

    await page.getByRole("button", { name: "Check my match" }).click();
    const notice = page.locator("dialog[data-gemini-notice]");
    await notice.waitFor();
    assert.equal(await isModal(page, "dialog[data-gemini-notice]"), true, "a real modal: the page behind is inert");
    assert.equal(await focusIsInside(page, "dialog[data-gemini-notice]"), true, "focus moves into the notice, on its heading");
    assert.match(await notice.innerText(), /Google Gemini/u);
    assert.doesNotMatch(await notice.innerText(), MONEY);
    await screenshot(page, "gemini-notice-desktop.png");
    assert.equal(matchRequests.length, 0, "nothing is sent before Continue");

    await page.keyboard.press("Escape");
    await notice.waitFor({ state: "detached" });
    await page.getByText("Nothing was sent.").waitFor();
    assert.equal(matchRequests.length, 0);
    assert.equal(await page.evaluate((key) => window.localStorage.getItem(key), NOTICE_KEY), null, "Esc isn't consent");

    await page.getByRole("button", { name: "Check my match" }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Scored. Loading your match…").waitFor();
    assert.deepEqual(matchRequests, [{ costConfirmed: "true", dataConfirmed: "true" }], "one request, carrying the consent");
    assert.equal(await page.evaluate((key) => window.localStorage.getItem(key), NOTICE_KEY), "seen");
    assert.equal(await page.evaluate(() => (window as unknown as { __refreshes?: number }).__refreshes), 1);

    // The notice never shows again for this account on this browser.
    await page.reload();
    await page.getByRole("button", { name: "Check my match" }).click();
    await page.getByText("Scored. Loading your match…").waitFor();
    assert.equal(await page.locator("dialog[data-gemini-notice]").count(), 0);
    assert.equal(matchRequests.length, 2);
    assert.deepEqual(outside, [], "nothing leaves the synthetic origin");
  } finally {
    await context.close();
  }
});

test("on a phone the notice fills the screen, with no sideways scroll", async () => {
  const { page, context } = await openHarness({ viewport: { width: 390, height: 844 } });
  try {
    await page.getByRole("button", { name: "Check my match" }).click();
    const notice = page.locator("dialog[data-gemini-notice]");
    await notice.waitFor();
    const box = await notice.boundingBox();
    assert.ok(box, "the window is laid out");
    assert.equal(Math.round(box.width), 390);
    assert.equal(Math.round(box.height), 844);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await screenshot(page, "gemini-notice-phone.png");
    const proceed = await notice.getByRole("button", { name: "Continue" }).boundingBox();
    assert.ok(proceed && proceed.height >= 44, "a thumb-sized Continue button");
  } finally {
    await context.close();
  }
});
