import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AISettings, JobSource, JobSourceType } from "@prisma/client";

import { getJobSourceProvider } from "@/lib/job-sources";
import {
  NO_SAVED_SEARCHES_MESSAGE,
  runJobSourceSync,
  testJobSource
} from "@/lib/job-sources/source-management";
import { buildCriteriaFromSource } from "@/lib/job-sources/source-policy";
import type { JobSearchCriteria } from "@/lib/job-sources/types";
import { prisma } from "@/lib/prisma";

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

function setEnv(t: TestContext, name: string, value: string | undefined) {
  const prior = process.env[name];
  t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
  if (value === undefined) delete process.env[name]; else process.env[name] = value;
}

function makeSource(type: JobSourceType, name: string, boardToken: string | null = null) {
  return {
    id: "source-1",
    userId: "user-1",
    name,
    type,
    baseUrl: null,
    boardToken,
    allowlisted: true,
    robotsChecked: true,
    lastSyncedAt: null,
    lastSyncStatus: null,
    lastSyncError: null,
    syncEnabled: true,
    notes: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z")
  } as JobSource;
}

/**
 * Stubs the database and the provider so a sync runs offline. The provider returns no jobs, so
 * these tests only watch which searches are made and what the source row records.
 */
function setup(
  t: TestContext,
  type: JobSourceType,
  saved: { targetSearches?: string[] | null; preferredRoles?: string[] | null }
) {
  setEnv(t, "AI_ENABLED", "false");
  setEnv(t, "AI_MOCK_MODE", "false");
  const searched: Array<string | undefined> = [];
  // The paid sources' daily limit (tests/paid-search-limit.test.ts) counts in memory here.
  stub(t, prisma, "$queryRaw", async () => [{ count: 1 }]);
  stub(t, prisma.rateLimitBucket, "deleteMany", async () => ({ count: 0 }));
  const sourceUpdates: Array<Record<string, unknown>> = [];
  stub(t, getJobSourceProvider(type), "searchJobs", async (criteria: JobSearchCriteria) => {
    searched.push(criteria.query);
    return [];
  });
  stub(t, prisma.jobDiscoveryPreference, "findUnique", async () =>
    saved.targetSearches === null || saved.targetSearches === undefined
      ? null
      : { targetSearches: saved.targetSearches }
  );
  stub(t, prisma.userProfile, "findUnique", async () =>
    saved.preferredRoles === null || saved.preferredRoles === undefined
      ? null
      : { preferredRoles: saved.preferredRoles }
  );
  stub(t, prisma.jobPosting, "findMany", async () => []);
  stub(t, prisma.jobPosting, "updateMany", async () => ({ count: 0 }));
  stub(t, prisma.jobSource, "updateMany", async () => ({ count: 1 }));
  stub(t, prisma.jobSource, "update", async ({ data }: { data: Record<string, unknown> }) => {
    sourceUpdates.push(data);
    return {};
  });
  stub(t, prisma.aISettings, "upsert", async () => ({
    id: "settings-1",
    userId: "user-1",
    monthlyBudgetCents: 500,
    automationBudgetCents: 150,
    maxAnalysesPerSync: 5,
    aiDiscoveryEnabled: false,
    modelOverride: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z")
  } satisfies AISettings));
  return { searched, sourceUpdates };
}

test("a provider-named source never searches its own name", () => {
  const theirStack = makeSource("THEIRSTACK", "TheirStack API");
  assert.equal(buildCriteriaFromSource(theirStack).query, undefined);
  assert.equal(buildCriteriaFromSource(makeSource("SERPAPI", "SerpApi Google Jobs")).query, undefined);
  assert.equal(buildCriteriaFromSource(makeSource("THEIRSTACK", "TheirStack API", "  sales engineer ")).query, "sales engineer");
  assert.equal(buildCriteriaFromSource(theirStack, { query: "solutions engineer" }).query, "solutions engineer");
  // Board sources keep their company slug, as before.
  assert.equal(buildCriteriaFromSource(makeSource("GREENHOUSE", "Acme", "acme")).company, "acme");
});

test("the daily sync searches TheirStack for each saved job title", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: ["Solutions Engineer", "Sales Engineer"] });
  const result = await runJobSourceSync({
    userId: "user-1",
    source: makeSource("THEIRSTACK", "TheirStack API"),
    profile: null,
    options: { limit: 15 }
  });

  assert.deepEqual(state.searched, ["Solutions Engineer", "Sales Engineer"]);
  assert.equal(result.imported.length, 0);
  assert.equal(state.sourceUpdates.at(-1)?.lastSyncStatus, "SUCCESS");
});

