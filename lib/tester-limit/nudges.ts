import { DEFAULT_TESTER_FEEDBACK_AFTER } from "@/lib/tester-limit/config";
import { formatPacificDay, pacificDayNumber, parsePacificDay } from "@/lib/tester-limit/days";
import {
  oneWeekNudge,
  quietFiveDaysNudge,
  quietTwoDaysNudge,
  type TesterMessageInput,
  type TesterNudgeMessage
} from "@/lib/tester-limit/messages";
import type { TesterDeadline, TesterLimitState } from "@/lib/tester-limit/state";

/**
 * Which nudge, if any, a tester is due today (pure). The daily cron asks once a day and records
 * the answer as a TesterNudge row (lib/tester-limit/nudge-service.ts); nothing sends it.
 *
 * - Nobody who finished, is exempt (or the limit is off), or whose deadline passed gets a nudge.
 * - ONE_WEEK: on or after Pacific day 7 from the start date, while under the feedback step's count
 *   (10), once ever.
 * - QUIET_2_DAYS: 2 full days (48 hours) away, counted from the latest of lastSeenAt, the start date
 *   and their latest application change (so testers from before lastSeenAt existed aren't nudged
 *   by mistake, and a newer invite date starts a new stretch).
 * - QUIET_5_DAYS: 5 full days away in the same stretch, only after that stretch's 2-day nudge.
 *   Then nothing more for that stretch; a newer lastSeenAt starts a new stretch.
 * - At most one nudge a day; the rules are tried in order, so ONE_WEEK wins a tie and the quiet
 *   one waits. A quiet nudge never comes within 2 Pacific days after any other nudge.
 *
 * To add a kind: add it to TESTER_NUDGE_KINDS, give it a rule in TESTER_NUDGE_RULES (its place in
 * the list is its priority) and a message in TESTER_NUDGE_MESSAGES.
 */

export const TESTER_NUDGE_KINDS = ["ONE_WEEK", "QUIET_2_DAYS", "QUIET_5_DAYS"] as const;
export type TesterNudgeKind = (typeof TESTER_NUDGE_KINDS)[number];

export function isTesterNudgeKind(value: string): value is TesterNudgeKind {
  return (TESTER_NUDGE_KINDS as readonly string[]).includes(value);
}

/** Pacific days from the start date before the one-week nudge. */
export const TESTER_ONE_WEEK_AFTER_DAYS = 7;
/** Pacific days after any nudge before a quiet nudge may follow. */
export const TESTER_QUIET_GAP_DAYS = 2;

const dayMs = 86_400_000;

/** A nudge already recorded for this tester (sent or not). */
export type RecordedTesterNudge = { kind: string; dueOn: string; dedupeKey: string };

export type DueTesterNudge = {
  kind: TesterNudgeKind;
  /** Today's Pacific date, YYYY-MM-DD. */
  dueOn: string;
  awayFrom: Date | null;
  dedupeKey: string;
};

export type TesterNudgeFacts = {
  state: TesterLimitState;
  now: Date;
  lastSeenAt: Date | null;
  /** Their latest application change, if any: activity from before lastSeenAt was recorded. */
  lastActivityAt?: Date | null;
  recorded: readonly RecordedTesterNudge[];
};

type NudgeContext = {
  state: TesterLimitState;
  deadline: TesterDeadline;
  /** Where the current quiet stretch is counted from. */
  awayFrom: Date;
  awayMs: number;
  recordedKeys: ReadonlySet<string>;
};

type TesterNudgeRule = {
  kind: TesterNudgeKind;
  /** Quiet nudges wait TESTER_QUIET_GAP_DAYS after any other nudge. */
  quiet: boolean;
  dedupeKey(context: NudgeContext): string;
  awayFrom(context: NudgeContext): Date | null;
  isDue(context: NudgeContext): boolean;
};

/** The key that makes a quiet nudge once per stretch. */
export function quietNudgeDedupeKey(kind: TesterNudgeKind, awayFrom: Date) {
  return `${kind}:${awayFrom.toISOString()}`;
}

function quietRule(kind: TesterNudgeKind, awayDays: number, after?: TesterNudgeKind): TesterNudgeRule {
  return {
    kind,
    quiet: true,
    dedupeKey: (context) => quietNudgeDedupeKey(kind, context.awayFrom),
    awayFrom: (context) => context.awayFrom,
    isDue: (context) =>
      context.awayMs >= awayDays * dayMs &&
      (after === undefined || context.recordedKeys.has(quietNudgeDedupeKey(after, context.awayFrom)))
  };
}

