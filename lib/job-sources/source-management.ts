import type { JobSource, UserProfile } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { getJobSourceProvider } from "@/lib/job-sources";
import {
  importJobsFromSource,
  scoreTopImportedJobs,
  type DiscoveryScoringStopReason,
  type DiscoveryScoringSummary
} from "@/lib/job-sources/discovery";
import { resolveDiscoveryQueries } from "@/lib/job-sources/discovery-preferences";
import { createRunDedupeIndex } from "@/lib/job-sources/ingestion";
import { PaidSearchLimitError, claimPaidSearch, isPaidSearchType } from "@/lib/job-sources/paid-search-limit";
import { readPositiveIntegerEnv } from "@/lib/job-sources/prefilter";
import {
  assertSourceCanSync,
  buildCriteriaFromSource,
  isQueryDrivenSourceType,
  type SourceRunOptions
} from "@/lib/job-sources/source-policy";
import { prisma } from "@/lib/prisma";
import { getOrCreateAiSettings } from "@/lib/ai/usage";

function getRunningLockMs() {
  const minutes = Number(process.env.CRON_RUNNING_LOCK_MINUTES ?? 30);
  return Math.max(5, Number.isFinite(minutes) ? minutes : 30) * 60_000;
}

async function claimSyncLock(sourceId: string) {
  const staleBefore = new Date(Date.now() - getRunningLockMs());
  const result = await prisma.jobSource.updateMany({
    where: {
      id: sourceId,
      OR: [{ lastSyncStatus: null }, { lastSyncStatus: { not: "RUNNING" } }, { updatedAt: { lt: staleBefore } }]
    },
    data: {
      lastSyncStatus: "RUNNING",
      lastSyncError: null
    }
  });

  if (result.count === 0) {
    throw new Error("This source is already syncing. Try again after the current run finishes.");
  }
}

function formatSyncError(error: unknown) {
  return error instanceof Error ? error.message : "Source sync failed.";
}

export const NO_SAVED_SEARCHES_MESSAGE =
  "Nothing was searched. Add the job titles you want under Target searches on the Jobs page, or give this source a default search under Board token / query.";

/**
 * The searches one run of a source makes, in order. A source that isn't query-driven, or that has a
 * query or a default search, makes one search with its own criteria. A query-driven source with
 * neither searches the person's saved job titles (their target searches, else their preferred
 * roles), the same titles automated discovery uses. Each run searches at most a few of them
 * (SERPAPI_MAX_QUERIES_PER_RUN for SerpApi, JOB_SOURCE_SYNC_MAX_QUERIES_PER_RUN for the other
 * paid or rate-limited APIs, 3 by default), and runJobSourceSync splits the run's job limit
 * across them (rounded up), so a sync returns about as many jobs as one search did. An empty list
 * means there is nothing to search.
 */
export async function resolveSourceSearches(
  source: JobSource,
  options: SourceRunOptions = {},
  profile?: Pick<UserProfile, "preferredRoles"> | null
): Promise<Array<string | undefined>> {
  const ownQuery = buildCriteriaFromSource(source, options).query;
  if (!isQueryDrivenSourceType(source.type) || ownQuery) {
    return [ownQuery];
  }

  const [savedPreference, savedProfile] = await Promise.all([
    prisma.jobDiscoveryPreference.findUnique({
      where: { userId: source.userId },
      select: { targetSearches: true }
    }),
    profile !== undefined
      ? profile
      : prisma.userProfile.findUnique({ where: { userId: source.userId }, select: { preferredRoles: true } })
  ]);
  const queries = resolveDiscoveryQueries({
    savedPreference,
    profilePreferredRoles: savedProfile?.preferredRoles
  });

  const maxQueries =
    source.type === "SERPAPI"
      ? readPositiveIntegerEnv("SERPAPI_MAX_QUERIES_PER_RUN", 3)
      : readPositiveIntegerEnv("JOB_SOURCE_SYNC_MAX_QUERIES_PER_RUN", 3);
  return queries.slice(0, maxQueries);
}

const nothingScored: DiscoveryScoringSummary = {
  eligible: 0,
  attempted: 0,
  cached: 0,
  scored: 0,
  failed: 0,
  stopReason: "NOT_REQUESTED"
};

export async function testJobSource(source: JobSource, options: SourceRunOptions = {}) {
  assertSourceCanSync(source);

  const provider = getJobSourceProvider(source.type);
  const allowed = await provider.validateAllowedSource(source.baseUrl ?? undefined);

  if (!allowed) {
    throw new Error("This source is not allowed by the provider validation rules.");
  }

  const [query] = await resolveSourceSearches(source, options);
  if (isQueryDrivenSourceType(source.type) && !query) {
    throw new PublicApiError(NO_SAVED_SEARCHES_MESSAGE, 400);
  }

  if (isPaidSearchType(source.type)) await claimPaidSearch(source.userId, source.type);
  const rawJobs = await provider.searchJobs(buildCriteriaFromSource(source, { ...options, query, limit: 1 }));
  const sample = rawJobs[0] ? provider.normalizeJob(rawJobs[0]) : null;

  return {
    ok: true,
    rawCount: rawJobs.length,
    sample: sample
      ? {
          title: sample.title,
          company: sample.company || source.name,
          location: sample.location,
          sourceUrl: sample.sourceUrl
        }
      : null
  };
}

