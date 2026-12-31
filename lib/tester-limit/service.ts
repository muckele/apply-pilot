import type { Prisma, PrismaClient } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { captureException } from "@/lib/monitoring/logger";
import { appliedApplicationWhere, notAppliedApplicationWhere } from "@/lib/onboarding";
import { prisma } from "@/lib/prisma";
import { getTesterLimitExemptEmails, isTesterLimitExempt, readTesterLimitConfig } from "@/lib/tester-limit/config";
import { pacificDayNumber, startOfPacificDay } from "@/lib/tester-limit/days";
import { TESTER_DEADLINE_SEARCH_STOPPED_MESSAGE } from "@/lib/tester-limit/messages";
import type { TesterFeedbackAnswers } from "@/lib/tester-limit/questions";
import {
  TESTER_DEADLINE_PASSED,
  TESTER_LIMIT_REACHED,
  TESTER_SEARCH_STOPPED_MESSAGE,
  resolveTesterLimitState,
  testerStartBlockMessage,
  type TesterLimitState,
  type TesterStartBlock
} from "@/lib/tester-limit/state";

/**
 * The tester limit, read from the database. Every check goes through loadTesterLimitState, which
 * counts applications with testerCountedApplicationWhere: an application the person made
 * (appliedApplicationWhere, lib/onboarding.ts) or one with a run that reached preparing, so
 * cancelling a prepared application instead of confirming it still uses one up. The onboarding
 * checklist keeps appliedApplicationWhere alone. loadTesterLimitState writes nothing on an
 * ordinary page view: its only write is the one-time finishedAt record, made the first time someone
 * is seen at the limit, and a failure there is reported, never shown to the person. The page guard
 * also records the last visit (recordTesterLastSeen), at most once an hour, on the same terms.
 *
 * The deadline: a tester has TESTER_DEADLINE_DAYS Pacific days from their start date
 * (testerStartDate: invitedAt if set, else the later of the first sign-in and
 * TESTER_DEADLINE_STARTS_ON; no start date and so no deadline when neither is set) to reach the
 * limit; after that they
 * are "deadline_passed" (lib/tester-limit/state.ts) and their searches and new applications stop.
 */

type TesterLimitPrisma = Pick<PrismaClient, "user" | "application" | "applicationRun" | "testerProgress">;

export type TesterLimitDependencies = {
  prismaClient?: TesterLimitPrisma;
  env?: Record<string, string | undefined>;
  now?: () => Date;
};

export class TesterLimitError extends PublicApiError {
  readonly code: TesterStartBlock;

  constructor(code: TesterStartBlock, message: string, details: Record<string, unknown> = {}) {
    super(message, 403, { code, ...details });
    this.code = code;
  }
}

/**
 * The start date the deadline counts from: invitedAt if set; else the later of User.createdAt (the
 * first sign-in) and TESTER_DEADLINE_STARTS_ON (config.deadlineStartsOn), so an account made
 * before that day counts from that day. With neither an invite date nor that setting, null: no
 * deadline, so no account is timed out by the day it was made.
 */
export function testerStartDate(
  user: { createdAt?: Date | null; testerProgress?: { invitedAt?: Date | null } | null } | null | undefined,
  deadlineStartsOn: Date | null
) {
  const invitedAt = user?.testerProgress?.invitedAt;
  if (invitedAt) return invitedAt;
  const createdAt = user?.createdAt;
  if (!deadlineStartsOn || !createdAt) return null;
  return createdAt.getTime() > deadlineStartsOn.getTime() ? createdAt : deadlineStartsOn;
}

function isUniqueConstraintError(error: unknown) {
  return Boolean(error) && typeof error === "object" && (error as { code?: unknown }).code === "P2002";
}

const runReachedPreparing: Prisma.ApplicationRunWhereInput = { firstPreparingAt: { not: null } };

/**
 * The tester count: an application counts once it is applied (appliedApplicationWhere) or once
 * any of its runs reached preparing (firstPreparingAt set, which is never cleared, not even by a
 * cancel). The limit, the progress line and finishedAt all read this one count.
 */
export function testerCountedApplicationWhere(userId: string): Prisma.ApplicationWhereInput {
  return { userId, OR: [appliedApplicationWhere(userId), { applicationRuns: { some: runReachedPreparing } }] };
}

