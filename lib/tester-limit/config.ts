/**
 * Tester limit settings (lib/tester-limit). Pure: read from an env object, never from the
 * database, so pages and tests can use them anywhere.
 *
 * - TESTER_LIMIT_ENABLED       "false" turns the whole limit off. On when unset.
 * - TESTER_APPLICATION_LIMIT   applications a tester gets in all, 20 when unset.
 * - TESTER_FEEDBACK_AFTER      applications before the feedback form unlocks the rest, 10 when
 *                              unset. At or above the limit, there is no feedback step.
 * - TESTER_LIMIT_EXEMPT_EMAILS comma-separated sign-in emails the limit never applies to
 *                              (case-insensitive), in the style of AUTH_ALLOWED_EMAILS.
 * - TESTER_DEADLINE_DAYS       Pacific days a tester has from their start date to reach the
 *                              limit, 14 when unset. The start date is TesterProgress.invitedAt if
 *                              set, else the later of User.createdAt (their first sign-in) and
 *                              TESTER_DEADLINE_STARTS_ON.
 * - TESTER_DEADLINE_STARTS_ON  YYYY-MM-DD Pacific day the deadline starts for anyone with no invite
 *                              date (set it to the launch day). Unset, only an invite date starts a
 *                              deadline, so no account gets one from the day it was made.
 * - TESTER_NUDGES_ENABLED      "true" lets the daily cron record due nudges (TesterNudge rows,
 *                              lib/tester-limit/nudges.ts). Off when unset. Nothing is ever sent.
 * - TESTER_FREE_MONTH_OFFER    Adds the free-month line (one free month at launch for testers who
 *                              finish) to the progress line, the thank-you screen and the nudges.
 *                              On when unset; "false" turns it off.
 */

import { parsePacificDay, startOfPacificDay } from "@/lib/tester-limit/days";

type TesterLimitEnv = Record<string, string | undefined>;

export const DEFAULT_TESTER_APPLICATION_LIMIT = 20;
export const DEFAULT_TESTER_FEEDBACK_AFTER = 10;
export const DEFAULT_TESTER_DEADLINE_DAYS = 14;

export type TesterLimitConfig = {
  enabled: boolean;
  /** Applications a tester gets in all. */
  limit: number;
  /** Applications before the feedback form, or null when there is no feedback step. */
  feedbackAfter: number | null;
  /** Pacific days from the start date to reach the limit. */
  deadlineDays: number;
  /**
   * The start of the TESTER_DEADLINE_STARTS_ON Pacific day, or null when unset or not a YYYY-MM-DD
   * date. With no invite date, the deadline counts from the later of the first sign-in and this.
   */
  deadlineStartsOn: Date | null;
  /** Whether the daily cron records due nudges. */
  nudgesEnabled: boolean;
  /** Whether the free-month line is shown: on unless TESTER_FREE_MONTH_OFFER is "false". */
  freeMonthOffer: boolean;
};

function isTrue(value: string | undefined) {
  return value?.trim().toLowerCase() === "true";
}

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value?.trim() || fallback);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function readDeadlineStartsOn(value: string | undefined) {
  const day = value?.trim() ? parsePacificDay(value.trim()) : null;
  return day === null ? null : startOfPacificDay(day);
}

export function readTesterLimitConfig(env: TesterLimitEnv = process.env): TesterLimitConfig {
  const limit = positiveInteger(env.TESTER_APPLICATION_LIMIT, DEFAULT_TESTER_APPLICATION_LIMIT);
  const feedbackAfter = positiveInteger(env.TESTER_FEEDBACK_AFTER, DEFAULT_TESTER_FEEDBACK_AFTER);
  return {
    enabled: env.TESTER_LIMIT_ENABLED?.trim().toLowerCase() !== "false",
    limit,
    feedbackAfter: feedbackAfter >= limit ? null : feedbackAfter,
    deadlineDays: positiveInteger(env.TESTER_DEADLINE_DAYS, DEFAULT_TESTER_DEADLINE_DAYS),
    deadlineStartsOn: readDeadlineStartsOn(env.TESTER_DEADLINE_STARTS_ON),
    nudgesEnabled: isTrue(env.TESTER_NUDGES_ENABLED),
    freeMonthOffer: env.TESTER_FREE_MONTH_OFFER?.trim().toLowerCase() !== "false"
  };
}

export function getTesterLimitExemptEmails(env: TesterLimitEnv = process.env) {
  return (env.TESTER_LIMIT_EXEMPT_EMAILS ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isTesterLimitExempt(email: string | null | undefined, env: TesterLimitEnv = process.env) {
  return Boolean(email && getTesterLimitExemptEmails(env).includes(email.trim().toLowerCase()));
}
