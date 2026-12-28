import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { TheirStackProvider } from "@/lib/job-sources/theirstack";
import type { JobSearchCriteria } from "@/lib/job-sources/types";

/** The body TheirStack is sent for these criteria. No request leaves the machine. */
async function requestBody(t: TestContext, criteria: JobSearchCriteria) {
  const prior = process.env.THEIRSTACK_API_KEY;
  process.env.THEIRSTACK_API_KEY = "synthetic-theirstack-key";
  t.after(() => { if (prior === undefined) delete process.env.THEIRSTACK_API_KEY; else process.env.THEIRSTACK_API_KEY = prior; });
  let sent: Record<string, unknown> | undefined;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    sent = JSON.parse(String(init.body));
    return Response.json({ data: [] });
  });
  await new TheirStackProvider().searchJobs(criteria);
  return sent ?? {};
}

test("several titles go in one search", async (t) => {
  const body = await requestBody(t, { queries: ["Office Manager", "Executive Assistant"], limit: 15 });
  assert.deepEqual(body.job_title_or, ["Office Manager", "Executive Assistant"]);
  assert.equal(body.limit, 15);
  assert.equal("discovered_at_gte" in body, false);
});

test("a single title still searches for that title", async (t) => {
  assert.deepEqual((await requestBody(t, { query: "Office Manager" })).job_title_or, ["Office Manager"]);
});

test("a comma in a title, which TheirStack refuses, becomes a space", async (t) => {
  const body = await requestBody(t, { queries: ["Manager, Customer Success"] });
  assert.deepEqual(body.job_title_or, ["Manager Customer Success"]);
});

test("discoveredSince asks only for jobs found since then", async (t) => {
  const body = await requestBody(t, { query: "Nurse", discoveredSince: new Date("2027-01-04T20:00:00.000Z") });
  assert.equal(body.discovered_at_gte, "2027-01-04T20:00:00.000Z");
});

test("jobs TheirStack already sent are left out, so they aren't charged for again", async (t) => {
  const body = await requestBody(t, { query: "Nurse", excludeJobIds: [101, 102] });
  assert.deepEqual(body.job_id_not, [101, 102]);
  assert.equal("job_id_not" in (await requestBody(t, { query: "Nurse", excludeJobIds: [] })), false);
});

test("titles with nothing to search for make no request, which would return paid jobs of any kind", async (t) => {
  assert.deepEqual(await requestBody(t, { queries: [",", " "] }), {});
});

test("a US city is searched with its state written both ways", async (t) => {
  for (const [typed, ...sent] of [
    ["Austin, Texas", "Austin, TX", "Austin, texas"],
    ["Austin, TX, United States", "Austin, TX", "Austin, texas"],
    ["Austin, tx", "Austin, TX", "Austin, texas"],
    ["Washington, D.C.", "Washington, DC", "Washington, district of columbia"],
    ["Austin", "Austin"],
    ["Texas", "Texas"],
    ["Paris, France", "Paris, France"]
  ]) {
    assert.deepEqual((await requestBody(t, { query: "Nurse", location: typed })).job_location_pattern_or, sent, typed);
  }
});

test("a place is matched as plain text, not as a pattern", async (t) => {
  const body = await requestBody(t, { query: "Nurse", location: "St. Louis (Downtown" });
  assert.deepEqual(body.job_location_pattern_or, ["St\\. Louis \\(Downtown"]);
});
