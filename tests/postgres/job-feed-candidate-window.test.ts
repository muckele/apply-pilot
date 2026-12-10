import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PrismaClient } from "@prisma/client";

import { feedOrderBy, feedWhere, parseFeedFilters } from "@/lib/jobs/feed-query";
import {
  assertPostgresTestMajorVersion,
  validatePostgresTestEnvironment,
  verifyLivePostgresTestDatabase
} from "@/tests/postgres/postgres-test-harness";

// The Jobs page's "Most relevant" database order on the disposable PostgreSQL database: it only
// picks the candidate window the page ranks in memory, so old saved jobs and old analyzed jobs must
// get into that window ahead of newer unscored posts, and a stale fit column must not pull a job in.
// Synthetic users, companies and URLs only.

function jobData(userId: string, key: string, datePosted: Date, overallFitScore: number | null = null) {
  const url = `https://jobs.example.test/apply/${key}`;
  return {
    userId,
    title: `Synthetic Role ${key}`,
    normalizedTitle: `synthetic-role-${key}`,
    company: "Synthetic Example Co",
    normalizedCompany: `synthetic-example-co-${key}`,
    location: "Remote",
    normalizedLocation: `remote-${key}`,
    sourceUrl: url,
    applyUrl: url,
    normalizedApplyUrl: url,
    description: "Disposable Jobs feed ranking fixture.",
    requirements: [],
    preferredQualifications: [],
    benefits: [],
    detectedTechStack: [],
    missingKeywords: [],
    supportedKeywords: [],
    concerns: [],
    sourceType: "MANUAL" as const,
    datePosted,
    overallFitScore
  };
}

test("Most relevant takes saved and analyzed jobs into its window before newer posts, and ignores the stale fit column", { timeout: 60_000 }, async () => {
  const config = validatePostgresTestEnvironment(process.env);
  assertPostgresTestMajorVersion(await verifyLivePostgresTestDatabase(config));
  const client = new PrismaClient({ datasources: { db: { url: config.url } } });
  const owner = await client.user.create({ data: { email: `feed-window-${randomUUID()}@example.test`, name: "Synthetic Feed Owner" } });
  const other = await client.user.create({ data: { email: `feed-window-other-${randomUUID()}@example.test`, name: "Synthetic Other User" } });
  try {
    const savedOld = await client.jobPosting.create({ data: jobData(owner.id, "saved-old", new Date("2026-08-01T00:00:00.000Z")) });
    const analyzedOld = await client.jobPosting.create({ data: jobData(owner.id, "analyzed-old", new Date("2026-08-02T00:00:00.000Z")) });
    // A fit column left over from an older scoring, with no stored analysis behind it.
    const staleOnly = await client.jobPosting.create({ data: jobData(owner.id, "stale-only", new Date("2026-08-03T00:00:00.000Z"), 95) });
    const newest = await client.jobPosting.create({ data: jobData(owner.id, "newest", new Date("2026-12-09T00:00:00.000Z")) });
    const newer = await client.jobPosting.create({ data: jobData(owner.id, "newer", new Date("2026-12-08T00:00:00.000Z")) });
    await client.jobPosting.create({ data: jobData(other.id, "other-user", new Date("2026-12-10T00:00:00.000Z")) });
    await client.application.create({ data: { userId: owner.id, jobPostingId: savedOld.id, status: "SAVED" } });
    await client.aIAnalysis.create({
      data: {
        userId: owner.id,
        jobPostingId: analyzedOld.id,
        type: "JOB_MATCH",
        model: "synthetic-model",
        promptName: "synthetic-job-match",
        input: {},
        output: {}
      }
    });

    const window = (sort: "relevant" | "newest", take: number) => client.jobPosting.findMany({
      where: feedWhere(owner.id, parseFeedFilters({ sort })),
      orderBy: feedOrderBy(sort),
      take,
      select: { id: true }
    }).then((rows) => rows.map((row) => row.id));

    assert.deepEqual(await window("relevant", 3), [savedOld.id, analyzedOld.id, newest.id]);
    assert.deepEqual(await window("relevant", 5), [savedOld.id, analyzedOld.id, newest.id, newer.id, staleOnly.id]);
    assert.deepEqual(await window("newest", 3), [newest.id, newer.id, staleOnly.id]);
  } finally {
    await client.user.deleteMany({ where: { id: { in: [owner.id, other.id] } } });
    await client.$disconnect();
  }
});
