import "@/tests/fixtures/dom-globals";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";

import { BrowserCaptureSettings } from "@/components/browser-capture-settings";
import { createDomHarness } from "@/tests/fixtures/dom-harness";

const token = (id: string, overrides: Record<string, string | null> = {}) => ({
  id, name: `Browser ${id}`, tokenPrefix: "jmc_synthetic", scopes: [], lastUsedAt: null,
  expiresAt: "2099-01-01T00:00:00.000Z", revokedAt: null, createdAt: "2026-12-18T10:00:00.000Z", ...overrides
});

test("the extension settings link to the install page, and list and revoke connected browsers", async () => {
  const calls: string[] = [];
  const harness = createDomHarness({
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return new Response("{}");
    }) as typeof fetch,
    confirm: () => true
  });
  try {
    await harness.render(createElement(BrowserCaptureSettings, {
      initialTokens: [token("one"), token("two", { revokedAt: "2026-12-18T11:00:00.000Z" })]
    }));
    assert.equal(harness.container.querySelector('a[href="/extension"]')?.textContent, "Get the extension");
    // The extension signs itself in, so there is no token to make or paste and no folder to find.
    assert.doesNotMatch(harness.text(), /Generate|Load unpacked|App URL|Copy/u);
    assert.equal(harness.container.querySelectorAll("input").length, 0);

    const revoke = [...harness.container.querySelectorAll("button")].filter((button) => button.textContent === "Revoke");
    assert.equal(revoke.length, 1, "only the active browser can be revoked");
    await harness.click(revoke[0]);
    assert.deepEqual(calls, ["DELETE /api/browser-capture/tokens/one"]);
    assert.match(harness.text(), /Browser two/u);
  } finally {
    await harness.close();
  }
});

test("with no browser connected, the list says so", async () => {
  const harness = createDomHarness({ fetch: (async () => new Response("{}")) as typeof fetch, confirm: () => true });
  try {
    await harness.render(createElement(BrowserCaptureSettings, { initialTokens: [] }));
    assert.match(harness.text(), /No browser is connected yet\./u);
  } finally {
    await harness.close();
  }
});
