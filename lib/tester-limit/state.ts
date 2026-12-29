import type { TesterLimitConfig } from "@/lib/tester-limit/config";

/**
 * Where a tester stands (pure). The steps, with the default numbers:
 * - "open": fewer than 10 applications, or 10 to 19 after the feedback form.
 * - "feedback_needed": 10 or more and no feedback yet. New applications wait for the form;
 *   searches keep running.
 * - "finished": 20 or more (or finished once before: it never goes back). New applications and
 *   every search stop. The Applications pages and the feedback form still work.
 * - "not_limited": the limit is off, or this person's email is exempt.
 *
 * `applied` is the tester count (testerCountedApplicationWhere in lib/tester-limit/service.ts):
 * applications made, plus any with a run that reached preparing.
 * `inProgress` is only for the start check: applications not yet counted that have a run under
 * way, so several runs started at once can't go past the limit.
 */

export type TesterLimitStatus = "not_limited" | "open" | "feedback_needed" | "finished";

export const TESTER_FEEDBACK_NEEDED = "TESTER_FEEDBACK_NEEDED";
export const TESTER_LIMIT_REACHED = "TESTER_LIMIT_REACHED";
export const TESTER_APPLICATIONS_IN_PROGRESS = "TESTER_APPLICATIONS_IN_PROGRESS";

export type TesterStartBlock =
  | typeof TESTER_FEEDBACK_NEEDED
  | typeof TESTER_LIMIT_REACHED
  | typeof TESTER_APPLICATIONS_IN_PROGRESS;

export type TesterLimitState = {
  status: TesterLimitStatus;
  limited: boolean;
  /** Applications made so far (0 when not limited). */
  used: number;
  limit: number;
  feedbackAfter: number | null;
  feedbackSubmitted: boolean;
  /** True when the tester is finished and nothing recorded it yet. */
  recordFinish: boolean;
  /** Why a new application can't start now, or null when it can. */
  startBlockedBy: TesterStartBlock | null;
  canSearch: boolean;
};

export type TesterLimitFacts = {
  config: TesterLimitConfig;
  exempt: boolean;
  applied: number;
  inProgress?: number;
  feedbackSubmittedAt: Date | null;
  finishedAt: Date | null;
};

export function resolveTesterLimitState(facts: TesterLimitFacts): TesterLimitState {
  const { config } = facts;
  if (!config.enabled || facts.exempt) {
    return {
      status: "not_limited",
      limited: false,
      used: 0,
      limit: config.limit,
      feedbackAfter: config.feedbackAfter,
      feedbackSubmitted: facts.feedbackSubmittedAt !== null,
      recordFinish: false,
      startBlockedBy: null,
      canSearch: true
    };
  }

  const applied = Math.max(0, facts.applied);
  const started = applied + Math.max(0, facts.inProgress ?? 0);
  const feedbackSubmitted = facts.feedbackSubmittedAt !== null;
  const reachedLimit = applied >= config.limit;
  const finished = facts.finishedAt !== null || reachedLimit;
  const needsFeedback = config.feedbackAfter !== null && !feedbackSubmitted;

  let startBlockedBy: TesterStartBlock | null = null;
  if (finished) startBlockedBy = TESTER_LIMIT_REACHED;
  else if (needsFeedback && applied >= config.feedbackAfter!) startBlockedBy = TESTER_FEEDBACK_NEEDED;
  else if (started >= config.limit || (needsFeedback && started >= config.feedbackAfter!)) {
    startBlockedBy = TESTER_APPLICATIONS_IN_PROGRESS;
  }

  return {
    status: finished
      ? "finished"
      : needsFeedback && applied >= config.feedbackAfter!
        ? "feedback_needed"
        : "open",
    limited: true,
    used: applied,
    limit: config.limit,
    feedbackAfter: config.feedbackAfter,
    feedbackSubmitted,
    recordFinish: reachedLimit && facts.finishedAt === null,
    startBlockedBy,
    canSearch: !finished
  };
}

/** "12 of 20 test applications used", or null when the limit doesn't apply. */
export function testerProgressLine(state: TesterLimitState): string | null {
  if (!state.limited) return null;
  return `${Math.min(state.used, state.limit)} of ${state.limit} test applications used`;
}

/** What the person reads when a new application can't start. */
export function testerStartBlockMessage(state: Pick<TesterLimitState, "limit" | "feedbackAfter">, block: TesterStartBlock) {
  switch (block) {
    case TESTER_FEEDBACK_NEEDED:
      return `You've used your first ${state.feedbackAfter} test applications. Answer a few quick questions to unlock ${state.limit - (state.feedbackAfter ?? 0)} more.`;
    case TESTER_LIMIT_REACHED:
      return `You've finished your ${state.limit} test applications, so new applications have stopped. You can still see everything you applied to and leave feedback.`;
    case TESTER_APPLICATIONS_IN_PROGRESS:
      return "Finish or cancel an application you've already started before starting another one.";
  }
}

export const TESTER_SEARCH_STOPPED_MESSAGE =
  "You've finished your test applications, so Apply Pilot has stopped searching for new jobs. Thank you for testing!";
