import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { AISettings, JobSource, JobSourceType } from "@prisma/client";

import { getJobSourceProvider } from "@/lib/job-sources";
import { DAILY_JOB_SEARCH_ACTION, runDailyJobSearch } from "@/lib/job-sources/daily-search";
import type { JobSearchCriteria, RawJob } from "@/lib/job-sources/types";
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

type Audit = { userId: string; action: string; resourceId: string; metadata: Record<string, unknown> };
type Preference = { targetSearches: string[]; location: string; remoteOnly: boolean };
type Profile = { preferredRoles: string[]; preferredLocations: string[]; location: string | null; remotePreference: string | null };

const TITLES = ["Junior Software Engineer", "Associate Software Engineer", "Support Engineer", "Solutions Engineer"];
// Noon Pacific on two days running.
const MONDAY = new Date("2027-01-04T20:00:00.000Z");
const TUESDAY = new Date("2027-01-05T20:00:00.000Z");

/** An in-memory stand-in for the tables the daily search touches; both paid providers are stubbed. */
function setup(
  t: TestContext,
  options: {
    preference?: Partial<Preference> | null;
    profile?: Partial<Profile> | null;
    sources?: Array<Partial<JobSource> & { type: JobSourceType }>;
  } = {}
) {
  for (const [name, value] of Object.entries({
    AI_ENABLED: "false",
    AI_MOCK_MODE: "false",
    LOG_LEVEL: "silent",
    THEIRSTACK_API_KEY: "synthetic-theirstack-key",
    SERPAPI_API_KEY: "synthetic-serpapi-key",
    SERPAPI_MAX_QUERIES_PER_RUN: undefined,
    JOB_SEARCH_DAILY_PEOPLE_LIMIT: undefined,
    JOB_SEARCH_DAILY_SEARCHES_PER_PERSON: undefined,
    THEIRSTACK_JOBS_PER_SEARCH: undefined,
    // These tests run many days in one real day; tests/paid-search-limit.test.ts covers the limits.
    THEIRSTACK_DAILY_SEARCHES_PER_PERSON: "1000",
    SERPAPI_DAILY_SEARCHES_PER_PERSON: "1000",
    THEIRSTACK_DAILY_SEARCHES_TOTAL: "1000",
    SERPAPI_DAILY_SEARCHES_TOTAL: "1000",
    // The tester limit has its own tests (tests/tester-limit*.test.ts).
    TESTER_LIMIT_ENABLED: "false"
  })) {
    setEnv(t, name, value);
  }

  const buckets = new Map<string, number>();
  const claimedUntil = new Map<string, Date>();
  const audits: Audit[] = [];
  const calls: Array<{ type: JobSourceType; criteria: JobSearchCriteria }> = [];
  const failing = new Set<JobSourceType>();
  // What each provider returns; nothing unless a test says so.
  const respond: { jobs: (type: JobSourceType, criteria: JobSearchCriteria) => RawJob[] } = { jobs: () => [] };
  const saved: Array<{ title: string; company: string }> = [];
  const sources = (options.sources ?? []).map((source, index) => makeSource({ id: `own-${index}`, ...source }));

  function makeSource(values: Partial<JobSource> & { type: JobSourceType }): JobSource {
    return {
      id: `source-${values.type}`,
      userId: "user-1",
      name: "Source",
      baseUrl: null,
      boardToken: null,
      allowlisted: true,
      robotsChecked: true,
      lastSyncedAt: null,
      lastSyncStatus: null,
      lastSyncError: null,
      syncEnabled: true,
      notes: null,
      createdAt: MONDAY,
      updatedAt: MONDAY,
      ...values
    };
  }

  for (const type of ["THEIRSTACK", "SERPAPI"] as const) {
    stub(t, getJobSourceProvider(type), "searchJobs", async (criteria: JobSearchCriteria) => {
      calls.push({ type, criteria });
      if (failing.has(type)) throw new Error("Provider is down.");
      return respond.jobs(type, criteria);
    });
  }
  stub(t, prisma, "$queryRaw", async (_sql: TemplateStringsArray, key: string, resetAt: Date) => {
    claimedUntil.set(key, resetAt);
    const count = (buckets.get(key) ?? 0) + 1;
    buckets.set(key, count);
    return [{ count }];
  });
  stub(t, prisma.rateLimitBucket, "findUnique", async ({ where }: { where: { key: string } }) =>
    buckets.has(where.key) ? { key: where.key } : null
  );
  stub(t, prisma.rateLimitBucket, "findMany", async ({ where }: { where: { key: { in: string[] } } }) =>
    where.key.in.filter((key) => buckets.has(key)).map((key) => ({ key, count: buckets.get(key) }))
  );
  stub(t, prisma.jobPosting, "upsert", async ({ create }: { create: { title: string; company: string } }) => {
    saved.push({ title: create.title, company: create.company });
    return { id: `posting-${saved.length}`, ...create };
  });
  stub(t, prisma.rateLimitBucket, "deleteMany", async () => ({ count: 0 }));
  stub(t, prisma.jobDiscoveryPreference, "findUnique", async () =>
    options.preference === null ? null : { targetSearches: TITLES, location: "", remoteOnly: false, ...options.preference }
  );
  stub(t, prisma.userProfile, "findUnique", async () =>
    options.profile === null || options.profile === undefined
      ? null
      : { preferredRoles: [], preferredLocations: [], location: null, remotePreference: null, ...options.profile }
  );
  stub(t, prisma.jobSource, "findFirst", async ({ where }: { where: { type: JobSourceType; name: string } }) =>
    sources.find((source) => source.type === where.type && source.name === where.name) ?? null
  );
  stub(t, prisma.jobSource, "create", async ({ data }: { data: Partial<JobSource> & { type: JobSourceType } }) => {
    const created = makeSource(data);
    sources.push(created);
    return created;
  });
  stub(t, prisma.jobSource, "findMany", async ({ where }: { where: { userId: string; type: { in: JobSourceType[] } } }) => {
    assert.equal(where.userId, "user-1");
    return sources.filter((source) => where.type.in.includes(source.type));
  });
  stub(t, prisma.jobSource, "updateMany", async () => ({ count: 1 }));
  stub(t, prisma.jobSource, "update", async () => ({}));
  stub(t, prisma.jobPosting, "findMany", async () => []);
  stub(t, prisma.jobPosting, "updateMany", async () => ({ count: 0 }));
  stub(t, prisma.auditLog, "create", async ({ data }: { data: Audit }) => { audits.push(data); return data; });
  stub(t, prisma.auditLog, "findFirst", async ({ where }: { where: { userId: string; action: string; resourceId: string } }) =>
    [...audits].reverse().find((audit) => audit.userId === where.userId && audit.action === where.action && audit.resourceId === where.resourceId) ?? null
  );
  stub(t, prisma.aISettings, "upsert", async () => ({
    id: "settings-1",
    userId: "user-1",
    monthlyBudgetCents: 500,
    automationBudgetCents: 150,
    maxAnalysesPerSync: 5,
    aiDiscoveryEnabled: false,
    modelOverride: null,
    createdAt: MONDAY,
    updatedAt: MONDAY
  } satisfies AISettings));

  const searches = (type: JobSourceType) => calls.filter((call) => call.type === type).map((call) => call.criteria);
  return { audits, buckets, claimedUntil, calls, failing, respond, saved, searches, sources, options };
}