/** Applications not yet counted that have a run under way: the opposite of the count, with an active run. */
export function testerInProgressApplicationWhere(userId: string): Prisma.ApplicationWhereInput {
  return {
    ...notAppliedApplicationWhere(userId),
    // activeRunKey is cleared when a run ends; a run that reached preparing is counted already.
    applicationRuns: { some: { activeRunKey: { not: null } }, none: runReachedPreparing }
  };
}

export function countTesterApplications(userId: string, client: Pick<PrismaClient, "application"> = prisma) {
  return client.application.count({ where: testerCountedApplicationWhere(userId) });
}

function countApplicationsInProgress(userId: string, client: Pick<PrismaClient, "application">) {
  return client.application.count({ where: testerInProgressApplicationWhere(userId) });
}

/**
 * The first instant whose start date is still inside the deadline: a start before it means the
 * deadline passed (the start's Pacific day is more than deadlineDays before today).
 */
export function testerDeadlineCutoff(now: Date, deadlineDays: number) {
  return startOfPacificDay(pacificDayNumber(now) - deadlineDays);
}

/**
 * Users still testing, as a query: not recorded as finished, and with no deadline passed. That is
 * the start date of testerStartDate as a query: an invite date inside the deadline; or no invite
 * date, and either no TESTER_DEADLINE_STARTS_ON (no deadline at all), or that day or the first
 * sign-in inside the deadline (the later of the two is inside exactly when one of them is).
 * Exempt emails aren't handled here.
 */
export function testerStillTestingUserWhere(now: Date, deadlineDays: number, deadlineStartsOn: Date | null): Prisma.UserWhereInput {
  const cutoff = testerDeadlineCutoff(now, deadlineDays);
  const noInviteDate: Prisma.UserWhereInput = {
    OR: [{ testerProgress: { is: null } }, { testerProgress: { is: { invitedAt: null } } }]
  };
  const startsOnInside = !deadlineStartsOn || deadlineStartsOn.getTime() >= cutoff.getTime();
  return {
    AND: [
      { OR: [{ testerProgress: { is: null } }, { testerProgress: { is: { finishedAt: null } } }] },
      {
        OR: [
          { testerProgress: { is: { invitedAt: { gte: cutoff } } } },
          startsOnInside ? noInviteDate : { AND: [{ createdAt: { gte: cutoff } }, noInviteDate] }
        ]
      }
    ]
  };
}

/**
 * For the background search queues (the cron): leaves out people recorded as finished and testers
 * whose deadline passed (testerStillTestingUserWhere), so they don't hold the front of a queue run
 * after run. Exempt emails stay in. Null when the limit is off. Someone at the limit with no
 * finishedAt yet stays in, and the per-person check records it.
 */
export function testerSearchQueueUserWhere(
  env: Record<string, string | undefined> = process.env,
  now: Date = new Date()
): Prisma.UserWhereInput | null {
  const config = readTesterLimitConfig(env);
  if (!config.enabled) return null;
  const exemptEmails = getTesterLimitExemptEmails(env);
  return {
    OR: [
      testerStillTestingUserWhere(now, config.deadlineDays, config.deadlineStartsOn),
      ...(exemptEmails.length > 0 ? [{ email: { in: exemptEmails, mode: "insensitive" as const } }] : [])
    ]
  };
}

/** Records, once, when a tester finished. Only rows with no finishedAt are touched. */
async function recordTesterFinished(client: TesterLimitPrisma, userId: string, now: Date, hasRow: boolean) {
  const finishOpenRow = () => client.testerProgress.updateMany({ where: { userId, finishedAt: null }, data: { finishedAt: now } });
  if (hasRow) {
    await finishOpenRow();
    return;
  }
  try {
    await client.testerProgress.create({ data: { userId, finishedAt: now } });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    await finishOpenRow();
  }
}

