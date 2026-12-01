import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import type { JobBoardDirectoryEntry } from "@/lib/job-sources/board-directory";
import { prisma } from "@/lib/prisma";
import { listSignUpMatches, runSignUpDiscoveryBatch } from "@/lib/sign-up/discovery";

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

const entry = (company: string, token: string): JobBoardDirectoryEntry => ({
  company,
  ats: "GREENHOUSE",
  token,
  industries: ["SaaS"],
  locations: [],
  remote: true,
  verifiedAt: "2026-11-03T18:00:00.000Z"
});

const directory = ["alpha", "bravo", "charlie", "delta", "echo"].map((token) => entry(token.toUpperCase(), token));

const postings = [
  { id: "j1", title: "Data Analyst", company: "Alpha", location: "Remote", remoteStatus: "Remote", salaryMin: null, salaryMax: null, overallFitScore: null, firstDiscoveredAt: new Date("2026-11-30") },
  { id: "j2", title: "Senior Data Analyst", company: "Bravo", location: "Remote", remoteStatus: "Remote", salaryMin: 50_000, salaryMax: 60_000, overallFitScore: null, firstDiscoveredAt: new Date("2026-11-29") },
  { id: "j3", title: "Account Executive", company: "Charlie", location: "Remote", remoteStatus: "Remote", salaryMin: null, salaryMax: null, overallFitScore: null, firstDiscoveredAt: new Date("2026-11-28") },
  { id: "j4", title: "Data Analyst II", company: "Delta", location: "Remote", remoteStatus: "Remote", salaryMin: null, salaryMax: null, overallFitScore: 81, firstDiscoveredAt: new Date("2026-11-01") }
];

function setup(t: TestContext, options: { roles?: string[]; known?: Array<{ type: string; boardToken: string }> } = {}) {
  const queries: Array<{ model: string; where: unknown }> = [];
  stub(t, prisma.userProfile, "findUnique", async ({ where }: { where: unknown }) => {
    queries.push({ model: "userProfile", where });
    return {
      preferredRoles: options.roles ?? ["Data Analyst"],
      preferredLocations: [],
      location: "",
      remotePreference: "REMOTE",
      industriesOfInterest: [],
      salaryTargetMin: 70_000,
      salaryTargetMax: null
    };
  });
  stub(t, prisma.jobDiscoveryPreference, "findUnique", async ({ where }: { where: unknown }) => {
    queries.push({ model: "jobDiscoveryPreference", where });
    return { targetSearches: options.roles ?? ["Data Analyst"], location: "", remoteOnly: true, limitPerQuery: 8 };
  });
  stub(t, prisma.jobSource, "findMany", async ({ where }: { where: unknown }) => {
    queries.push({ model: "jobSource", where });
    return options.known ?? [];
  });
  stub(t, prisma.jobPosting, "findMany", async ({ where }: { where: unknown }) => {
    queries.push({ model: "jobPosting", where });
    return postings;
  });
  const runs: Array<Record<string, unknown>> = [];
  const discover = async (input: Record<string, unknown>) => {
    runs.push(input);
    return { reports: [], imported: [], unchanged: [], boards: { followed: 0, directory: (input.directory as unknown[]).length, deferred: 0, timeDeferred: 0 } };
  };
  return { queries, runs, discover };
}

test("one batch checks the next slice of directory boards, never followed boards, and counts real matches", async (t) => {
  const db = setup(t);
  const result = await runSignUpDiscoveryBatch("user-1", { offset: 2, size: 2, directory, discover: db.discover as never });
  assert.deepEqual(result, { checked: 4, total: 5, matchCount: 2 });
  assert.equal(db.runs.length, 1);
  const run = db.runs[0];
  assert.equal(run.userId, "user-1");
  assert.equal(run.includeFollowed, false);
  assert.deepEqual(run.queries, ["Data Analyst"]);
  assert.equal(run.remoteOnly, true);
  assert.deepEqual((run.directory as JobBoardDirectoryEntry[]).map((board) => board.token), ["charlie", "delta"]);
  for (const query of db.queries) {
    assert.equal((query.where as { userId?: string }).userId, "user-1", `${query.model} is scoped to the user`);
  }
});

test("boards the person already follows or opted out of are not counted in the total", async (t) => {
  const db = setup(t, { known: [{ type: "GREENHOUSE", boardToken: "alpha" }] });
  const result = await runSignUpDiscoveryBatch("user-1", { offset: 0, size: 10, directory, discover: db.discover as never });
  assert.equal(result.total, 4);
  assert.deepEqual((db.runs[0].directory as JobBoardDirectoryEntry[]).map((board) => board.token), ["bravo", "charlie", "delta", "echo"]);
});

test("past the last board, nothing more is fetched and the count is still real", async (t) => {
  const db = setup(t);
  const result = await runSignUpDiscoveryBatch("user-1", { offset: 5, size: 2, directory, discover: db.discover as never });
  assert.deepEqual(result, { checked: 5, total: 5, matchCount: 2 });
  assert.equal(db.runs.length, 0);
});

test("with no roles, no board is searched, so nothing unrelated is imported", async (t) => {
  const db = setup(t, { roles: [] });
  await runSignUpDiscoveryBatch("user-1", { offset: 0, size: 2, directory, discover: db.discover as never });
  assert.equal(db.runs.length, 0);
});

test("the recommended list keeps only matching jobs, scored ones first", async (t) => {
  setup(t);
  const result = await listSignUpMatches("user-1", 5);
  assert.equal(result.count, 2);
  assert.deepEqual(result.jobs.map((job) => job.id), ["j4", "j1"]);
  assert.deepEqual(Object.keys(result.jobs[0]).sort(), ["company", "id", "location", "title"]);
});