test("the first visit of the day searches TheirStack and Google Jobs", async (t) => {
  const state = setup(t, { preference: { location: "Example City, CA" } });
  await runDailyJobSearch("user-1", MONDAY);

  const [theirStack, ...moreTheirStack] = state.searches("THEIRSTACK");
  assert.equal(moreTheirStack.length, 0);
  assert.deepEqual(theirStack.queries, TITLES);
  assert.equal(theirStack.location, "Example City, CA");
  assert.equal(theirStack.limit, 30);
  assert.equal(theirStack.dailySearch, true);
  assert.ok(state.calls.every((call) => call.criteria.fresh), "yesterday's cached answer is never reused");
  assert.equal(state.searches("SERPAPI").length, 3);
  assert.ok(state.searches("SERPAPI").every((criteria) => criteria.location === "Example City, CA"));
  assert.deepEqual(state.audits.map((audit) => audit.action), [DAILY_JOB_SEARCH_ACTION, DAILY_JOB_SEARCH_ACTION]);
});

test("THEIRSTACK_JOBS_PER_SEARCH sets how many TheirStack jobs a search asks for, up to 30, which holds the $30 day", async (t) => {
  const state = setup(t);
  setEnv(t, "THEIRSTACK_JOBS_PER_SEARCH", "20");
  await runDailyJobSearch("user-1", MONDAY);
  setEnv(t, "THEIRSTACK_JOBS_PER_SEARCH", "500");
  await runDailyJobSearch("user-1", TUESDAY);
  assert.deepEqual(state.searches("THEIRSTACK").map((criteria) => criteria.limit), [20, 30]);
});

