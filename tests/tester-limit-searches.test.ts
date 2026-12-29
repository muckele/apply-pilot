import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { after as afterAll, test, type TestContext } from "node:test";
import type { AISettings, JobPosting, JobSource } from "@prisma/client";
import type { NextRequest } from "next/server";

import { TESTER_LIMIT_REACHED } from "@/lib/tester-limit/state";

// Next's request storage reads this global when it loads, so set it before any app import.
const globals = globalThis as { AsyncLocalStorage?: unknown };
const priorAsyncLocalStorage = globals.AsyncLocalStorage;
globals.AsyncLocalStorage = AsyncLocalStorage;
afterAll(() => { globals.AsyncLocalStorage = priorAsyncLocalStorage; });

async function app() {
  const [{ prisma }, { getJobSourceProvider }, { runDailyJobSearch }, { NextRequest }] = await Promise.all([
    import("@/lib/prisma"),
    import("@/lib/job-sources"),
    import("@/lib/job-sources/daily-search"),
    import("next/server")
  ]);
  return { prisma, getJobSourceProvider, runDailyJobSearch, NextRequest };
}

// Every search entry point stops for a tester who finished their test applications (20 by
// default): the routes say so with a clear 403, the background searches skip that person quietly.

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

const SEARCH_REACHED = "The search went ahead.";

/**
 * The signed-in sample person, who has agreed to the terms and made `applied` applications. Any
 * search the routes start first reads a table that here throws SEARCH_REACHED.
 */
async function asTester(t: TestContext, applied: number) {
  const { prisma } = await app();
  setEnv(t, {
    DATABASE_URL: "postgresql://invalid:invalid@127.0.0.1:1/invalid",
    DIRECT_URL: "postgresql://invalid:invalid@127.0.0.1:1/invalid",
    AUTH_SECRET: "synthetic-test-secret",
    ALLOW_DEMO_USER: "true",
    DEFAULT_DEMO_USER_ID: "user-1",
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    TESTER_LIMIT_ENABLED: undefined,
    TESTER_APPLICATION_LIMIT: undefined,
    TESTER_FEEDBACK_AFTER: undefined,
    TESTER_LIMIT_EXEMPT_EMAILS: undefined
  });
  const touched: string[] = [];
  const reached = (name: string) => async () => { touched.push(name); throw new Error(SEARCH_REACHED); };
  stub(t, prisma.user, "upsert", async () => ({ id: "user-1" }));
  stub(t, prisma, "$queryRaw", async () => [{ count: 1 }]);
  stub(t, prisma.rateLimitBucket, "deleteMany", async () => ({ count: 0 }));
  stub(t, prisma.auditLog, "findFirst", async () => ({ id: "terms-1" }));
  stub(t, prisma.user, "findUnique", async () => ({ email: "sample@example.com", testerProgress: null }));
  stub(t, prisma.application, "count", async () => applied);
  stub(t, prisma.testerProgress, "create", async () => { touched.push("testerProgress.create"); return {}; });
  stub(t, prisma.jobDiscoveryPreference, "upsert", reached("jobDiscoveryPreference.upsert"));
  stub(t, prisma.jobSource, "findFirstOrThrow", reached("jobSource.findFirstOrThrow"));
  stub(t, prisma.jobSource, "update", reached("jobSource.update"));
  stub(t, prisma.userProfile, "findUnique", reached("userProfile.findUnique"));
  return touched;
}

