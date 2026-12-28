import type { JobDiscoveryPreference, JobSource, UserProfile } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { getOrCreatePaidSearchSource } from "@/lib/job-sources/discovery";
import { PaidSearchLimitError } from "@/lib/job-sources/paid-search-limit";
import { resolveDiscoveryQueries } from "@/lib/job-sources/discovery-preferences";
import { preferredLocationsFromProfile } from "@/lib/job-sources/location-match";
import { readPositiveIntegerEnv } from "@/lib/job-sources/prefilter";
import { isRemoteLikeText, placeSaysRemote, withoutRefusedRemote } from "@/lib/job-sources/remote";
import { runJobSourceSync } from "@/lib/job-sources/source-management";
import { paidSearchSourceTypes } from "@/lib/job-sources/source-policy";
import { METRICS_TIME_ZONE } from "@/lib/metrics/weeks";
import { captureException, logger } from "@/lib/monitoring/logger";
import { prisma } from "@/lib/prisma";
import { writeAuditLog } from "@/lib/security/audit-log";
import { checkRateLimit } from "@/lib/security/rate-limit";

export const DAILY_JOB_SEARCH_ACTION = "job.discovery.daily";

/** TheirStack charges a credit for every job it returns, so this is the most one person's day can cost. */
const theirStackJobsPerDay = 15;
/** Google Jobs returns up to 10 jobs for each search, and charges for the search. */
const googleJobsPerSearch = 10;
/** Longer than any day, so a day's claim is never cleaned up before the day ends. */
const claimMs = 48 * 60 * 60_000;

const apiKeyNames = { THEIRSTACK: "THEIRSTACK_API_KEY", SERPAPI: "SERPAPI_API_KEY" } as const;

type LastSearch = { scope?: string; searchedAt?: string; lastTitle?: string };

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: METRICS_TIME_ZONE });

/** False once the key has been claimed `limit` times. Two visits at the same moment can't both win. */
async function claim(key: string, limit: number) {
  try {
    await checkRateLimit(key, limit, claimMs);
    return true;
  } catch (error) {
    if (error instanceof PublicApiError) return false;
    throw error;
  }
}

/** Up to `count` titles starting after the last one searched, so every title gets its turn. */
function nextTitles(titles: string[], count: number, lastTitle?: string) {
  const start = lastTitle ? titles.indexOf(lastTitle) + 1 : 0;
  return [...titles.slice(start), ...titles.slice(0, start)].slice(0, count);
}

async function searchSource(
  source: JobSource,
  search: { titles: string[]; location: string | undefined; remoteOnly: boolean },
  now: Date
) {
  const { titles, location, remoteOnly } = search;
  const scope = JSON.stringify([[...titles].sort(), location ?? "", remoteOnly]);
  const saved = await prisma.auditLog.findFirst({
    where: { userId: source.userId, action: DAILY_JOB_SEARCH_ACTION, resourceId: source.id },
    orderBy: { createdAt: "desc" },
    select: { metadata: true }
  });
  const last = (saved?.metadata ?? {}) as LastSearch;

  const google = source.type === "SERPAPI";
  const googleTitles = nextTitles(titles, readPositiveIntegerEnv("SERPAPI_MAX_QUERIES_PER_RUN", 3), last.lastTitle);
  const result = await runJobSourceSync({
    userId: source.userId,
    source,
    searches: google ? googleTitles.map((query) => ({ query })) : [{ queries: titles }],
    options: {
      location,
      remoteOnly,
      fresh: true,
      limit: google ? googleTitles.length * googleJobsPerSearch : theirStackJobsPerDay,
      // The same search again only needs what is new. A changed search starts from the beginning.
      discoveredSince: !google && last.scope === scope && last.searchedAt ? new Date(last.searchedAt) : undefined
    }
  });

  // Written only when the search worked, so after a failure the next one still covers the missed days.
  await writeAuditLog({
    userId: source.userId,
    action: DAILY_JOB_SEARCH_ACTION,
    resource: "JobSource",
    resourceId: source.id,
    metadata: {
      scope,
      searchedAt: now.toISOString(),
      lastTitle: google ? googleTitles.at(-1) : undefined,
      imported: result.imported.length,
      unchanged: result.unchanged.length,
      duplicates: result.duplicates,
      skipped: result.skipped
    }
  });
}