test("later visits the same day search nothing, even at the same moment", async (t) => {
  const state = setup(t);
  await Promise.all([runDailyJobSearch("user-1", MONDAY), runDailyJobSearch("user-1", MONDAY), runDailyJobSearch("user-1", MONDAY)]);
  await runDailyJobSearch("user-1", new Date("2027-01-05T07:59:00.000Z")); // 11:59 PM Pacific, already Tuesday in UTC

  assert.equal(state.searches("THEIRSTACK").length, 1);
  assert.equal(state.searches("SERPAPI").length, 3);
});

test("the day's claim outlasts the day, so clean-up can't let a second search through", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  const dailyClaims = [...state.claimedUntil].filter(([key]) => key.startsWith("daily-job-search:"));
  // This job list, this person's searches today, the day's places, and this person's place.
  assert.equal(dailyClaims.length, 4);
  for (const [, resetAt] of dailyClaims) {
    assert.ok(resetAt.getTime() - Date.now() > 25 * 60 * 60_000);
  }
});

test("the next day searches again, and Google Jobs moves on to the next titles", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  await runDailyJobSearch("user-1", TUESDAY);

  const google = state.searches("SERPAPI").map((criteria) => criteria.query);
  assert.equal(google.length, 6);
  assert.deepEqual([...new Set(google)].sort(), [...TITLES].sort());
});

test("TheirStack is asked only for jobs found since the last search, so repeats aren't paid for", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  await runDailyJobSearch("user-1", TUESDAY);

  const [first, second] = state.searches("THEIRSTACK");
  assert.equal(first.discoveredSince, undefined);
  assert.equal(second.discoveredSince?.toISOString(), MONDAY.toISOString());
});

test("a changed job list searches again the same day, up to three searches, then shows the saved jobs", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  for (const titles of [["Office Manager"], ["Office Manager"], ["Nurse"], ["Data Analyst"], TITLES]) {
    state.options.preference = { targetSearches: titles };
    await runDailyJobSearch("user-1", MONDAY);
  }
  // Monday: the first visit, Office Manager, Nurse. Data Analyst waits, and the first list was already searched.
  assert.deepEqual(state.searches("THEIRSTACK").map((criteria) => criteria.queries), [TITLES, ["Office Manager"], ["Nurse"]]);
  assert.equal(state.searches("SERPAPI").length, 3 + 1 + 1);

  await runDailyJobSearch("user-1", TUESDAY);
  assert.equal(state.searches("THEIRSTACK").length, 4);
});

test("a new place or remote choice counts as a changed list, and so does a source's own search", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { location: "Example City, CA" };
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { location: "Example City, CA", remoteOnly: true };
  await runDailyJobSearch("user-1", MONDAY);
  assert.deepEqual(
    state.searches("THEIRSTACK").map((criteria) => [criteria.location, criteria.remote]),
    [[undefined, false], ["Example City, CA", false], ["Example City, CA", true]]
  );
});

test("JOB_SEARCH_DAILY_SEARCHES_PER_PERSON=1 keeps it to once a day whatever changes", async (t) => {
  const state = setup(t);
  setEnv(t, "JOB_SEARCH_DAILY_SEARCHES_PER_PERSON", "1");
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 1);
});

test("someone refused by the day's people limit isn't let in by changing their list", async (t) => {
  const state = setup(t);
  setEnv(t, "JOB_SEARCH_DAILY_PEOPLE_LIMIT", "1");
  stub(t, prisma.jobSource, "findMany", async () => []);
  await runDailyJobSearch("user-2", MONDAY);
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 1);
});

