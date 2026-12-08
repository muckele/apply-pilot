import assert from "node:assert/strict";
import test from "node:test";

import { applyPageStatusFromHttp, checkApplyPage } from "@/lib/apply-page/apply-page-check";

const ASHBY_FORM = "https://jobs.ashbyhq.com/synthetic-co/00000000-0000-4000-8000-000000000001/application";

function recorder(respond: () => Response) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

test("only a 404 or a 410 means the employer's page is gone", () => {
  assert.equal(applyPageStatusFromHttp(404), "gone");
  assert.equal(applyPageStatusFromHttp(410), "gone");
  assert.equal(applyPageStatusFromHttp(200), "live");
  for (const status of [301, 302, 403, 405, 429, 500, 503]) {
    assert.equal(applyPageStatusFromHttp(status), "unknown", String(status));
  }
});

test("the check is one HEAD request for the exact form page, bounded in time, not following redirects", async () => {
  const { calls, fetchImpl } = recorder(() => new Response(null, { status: 404 }));
  assert.equal(await checkApplyPage(ASHBY_FORM, fetchImpl), "gone");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ASHBY_FORM);
  assert.equal(calls[0].init?.method, "HEAD");
  assert.equal(calls[0].init?.redirect, "manual");
  assert.ok(calls[0].init?.signal instanceof AbortSignal, "a timeout bounds the request");
});

test("a live page, a redirect or a failed request never counts as gone", async () => {
  assert.equal(await checkApplyPage(ASHBY_FORM, recorder(() => new Response(null, { status: 200 })).fetchImpl), "live");
  assert.equal(
    await checkApplyPage(ASHBY_FORM, recorder(() => new Response(null, { status: 302, headers: { location: "https://example.com/" } })).fetchImpl),
    "unknown"
  );
  assert.equal(await checkApplyPage(ASHBY_FORM, recorder(() => { throw new TypeError("fetch failed"); }).fetchImpl), "unknown");
});

test("only the job boards the extension fills are checked; any other link is never requested", async () => {
  const unchecked = [
    null,
    "",
    "not a url",
    "http://jobs.ashbyhq.com/synthetic-co/1/application",
    "https://careers.example.com/apply",
    "https://127.0.0.1/apply",
    "https://jobs.ashbyhq.com.example.net/apply"
  ];
  for (const url of unchecked) {
    const { calls, fetchImpl } = recorder(() => new Response(null, { status: 404 }));
    assert.equal(await checkApplyPage(url, fetchImpl), "unknown", String(url));
    assert.equal(calls.length, 0, String(url));
  }
  for (const url of ["https://job-boards.greenhouse.io/synthetic-co/jobs/1", "https://jobs.lever.co/synthetic-co/1/apply"]) {
    const { calls, fetchImpl } = recorder(() => new Response(null, { status: 410 }));
    assert.equal(await checkApplyPage(url, fetchImpl), "gone", url);
    assert.equal(calls.length, 1, url);
  }
});