async function post(path: string, body: unknown, load: () => Promise<{ POST: (...args: never[]) => Promise<Response> }>, params?: Record<string, string>) {
  const { POST } = await load();
  const { NextRequest } = await app();
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const request = new NextRequest(`http://localhost${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  });
  const context = params ? { params: Promise.resolve(params) } : undefined;
  return workAsyncStorage.run({ route: path } as never, () =>
    workUnitAsyncStorage.run({ type: "request", phase: "action", headers: new Headers(), cookies: {} } as never, () =>
      (POST as (request: NextRequest, context?: unknown) => Promise<Response>)(request, context)));
}

const SOURCE_ID = "clz8w7m9a0005qwer1234tyui";
const routes = [
  {
    name: "POST /api/jobs/discover",
    path: "/api/jobs/discover",
    body: { queries: ["Solutions Engineer"] },
    load: () => import("@/app/api/jobs/discover/route"),
    firstSearchStep: "jobDiscoveryPreference.upsert"
  },
  {
    name: "POST /api/jobs/sync",
    path: "/api/jobs/sync",
    body: { jobSourceId: SOURCE_ID },
    load: () => import("@/app/api/jobs/sync/route"),
    firstSearchStep: "jobSource.findFirstOrThrow"
  },
  {
    name: "POST /api/job-sources/[id]/sync",
    path: `/api/job-sources/${SOURCE_ID}/sync`,
    body: {},
    params: { id: SOURCE_ID },
    load: () => import("@/app/api/job-sources/[id]/sync/route"),
    firstSearchStep: "jobSource.findFirstOrThrow"
  },
  {
    name: "POST /api/job-sources/[id]/test",
    path: `/api/job-sources/${SOURCE_ID}/test`,
    body: {},
    params: { id: SOURCE_ID },
    load: () => import("@/app/api/job-sources/[id]/test/route"),
    firstSearchStep: "jobSource.findFirstOrThrow"
  },
  {
    name: "POST /api/sign-up/matches",
    path: "/api/sign-up/matches",
    body: { offset: 0 },
    load: () => import("@/app/api/sign-up/matches/route"),
    firstSearchStep: "userProfile.findUnique"
  }
] as const;

for (const route of routes) {
  test(`${route.name} refuses a tester at 20 with TESTER_LIMIT_REACHED and searches nothing`, async (t) => {
    const touched = await asTester(t, 20);
    const response = await post(route.path, route.body, route.load as never, "params" in route ? route.params : undefined);
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.equal(body.code, TESTER_LIMIT_REACHED);
    assert.match(body.error, /stopped searching for new jobs/);
    // Nothing was searched, and a stopped search isn't recorded as a source failing its test.
    assert.deepEqual(touched, ["testerProgress.create"]);
  });

  test(`${route.name} still searches for a tester at 10 who hasn't sent the feedback form`, async (t) => {
    const touched = await asTester(t, 10);
    await post(route.path, route.body, route.load as never, "params" in route ? route.params : undefined);
    assert.equal(touched[0], route.firstSearchStep);
  });
}

test("the daily search skips a tester at 20 quietly, and searches for one under 20", async (t) => {
  const { prisma, getJobSourceProvider, runDailyJobSearch } = await app();
  setEnv(t, {
    LOG_LEVEL: "silent",
    THEIRSTACK_API_KEY: "synthetic-theirstack-key",
    SERPAPI_API_KEY: undefined,
    JOB_SEARCH_DAILY_PEOPLE_LIMIT: undefined,
    TESTER_LIMIT_ENABLED: undefined,
    TESTER_LIMIT_EXEMPT_EMAILS: undefined
  });
  let applied = 20;
  const reads: string[] = [];
  stub(t, prisma.rateLimitBucket, "findMany", async () => []);
  stub(t, prisma.user, "findUnique", async () => ({ email: "tester@example.test", testerProgress: null }));
  stub(t, prisma.application, "count", async () => applied);
  stub(t, prisma.testerProgress, "create", async () => ({}));
  stub(t, prisma.jobDiscoveryPreference, "findUnique", async () => { reads.push("preference"); return null; });
  stub(t, prisma.userProfile, "findUnique", async () => null);
  stub(t, prisma.jobSource, "findMany", async () => []);
  const provider = getJobSourceProvider("THEIRSTACK");
  stub(t, provider, "searchJobs", async () => { throw new Error("TheirStack must not be searched in this test."); });

  await runDailyJobSearch("user-1");
  assert.deepEqual(reads, [], "a finished tester's search stops before anything is read");

  applied = 19;
  await runDailyJobSearch("user-1");
  // No titles are saved, so nothing is paid for; the search got as far as reading the job list.
  assert.deepEqual(reads, ["preference"]);
});

function cronSource(id: string, userId: string) {
  return {
    id,
    userId,
    name: `Synthetic Source ${id}`,
    type: "GREENHOUSE",
    baseUrl: null,
    boardToken: `synthetic-${id}`,
    allowlisted: false,
    robotsChecked: false,
    lastSyncedAt: null,
    lastSyncStatus: null,
    lastSyncError: null,
    syncEnabled: true,
    notes: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    user: { email: `${userId}@example.test`, profile: null }
  } as JobSource & { user: { email: string; profile: null } };
}

const rawJob = {
  id: 1,
  title: "Solutions Engineer",
  absolute_url: "https://boards.greenhouse.io/synthetic/jobs/1",
  location: { name: "Remote" },
  content: "Partner with customers on technical discovery, API integrations, SaaS onboarding, workflows, and training."
};

function posting(jobSourceId: string, userId: string) {
  return {
    id: `job-${jobSourceId}`,
    userId,
    jobSourceId,
    title: rawJob.title,
    company: `Company ${jobSourceId}`,
    location: "Remote",
    remoteStatus: "Remote",
    sourceUrl: `${rawJob.absolute_url}-${jobSourceId}`,
    applyUrl: `${rawJob.absolute_url}-${jobSourceId}`,
    description: rawJob.content,
    salaryMin: null,
    salaryMax: null,
    datePosted: null,
    requirements: [],
    preferredQualifications: [],
    benefits: [],
    detectedTechStack: [],
    seniorityLevel: null,
    companySize: null,
    overallFitScore: null,
    confidenceScore: null,
    supportedKeywords: [],
    missingKeywords: [],
    concerns: [],
    suggestedResumeAngle: null,
    suggestedCoverLetterAngle: null
  } as unknown as JobPosting;
}