export async function runJobSourceSync({
  userId,
  source,
  options = {},
  searches: givenSearches,
  profile,
  scoringStopReason
}: {
  userId: string;
  source: JobSource;
  options?: SourceRunOptions;
  /** The exact searches to make, instead of the ones resolveSourceSearches picks. */
  searches?: Array<Pick<SourceRunOptions, "query" | "queries">>;
  profile?: UserProfile | null;
  scoringStopReason?: DiscoveryScoringStopReason | null;
}) {
  assertSourceCanSync(source);

  await claimSyncLock(source.id);

  try {
    const syncProfile = profile ?? (await prisma.userProfile.findUnique({ where: { userId } }));
    const searches: Array<Pick<SourceRunOptions, "query" | "queries">> =
      givenSearches ?? (await resolveSourceSearches(source, options, syncProfile)).map((query) => ({ query }));

    if (searches.length === 0) {
      // Searching the provider's own name would spend paid searches on unrelated jobs, so search
      // nothing and say why. lastSyncedAt moves on so the daily cron doesn't retry it every run.
      await prisma.jobSource.update({
        where: { id: source.id },
        data: {
          lastSyncedAt: new Date(),
          lastSyncStatus: "SKIPPED",
          lastSyncError: NO_SAVED_SEARCHES_MESSAGE
        }
      });

      return {
        imported: [],
        unchanged: [],
        skipped: 0,
        duplicates: 0,
        bestRelevanceScore: 0,
        scoredJobs: [],
        scoring: nothingScored
      };
    }

    // The run's job limit is shared across its searches, so several saved titles cost about as many
    // paid results as one search did. One shared dedupe index, so a posting found by two searches is
    // imported once. A failed search doesn't throw away the others: the run keeps what they found
    // and notes the failure. Only when every search fails does the run fail.
    const limitPerSearch = Math.max(1, Math.ceil((options.limit ?? 25) / searches.length));
    const index = createRunDedupeIndex();
    const results = [];
    const failures: Array<{ query: string | undefined; error: unknown }> = [];
    for (const search of searches) {
      try {
        results.push(
          await importJobsFromSource({
            userId,
            source,
            criteria: buildCriteriaFromSource(source, { ...options, ...search, limit: limitPerSearch }),
            profile: syncProfile,
            index
          })
        );
      } catch (error) {
        // Past today's paid search limit the other searches would be refused too.
        if (searches.length === 1 || (error instanceof PaidSearchLimitError && results.length === 0)) {
          throw error;
        }
        if (error instanceof PaidSearchLimitError) {
          failures.push({ query: search.query ?? search.queries?.join(", "), error });
          break;
        }
        failures.push({ query: search.query ?? search.queries?.join(", "), error });
      }
    }
    if (results.length === 0) {
      throw failures[0].error;
    }
    const result =
      results.length === 1
        ? results[0]
        : {
            imported: results.flatMap((run) => run.imported),
            unchanged: results.flatMap((run) => run.unchanged),
            skipped: results.reduce((total, run) => total + run.skipped, 0),
            duplicates: results.reduce((total, run) => total + run.duplicates, 0),
            bestRelevanceScore: Math.max(...results.map((run) => run.bestRelevanceScore)),
            providerJobIds: results.flatMap((run) => run.providerJobIds ?? [])
          };
    const aiSettings = await getOrCreateAiSettings(userId);
    const scoring = await scoreTopImportedJobs({
      userId,
      // Unchanged postings are not rewritten but keep their place in the capped scoring step.
      jobs: [...result.imported, ...result.unchanged],
      profile: syncProfile,
      limit: aiSettings.maxAnalysesPerSync,
      enabled: aiSettings.aiDiscoveryEnabled && !scoringStopReason,
      disabledReason: scoringStopReason ?? "DISABLED_BY_POLICY"
    });

    await prisma.jobSource.update({
      where: { id: source.id },
      data: {
        lastSyncedAt: new Date(),
        lastSyncStatus: "SUCCESS",
        lastSyncError: failures.length
          ? `${failures.length} of ${searches.length} searches failed. ${failures
              .map(({ query, error }) => `"${query ?? ""}": ${formatSyncError(error)}`)
              .join(" ")}`
          : null,
        robotsChecked: source.baseUrl ? true : source.robotsChecked,
        allowlisted: source.allowlisted
      }
    });

    return { ...result, scoredJobs: scoring.jobs, scoring: scoring.summary };
  } catch (error) {
    const message = formatSyncError(error);

    await prisma.jobSource.update({
      where: { id: source.id },
      data: {
        lastSyncStatus: "ERROR",
        lastSyncError: message
      }
    });

    throw error;
  }
}

export async function markJobSourceTestResult(sourceId: string, error?: unknown) {
  await prisma.jobSource.update({
    where: { id: sourceId },
    data: error
      ? {
          lastSyncStatus: "TEST_ERROR",
          lastSyncError: formatSyncError(error)
        }
      : {
          lastSyncStatus: "TEST_OK",
          lastSyncError: null
        }
  });
}
