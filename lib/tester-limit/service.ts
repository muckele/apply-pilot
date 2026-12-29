import type { Prisma, PrismaClient } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { appliedApplicationWhere, notAppliedApplicationWhere } from "@/lib/onboarding";
import { prisma } from "@/lib/prisma";
import { isTesterLimitExempt, readTesterLimitConfig } from "@/lib/tester-limit/config";
import type { TesterFeedbackAnswers } from "@/lib/tester-limit/questions";
import {
  TESTER_LIMIT_REACHED,
  TESTER_SEARCH_STOPPED_MESSAGE,
  resolveTesterLimitState,
  testerStartBlockMessage,
  type TesterLimitState,
  type TesterStartBlock
} from "@/lib/tester-limit/state";

/**
 * The tester limit, read from the database. Every check goes through loadTesterLimitState, which
 * counts applications with appliedApplicationWhere (lib/onboarding.ts), the same definition the
 * onboarding checklist uses. Nothing here writes on an ordinary page view: the only write is the
 * one-time finishedAt record, made the first time someone is seen at the limit.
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

function isUniqueConstraintError(error: unknown) {
  return Boolean(error) && typeof error === "object" && (error as { code?: unknown }).code === "P2002";
}

export function countTesterApplications(userId: string, client: Pick<PrismaClient, "application"> = prisma) {
  return client.application.count({ where: appliedApplicationWhere(userId) });
}

/** Applications not yet counted that have a run under way (activeRunKey is cleared when a run ends). */
function countApplicationsInProgress(userId: string, client: Pick<PrismaClient, "application">) {
  return client.application.count({
    where: { ...notAppliedApplicationWhere(userId), applicationRuns: { some: { activeRunKey: { not: null } } } }
  });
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
    select: { email: true, testerProgress: { select: { feedbackSubmittedAt: true, finishedAt: true } } }
  });
  const progress = user?.testerProgress ?? null;
  const facts = {
    config,
    feedbackSubmittedAt: progress?.feedbackSubmittedAt ?? null,
    finishedAt: progress?.finishedAt ?? null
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
    await recordTesterFinished(client, userId, (options.now ?? (() => new Date()))(), progress !== null);
  }
  return state;
}

/**
 * Before a new application run is created (POST /api/application-runs). A replay of a create
 * request already made, and a new run for an application that already had one (Prepare again
 * after cancelling an out-of-date run), aren't new applications, so they always go ahead.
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
  const earlierRun = await client.applicationRun.findFirst({
    where: { userId, applicationId: input.applicationId },
    select: { id: true }
  });
  if (earlierRun) return;

  const state = await loadTesterLimitState(userId, { ...options, includeInProgress: true });
  if (state.startBlockedBy) {
    throw new TesterLimitError(state.startBlockedBy, testerStartBlockMessage(state, state.startBlockedBy), {
      used: state.used,
      limit: state.limit
    });
  }
}

/** For search routes: a clear 403 once a tester is finished. */
export async function assertTesterCanSearch(userId: string, options: TesterLimitDependencies = {}) {
  const state = await loadTesterLimitState(userId, options);
  if (!state.canSearch) {
    throw new TesterLimitError(TESTER_LIMIT_REACHED, TESTER_SEARCH_STOPPED_MESSAGE, { used: state.used, limit: state.limit });
  }
}

/** For background searches (the daily search, the cron): true when this person's searches have stopped. */
export async function isTesterSearchStopped(userId: string, options: TesterLimitDependencies = {}) {
  return !(await loadTesterLimitState(userId, options)).canSearch;
}

export class TesterFeedbackNotOpenError extends PublicApiError {
  constructor(message: string) {
    super(message, 409, { code: "TESTER_FEEDBACK_NOT_OPEN" });
  }
}

/** Saves the feedback form. Its first submission is what unlocks the rest of the applications. */
export async function saveTesterFeedback(
  userId: string,
  answers: TesterFeedbackAnswers,
  options: TesterLimitDependencies = {}
) {
  const client = options.prismaClient ?? prisma;
  const state = await loadTesterLimitState(userId, options);
  if (state.limited && state.feedbackAfter === null && state.status !== "finished") {
    throw new TesterFeedbackNotOpenError(`The feedback form opens after your ${state.limit} test applications.`);
  }
  if (state.limited && state.feedbackAfter !== null && state.used < state.feedbackAfter && state.status !== "finished") {
    throw new TesterFeedbackNotOpenError(`The feedback form opens after your first ${state.feedbackAfter} test applications.`);
  }

  const now = (options.now ?? (() => new Date()))();
  const existing = await client.testerProgress.findUnique({ where: { userId }, select: { feedbackSubmittedAt: true } });
  const feedbackAnswers = answers as Prisma.InputJsonObject;
  const saved = await client.testerProgress.upsert({
    where: { userId },
    create: { userId, feedbackAnswers, feedbackSubmittedAt: now },
    // A second submission updates the answers and keeps the first time it was sent.
    update: { feedbackAnswers, feedbackSubmittedAt: existing?.feedbackSubmittedAt ?? now },
    select: { feedbackSubmittedAt: true }
  });
  return { feedbackSubmittedAt: saved.feedbackSubmittedAt, firstSubmission: !existing?.feedbackSubmittedAt };
}

/** Saves the optional note a finished tester can leave after their last applications. */
export async function saveTesterFinalNote(userId: string, finalNote: string, options: TesterLimitDependencies = {}) {
  const client = options.prismaClient ?? prisma;
  const state = await loadTesterLimitState(userId, options);
  if (state.limited && state.status !== "finished") {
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
