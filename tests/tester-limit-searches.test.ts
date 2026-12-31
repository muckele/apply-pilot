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

type QueueUser = {
  email: string;
  createdAt: Date;
  testerProgress: { finishedAt: Date | null; invitedAt?: Date | null } | null;
};

/** The user filters the cron puts in a queue's AND, applied the way Postgres would. */
function userFiltersIn(where: Record<string, unknown>) {
  const conditions = (where.AND ?? []) as Array<Record<string, unknown>>;
  return conditions.filter((condition) => "user" in condition).map((condition) => condition.user as Record<string, unknown>);
}

function matchesDate(condition: unknown, value: Date | null) {
  if (condition === null) return value === null;
  if (condition && typeof condition === "object" && "gte" in condition) {
    return value !== null && value.getTime() >= (condition as { gte: Date }).gte.getTime();
  }
  throw new Error(`Unexpected date filter: ${JSON.stringify(condition)}`);
}

function matchesUser(filter: Record<string, unknown>, user: QueueUser): boolean {
  if (Array.isArray(filter.AND)) return (filter.AND as Array<Record<string, unknown>>).every((part) => matchesUser(part, user));
  if (Array.isArray(filter.OR)) return (filter.OR as Array<Record<string, unknown>>).some((part) => matchesUser(part, user));
  if ("testerProgress" in filter) {
    const is = (filter.testerProgress as { is: Record<string, unknown> | null }).is;
    if (is === null) return user.testerProgress === null;
    const progress = user.testerProgress;
    if (progress === null) return false;
    return Object.entries(is).every(([field, condition]) => {
      if (field !== "finishedAt" && field !== "invitedAt") throw new Error(`Unexpected field: ${field}`);
      return matchesDate(condition, progress[field] ?? null);
    });
  }
  if ("createdAt" in filter) return matchesDate(filter.createdAt, user.createdAt);
  if ("email" in filter) {
    const email = filter.email as { in: string[]; mode?: string };
    assert.equal(email.mode, "insensitive");
    return email.in.includes(user.email.toLowerCase());
  }
  throw new Error(`Unexpected user filter: ${JSON.stringify(filter)}`);
}

test("the still-testing query and the start date agree for every start day setting, and old accounts aren't timed out", async () => {
  const { testerStartDate, testerStillTestingUserWhere } = await import("@/lib/tester-limit/service");
  const { readTesterLimitConfig } = await import("@/lib/tester-limit/config");
  const { resolveTesterLimitState } = await import("@/lib/tester-limit/state");
  const now = new Date("2026-12-29T20:00:00.000Z");
  const day = 86_400_000;
  const ago = (days: number) => new Date(now.getTime() - days * day);
  const users: Record<string, QueueUser> = {
    "made-40-days-ago": { email: "a@example.test", createdAt: ago(40), testerProgress: null },
    "made-40-days-ago-row": { email: "b@example.test", createdAt: ago(40), testerProgress: { finishedAt: null, invitedAt: null } },
    "made-2-days-ago": { email: "c@example.test", createdAt: ago(2), testerProgress: null },
    "invited-recently": { email: "d@example.test", createdAt: ago(40), testerProgress: { finishedAt: null, invitedAt: ago(3) } },
    "invited-long-ago": { email: "e@example.test", createdAt: ago(2), testerProgress: { finishedAt: null, invitedAt: ago(30) } }
  };
  // Unset, in the future, today, inside the window, exactly on the cutoff, and before it.
  for (const startsOn of [undefined, "2027-01-04", "2026-12-29", "2026-12-20", "2026-12-15", "2026-11-01"]) {
    const config = readTesterLimitConfig({ TESTER_DEADLINE_STARTS_ON: startsOn });
    const where = testerStillTestingUserWhere(now, 14, config.deadlineStartsOn);
    for (const [id, user] of Object.entries(users)) {
      const state = resolveTesterLimitState({
        config, exempt: false, applied: 3, feedbackSubmittedAt: null, finishedAt: null,
        startedAt: testerStartDate(user, config.deadlineStartsOn), now
      });
      assert.equal(matchesUser(where, user), state.status !== "deadline_passed", `${id} with ${startsOn ?? "no start day"}`);
    }
    // An account made long ago is timed out by its creation date only with a start day before the cutoff.
    assert.equal(matchesUser(where, users["made-40-days-ago"]), startsOn !== "2026-11-01", startsOn ?? "unset");
  }
});