test("a later list can't search without the day's place, even if the first search's check failed", async (t) => {
  const state = setup(t);
  const queryRaw = prisma.$queryRaw;
  stub(t, prisma, "$queryRaw", async (sql: TemplateStringsArray, key: string, ...rest: unknown[]) => {
    if (key.match(/^daily-job-search:\d{4}-\d{2}-\d{2}$/)) throw new Error("Database is unreachable.");
    return (queryRaw as unknown as (...args: unknown[]) => unknown)(sql, key, ...rest);
  });
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.calls.length, 0);
});

test("the same titles in another order or case aren't a changed list", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: [...TITLES].reverse().map((title) => ` ${title.toLowerCase()}`) };
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 1);
});

test("a person's second and third searches don't take more of the day's places", async (t) => {
  const state = setup(t);
  setEnv(t, "JOB_SEARCH_DAILY_PEOPLE_LIMIT", "2");
  stub(t, prisma.jobSource, "findMany", async () => []);
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", MONDAY);
  await runDailyJobSearch("user-2", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 3);
});

test("TheirStack is never asked again for jobs it already sent this person, even after the list changes", async (t) => {
  const state = setup(t);
  let next = 1;
  // Jobs that don't match the titles are thrown away, but TheirStack has charged for them all the same.
  state.respond.jobs = (type) =>
    type === "THEIRSTACK" ? [0, 1].map(() => ({ id: next++, job_title: "Pastry Chef", company: "Example Bakery" })) : [];
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", MONDAY);
  await runDailyJobSearch("user-1", TUESDAY);

  const [first, second, third] = state.searches("THEIRSTACK");
  assert.equal(first.excludeJobIds, undefined);
  assert.deepEqual(second.excludeJobIds, [1, 2]);
  assert.equal(second.discoveredSince, undefined, "a changed list looks back further, but still skips what was sent");
  assert.deepEqual(new Set(third.excludeJobIds), new Set([1, 2, 3, 4]));
  assert.equal(third.discoveredSince?.toISOString(), MONDAY.toISOString());
  assert.equal(state.saved.length, 0);
});

test("only jobs that match the person's titles are saved, and Google Jobs isn't sent TheirStack's ids", async (t) => {
  const state = setup(t, { preference: { targetSearches: ["Office Manager"] } });
  const posted = new Date().toISOString();
  state.respond.jobs = (type) =>
    type === "THEIRSTACK"
      ? [
          { id: 7, job_title: "Office Manager", company: "Example Dental", url: "https://jobs.example.com/office-manager", description: "We are hiring an Office Manager to run our front office. You will manage scheduling, vendors, billing, office operations and a team of four, and work with customers every day.", date_posted: posted },
          { id: 8, job_title: "Forward Deployed Engineer", company: "Example Defense", url: "https://jobs.example.com/fde", description: "Write software.", date_posted: posted }
        ]
      : [];
  await runDailyJobSearch("user-1", MONDAY);
  assert.deepEqual(state.saved.map((job) => job.title), ["Office Manager"]);
  assert.ok(state.searches("SERPAPI").every((criteria) => criteria.excludeJobIds === undefined));
});

test("changed titles or city start a full TheirStack search again", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", TUESDAY);
  assert.equal(state.searches("THEIRSTACK")[1].discoveredSince, undefined);

  state.options.preference = { targetSearches: ["Office Manager"], location: "Example City, CA" };
  await runDailyJobSearch("user-1", new Date("2027-01-06T20:00:00.000Z"));
  assert.equal(state.searches("THEIRSTACK")[2].discoveredSince, undefined);
});

test("changing only the remote choice starts a full search again, and reordering titles doesn't", async (t) => {
  const state = setup(t);
  await runDailyJobSearch("user-1", MONDAY);
  state.options.preference = { targetSearches: [...TITLES].reverse() };
  await runDailyJobSearch("user-1", TUESDAY);
  assert.equal(state.searches("THEIRSTACK")[1].discoveredSince?.toISOString(), MONDAY.toISOString());

  state.options.preference = { remoteOnly: true };
  await runDailyJobSearch("user-1", new Date("2027-01-06T20:00:00.000Z"));
  assert.equal(state.searches("THEIRSTACK")[2].discoveredSince, undefined);
});