export const TESTER_NUDGE_RULES: readonly TesterNudgeRule[] = [
  {
    kind: "ONE_WEEK",
    quiet: false,
    dedupeKey: () => "ONE_WEEK",
    awayFrom: () => null,
    isDue: (context) =>
      context.deadline.daysSinceStart >= TESTER_ONE_WEEK_AFTER_DAYS &&
      context.state.used < (context.state.feedbackAfter ?? DEFAULT_TESTER_FEEDBACK_AFTER)
  },
  quietRule("QUIET_2_DAYS", 2),
  quietRule("QUIET_5_DAYS", 5, "QUIET_2_DAYS")
];

export function decideTesterNudge(facts: TesterNudgeFacts): DueTesterNudge | null {
  const { state } = facts;
  const deadline = state.deadline;
  if (!state.limited || state.status === "finished" || state.status === "deadline_passed") return null;
  if (!deadline || deadline.passed) return null;

  const today = pacificDayNumber(facts.now);
  const dueOn = formatPacificDay(today);
  if (facts.recorded.some((nudge) => nudge.dueOn === dueOn)) return null;
  const lastNudgeDay = facts.recorded.reduce<number | null>((latest, nudge) => {
    const day = parsePacificDay(nudge.dueOn);
    return day === null || (latest !== null && latest >= day) ? latest : day;
  }, null);
  const quietAllowed = lastNudgeDay === null || today - lastNudgeDay >= TESTER_QUIET_GAP_DAYS;

  const awayFrom = [facts.lastSeenAt, facts.lastActivityAt, deadline.startedAt].reduce<Date>(
    (latest, date) => (date && date.getTime() > latest.getTime() ? date : latest),
    deadline.startedAt
  );
  const context: NudgeContext = {
    state,
    deadline,
    awayFrom,
    awayMs: facts.now.getTime() - awayFrom.getTime(),
    recordedKeys: new Set(facts.recorded.map((nudge) => nudge.dedupeKey))
  };
  for (const rule of TESTER_NUDGE_RULES) {
    if (rule.quiet && !quietAllowed) continue;
    const dedupeKey = rule.dedupeKey(context);
    if (context.recordedKeys.has(dedupeKey)) continue;
    if (rule.isDue(context)) return { kind: rule.kind, dueOn, awayFrom: rule.awayFrom(context), dedupeKey };
  }
  return null;
}

export const TESTER_NUDGE_MESSAGES: Readonly<Record<TesterNudgeKind, (input: TesterMessageInput) => TesterNudgeMessage>> = {
  ONE_WEEK: oneWeekNudge,
  QUIET_2_DAYS: quietTwoDaysNudge,
  QUIET_5_DAYS: quietFiveDaysNudge
};

/** The words of a recorded nudge, or null for a kind this code doesn't know. */
export function testerNudgeMessage(kind: string, input: TesterMessageInput) {
  return isTesterNudgeKind(kind) ? TESTER_NUDGE_MESSAGES[kind](input) : null;
}

/**
 * The seam for sending a nudge. The app has no email service, so nothing implements this and
 * nothing calls it: the owner sends the nudges himself from npm run tester:nudges. A provider can
 * implement it later and mark the row sent (sentAt) after a send succeeds.
 */
export type TesterNudgeSender = (nudge: {
  nudgeId: string;
  to: string;
  subject: string;
  body: string;
}) => Promise<void>;

/** A page of the app at its configured address, as testerJobsLink describes, or null. */
function testerAppLink(path: string, env: Record<string, string | undefined>) {
  for (const name of ["APP_BASE_URL", "AUTH_URL", "NEXTAUTH_URL"] as const) {
    const value = env[name]?.trim();
    if (!value) continue;
    try {
      return `${new URL(value).origin}${path}`;
    } catch {
      // Not a URL: try the next one.
    }
  }
  return null;
}

/**
 * The Jobs page link in a nudge: the app's configured address (APP_BASE_URL, else AUTH_URL, the
 * order lib/apply-page/app-origin.ts uses, else NEXTAUTH_URL) with /jobs, or null when none is set.
 */
export function testerJobsLink(env: Record<string, string | undefined> = process.env) {
  return testerAppLink("/jobs", env);
}

/** The feedback form's full address, for the nudges that point to it; null as testerJobsLink. */
export function testerFeedbackLink(env: Record<string, string | undefined> = process.env) {
  return testerAppLink("/feedback", env);
}