export async function loadTesterLimitState(
  userId: string,
  options: TesterLimitDependencies & { includeInProgress?: boolean } = {}
): Promise<TesterLimitState> {
  const client = options.prismaClient ?? prisma;
  const env = options.env ?? process.env;
  const config = readTesterLimitConfig(env);
  if (!config.enabled) {
    return resolveTesterLimitState({ config, exempt: false, applied: 0, feedbackSubmittedAt: null, finishedAt: null });
  }

  const user = await client.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      createdAt: true,
      testerProgress: { select: { feedbackSubmittedAt: true, finishedAt: true, invitedAt: true } }
    }
  });
  const progress = user?.testerProgress ?? null;
  const now = (options.now ?? (() => new Date()))();
  const facts = {
    config,
    feedbackSubmittedAt: progress?.feedbackSubmittedAt ?? null,
    finishedAt: progress?.finishedAt ?? null,
    startedAt: testerStartDate(user, config.deadlineStartsOn),
    now
  };
  if (isTesterLimitExempt(user?.email, env)) {
    return resolveTesterLimitState({ ...facts, exempt: true, applied: 0 });
  }

  const [applied, inProgress] = await Promise.all([
    countTesterApplications(userId, client),
    options.includeInProgress ? countApplicationsInProgress(userId, client) : Promise.resolve(0)
  ]);
  const state = resolveTesterLimitState({ ...facts, exempt: false, applied, inProgress });
  if (state.recordFinish) {
    try {
      await recordTesterFinished(client, userId, now, progress !== null);
    } catch (error) {
      // Pages and searches call this; a failed record must not fail them. The next visit tries again.
      captureException(error, { source: "tester-limit.record-finished", userId });
    }
  }
  return state;
}

/**
 * Before a new application run is created (POST /api/application-runs). A replay of a create
 * request already made, and a new run for an application already counted (applied, or a run
 * that reached preparing: Prepare again after cancelling an out-of-date run), aren't new
 * applications, so they always go ahead. Anything else, including an application whose earlier
 * runs were cancelled before preparing, goes through the limit.
 */
export async function assertTesterCanStartApplication(
  userId: string,
  input: { applicationId: string; idempotencyKey: string },
  options: TesterLimitDependencies = {}
) {
  const client = options.prismaClient ?? prisma;
  if (!readTesterLimitConfig(options.env ?? process.env).enabled) return;

  const replay = await client.applicationRun.findUnique({
    where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
    select: { id: true }
  });
  if (replay) return;
  const alreadyCounted = await client.application.findFirst({
    where: { id: input.applicationId, ...testerCountedApplicationWhere(userId) },
    select: { id: true }
  });
  if (alreadyCounted) return;

  const state = await loadTesterLimitState(userId, { ...options, includeInProgress: true });
  if (state.startBlockedBy) {
    throw new TesterLimitError(state.startBlockedBy, testerStartBlockMessage(state, state.startBlockedBy), {
      used: state.used,
      limit: state.limit
    });
  }
}

/** For search routes: a clear 403 once a tester is finished or their testing time is over. */
export async function assertTesterCanSearch(userId: string, options: TesterLimitDependencies = {}) {
  const state = await loadTesterLimitState(userId, options);
  if (!state.canSearch) {
    if (state.status === "deadline_passed") {
      throw new TesterLimitError(TESTER_DEADLINE_PASSED, TESTER_DEADLINE_SEARCH_STOPPED_MESSAGE, { used: state.used, limit: state.limit });
    }
    throw new TesterLimitError(TESTER_LIMIT_REACHED, TESTER_SEARCH_STOPPED_MESSAGE, { used: state.used, limit: state.limit });
  }
}

/**
 * For background searches (the daily search, the cron): true when this person's searches have
 * stopped (finished, or the deadline passed).
 */
export async function isTesterSearchStopped(userId: string, options: TesterLimitDependencies = {}) {
  return !(await loadTesterLimitState(userId, options)).canSearch;
}

export class TesterFeedbackNotOpenError extends PublicApiError {
  constructor(message: string) {
    super(message, 409, { code: "TESTER_FEEDBACK_NOT_OPEN" });
  }
}

/** True once the tester's testing is over: finished all of them, or the deadline passed. */
export function isTesterTestingOver(state: Pick<TesterLimitState, "status">) {
  return state.status === "finished" || state.status === "deadline_passed";
}

/**
 * Saves the feedback form. Its first submission is what unlocks the rest of the applications. Once
 * the testing is over (finished, or the deadline passed) the form is open whatever the count.
 */
