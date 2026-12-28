import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { getJobSourceProvider } from "@/lib/job-sources";
import type { JobSearchCriteria } from "@/lib/job-sources/types";

type Sent = { url: string; init: RequestInit & { next?: { revalidate?: number } } };

/** Records what the paid providers are asked. No request leaves the machine. */
function recordRequests(t: TestContext) {
  for (const name of ["THEIRSTACK_API_KEY", "SERPAPI_API_KEY"]) {
    const prior = process.env[name];
    process.env[name] = "synthetic-key";
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  }
  const sent: Sent[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: Sent["init"]) => {
    sent.push({ url, init });
    return Response.json({ data: [], jobs_results: [] });
  });
  return sent;
}

test("Google Jobs is told when someone wants remote work, the way its own Remote filter does it", async (t) => {
  const sent = recordRequests(t);
  const cases: Array<[JobSearchCriteria, string]> = [
    [{ query: "Nurse", remote: true }, "Nurse remote"],
    [{ query: "Nurse", remote: true, location: "Austin, TX" }, "Nurse remote"],
    [{ query: "Remote Nurse", remote: true }, "Remote Nurse"],
    [{ remote: true }, "jobs remote"],
    [{ query: "Nurse", remote: false }, "Nurse"],
    [{ query: "Nurse" }, "Nurse"]
  ];
  for (const [criteria, expected] of cases) {
    await getJobSourceProvider("SERPAPI").searchJobs(criteria);
    const params = new URL(sent.at(-1)!.url).searchParams;
    assert.equal(params.get("q"), expected);
    assert.equal(params.get("location"), criteria.location ?? null);
  }
});

test("a Google job marked Work from home only in its list of labels is kept as remote", async () => {
  const labels = (...extensions: string[]) =>
    getJobSourceProvider("SERPAPI").normalizeJob({ title: "Nurse", location: "Austin, TX", extensions }).remoteStatus;
  assert.equal(labels("3 days ago", "Work from home", "Full-time"), "Remote");
  assert.equal(labels("3 days ago", "Full-time"), undefined);
});

for (const type of ["THEIRSTACK", "SERPAPI"] as const) {
  test(`${type}: the same search again within the hour uses its saved answer, and a later one asks again`, async (t) => {
    const sent = recordRequests(t);
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-04T20:05:00.000Z") });
    const search = async (criteria: JobSearchCriteria = {}) => {
      await getJobSourceProvider(type).searchJobs({ query: "Nurse", ...criteria });
      return sent.at(-1)!;
    };

    const first = await search();
    t.mock.timers.setTime(new Date("2027-01-04T20:59:00.000Z").getTime());
    const again = await search();
    // Next keeps a saved answer under the address and body, so the same pair is one paid search.
    assert.deepEqual([again.url, again.init.body], [first.url, first.init.body]);
    // Next hands back an expired answer while it fetches a new one, so it must not expire within its hour.
    assert.equal(first.init.next?.revalidate, 3600);
    assert.ok(first.init.signal, "a provider that doesn't answer is given up on");

    t.mock.timers.setTime(new Date("2027-01-09T20:05:00.000Z").getTime());
    const later = await search();
    assert.notEqual(later.url, first.url);
    // Only the part after #, which is never sent, is different.
    assert.equal(later.url.split("#")[0], first.url.split("#")[0]);
  });

  test(`${type}: the daily search always asks again, and gives up after 30 seconds`, async (t) => {
    const sent = recordRequests(t);
    await getJobSourceProvider(type).searchJobs({ query: "Nurse", fresh: true });
    const { init } = sent[0];
    assert.deepEqual([init.cache, init.next, Boolean(init.signal)], ["no-store", undefined, true]);
  });
}
