import type { JobSourceType } from "@prisma/client";

export type JobSearchCriteria = {
  query?: string;
  /** Several job titles in one search, for a provider that takes them (TheirStack). Wins over query. */
  queries?: string[];
  /** Only postings the provider found since then, so it doesn't charge for the same ones again (TheirStack). */
  discoveredSince?: Date;
  /** The provider's own ids for postings already returned to this person, so it doesn't send and charge for them again (TheirStack). */
  excludeJobIds?: number[];
  /** The daily search, which may ask TheirStack for up to THEIRSTACK_MAX_DAILY_JOBS_PER_SEARCH jobs. */
  dailySearch?: boolean;
  /** Ask the provider again rather than reuse a saved answer, which can be up to an hour old (paid sources). */
  fresh?: boolean;
  location?: string;
  remote?: boolean;
  company?: string;
  boardToken?: string;
  url?: string;
  limit?: number;
};

export type RawJob = Record<string, unknown>;

export type NormalizedJob = {
  title: string;
  company: string;
  location?: string;
  remoteStatus?: string;
  salaryMin?: number;
  salaryMax?: number;
  datePosted?: Date;
  sourceUrl: string;
  applyUrl?: string;
  description: string;
  requirements: string[];
  preferredQualifications: string[];
  benefits: string[];
  detectedTechStack: string[];
  seniorityLevel?: string;
  companySize?: string;
  sourceType: JobSourceType;
};

export type DiscoverySourceReport = {
  name: string;
  type: string;
  status: "imported" | "skipped" | "blocked" | "error";
  imported: number;
  skipped?: number;
  /** Postings already stored with identical content; they are not rewritten. */
  unchanged?: number;
  /** Postings dropped because another source already supplied the same job. */
  duplicates?: number;
  /** Postings marked EXPIRED because they vanished from their board. */
  closed?: number;
  bestRelevanceScore?: number;
  details: string;
};

export interface JobSourceProvider {
  sourceType: JobSourceType;
  searchJobs(criteria: JobSearchCriteria): Promise<RawJob[]>;
  getJobDetails(url: string): Promise<RawJob>;
  normalizeJob(rawJob: RawJob): NormalizedJob;
  validateAllowedSource(url?: string): Promise<boolean>;
}
