import type { TesterLimitConfig } from "@/lib/tester-limit/config";
import { formatPacificDay, pacificDayNumber } from "@/lib/tester-limit/days";
import {
  TESTER_DEADLINE_START_MESSAGE,
  testerProgressMessage
} from "@/lib/tester-limit/messages";

/**
 * Where a tester stands (pure). The steps, with the default numbers:
 * - "open": fewer than 10 applications, or 10 to 19 after the feedback form.
 * - "feedback_needed": 10 or more and no feedback yet. New applications wait for the form;
 *   searches keep running.
 * - "finished": 20 or more (or finished once before: it never goes back). New applications and
 *   every search stop. The Applications pages and the feedback form still work.
 * - "deadline_passed": the tester's TESTER_DEADLINE_DAYS (14) Pacific days from their start date
 *   are over before they reached 20. Like "finished" (new applications and every search stop, the
 *   Applications pages, the feedback form and the final note stay open), but finishedAt is not
 *   recorded: finishedAt means they finished all 20.
 * - "not_limited": the limit is off, or this person's email is exempt.
 *
 * `applied` is the tester count (testerCountedApplicationWhere in lib/tester-limit/service.ts):
 * applications made, plus any with a run that reached preparing.
 * `inProgress` is only for the start check: applications not yet counted that have a run under
 * way, so several runs started at once can't go past the limit.
 */

export type TesterLimitStatus = "not_limited" | "open" | "feedback_needed" | "finished" | "deadline_passed";

export const TESTER_FEEDBACK_NEEDED = "TESTER_FEEDBACK_NEEDED";
export const TESTER_LIMIT_REACHED = "TESTER_LIMIT_REACHED";
export const TESTER_APPLICATIONS_IN_PROGRESS = "TESTER_APPLICATIONS_IN_PROGRESS";
export const TESTER_DEADLINE_PASSED = "TESTER_DEADLINE_PASSED";

export type TesterStartBlock =
  | typeof TESTER_FEEDBACK_NEEDED
  | typeof TESTER_LIMIT_REACHED
  | typeof TESTER_APPLICATIONS_IN_PROGRESS
  | typeof TESTER_DEADLINE_PASSED;

/**
 * A tester's deadline, in Pacific days. The start day is day 0; the last day is day
 * TESTER_DEADLINE_DAYS (so 14 full days follow the start day), and the deadline has passed from
 * the next Pacific midnight on. daysLeft counts the days after today: 0 on the last day.
 */
export type TesterDeadline = {
  /** The start date (testerStartDate: invitedAt, else the later of the first sign-in and TESTER_DEADLINE_STARTS_ON). */
  startedAt: Date;
  startDay: string;
  lastDay: string;
  /** Pacific days since the start day: 0 on the start day. */
  daysSinceStart: number;
  daysLeft: number;
  passed: boolean;
};

export function resolveTesterDeadline(startedAt: Date, deadlineDays: number, now: Date): TesterDeadline {
  const startDay = pacificDayNumber(startedAt);
  const today = pacificDayNumber(now);
  const lastDay = startDay + deadlineDays;
  return {
    startedAt,
    startDay: formatPacificDay(startDay),
    lastDay: formatPacificDay(lastDay),
    daysSinceStart: today - startDay,
    daysLeft: Math.max(0, lastDay - today),
    passed: today > lastDay
  };
}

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
  /** The deadline, or null when the limit doesn't apply or the start date is unknown. */
  deadline: TesterDeadline | null;
  /** TESTER_FREE_MONTH_OFFER, for the progress line and the thank-you screen. */
  freeMonthOffer: boolean;
};

export type TesterLimitFacts = {
  config: TesterLimitConfig;
  exempt: boolean;
  applied: number;
  inProgress?: number;
  feedbackSubmittedAt: Date | null;
  finishedAt: Date | null;
  /** The start date (testerStartDate in service.ts: invitedAt, else the later of the first sign-in and TESTER_DEADLINE_STARTS_ON). No deadline when absent. */
  startedAt?: Date | null;
  /** Defaults to the current time. */
  now?: Date;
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
      canSearch: true,
      deadline: null,
      freeMonthOffer: config.freeMonthOffer
    };
  }

  const applied = Math.max(0, facts.applied);
  const started = applied + Math.max(0, facts.inProgress ?? 0);
  const feedbackSubmitted = facts.feedbackSubmittedAt !== null;
  const reachedLimit = applied >= config.limit;
  const finished = facts.finishedAt !== null || reachedLimit;
  const needsFeedback = config.feedbackAfter !== null && !feedbackSubmitted;
  const deadline = facts.startedAt ? resolveTesterDeadline(facts.startedAt, config.deadlineDays, facts.now ?? new Date()) : null;
  // Reaching the limit wins: a tester who finished all 20 is "finished" even after the deadline.
  const deadlinePassed = !finished && deadline !== null && deadline.passed;

  let startBlockedBy: TesterStartBlock | null = null;
  if (finished) startBlockedBy = TESTER_LIMIT_REACHED;
  else if (deadlinePassed) startBlockedBy = TESTER_DEADLINE_PASSED;
  else if (needsFeedback && applied >= config.feedbackAfter!) startBlockedBy = TESTER_FEEDBACK_NEEDED;
  else if (started >= config.limit || (needsFeedback && started >= config.feedbackAfter!)) {
    startBlockedBy = TESTER_APPLICATIONS_IN_PROGRESS;
  }

  return {
    status: finished
      ? "finished"
      : deadlinePassed
        ? "deadline_passed"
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
    canSearch: !finished && !deadlinePassed,
    deadline,
    freeMonthOffer: config.freeMonthOffer
  };
}

/** True while the feedback form is still to be sent and testing is open (before or at the unlock). */
export function testerFeedbackStillAhead(state: Pick<TesterLimitState, "status" | "feedbackAfter" | "feedbackSubmitted">) {
  return (state.status === "open" || state.status === "feedback_needed") && state.feedbackAfter !== null && !state.feedbackSubmitted;
}

/** "12 of 20 test applications used", or null when the limit doesn't apply. */
export function testerProgressLine(state: TesterLimitState): string | null {
  if (!state.limited) return null;
  return `${Math.min(state.used, state.limit)} of ${state.limit} test applications used`;
}

/**
 * The progress line as a full sentence: "12 of 20 done, with 5 days left. Only 8 to go."
 * (lib/tester-limit/messages.ts), or, with no known start date, "12 of 20 test
 * applications used." Null when the limit doesn't apply.
 */
export function testerProgressSentence(state: TesterLimitState): string | null {
  const line = testerProgressLine(state);
  if (!line) return null;
  if (!state.deadline) return `${line}.`;
  return testerProgressMessage({
    used: state.used,
    limit: state.limit,
    daysLeft: state.deadline.daysLeft,
    freeMonth: state.freeMonthOffer,
    // The countdown to the feedback unlock, or the pointer to the form, only while it is still to send.
    feedbackAfter: testerFeedbackStillAhead(state) ? state.feedbackAfter : null
  });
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
    case TESTER_DEADLINE_PASSED:
      return TESTER_DEADLINE_START_MESSAGE;
  }
}

export const TESTER_SEARCH_STOPPED_MESSAGE =
  "You've finished your test applications, so Apply Pilot has stopped searching for new jobs. Thank you for testing!";