test("a remote choice in the profile or typed as the place searches remote jobs", async (t) => {
  // Settings > Profile doesn't update the saved search, and jobs that aren't remote would be
  // thrown away after being paid for.
  const state = setup(t, { profile: { remotePreference: "REMOTE" } });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK")[0].remote, true);

  state.options.profile = { remotePreference: "FLEXIBLE" };
  state.options.preference = { location: "Remote" };
  await runDailyJobSearch("user-1", TUESDAY);
  assert.equal(state.searches("THEIRSTACK")[1].remote, true);
  assert.equal(state.searches("THEIRSTACK")[1].location, undefined);

  state.options.preference = { location: "United States" };
  await runDailyJobSearch("user-1", new Date("2027-01-06T20:00:00.000Z"));
  assert.equal(state.searches("THEIRSTACK")[2].remote, false);
  assert.equal(state.searches("THEIRSTACK")[2].location, undefined);
});

test("the first place someone gives decides, so typing Remote isn't overruled by their home city", async (t) => {
  const state = setup(t);
  const cases: Array<[Partial<Preference>, Partial<Profile>, string | undefined, boolean]> = [
    [{ location: "Remote" }, { location: "Austin, TX" }, undefined, true],
    [{}, { preferredLocations: ["Remote"], location: "Austin, TX" }, undefined, true],
    [{}, { preferredLocations: ["Remote", "Austin, TX"] }, undefined, true],
    [{ location: "Work from home" }, { location: "Austin, TX" }, undefined, true],
    [{}, { preferredLocations: ["Work-from-home"], location: "Austin, TX" }, undefined, true],
    [{}, { preferredLocations: ["WFH", "Austin, TX"] }, undefined, true],
    ...["Not remote", "No WFH", "No work from home", "Hybrid, not fully remote", "Not a remote job", "Not  fully-remote"].map(
      (typed): [Partial<Preference>, Partial<Profile>, string, boolean] =>
        [{ location: typed }, { location: "Austin, TX" }, "Austin, TX", false]
    ),
    ...["Dallas, TX (not remote)", "Not remote, Dallas, TX", "Dallas, TX / no remote work"].map(
      (typed): [Partial<Preference>, Partial<Profile>, string, boolean] =>
        [{ location: typed }, { location: "Austin, TX" }, "Dallas, TX", false]
    ),
    [{ location: "(Dallas, TX)" }, { location: "Austin, TX" }, "(Dallas, TX)", false],
    [{ location: "Remote, not hybrid" }, { location: "Austin, TX" }, undefined, true],
    [{ location: "Remote. If not remote, Dallas" }, { location: "Austin, TX" }, undefined, true],
    [{}, { preferredLocations: ["Austin, TX", "Remote"] }, "Austin, TX", false],
    [{ location: "United States" }, { preferredLocations: ["Hybrid"], location: "Austin, TX" }, "Austin, TX", false]
  ];
  for (const [index, [preference, profile, location, remote]] of cases.entries()) {
    state.options.preference = preference;
    state.options.profile = profile;
    await runDailyJobSearch("user-1", new Date(MONDAY.getTime() + index * 24 * 60 * 60_000));
    const criteria = state.searches("THEIRSTACK")[index];
    assert.deepEqual([criteria.location, criteria.remote], [location, remote], JSON.stringify([preference, profile]));
  }
});

test("a failed source doesn't stop the other, isn't retried that day, and gets a full search next time", async (t) => {
  const state = setup(t);
  state.failing.add("THEIRSTACK");
  await runDailyJobSearch("user-1", MONDAY);
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 1);
  assert.equal(state.searches("SERPAPI").length, 3);

  state.failing.clear();
  await runDailyJobSearch("user-1", TUESDAY);
  assert.equal(state.searches("THEIRSTACK")[1].discoveredSince, undefined);
});

test("someone with no job titles yet isn't searched for, and keeps today's search for when they add some", async (t) => {
  const state = setup(t, { preference: { targetSearches: [] } });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.calls.length, 0);
  assert.equal(state.buckets.size, 0);
  assert.equal(state.sources.length, 0);

  state.options.preference = { targetSearches: ["Office Manager"] };
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 1);
});

