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
 */

type TesterLimitEnv = Record<string, string | undefined>;

export const DEFAULT_TESTER_APPLICATION_LIMIT = 20;
export const DEFAULT_TESTER_FEEDBACK_AFTER = 10;

export type TesterLimitConfig = {
  enabled: boolean;
  /** Applications a tester gets in all. */
  limit: number;
  /** Applications before the feedback form, or null when there is no feedback step. */
  feedbackAfter: number | null;
};

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value?.trim() || fallback);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function readTesterLimitConfig(env: TesterLimitEnv = process.env): TesterLimitConfig {
  const limit = positiveInteger(env.TESTER_APPLICATION_LIMIT, DEFAULT_TESTER_APPLICATION_LIMIT);
  const feedbackAfter = positiveInteger(env.TESTER_FEEDBACK_AFTER, DEFAULT_TESTER_FEEDBACK_AFTER);
  return {
    enabled: env.TESTER_LIMIT_ENABLED?.trim().toLowerCase() !== "false",
    limit,
    feedbackAfter: feedbackAfter >= limit ? null : feedbackAfter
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
