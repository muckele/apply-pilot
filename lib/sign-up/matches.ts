import { isRemotePosting } from "@/lib/job-sources/location-match";
import { normalizeText } from "@/lib/normalize";

export type SignUpMatchJob = {
  title: string;
  location: string | null;
  remoteStatus: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
};

export type SignUpMatchCriteria = { roles: readonly string[]; remoteOnly: boolean; salaryMin: number | null };

// Same rule as discovery's query match (most of the role's words), but on the title only, so
// "jobs that match" means jobs for the roles the person named.
function titleMatchesRole(title: string, role: string) {
  const tokens = normalizeText(role).split(" ").filter((token) => token.length > 2);
  if (!tokens.length) return false;
  const words = new Set(normalizeText(title).split(" "));
  const matched = tokens.filter((token) => words.has(token)).length;
  return matched >= Math.max(1, Math.ceil(tokens.length * 0.6));
}

export function jobMatchesSignUp(job: SignUpMatchJob, criteria: SignUpMatchCriteria): boolean {
  if (criteria.roles.length && !criteria.roles.some((role) => titleMatchesRole(job.title, role))) return false;
  if (criteria.remoteOnly && !isRemotePosting(job)) return false;
  const topPay = job.salaryMax ?? job.salaryMin;
  if (criteria.salaryMin && topPay !== null && topPay < criteria.salaryMin) return false;
  return true;
}

const RECOMMENDED: Record<string, number> = { ACTIVE: 10, OPEN: 5, EXPLORING: 3 };

/** How many jobs the last screen shows, from the search status (spec §3 screen 2). */
export function recommendedJobCount(searchStatus: string | undefined): number {
  return RECOMMENDED[searchStatus ?? ""] ?? 5;
}