/** Where to look, and whether only remote jobs count, from the saved search and the profile together. */
function placeAndRemote(preference: JobDiscoveryPreference | null, profile: UserProfile | null) {
  // The first one that says anything decides, so "Remote" isn't overruled by a home city. "Hybrid",
  // "Not remote" and "United States" say nothing about where to look.
  const place = [preference?.location ?? "", ...(profile?.preferredLocations ?? []), profile?.location ?? ""]
    .map(withoutRefusedRemote)
    .find(
      (value) =>
        placeSaysRemote(value) ||
        (preferredLocationsFromProfile({ preferredLocations: [value] }).length > 0 && !isRemoteLikeText(value))
    );
  const remotePlace = place !== undefined && placeSaysRemote(place);
  return {
    location: remotePlace ? undefined : place?.trim(),
    // The import drops jobs that aren't remote for someone whose profile says remote, so don't pay for them.
    remoteOnly: Boolean(preference?.remoteOnly) || profile?.remotePreference === "REMOTE" || remotePlace
  };
}

/** JOB_SEARCH_DAILY_PEOPLE_LIMIT, 25 when unset. 0 turns the daily searches off. */
function dailyPeopleLimit() {
  const limit = Number(process.env.JOB_SEARCH_DAILY_PEOPLE_LIMIT?.trim() || 25);
  return Number.isFinite(limit) ? limit : 25;
}

/**
 * Searches the paid job sources (TheirStack and Google Jobs) for one person, at most once a day,
 * from their first visit of the day. It runs in the background after the page is sent, so it never
 * throws. The daily cron leaves these sources alone, so nothing is spent on people who don't come.
 */
export async function runDailyJobSearch(userId: string, now = new Date()) {
  try {
    const types = paidSearchSourceTypes.filter((type) => process.env[apiKeyNames[type]]);
    const peopleLimit = dailyPeopleLimit();
    if (!types.length || peopleLimit <= 0) return;

    const day = dayFormat.format(now);
    const personKey = `daily-job-search:${day}:${userId}`;
    // Every later page view that day stops here, after one read.
    if (await prisma.rateLimitBucket.findUnique({ where: { key: personKey }, select: { key: true } })) return;

    const [preference, profile, sources] = await Promise.all([
      prisma.jobDiscoveryPreference.findUnique({ where: { userId } }),
      prisma.userProfile.findUnique({ where: { userId } }),
      prisma.jobSource.findMany({ where: { userId, type: { in: types } }, orderBy: { createdAt: "asc" } })
    ]);
    const savedTitles = resolveDiscoveryQueries({
      savedPreference: preference,
      profilePreferredRoles: profile?.preferredRoles
    });
    // One source of each type a day. Turning a source off on the Job sources page stops its searches.
    const searches = types.flatMap((type) => {
      const own = sources.filter((source) => source.type === type);
      const source = own.find((candidate) => candidate.syncEnabled);
      const ownSearch = source?.boardToken?.trim();
      const titles = ownSearch ? [ownSearch] : savedTitles;
      return titles.length && (source || !own.length) ? [{ type, source, titles }] : [];
    });
    // Not claimed: someone who adds their first titles later today still gets today's search.
    if (!searches.length) return;

    if (!(await claim(personKey, 1))) return;
    if (!(await claim(`daily-job-search:${day}`, peopleLimit))) {
      logger.warn("daily_job_search.people_limit_reached", { peopleLimit });
      return;
    }

    for (const { type, source, titles } of searches) {
      try {
        await searchSource(
          source ?? (await getOrCreatePaidSearchSource(userId, type)),
          { titles, ...placeAndRemote(preference, profile) },
          now
        );
      } catch (error) {
        // Today's paid searches are used up (lib/job-sources/paid-search-limit.ts): nothing broke.
        if (error instanceof PaidSearchLimitError) {
          logger.info("daily_job_search.paid_limit_reached", { type, userId });
          continue;
        }
        captureException(error, { source: "daily-job-search", type, userId });
      }
    }
  } catch (error) {
    captureException(error, { source: "daily-job-search", userId });
  }
}
