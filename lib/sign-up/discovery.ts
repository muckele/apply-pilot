import {
  directoryBoardKey,
  directoryPreferencesFrom,
  loadJobBoardDirectory,
  matchDirectoryBoards,
  type JobBoardDirectoryEntry
} from "@/lib/job-sources/board-directory";
import { runBoardDiscovery } from "@/lib/job-sources/board-discovery";
import { normalizeBoardTokenInput } from "@/lib/job-sources/board-fetch";
import { boardAtsTypes, isBoardAts } from "@/lib/job-sources/board-url";
import { resolveDiscoveryQueries } from "@/lib/job-sources/discovery-preferences";
import { createRunDedupeIndex } from "@/lib/job-sources/ingestion";
import { prisma } from "@/lib/prisma";
import { jobMatchesSignUp } from "@/lib/sign-up/matches";

/**
 * The sign-up's real job count. Each batch syncs the next few public company boards from Apply
 * Pilot's reviewed directory: the same free board discovery the daily run uses, with no paid
 * aggregators and no AI scoring. Then it counts the person's active jobs that match their roles,
 * work style and salary. Progress is the number of boards actually checked.
 */

export const SIGN_UP_BATCH_SIZE = 6;
const BATCH_TIME_BUDGET_MS = 20_000;
const MATCH_CANDIDATE_LIMIT = 2_000;

type MatchProfile = {
  preferredRoles: string[];
  remotePreference: string;
  salaryTargetMin: number | null;
} | null;

async function matchingJobs(userId: string, profile: MatchProfile) {
  const jobs = await prisma.jobPosting.findMany({
    where: { userId, status: "ACTIVE" },
    select: {
      id: true,
      title: true,
      company: true,
      location: true,
      remoteStatus: true,
      salaryMin: true,
      salaryMax: true,
      overallFitScore: true,
      firstDiscoveredAt: true
    },
    orderBy: { firstDiscoveredAt: "desc" },
    take: MATCH_CANDIDATE_LIMIT
  });
  const criteria = {
    roles: profile?.preferredRoles ?? [],
    remoteOnly: profile?.remotePreference === "REMOTE",
    salaryMin: profile?.salaryTargetMin ?? null
  };
  return jobs.filter((job) => jobMatchesSignUp(job, criteria));
}

export async function runSignUpDiscoveryBatch(
  userId: string,
  {
    offset,
    size = SIGN_UP_BATCH_SIZE,
    directory = loadJobBoardDirectory(),
    discover = runBoardDiscovery,
    now = new Date()
  }: {
    offset: number;
    size?: number;
    directory?: readonly JobBoardDirectoryEntry[];
    discover?: typeof runBoardDiscovery;
    now?: Date;
  }
): Promise<{ checked: number; total: number; matchCount: number }> {
  const [profile, preference, known] = await Promise.all([
    prisma.userProfile.findUnique({ where: { userId } }),
    prisma.jobDiscoveryPreference.findUnique({ where: { userId } }),
    prisma.jobSource.findMany({
      where: { userId, type: { in: [...boardAtsTypes] }, boardToken: { not: null } },
      select: { type: true, boardToken: true }
    })
  ]);
  // A board the person follows or turned off is theirs to manage; the daily run handles it.
  const knownBoards = new Set(
    known.flatMap((row) =>
      isBoardAts(row.type) && row.boardToken
        ? [directoryBoardKey({ ats: row.type, token: normalizeBoardTokenInput(row.type, row.boardToken) })]
        : []
    )
  );
  const remoteOnly = preference?.remoteOnly ?? profile?.remotePreference === "REMOTE";
  const location = preference?.location ?? "";
  const ranked = matchDirectoryBoards(directory, directoryPreferencesFrom({ profile, location, remoteOnly }))
    .map((match) => match.entry)
    .filter((entry) => !knownBoards.has(directoryBoardKey(entry)));
  const queries = resolveDiscoveryQueries({ savedPreference: preference, profilePreferredRoles: profile?.preferredRoles });
  const start = Math.max(0, Math.min(offset, ranked.length));
  const slice = ranked.slice(start, start + Math.max(1, size));

  let checked = start;
  // Without roles a board would import every relevant-looking job, so nothing is searched.
  if (slice.length && queries.length) {
    const result = await discover({
      userId,
      profile,
      queries,
      location,
      remoteOnly,
      limitPerBoard: preference?.limitPerQuery ?? 8,
      maxBoards: slice.length,
      index: createRunDedupeIndex(),
      directory: slice,
      includeFollowed: false,
      deadline: Date.now() + BATCH_TIME_BUDGET_MS,
      now
    });
    checked = start + slice.length - result.boards.timeDeferred;
  } else {
    checked = start + slice.length;
  }

  const matches = await matchingJobs(userId, profile);
  return { checked: Math.min(checked, ranked.length), total: ranked.length, matchCount: matches.length };
}

export type SignUpMatch = { id: string; title: string; company: string; location: string | null };

export async function listSignUpMatches(userId: string, limit: number): Promise<{ jobs: SignUpMatch[]; count: number }> {
  const profile = await prisma.userProfile.findUnique({ where: { userId } });
  const matches = await matchingJobs(userId, profile);
  const ordered = [...matches].sort(
    (left, right) =>
      (right.overallFitScore ?? -1) - (left.overallFitScore ?? -1) ||
      right.firstDiscoveredAt.getTime() - left.firstDiscoveredAt.getTime()
  );
  return {
    count: matches.length,
    jobs: ordered.slice(0, limit).map(({ id, title, company, location }) => ({ id, title, company, location }))
  };
}