test("TheirStack searches at most 3 saved titles a run, or JOB_SOURCE_SYNC_MAX_QUERIES_PER_RUN", async (t) => {
  setEnv(t, "JOB_SOURCE_SYNC_MAX_QUERIES_PER_RUN", undefined);
  const titles = ["One", "Two", "Three", "Four", "Five"];
  const state = setup(t, "THEIRSTACK", { targetSearches: titles });
  await runJobSourceSync({ userId: "user-1", source: makeSource("THEIRSTACK", "TheirStack API"), profile: null });
  assert.deepEqual(state.searched, ["One", "Two", "Three"]);

  process.env.JOB_SOURCE_SYNC_MAX_QUERIES_PER_RUN = "2";
  state.searched.length = 0;
  await runJobSourceSync({ userId: "user-1", source: makeSource("THEIRSTACK", "TheirStack API"), profile: null });
  assert.deepEqual(state.searched, ["One", "Two"]);
});

test("the run's job limit is split across the searches, so the total stays the same", async (t) => {
  const limits: Array<number | undefined> = [];
  setup(t, "THEIRSTACK", { targetSearches: ["One", "Two", "Three"] });
  stub(t, getJobSourceProvider("THEIRSTACK"), "searchJobs", async (criteria: JobSearchCriteria) => {
    limits.push(criteria.limit);
    return [];
  });
  const source = makeSource("THEIRSTACK", "TheirStack API");

  await runJobSourceSync({ userId: "user-1", source, profile: null, options: { limit: 15 } });
  assert.deepEqual(limits, [5, 5, 5]);

  limits.length = 0;
  await runJobSourceSync({ userId: "user-1", source, profile: null });
  assert.deepEqual(limits, [9, 9, 9], "the default limit of 25 rounds up per search");

  limits.length = 0;
  await runJobSourceSync({ userId: "user-1", source: makeSource("THEIRSTACK", "TheirStack API", "sales engineer"), profile: null, options: { limit: 15 } });
  assert.deepEqual(limits, [15], "one search keeps the whole limit");
});

test("Google Jobs keeps its cap on searches per run", async (t) => {
  setEnv(t, "SERPAPI_MAX_QUERIES_PER_RUN", undefined);
  const titles = ["One", "Two", "Three", "Four", "Five"];
  const state = setup(t, "SERPAPI", { targetSearches: titles });
  await runJobSourceSync({ userId: "user-1", source: makeSource("SERPAPI", "SerpApi Google Jobs"), profile: null });
  assert.deepEqual(state.searched, ["One", "Two", "Three"]);
});

test("Google Jobs follows SERPAPI_MAX_QUERIES_PER_RUN", async (t) => {
  setEnv(t, "SERPAPI_MAX_QUERIES_PER_RUN", "1");
  const state = setup(t, "SERPAPI", { targetSearches: ["One", "Two"] });
  await runJobSourceSync({ userId: "user-1", source: makeSource("SERPAPI", "SerpApi Google Jobs"), profile: null });
  assert.deepEqual(state.searched, ["One"]);
});

test("with no saved search settings, the profile's preferred roles are searched", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: null });
  await runJobSourceSync({
    userId: "user-1",
    source: makeSource("THEIRSTACK", "TheirStack API"),
    profile: { preferredRoles: ["Account Executive"] } as never
  });
  assert.deepEqual(state.searched, ["Account Executive"]);
});

test("a source's own default search wins over saved titles and makes one search", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: ["Solutions Engineer", "Sales Engineer"] });
  await runJobSourceSync({
    userId: "user-1",
    source: makeSource("THEIRSTACK", "TheirStack API", "developer advocate"),
    profile: null
  });
  assert.deepEqual(state.searched, ["developer advocate"]);
});

test("a manual run's query wins over everything", async (t) => {
  const state = setup(t, "SERPAPI", { targetSearches: ["Solutions Engineer"] });
  await runJobSourceSync({
    userId: "user-1",
    source: makeSource("SERPAPI", "SerpApi Google Jobs", "developer advocate"),
    profile: null,
    options: { query: "sales engineer" }
  });
  assert.deepEqual(state.searched, ["sales engineer"]);
});

test("with no saved titles at all, nothing is searched and the source says why", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: [] });
  const result = await runJobSourceSync({
    userId: "user-1",
    source: makeSource("THEIRSTACK", "TheirStack API"),
    profile: { preferredRoles: ["Ignored, because saved search settings exist"] } as never
  });

  assert.deepEqual(state.searched, []);
  assert.equal(result.imported.length, 0);
  assert.equal(result.scoring.attempted, 0);
  const last = state.sourceUpdates.at(-1);
  assert.equal(last?.lastSyncStatus, "SKIPPED");
  assert.equal(last?.lastSyncError, NO_SAVED_SEARCHES_MESSAGE);
  assert.ok(last?.lastSyncedAt instanceof Date, "lastSyncedAt moves on so the cron doesn't retry every run");
});

