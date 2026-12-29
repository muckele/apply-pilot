/**
 * Every word a tester reads about their deadline and every nudge, in one place (pure). Change the
 * wording here: the Jobs page, the time's-up screen, the thank-you screen and the nudge list
 * (scripts/list-tester-nudges.ts) all read these functions. All of it is meant to encourage, never
 * to scold.
 *
 * The free-month line shows unless TESTER_FREE_MONTH_OFFER is "false" (lib/tester-limit/config.ts).
 */

export type TesterMessageInput = {
  firstName?: string | null;
  used: number;
  limit: number;
  /** Pacific days left after today; 0 on the last day. */
  daysLeft: number;
  /** The Jobs page link, for the nudges. */
  link?: string;
  freeMonth: boolean;
  /** Whether the tester has jobs on their list now; the 5-day nudge only mentions them if so. */
  hasJobs?: boolean;
  /**
   * Applications before the feedback form unlocks the rest, when that is still ahead for this
   * tester (form not yet sent and fewer applications than this); otherwise null or left out.
   */
  feedbackAfter?: number | null;
};

export type TesterNudgeMessage = { subject: string; body: string };

function greetingName(firstName: string | null | undefined) {
  const trimmed = firstName?.trim();
  return trimmed ? trimmed : "there";
}

/** "14 days left", "1 day left", or "the rest of today left" on the last day. */
export function daysLeftPhrase(daysLeft: number) {
  const days = Math.max(0, Math.trunc(daysLeft));
  if (days === 0) return "the rest of today left";
  return days === 1 ? "1 day left" : `${days} days left`;
}

/** The free-month line, or null when the offer is off. */
export function testerFreeMonthLine(input: Pick<TesterMessageInput, "limit" | "freeMonth">) {
  return input.freeMonth ? `Finish all ${input.limit} and your first month is free when we launch.` : null;
}

/** The thank-you screen's line for a tester who finished, or null when the offer is off. */
export function testerFreeMonthEarnedLine(input: Pick<TesterMessageInput, "freeMonth">) {
  return input.freeMonth ? "You've earned one free month when Apply Pilot launches." : null;
}

function usedOf(input: Pick<TesterMessageInput, "used" | "limit">) {
  return Math.min(Math.max(0, input.used), input.limit);
}

/** The progress line on the Jobs page, with the free-month line after it when the offer is on. */
export function testerProgressMessage(input: TesterMessageInput) {
  // "Nice work." only once there is work to praise.
  const cheer = usedOf(input) > 0 ? "Nice work." : "Start whenever you're ready.";
  const line = `You've done ${usedOf(input)} of ${input.limit} test applications, with ${daysLeftPhrase(input.daysLeft)}. ${cheer}`;
  const freeMonth = testerFreeMonthLine(input);
  return freeMonth ? `${line} ${freeMonth}` : line;
}

function linkParagraphs(input: TesterMessageInput, linkLine: string) {
  const freeMonth = testerFreeMonthLine(input);
  return [...(freeMonth ? [freeMonth] : []), `${linkLine} ${input.link ?? ""}`.trimEnd()];
}

/** One week in, for a tester under the halfway mark. */
export function oneWeekNudge(input: TesterMessageInput): TesterNudgeMessage {
  const unlock =
    input.feedbackAfter && input.feedbackAfter < input.limit && usedOf(input) < input.feedbackAfter
      ? ` After your first ${input.feedbackAfter}, a two-minute feedback form unlocks the last ${input.limit - input.feedbackAfter}.`
      : "";
  return {
    subject: "You're one week into testing Apply Pilot",
    body: [
      `Hi ${greetingName(input.firstName)},`,
      `Thanks for testing Apply Pilot. You've done ${usedOf(input)} of ${input.limit} applications, and you have ${daysLeftPhrase(input.daysLeft)}.${unlock} Every application you try helps me make it better.`,
      ...linkParagraphs(input, "Pick up where you left off:"),
      "Mathew"
    ].join("\n\n")
  };
}

/** Two days away. */
export function quietTwoDaysNudge(input: TesterMessageInput): TesterNudgeMessage {
  return {
    subject: "Your Apply Pilot job list is ready when you are",
    body: [
      `Hi ${greetingName(input.firstName)},`,
      `Open Apply Pilot when you're ready, and it will look for fresh jobs that match your list. You've done ${usedOf(input)} of ${input.limit} applications, with ${daysLeftPhrase(input.daysLeft)}, and a few minutes ${input.daysLeft > 0 ? "today" : "now"} keeps you moving.`,
      ...linkParagraphs(input, "Here's your list:"),
      "Thanks for helping me test it.\nMathew"
    ].join("\n\n")
  };
}

/** Five days away, the last nudge for that stretch. */
export function quietFiveDaysNudge(input: TesterMessageInput): TesterNudgeMessage {
  return {
    subject: input.hasJobs ? "Your Apply Pilot jobs are right where you left them" : "How is Apply Pilot working for you?",
    body: [
      `Hi ${greetingName(input.firstName)},`,
      `I'd love to hear how Apply Pilot is working for you. You've done ${usedOf(input)} of ${input.limit} applications, with ${daysLeftPhrase(input.daysLeft)}, ${
        input.hasJobs
          ? "and the jobs on your list are right where you left them."
          : usedOf(input) > 0
            ? "and there's still time to try more."
            : "and there's still time to give it a try."
      }`,
      ...linkParagraphs(input, "Pick up here:"),
      "If something got in your way, just reply and tell me.\nMathew"
    ].join("\n\n")
  };
}

export const TESTER_TIME_UP_HEADING = "Thanks for testing Apply Pilot";

/** The Jobs page once a tester's time is over before they reached the limit. */
export function testerTimeUpMessage(input: { used: number; feedbackSubmitted: boolean }) {
  const used = Math.max(0, input.used);
  return {
    heading: TESTER_TIME_UP_HEADING,
    text:
      used === 0
        ? "Your testing time is over. Thanks for giving Apply Pilot a look."
        : used === 1
          ? "Your testing time is over. You tried 1 application, and it's still here for you to look at."
          : `Your testing time is over. You tried ${used} applications, and they're all still here for you to look at.`,
    feedback: input.feedbackSubmitted ? "Thanks for your feedback." : "Tell us how it went below. It takes about two minutes."
  };
}

/** Why a new application can't start, and why searches stopped, once the time is over. */
export const TESTER_DEADLINE_START_MESSAGE =
  "Your testing time is over, so new applications have stopped. You can still see everything you applied to and leave feedback.";
export const TESTER_DEADLINE_SEARCH_STOPPED_MESSAGE =
  "Your testing time is over, so Apply Pilot has stopped searching for new jobs. Thank you for testing!";