test("the cron skips a finished tester without failing the run, and still searches for everyone else", async (t) => {
  const { prisma, getJobSourceProvider, NextRequest } = await app();
  setEnv(t, {
    CRON_SECRET: "synthetic-cron-secret",
    AUTH_ALLOWED_EMAILS: "",
    AUTH_ALLOW_PUBLIC_SIGNUPS: "false",
    AI_ENABLED: "false",
    AI_MOCK_MODE: "false",
    GEMINI_API_KEY: undefined,
    OPENAI_API_KEY: undefined,
    LOG_LEVEL: "silent",
    TESTER_LIMIT_ENABLED: undefined,
    TESTER_LIMIT_EXEMPT_EMAILS: undefined
  });
  const applied: Record<string, number> = { "finished-user": 20, "other-user": 4 };
  const testerChecks: string[] = [];
  const claimed: string[] = [];
  const boardRuns: string[] = [];
  const sources = [cronSource("source-finished", "finished-user"), cronSource("source-other", "other-user"), cronSource("source-finished-2", "finished-user")];

  stub(t, prisma.user, "findUnique", async ({ where }: { where: { id: string } }) => {
    testerChecks.push(where.id);
    return { email: `${where.id}@example.test`, testerProgress: null };
  });
  stub(t, prisma.application, "count", async ({ where }: { where: { userId: string } }) => applied[where.userId]);
  stub(t, prisma.testerProgress, "create", async () => ({}));
  stub(t, prisma.jobDiscoveryPreference, "findMany", async () => [{
    userId: "finished-user",
    targetSearches: ["Solutions Engineer"],
    location: "",
    limitPerQuery: 8,
    remoteOnly: false,
    scoreImported: false,
    user: { email: "finished-user@example.test", profile: null }
  }]);
  stub(t, prisma.jobDiscoveryPreference, "update", async ({ where }: { where: { userId: string } }) => { boardRuns.push(where.userId); return {}; });
  stub(t, prisma.jobSource, "findMany", async () => sources);
  stub(t, prisma.jobSource, "updateMany", async ({ where }: { where: { id: string } }) => { claimed.push(where.id); return { count: 1 }; });
  stub(t, prisma.jobSource, "update", async () => sources[1]);
  stub(t, getJobSourceProvider("GREENHOUSE"), "searchJobs", async () => [rawJob]);
  stub(t, prisma.jobPosting, "findMany", async () => []);
  stub(t, prisma.jobPosting, "updateMany", async () => ({ count: 0 }));
  stub(t, prisma.jobPosting, "upsert", async ({ create }: { create: { jobSourceId: string; userId: string } }) => posting(create.jobSourceId, create.userId));
  stub(t, prisma.aISettings, "upsert", async () => ({
    id: "settings-1",
    userId: "other-user",
    monthlyBudgetCents: 500,
    automationBudgetCents: 150,
    maxAnalysesPerSync: 5,
    aiDiscoveryEnabled: true,
    modelOverride: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z")
  } satisfies AISettings));
  stub(t, prisma.jobPosting, "findFirstOrThrow", async () => posting("source-other", "other-user"));
  stub(t, prisma.resume, "findFirst", async () => null);
  stub(t, prisma.userProfile, "findUnique", async () => null);
  stub(t, prisma.auditLog, "create", async () => ({ id: "audit-1" }));

  const { GET } = await import("@/app/api/cron/job-discovery/route");
  const response = await GET(new NextRequest("http://localhost/api/cron/job-discovery", {
    headers: { authorization: "Bearer synthetic-cron-secret" }
  }));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.failed, 0);
  assert.deepEqual(result.preferenceResults.map((entry: { userId: string; status: string }) => [entry.userId, entry.status]), [["finished-user", "skipped"]]);
  assert.deepEqual(boardRuns, [], "no board discovery ran for the finished tester");
  assert.deepEqual(result.results.map((entry: { sourceId: string; status: string }) => [entry.sourceId, entry.status]), [
    ["source-finished", "skipped"],
    ["source-other", "success"],
    ["source-finished-2", "skipped"]
  ]);
  assert.match(result.results[0].error, /finished their test applications/);
  assert.deepEqual(claimed, ["source-other"], "only the other person's source was synced");
  // One check per person per run, however many of their sources there are.
  assert.deepEqual(testerChecks.sort(), ["finished-user", "other-user"]);
});