test("testing a source uses the first saved title, and explains when there is none", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: ["Solutions Engineer", "Sales Engineer"] });
  const result = await testJobSource(makeSource("THEIRSTACK", "TheirStack API"));
  assert.equal(result.ok, true);
  assert.deepEqual(state.searched, ["Solutions Engineer"]);

  stub(t, prisma.jobDiscoveryPreference, "findUnique", async () => ({ targetSearches: [] }));
  await assert.rejects(testJobSource(makeSource("THEIRSTACK", "TheirStack API")), {
    name: "PublicApiError",
    message: NO_SAVED_SEARCHES_MESSAGE
  });
  assert.equal(state.searched.length, 1);
});

test("one failed search keeps what the other searches found and notes the failure", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: ["Solutions Engineer", "Sales Engineer"] });
  stub(t, getJobSourceProvider("THEIRSTACK"), "searchJobs", async (criteria: JobSearchCriteria) => {
    state.searched.push(criteria.query);
    if (criteria.query === "Sales Engineer") throw new Error("TheirStack returned 429");
    return [];
  });

  await runJobSourceSync({ userId: "user-1", source: makeSource("THEIRSTACK", "TheirStack API"), profile: null });

  assert.deepEqual(state.searched, ["Solutions Engineer", "Sales Engineer"]);
  const last = state.sourceUpdates.at(-1);
  assert.equal(last?.lastSyncStatus, "SUCCESS");
  assert.ok(last?.lastSyncedAt instanceof Date);
  assert.match(String(last?.lastSyncError), /1 of 2 searches failed/);
  assert.match(String(last?.lastSyncError), /Sales Engineer.*429/);
});

test("when every search fails, the sync fails as before", async (t) => {
  const state = setup(t, "THEIRSTACK", { targetSearches: ["Solutions Engineer", "Sales Engineer"] });
  stub(t, getJobSourceProvider("THEIRSTACK"), "searchJobs", async () => {
    throw new Error("TheirStack is down");
  });

  await assert.rejects(
    runJobSourceSync({ userId: "user-1", source: makeSource("THEIRSTACK", "TheirStack API"), profile: null }),
    /TheirStack is down/
  );
  assert.equal(state.sourceUpdates.at(-1)?.lastSyncStatus, "ERROR");
});

test("a posting found by two searches is imported once", async (t) => {
  setup(t, "THEIRSTACK", { targetSearches: ["Solutions Engineer", "Sales Engineer"] });
  const theirStackJob = {
    job_title: "Solutions Engineer / Sales Engineer",
    url: "https://jobs.example.com/acme/solutions-engineer",
    company: "Acme",
    location: "Remote",
    remote: true,
    description: "Solutions engineer and sales engineer: technical discovery, demos, API integrations and SaaS onboarding."
  };
  stub(t, getJobSourceProvider("THEIRSTACK"), "searchJobs", async () => [theirStackJob]);
  let upserts = 0;
  stub(t, prisma.jobPosting, "upsert", async ({ create }: { create: Record<string, unknown> }) => {
    upserts += 1;
    return { id: `job-${upserts}`, userId: "user-1", ...create };
  });

  const result = await runJobSourceSync({
    userId: "user-1",
    source: makeSource("THEIRSTACK", "TheirStack API"),
    profile: null
  });

  assert.equal(upserts, 1);
  assert.equal(result.imported.length + result.unchanged.length, 1);
});

test("a manual run still drops postings that don't match its title", async (t) => {
  setup(t, "THEIRSTACK", { targetSearches: [] });
  stub(t, getJobSourceProvider("THEIRSTACK"), "searchJobs", async () => [{
    job_title: "Solutions Engineer",
    url: "https://jobs.example.com/acme/solutions-engineer",
    company: "Acme",
    location: "Remote",
    remote: true,
    description: "Technical discovery, demos, API integrations and SaaS onboarding."
  }]);
  let upserts = 0;
  stub(t, prisma.jobPosting, "upsert", async ({ create }: { create: Record<string, unknown> }) => {
    upserts += 1;
    return { id: `job-${upserts}`, userId: "user-1", ...create };
  });
  const run = (query: string) =>
    runJobSourceSync({ userId: "user-1", source: makeSource("THEIRSTACK", "TheirStack API"), profile: null, options: { query } });

  assert.equal((await run("veterinary receptionist")).skipped, 1);
  assert.equal(upserts, 0);
  assert.equal((await run("solutions engineer")).imported.length, 1);
});
