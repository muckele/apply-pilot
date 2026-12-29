import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AISettings, JobSource, JobSourceType } from "@prisma/client";

import { getJobSourceProvider } from "@/lib/job-sources";
import { runAutomatedJobDiscovery } from "@/lib/job-sources/discovery";
import { PaidSearchLimitError, claimPaidSearch, paidSearchDailyLimits } from "@/lib/job-sources/paid-search-limit";
import { runJobSourceSync, testJobSource } from "@/lib/job-sources/source-management";
import type { JobSearchCriteria } from "@/lib/job-sources/types";
import { prisma } from "@/lib/prisma";

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

function setEnv(t: TestContext, changes: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(changes)) {
    const prior = process.env[name];
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

const NOW = new Date("2027-01-04T20:00:00.000Z"); // noon Pacific

function source(type: JobSourceType, userId = "user-1"): JobSource {
  return {
    id: `source-${type}-${userId}`,
    userId,
    type,
    name: type,
    baseUrl: null,
    boardToken: null,
    allowlisted: true,
    robotsChecked: true,
    lastSyncedAt: null,
    lastSyncStatus: null,
    lastSyncError: null,
    syncEnabled: true,
    notes: null,
    createdAt: NOW,
    updatedAt: NOW
  };
}

/** The limit table and both paid providers in memory. */
function setup(t: TestContext, env: Record<string, string | undefined> = {}) {
  setEnv(t, {
    AI_ENABLED: "false",
    AI_MOCK_MODE: "false",
    LOG_LEVEL: "silent",
    THEIRSTACK_API_KEY: "synthetic-theirstack-key",
    SERPAPI_API_KEY: "synthetic-serpapi-key",
    THEIRSTACK_DAILY_SEARCHES_PER_PERSON: undefined,
    THEIRSTACK_DAILY_SEARCHES_TOTAL: undefined,
    SERPAPI_DAILY_SEARCHES_PER_PERSON: undefined,
    SERPAPI_DAILY_SEARCHES_TOTAL: undefined,
    SERPAPI_MAX_QUERIES_PER_RUN: undefined,
    ...env
  });
  const buckets = new Map<string, number>();
  const calls: Array<{ type: JobSourceType; criteria: JobSearchCriteria }> = [];
  stub(t, prisma, "$queryRaw", async (_sql: TemplateStringsArray, key: string) => {
    const count = (buckets.get(key) ?? 0) + 1;
    buckets.set(key, count);
    return [{ count }];
  });
  stub(t, prisma.rateLimitBucket, "deleteMany", async () => ({ count: 0 }));
  for (const type of ["THEIRSTACK", "SERPAPI"] as const) {
    stub(t, getJobSourceProvider(type), "searchJobs", async (criteria: JobSearchCriteria) => {
      calls.push({ type, criteria });
      return [];
    });
  }
  stub(t, prisma.userProfile, "findUnique", async () => null);
  stub(t, prisma.jobDiscoveryPreference, "findUnique", async () => null);
  stub(t, prisma.jobSource, "findFirst", async ({ where }: { where: { type: JobSourceType; userId: string } }) => source(where.type, where.userId));
  stub(t, prisma.jobSource, "findMany", async () => []);
  stub(t, prisma.jobSource, "updateMany", async () => ({ count: 1 }));
  stub(t, prisma.jobSource, "update", async () => ({}));
  stub(t, prisma.jobPosting, "findMany", async () => []);
  stub(t, prisma.jobPosting, "updateMany", async () => ({ count: 0 }));
  stub(t, prisma.auditLog, "create", async () => ({}));
  stub(t, prisma.aISettings, "upsert", async () => ({
    id: "settings-1",
    userId: "user-1",
    monthlyBudgetCents: 500,
    automationBudgetCents: 150,
    maxAnalysesPerSync: 5,
    aiDiscoveryEnabled: false,
    modelOverride: null,
    createdAt: NOW,
    updatedAt: NOW
  } satisfies AISettings));
  const count = (type: JobSourceType) => calls.filter((call) => call.type === type).length;
  return { buckets, calls, count };
}

const SIXTEEN_TITLES = Array.from({ length: 16 }, (_, index) => `Engineer ${index + 1}`);

test("the defaults keep a day to about $30: three daily searches for 21 people, or 16 with a spare each", (t) => {
  setup(t);
  assert.deepEqual(paidSearchDailyLimits("THEIRSTACK"), { perPerson: 4, total: 65 });
  assert.deepEqual(paidSearchDailyLimits("SERPAPI"), { perPerson: 10, total: 195 });
});

test("a discovery run with the paid sources, again and again, stops at the day's limit, and says why once", async (t) => {
  const state = setup(t);
  const runs = [];
  for (let press = 0; press < 4; press += 1) {
    runs.push(await runAutomatedJobDiscovery({ userId: "user-1", queries: SIXTEEN_TITLES, limitPerQuery: 25, boardDirectory: [] }));
  }

  assert.equal(state.count("THEIRSTACK"), 4, "16 titles a press used to mean 16 paid searches a press");
  assert.equal(state.count("SERPAPI"), 10);
  const limited = runs[0].reports.filter((report) => report.type === "THEIRSTACK" && report.status === "skipped");
  assert.equal(limited.length, 1);
  assert.match(limited[0].details ?? "", /today's 4 TheirStack searches/);
  assert.ok(runs[0].reports.every((report) => report.status !== "error"), "the limit is not shown as an error");
});

test("Sync never asks TheirStack for more than 25 jobs, and the daily search for more than 30", async (t) => {
  const state = setup(t);
  const theirStack = { ...source("THEIRSTACK"), boardToken: "Engineer" };
  await runJobSourceSync({ userId: "user-1", source: theirStack, options: { limit: 100 } });
  await runJobSourceSync({ userId: "user-1", source: theirStack });
  await runJobSourceSync({ userId: "user-1", source: theirStack, options: { limit: 100, dailySearch: true } });
  assert.deepEqual(state.calls.map((call) => call.criteria.limit), [25, 25, 30]);
});

test("Sync and Test on a paid job source count against the same limit", async (t) => {
  const state = setup(t, { SERPAPI_DAILY_SEARCHES_PER_PERSON: "2" });
  const serp = { ...source("SERPAPI"), boardToken: "Engineer" };
  await testJobSource(serp);
  await runJobSourceSync({ userId: "user-1", source: serp });
  await assert.rejects(runJobSourceSync({ userId: "user-1", source: serp }), PaidSearchLimitError);
  assert.equal(state.count("SERPAPI"), 2);
});

test("one person's searches don't use up another person's, but the day's total stops everyone", async (t) => {
  setup(t, { THEIRSTACK_DAILY_SEARCHES_PER_PERSON: "1", THEIRSTACK_DAILY_SEARCHES_TOTAL: "2" });
  await claimPaidSearch("user-1", "THEIRSTACK", NOW);
  await assert.rejects(claimPaidSearch("user-1", "THEIRSTACK", NOW), /today's 1 TheirStack searches/);
  await claimPaidSearch("user-2", "THEIRSTACK", NOW);
  await assert.rejects(claimPaidSearch("user-3", "THEIRSTACK", NOW), /for everyone/);
});

test("the count starts again the next Pacific day", async (t) => {
  setup(t, { SERPAPI_DAILY_SEARCHES_PER_PERSON: "1" });
  await claimPaidSearch("user-1", "SERPAPI", new Date("2027-01-05T07:30:00.000Z")); // 11:30 PM Monday, Pacific
  await assert.rejects(claimPaidSearch("user-1", "SERPAPI", new Date("2027-01-05T07:59:00.000Z")), PaidSearchLimitError);
  await claimPaidSearch("user-1", "SERPAPI", new Date("2027-01-05T08:01:00.000Z")); // 12:01 AM Tuesday
});

test("0 turns a source's paid searches off, and an unreadable setting keeps the default", async (t) => {
  const state = setup(t, { SERPAPI_DAILY_SEARCHES_PER_PERSON: "0", THEIRSTACK_DAILY_SEARCHES_PER_PERSON: "lots" });
  await assert.rejects(claimPaidSearch("user-1", "SERPAPI", NOW), /turned off/);
  assert.equal(paidSearchDailyLimits("THEIRSTACK").perPerson, 4);
  assert.equal(state.count("SERPAPI"), 0);
});