export async function saveTesterFeedback(
  userId: string,
  answers: TesterFeedbackAnswers,
  options: TesterLimitDependencies = {}
) {
  const client = options.prismaClient ?? prisma;
  const state = await loadTesterLimitState(userId, options);
  const over = isTesterTestingOver(state);
  if (state.limited && state.feedbackAfter === null && !over) {
    throw new TesterFeedbackNotOpenError(`The feedback form opens after your ${state.limit} test applications.`);
  }
  if (state.limited && state.feedbackAfter !== null && state.used < state.feedbackAfter && !over) {
    throw new TesterFeedbackNotOpenError(`The feedback form opens after your first ${state.feedbackAfter} test applications.`);
  }

  const now = (options.now ?? (() => new Date()))();
  const existing = await client.testerProgress.findUnique({ where: { userId }, select: { feedbackSubmittedAt: true } });
  // Json can't hold undefined: an empty optional box is left out rather than saved.
  const feedbackAnswers = Object.fromEntries(
    Object.entries(answers).filter(([, value]) => value !== undefined)
  ) as Prisma.InputJsonObject;
  const saved = await client.testerProgress.upsert({
    where: { userId },
    create: { userId, feedbackAnswers, feedbackSubmittedAt: now },
    // A second submission updates the answers and keeps the first time it was sent.
    update: { feedbackAnswers, feedbackSubmittedAt: existing?.feedbackSubmittedAt ?? now },
    select: { feedbackSubmittedAt: true }
  });
  return { feedbackSubmittedAt: saved.feedbackSubmittedAt, firstSubmission: !existing?.feedbackSubmittedAt };
}

/** Saves the optional note a tester can leave once their testing is over (finished, or the deadline passed). */
export async function saveTesterFinalNote(userId: string, finalNote: string, options: TesterLimitDependencies = {}) {
  const client = options.prismaClient ?? prisma;
  const state = await loadTesterLimitState(userId, options);
  if (state.limited && !isTesterTestingOver(state)) {
    throw new TesterFeedbackNotOpenError(`This note opens after your ${state.limit} test applications.`);
  }
  await client.testerProgress.upsert({
    where: { userId },
    create: { userId, finalNote },
    update: { finalNote },
    select: { id: true }
  });
  return { saved: true };
}

/** What the feedback page shows as already answered. */
export function readTesterFeedback(userId: string, client: Pick<PrismaClient, "testerProgress"> = prisma) {
  return client.testerProgress.findUnique({
    where: { userId },
    select: { feedbackAnswers: true, feedbackSubmittedAt: true, finalNote: true }
  });
}

/** Last visits are recorded at most this often per tester. */
export const TESTER_LAST_SEEN_INTERVAL_MS = 60 * 60 * 1000;

export type TesterLastSeenOutcome = "off" | "not_tester" | "recent" | "recorded" | "failed";

/**
 * Records when a signed-in tester last loaded a product page (TesterProgress.lastSeenAt), for the
 * quiet nudges. Called by the page guard (lib/page-context.ts) on every product page, it reads one
 * row and writes at most once an hour: only a row whose lastSeenAt is empty or older than an hour
 * is updated, and a missing row is created (losing a race to a second request falls back to the
 * update, as recordTesterFinished does). It never throws: a failure is reported and the page
 * carries on.
 */
export async function recordTesterLastSeen(userId: string, options: TesterLimitDependencies = {}): Promise<TesterLastSeenOutcome> {
  try {
    const env = options.env ?? process.env;
    if (!readTesterLimitConfig(env).enabled) return "off";
    const client = options.prismaClient ?? prisma;
    const user = await client.user.findUnique({
      where: { id: userId },
      select: { email: true, testerProgress: { select: { lastSeenAt: true } } }
    });
    if (!user || isTesterLimitExempt(user.email, env)) return "not_tester";

    const now = (options.now ?? (() => new Date()))();
    const staleBefore = new Date(now.getTime() - TESTER_LAST_SEEN_INTERVAL_MS);
    const progress = user.testerProgress ?? null;
    if (progress?.lastSeenAt && progress.lastSeenAt.getTime() > staleBefore.getTime()) return "recent";

    const touch = () => client.testerProgress.updateMany({
      where: { userId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: staleBefore } }] },
      data: { lastSeenAt: now }
    });
    if (progress) {
      await touch();
      return "recorded";
    }
    try {
      await client.testerProgress.create({ data: { userId, lastSeenAt: now } });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      await touch();
    }
    return "recorded";
  } catch (error) {
    captureException(error, { source: "tester-limit.record-last-seen", userId });
    return "failed";
  }
}