test("finished and deadline-passed testers leave the cron's queues, so they can't crowd out everyone else; exempt emails stay", async (t) => {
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
    JOB_DISCOVERY_MAX_BOARDS_PER_RUN: "1",
    CRON_MAX_SOURCES_PER_RUN: undefined,
    TESTER_LIMIT_ENABLED: undefined,
    TESTER_LIMIT_EXEMPT_EMAILS: "Owner@Example.test",
    // A start day before every synthetic account, so deadlines count from the first sign-in.
    TESTER_DEADLINE_STARTS_ON: "2026-01-01"
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => { throw new Error(`Unexpected network request: ${String(input)}`); }) as typeof fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  const finishedAt = new Date("2026-12-20T00:00:00.000Z");
  const dayMs = 86_400_000;
  const recent = new Date(Date.now() - 2 * dayMs);
  const longAgo = new Date(Date.now() - 40 * dayMs);
  const users = new Map<string, QueueUser>();
  const finished = Array.from({ length: 30 }, (_, index) => `finished-${String(index).padStart(2, "0")}`);
  for (const id of finished) users.set(id, { email: `${id}@example.test`, createdAt: recent, testerProgress: { finishedAt } });
  // Testers whose 14 days are over, counted from the first sign-in or from the invite date.
  users.set("late-signup", { email: "late-signup@example.test", createdAt: longAgo, testerProgress: null });
  users.set("late-invite", { email: "late-invite@example.test", createdAt: recent, testerProgress: { finishedAt: null, invitedAt: longAgo } });
  // The owner, exempt, finished a run of tests once and signed up long ago; they still get searched.
  users.set("owner", { email: "owner@example.test", createdAt: longAgo, testerProgress: { finishedAt } });
  users.set("fresh-user", { email: "fresh-user@example.test", createdAt: recent, testerProgress: null });
  users.set("feedback-user", { email: "feedback-user@example.test", createdAt: recent, testerProgress: { finishedAt: null } });
  // Signed up long ago, but invited recently: the invite date wins, so they're still testing.
  users.set("reinvited", { email: "reinvited@example.test", createdAt: longAgo, testerProgress: { finishedAt: null, invitedAt: recent } });
  const queueOrder = [...finished, "late-signup", "late-invite", "owner", "fresh-user", "feedback-user", "reinvited"];

  const preferenceWheres: Array<Record<string, unknown>> = [];
  const sourceWheres: Array<Record<string, unknown>> = [];
  const searchedPreferences: string[] = [];
  const claimed: string[] = [];
  const preferenceFor = (userId: string) => ({
    userId,
    targetSearches: ["Solutions Engineer"],
    location: "",
    limitPerQuery: 8,
    remoteOnly: false,
    scoreImported: false,
    user: { email: users.get(userId)!.email, profile: null }
  });
  const sourcesFor = queueOrder.map((userId) => cronSource(`source-${userId}`, userId));

  stub(t, prisma.user, "findUnique", async ({ where }: { where: { id: string } }) => users.get(where.id));
  stub(t, prisma.application, "count", async ({ where }: { where: { userId: string } }) =>
    where.userId.startsWith("finished-") ? 20 : 3);
  stub(t, prisma.testerProgress, "create", async () => { throw new Error("nothing new to record"); });
  stub(t, prisma.testerProgress, "updateMany", async () => { throw new Error("nothing new to record"); });
  stub(t, prisma.jobDiscoveryPreference, "findMany", async (args: { where: Record<string, unknown>; take: number }) => {
    preferenceWheres.push(args.where);
    const filters = userFiltersIn(args.where);
    return queueOrder
      .filter((userId) => filters.every((filter) => matchesUser(filter, users.get(userId)!)))
      .slice(0, args.take)
      .map(preferenceFor);
  });
  stub(t, prisma.jobDiscoveryPreference, "update", async ({ where }: { where: { userId: string } }) => {
    searchedPreferences.push(where.userId);
    return {};
  });
  stub(t, prisma.jobSource, "findMany", async (args: { where: Record<string, unknown>; take?: number }) => {
    // Followed boards for one person's preference discovery: none here.
    if (typeof args.where.userId === "string") return [];
    sourceWheres.push(args.where);
    const filters = userFiltersIn(args.where);
    return sourcesFor
      .filter((source) => filters.every((filter) => matchesUser(filter, users.get(source.userId)!)))
      .slice(0, args.take);
  });
  stub(t, prisma.jobSource, "findFirst", async () => null);
  stub(t, prisma.jobSource, "create", async ({ data }: { data: Partial<JobSource> }) => ({ ...cronSource(`directory-${data.userId}`, data.userId ?? "user"), ...data }));
  stub(t, prisma.jobSource, "updateMany", async ({ where }: { where: { id: string } }) => { claimed.push(where.id); return { count: 1 }; });
  stub(t, prisma.jobSource, "update", async ({ where }: { where: { id: string } }) => ({ id: where.id }));
  for (const type of ["GREENHOUSE", "LEVER", "ASHBY"] as const) stub(t, getJobSourceProvider(type), "searchJobs", async () => []);
  stub(t, prisma.jobPosting, "findMany", async () => []);
  stub(t, prisma.jobPosting, "updateMany", async () => ({ count: 0 }));
  stub(t, prisma.jobPosting, "upsert", async ({ create }: { create: { jobSourceId: string; userId: string } }) => posting(create.jobSourceId, create.userId));
  stub(t, prisma.aISettings, "upsert", async () => ({
    id: "settings-1",
    userId: "user",
    monthlyBudgetCents: 500,
    automationBudgetCents: 150,
    maxAnalysesPerSync: 5,
    aiDiscoveryEnabled: true,
    modelOverride: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z")
  } satisfies AISettings));
  stub(t, prisma.resume, "findFirst", async () => null);
  stub(t, prisma.userProfile, "findUnique", async () => null);
  stub(t, prisma.auditLog, "create", async () => ({ id: "audit-1" }));

  const { GET } = await import("@/app/api/cron/job-discovery/route");
  const response = await GET(new NextRequest("http://localhost/api/cron/job-discovery", {
    headers: { authorization: "Bearer synthetic-cron-secret" }
  }));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.failed, 0);

  // Both queues carry the same filter, inside AND, with nothing else on `user` at the top.
  const { testerSearchQueueUserWhere, testerStillTestingUserWhere } = await import("@/lib/tester-limit/service");
  const expected = testerSearchQueueUserWhere({ TESTER_LIMIT_EXEMPT_EMAILS: "Owner@Example.test", TESTER_DEADLINE_STARTS_ON: "2026-01-01" });
  assert.deepEqual(expected, {
    OR: [testerStillTestingUserWhere(new Date(), 14, new Date("2026-01-01T08:00:00.000Z")), { email: { in: ["owner@example.test"], mode: "insensitive" } }]
  });
  assert.deepEqual(preferenceWheres, [{ AND: [{ user: expected }] }]);
  assert.equal(sourceWheres.length, 1);
  assert.equal("user" in sourceWheres[0], false);
  assert.deepEqual(userFiltersIn(sourceWheres[0]), [expected]);

  // 30 finished testers are more than the preference phase's 25 and the source phase's 10, yet
  // everyone else is still searched; the two whose time is over are left out too.
  assert.deepEqual(result.preferenceResults.map((entry: { userId: string; status: string }) => [entry.userId, entry.status]), [
    ["owner", "success"],
    ["fresh-user", "success"],
    ["feedback-user", "success"],
    ["reinvited", "success"]
  ]);
  assert.deepEqual(searchedPreferences, ["owner", "fresh-user", "feedback-user", "reinvited"]);
  assert.deepEqual(result.results.map((entry: { sourceId: string; status: string }) => [entry.sourceId, entry.status]), [
    ["source-owner", "success"],
    ["source-fresh-user", "success"],
    ["source-feedback-user", "success"],
    ["source-reinvited", "success"]
  ]);
  assert.deepEqual(claimed, ["source-owner", "source-fresh-user", "source-feedback-user", "source-reinvited"]);
});

