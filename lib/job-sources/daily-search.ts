import { createHash } from "node:crypto";

import type { JobDiscoveryPreference, JobSource, UserProfile } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { getOrCreatePaidSearchSource } from "@/lib/job-sources/discovery";
import { PaidSearchLimitError, THEIRSTACK_MAX_DAILY_JOBS_PER_SEARCH } from "@/lib/job-sources/paid-search-limit";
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
import { countRateLimit } from "@/lib/security/rate-limit";
import { isTesterSearchStopped } from "@/lib/tester-limit/service";

export const DAILY_JOB_SEARCH_ACTION = "job.discovery.daily";

/**
 * TheirStack charges a credit for every job it returns. THEIRSTACK_JOBS_PER_SEARCH, 30 when unset,
 * at most THEIRSTACK_MAX_DAILY_JOBS_PER_SEARCH: more jobs to pick from, since people pass on some employers.
 */
function theirStackJobsPerSearch() {
  return Math.min(readPositiveIntegerEnv("THEIRSTACK_JOBS_PER_SEARCH", 30), THEIRSTACK_MAX_DAILY_JOBS_PER_SEARCH);
}
/**
 * JOB_SEARCH_DAILY_SEARCHES_PER_PERSON, 3 when unset: the first visit of the day, then a new search
 * only when the person changes the jobs they're looking for. 1 means once a day whatever they change.
 */
function searchesPerPersonPerDay() {
  return readPositiveIntegerEnv("JOB_SEARCH_DAILY_SEARCHES_PER_PERSON", 3);
}
/** TheirStack ids kept per source, newest first, so a job it returned once isn't paid for again. */
const seenJobIdsKept = 1000;
/** Google Jobs returns up to 10 jobs for each search, and charges for the search. */
const googleJobsPerSearch = 10;
/** Longer than any day, so a day's claim is never cleaned up before the day ends. */
const claimMs = 48 * 60 * 60_000;

const apiKeyNames = { THEIRSTACK: "THEIRSTACK_API_KEY", SERPAPI: "SERPAPI_API_KEY" } as const;

type LastSearch = { scope?: string; searchedAt?: string; lastTitle?: string; seenJobIds?: unknown };

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: METRICS_TIME_ZONE });

/** How many times the key has been claimed, or false past `limit`. Two visits at once can't both win. */
async function claim(key: string, limit: number) {
  try {
    return await countRateLimit(key, limit, claimMs);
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
  const seenJobIds = Array.isArray(last.seenJobIds)
    ? last.seenJobIds.filter((id): id is number => Number.isSafeInteger(id))
    : [];
  const googleTitles = nextTitles(titles, readPositiveIntegerEnv("SERPAPI_MAX_QUERIES_PER_RUN", 3), last.lastTitle);
  const result = await runJobSourceSync({
    userId: source.userId,
    source,
    searches: google ? googleTitles.map((query) => ({ query })) : [{ queries: titles }],
    options: {
      location,
      remoteOnly,
      fresh: true,
      dailySearch: true,
      limit: google ? googleTitles.length * googleJobsPerSearch : theirStackJobsPerSearch(),
      // The same search again only needs what is new. A changed search starts from the beginning.
      discoveredSince: !google && last.scope === scope && last.searchedAt ? new Date(last.searchedAt) : undefined,
      // Never the jobs TheirStack already sent this person, changed search or not.
      excludeJobIds: !google && seenJobIds.length ? seenJobIds : undefined
    }
  });
  const returned = result.providerJobIds ?? [];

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
      seenJobIds: google ? undefined : [...new Set([...returned, ...seenJobIds])].slice(0, seenJobIdsKept),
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

/** JOB_SEARCH_DAILY_PEOPLE_LIMIT, 40 when unset. 0 turns the daily searches off. */
function dailyPeopleLimit() {
  const limit = Number(process.env.JOB_SEARCH_DAILY_PEOPLE_LIMIT?.trim() || 40);
  return Number.isFinite(limit) ? limit : 40;
}

/** Short and stable: the same jobs (in any order or case), place and remote choice give the same key. */
function scopeHash(searches: Array<{ type: string; titles: string[] }>, place: { location?: string; remoteOnly: boolean }) {
  const scope = JSON.stringify([
    searches.map(({ type, titles }) => [type, [...new Set(titles.map((title) => title.trim().toLowerCase()))].sort()]),
    place.location ?? "",
    place.remoteOnly
  ]);
  return createHash("sha256").update(scope).digest("hex").slice(0, 16);
}

/**
 * Searches the paid job sources (TheirStack and Google Jobs) for one person: on their first visit of
 * the day, then again only when they change the jobs they're looking for, the place or the remote
 * choice, up to JOB_SEARCH_DAILY_SEARCHES_PER_PERSON times a day. Any other visit shows the jobs
 * already saved and pays for nothing, and going back to a list already searched today searches
 * nothing. It runs in the background after the page is sent, so it never throws. The daily cron
 * leaves these sources alone, so nothing is spent on people who don't come.
 */
export async function runDailyJobSearch(userId: string, now = new Date()) {
  try {
    const types = paidSearchSourceTypes.filter((type) => process.env[apiKeyNames[type]]);
    const peopleLimit = dailyPeopleLimit();
    const perPerson = searchesPerPersonPerDay();
    if (!types.length || peopleLimit <= 0) return;

    const day = dayFormat.format(now);
    const personKey = `daily-job-search:${day}:${userId}`;
    const refusedKey = `${personKey}:refused`;
    // Once today's searches are used up, or today's places are full, every later page view stops here.
    const used = await prisma.rateLimitBucket.findMany({
      where: { key: { in: [personKey, refusedKey] } },
      select: { key: true, count: true }
    });
    if (used.some(({ key, count }) => key === refusedKey || count >= perPerson)) return;
    // A tester who finished their test applications gets no more searches (lib/tester-limit).
    if (await isTesterSearchStopped(userId)) return;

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

    const place = placeAndRemote(preference, profile);
    const scopeKey = `${personKey}:${scopeHash(searches, place)}`;
    // This list was already searched today: its jobs are saved, so show those.
    if (await prisma.rateLimitBucket.findUnique({ where: { key: scopeKey }, select: { key: true } })) return;
    if (!(await claim(scopeKey, 1))) return;

    const run = await claim(personKey, perPerson);
    if (!run) return;
    // A person takes one of the day's places on their first search and keeps it for the others. A
    // later search goes ahead only once that place is recorded, so a refusal, a database error, or a
    // second list saved at the same moment can't search without one.
    const admittedKey = `${personKey}:admitted`;
    if (run === 1) {
      if (!(await claim(`daily-job-search:${day}`, peopleLimit))) {
        await claim(refusedKey, 1);
        logger.warn("daily_job_search.people_limit_reached", { peopleLimit });
        return;
      }
      await claim(admittedKey, 1);
    } else if (!(await prisma.rateLimitBucket.findUnique({ where: { key: admittedKey }, select: { key: true } }))) {
      return;
    }

    // From here this list's search is used for the day even if a provider fails: nothing is retried
    // until tomorrow, so a failing provider can't be paid again and again.
    for (const { type, source, titles } of searches) {
      try {
        await searchSource(source ?? (await getOrCreatePaidSearchSource(userId, type)), { titles, ...place }, now);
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