test("a new customer is searched for by their sign-up roles, city and work style", async (t) => {
  const state = setup(t, {
    preference: null,
    profile: { preferredRoles: ["Nurse"], location: "Example City, California, United States", remotePreference: "ONSITE" }
  });
  await runDailyJobSearch("user-1", MONDAY);
  assert.deepEqual(state.searches("THEIRSTACK")[0].queries, ["Nurse"]);
  assert.equal(state.searches("THEIRSTACK")[0].location, "Example City, California, United States");
  assert.equal(state.searches("THEIRSTACK")[0].remote, false);
});

test("a blank saved location falls back to the person's city, and \"Remote\" is never sent as a place", async (t) => {
  const state = setup(t, { preference: { location: " " }, profile: { location: "Example City, CA" } });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("SERPAPI")[0].location, "Example City, CA");

  state.options.profile = { preferredLocations: ["Remote"], remotePreference: "REMOTE" };
  state.options.preference = null;
  state.options.profile.preferredRoles = ["Nurse"];
  await runDailyJobSearch("user-1", TUESDAY);
  const last = state.searches("SERPAPI").at(-1);
  assert.equal(last?.location, undefined);
  assert.equal(last?.remote, true);
});

test("a source the person turned off stays off", async (t) => {
  const state = setup(t, { sources: [{ type: "THEIRSTACK", name: "TheirStack API", syncEnabled: false }] });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 0);
  assert.equal(state.searches("SERPAPI").length, 3);
});

test("a source's own default search is used instead of the saved titles, and extra sources don't add searches", async (t) => {
  const state = setup(t, {
    sources: [
      { type: "THEIRSTACK", name: "My search", boardToken: "developer advocate" },
      { type: "THEIRSTACK", name: "Another search", boardToken: "sales engineer" }
    ]
  });
  await runDailyJobSearch("user-1", MONDAY);
  assert.deepEqual(state.searches("THEIRSTACK").map((criteria) => criteria.queries), [["developer advocate"]]);
  assert.equal(state.sources.filter((source) => source.type === "THEIRSTACK").length, 2);
});

test("only the first JOB_SEARCH_DAILY_PEOPLE_LIMIT people a day are searched for", async (t) => {
  const state = setup(t);
  setEnv(t, "JOB_SEARCH_DAILY_PEOPLE_LIMIT", "2");
  stub(t, prisma.jobSource, "findMany", async () => state.sources);
  for (const person of ["user-1", "user-2", "user-3"]) await runDailyJobSearch(person, MONDAY);
  assert.equal(state.searches("THEIRSTACK").length, 2);

  await runDailyJobSearch("user-3", TUESDAY);
  assert.equal(state.searches("THEIRSTACK").length, 3);
});

test("a people limit of 0 turns the searches off", async (t) => {
  const state = setup(t);
  setEnv(t, "JOB_SEARCH_DAILY_PEOPLE_LIMIT", "0");
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.calls.length, 0);
});

test("someone with both sources turned off doesn't use up a place in the day's limit", async (t) => {
  const state = setup(t, {
    sources: [
      { type: "THEIRSTACK", name: "TheirStack API", syncEnabled: false },
      { type: "SERPAPI", name: "SerpApi Google Jobs", syncEnabled: false }
    ]
  });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.calls.length, 0);
  assert.equal(state.buckets.size, 0);
});

test("a source's own default search runs even with no saved titles", async (t) => {
  const state = setup(t, {
    preference: { targetSearches: [] },
    sources: [{ type: "THEIRSTACK", name: "TheirStack API", boardToken: "developer advocate" }]
  });
  await runDailyJobSearch("user-1", MONDAY);
  assert.deepEqual(state.calls.map((call) => call.criteria.queries), [["developer advocate"]]);
});

test("without a paid key nothing is read or searched", async (t) => {
  const state = setup(t);
  setEnv(t, "THEIRSTACK_API_KEY", undefined);
  setEnv(t, "SERPAPI_API_KEY", "");
  stub(t, prisma.rateLimitBucket, "findUnique", async () => { throw new Error("The database was read."); });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.calls.length, 0);
});

test("a database problem never escapes into the page that started the search", async (t) => {
  const state = setup(t);
  stub(t, prisma.jobDiscoveryPreference, "findUnique", async () => { throw new Error("Database is unreachable."); });
  await runDailyJobSearch("user-1", MONDAY);
  assert.equal(state.calls.length, 0);
});
