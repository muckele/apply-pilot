import type { JobSource } from "@prisma/client";

import { assertSourceTypeComplianceEnabled } from "@/lib/job-sources/compliance";
import type { JobSearchCriteria } from "@/lib/job-sources/types";

const urlRequiredSourceTypes = new Set<JobSource["type"]>(["RSS", "COMPANY_CAREERS"]);
const userReviewedSourceTypes = new Set<JobSource["type"]>(["RSS", "COMPANY_CAREERS"]);
const boardTokenRequiredSourceTypes = new Set<JobSource["type"]>([
  "GREENHOUSE",
  "LEVER",
  "ASHBY",
  "WORKABLE"
]);
const queryDrivenSourceTypes = new Set<JobSource["type"]>([
  "REMOTIVE",
  "ADZUNA",
  "THEIRSTACK",
  "SERPAPI",
  "USAJOBS"
]);

/**
 * Sources that charge for every search or result. They run when a person visits (lib/job-sources/
 * daily-search.ts) or presses a button, never from the daily cron, so nothing is spent on people
 * who aren't using the app.
 */
export const paidSearchSourceTypes = ["THEIRSTACK", "SERPAPI"] as const satisfies ReadonlyArray<JobSource["type"]>;

export type SourceRunOptions = {
  limit?: number;
  location?: string | null;
  remoteOnly?: boolean;
  query?: string | null;
  queries?: string[];
  discoveredSince?: Date;
  excludeJobIds?: number[];
  dailySearch?: boolean;
  fresh?: boolean;
};

export function sourceRequiresUserReview(sourceType: JobSource["type"]) {
  return userReviewedSourceTypes.has(sourceType);
}

export function assertSourceCanSync(source: JobSource) {
  if (source.type === "MANUAL") {
    throw new Error("Manual sources are saved through manual job import and cannot be synced.");
  }

  assertSourceTypeComplianceEnabled(source.type);

  if (sourceRequiresUserReview(source.type) && !source.allowlisted) {
    throw new Error("Review and approve this source before testing or syncing it.");
  }

  if (urlRequiredSourceTypes.has(source.type) && !source.baseUrl) {
    throw new Error(`${source.type} sources require a URL.`);
  }

  if (boardTokenRequiredSourceTypes.has(source.type) && !source.boardToken) {
    throw new Error(`${source.type} sources require a board token or company slug.`);
  }
}

/** Sources that search by keyword (an aggregator API) rather than reading one employer's board. */
export function isQueryDrivenSourceType(sourceType: JobSource["type"]) {
  return queryDrivenSourceTypes.has(sourceType);
}

export function buildCriteriaFromSource(source: JobSource, options: SourceRunOptions = {}): JobSearchCriteria {
  const boardToken = source.boardToken?.trim() || undefined;
  const baseUrl = source.baseUrl?.trim() || undefined;
  // A query-driven source searches the run's query, else its own default search (the "Board token /
  // query" field). Never its name: the sources discovery creates are named after the provider
  // ("TheirStack API", "SerpApi Google Jobs"), which is not a job title. With neither set, the query
  // stays empty and runJobSourceSync searches the person's saved job titles instead.
  const query = options.queries
    ? undefined
    : options.query?.trim() || (queryDrivenSourceTypes.has(source.type) ? boardToken : undefined);

  return {
    query,
    queries: options.queries,
    discoveredSince: options.discoveredSince,
    excludeJobIds: options.excludeJobIds,
    dailySearch: options.dailySearch,
    fresh: options.fresh,
    company: boardToken ?? source.name,
    boardToken,
    url: baseUrl,
    location: options.location?.trim() || undefined,
    remote: options.remoteOnly,
    limit: options.limit ?? 25
  };
}
