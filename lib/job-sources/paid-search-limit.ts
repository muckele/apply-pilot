import type { JobSource } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { paidSearchSourceTypes } from "@/lib/job-sources/source-policy";
import { METRICS_TIME_ZONE } from "@/lib/metrics/weeks";
import { logger } from "@/lib/monitoring/logger";
import { checkRateLimit } from "@/lib/security/rate-limit";

type PaidSearchType = (typeof paidSearchSourceTypes)[number];

/**
 * TheirStack charges a credit for every job it returns, so one search is clamped to this many jobs:
 * 25 for Sync, Test and discovery runs, and up to 30 for the daily search, which asks for
 * THEIRSTACK_JOBS_PER_SEARCH (lib/job-sources/daily-search.ts). With the search limits below, that
 * bounds what a day can cost.
 */
export const THEIRSTACK_MAX_JOBS_PER_SEARCH = 25;
export const THEIRSTACK_MAX_DAILY_JOBS_PER_SEARCH = 30;

/**
 * How many paid searches a day can make, for one person and for everyone together, counted on
 * Pacific days. Every paid search counts: the daily search (up to three a day: the first visit, then
 * a changed job list), Sync on a job source and its Test button. One daily search is one TheirStack
 * search and up to three Google Jobs searches, so the per-person limits leave one spare search for Sync or Test (a Sync of a source
 * with no default search makes one search for each saved title, up to three).
 *
 * The totals keep a day to about $30 for everyone at the entry list prices (TheirStack about $12.67
 * for 1,000 job credits, SerpApi about $25 for 1,000 searches): 65 TheirStack searches of at most
 * 30 jobs (the daily ceiling above, so THEIRSTACK_JOBS_PER_SEARCH can't raise it) is about $24.70, and 195 Google Jobs searches is about $4.88, about $29.58 in all. That
 * covers 21 people using all three daily searches, or 16 who also use their spare Sync or Test.
 * Each can be set lower or higher with its environment setting, and 0 turns that source's paid
 * searches off.
 */
const dailyLimits: Record<PaidSearchType, { perPerson: [string, number]; total: [string, number] }> = {
  THEIRSTACK: {
    perPerson: ["THEIRSTACK_DAILY_SEARCHES_PER_PERSON", 4],
    total: ["THEIRSTACK_DAILY_SEARCHES_TOTAL", 65]
  },
  SERPAPI: {
    perPerson: ["SERPAPI_DAILY_SEARCHES_PER_PERSON", 10],
    total: ["SERPAPI_DAILY_SEARCHES_TOTAL", 195]
  }
};

/** Longer than any day, so a day's count is never cleaned up before the day ends. */
const countMs = 48 * 60 * 60_000;
const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: METRICS_TIME_ZONE });

const providerNames: Record<PaidSearchType, string> = { THEIRSTACK: "TheirStack", SERPAPI: "Google Jobs (SerpApi)" };

export class PaidSearchLimitError extends PublicApiError {
  constructor(message: string) {
    super(message, 429);
    this.name = "PaidSearchLimitError";
  }
}

export function isPaidSearchType(type: JobSource["type"]): type is PaidSearchType {
  return (paidSearchSourceTypes as readonly string[]).includes(type);
}

/** A whole number from the environment, 0 included; anything else falls back. */
function readLimit([name, fallback]: [string, number]) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

export function paidSearchDailyLimits(type: PaidSearchType) {
  return { perPerson: readLimit(dailyLimits[type].perPerson), total: readLimit(dailyLimits[type].total) };
}

async function within(key: string, limit: number) {
  try {
    await checkRateLimit(key, limit, countMs);
    return true;
  } catch (error) {
    if (error instanceof PublicApiError) return false;
    throw error;
  }
}

/**
 * Counts one paid search against today's limits, or throws PaidSearchLimitError when either is
 * used up. Call it right before the provider is asked, so nothing is spent past the limit.
 */
export async function claimPaidSearch(userId: string, type: PaidSearchType, now = new Date()) {
  const { perPerson, total } = paidSearchDailyLimits(type);
  const day = dayFormat.format(now);
  const name = providerNames[type];

  if (!(await within(`paid-search:${type}:${day}:${userId}`, perPerson))) {
    throw new PaidSearchLimitError(
      perPerson === 0
        ? `${name} searches are turned off.`
        : `You've used today's ${perPerson} ${name} searches. They start again tomorrow. Free sources still run.`
    );
  }
  if (!(await within(`paid-search:${type}:${day}`, total))) {
    logger.warn("paid_search.daily_total_reached", { type, total });
    throw new PaidSearchLimitError(
      `Apply Pilot has used today's ${name} searches for everyone. They start again tomorrow. Free sources still run.`
    );
  }
}