test("with the tester limit off, the cron's queues carry no tester filter", async (t) => {
  setEnv(t, { TESTER_LIMIT_ENABLED: "false", TESTER_LIMIT_EXEMPT_EMAILS: "owner@example.test" });
  const { testerSearchQueueUserWhere } = await import("@/lib/tester-limit/service");
  assert.equal(testerSearchQueueUserWhere(), null);
  // On, with no exempt emails: only the still-testing filter. 14 Pacific days before 29 Dec 2026
  // is 15 Dec, whose midnight is 08:00 UTC; a start before it means the deadline passed.
  const now = new Date("2026-12-29T20:00:00.000Z");
  const cutoff = new Date("2026-12-15T08:00:00.000Z");
  const notFinished = { OR: [{ testerProgress: { is: null } }, { testerProgress: { is: { finishedAt: null } } }] };
  const invitedInside = { testerProgress: { is: { invitedAt: { gte: cutoff } } } };
  const noInviteDate = { OR: [{ testerProgress: { is: null } }, { testerProgress: { is: { invitedAt: null } } }] };
  // A start day before the cutoff: with no invite date, the first sign-in has to be inside.
  assert.deepEqual(testerSearchQueueUserWhere({ TESTER_LIMIT_EXEMPT_EMAILS: "", TESTER_DEADLINE_STARTS_ON: "2026-11-01" }, now), {
    OR: [{ AND: [notFinished, { OR: [invitedInside, { AND: [{ createdAt: { gte: cutoff } }, noInviteDate] }] }] }]
  });
  // No start day set, or one inside the deadline: nobody without an invite date is timed out.
  for (const startsOn of [undefined, "2026-12-20"]) {
    assert.deepEqual(testerSearchQueueUserWhere({ TESTER_LIMIT_EXEMPT_EMAILS: "", TESTER_DEADLINE_STARTS_ON: startsOn }, now), {
      OR: [{ AND: [notFinished, { OR: [invitedInside, noInviteDate] }] }]
    });
  }
});
