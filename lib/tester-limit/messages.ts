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
  /** The feedback form's link, for the 2-day and 5-day nudges once the form is next; the Jobs link when absent. */
  feedbackLink?: string;
  freeMonth: boolean;
  /** Whether the tester has jobs on their list now; the 5-day nudge's subject only mentions them if so. */
  hasJobs?: boolean;
  /**
   * Applications before the feedback form unlocks the rest, while that form is still to be sent
   * (testing open, form not sent); otherwise null or left out. Below it, the wording counts down to
   * the unlock; at or past it, the wording points to the form.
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

/** The feedback form's place in this tester's count: ahead, waiting now, or not in play. */
function feedbackStep(input: Pick<TesterMessageInput, "used" | "limit" | "feedbackAfter">) {
  const after = input.feedbackAfter;
  if (!after || after <= 0 || after >= input.limit) return { kind: "none" as const };
  const used = usedOf(input);
  if (used < after) return { kind: "ahead" as const, more: after - used, unlocks: input.limit - after };
  // Past the unlock (a started one finished), the form unlocks what is left, not the full share.
  const unlocks = input.limit - used;
  // "Halfway" only when the count sits exactly at the halfway unlock (a started one can finish past it).
  return { kind: "waiting" as const, unlocks, halfway: after * 2 === input.limit && used === after };
}

/** "the last 10", or "your last application" when only one is left. */
function lastPhrase(count: number) {
  return count === 1 ? "your last application" : `the last ${count}`;
}

/**
 * The line after the count that points to what comes next, for a tester with at least one done:
 * "4 more and a two-minute feedback form unlock the last 10.", "You're halfway there! The two-minute
 * feedback form unlocks the last 10." or "Only 6 to go." Null at 0 or once all are done.
 */
export function testerNextStepLine(input: Pick<TesterMessageInput, "used" | "limit" | "feedbackAfter">) {
  const used = usedOf(input);
  if (used <= 0 || used >= input.limit) return null;
  const step = feedbackStep(input);
  if (step.kind === "ahead") return `${step.more} more and a two-minute feedback form unlock ${lastPhrase(step.unlocks)}.`;
  if (step.kind === "waiting") {
    return `${step.halfway ? "You're halfway there! " : ""}The two-minute feedback form unlocks ${lastPhrase(step.unlocks)}.`;
  }
  return `Only ${input.limit - used} to go.`;
}

/** Whether the feedback form is what's next now: reached its mark, form still to send, some left. */
function formIsNext(input: TesterMessageInput) {
  const used = usedOf(input);
  return used > 0 && used < input.limit && feedbackStep(input).kind === "waiting";
}

/** The 2-day and 5-day subject once the form is next: halfway, or how many are done. */
function formNextSubject(input: TesterMessageInput) {
  const used = usedOf(input);
  const step = feedbackStep(input);
  return step.kind === "waiting" && step.halfway
    ? `You're halfway there: ${used} of ${input.limit} done`
    : `${used} of ${input.limit} done. Your feedback form is next`;
}

function withFreeMonth(input: TesterMessageInput, line: string) {
  const freeMonth = testerFreeMonthLine(input);
  return freeMonth ? `${line} ${freeMonth}` : line;
}

/** The progress line on the Jobs page, with the free-month line after it when the offer is on. */
export function testerProgressMessage(input: TesterMessageInput) {
  const used = usedOf(input);
  const count = `${used} of ${input.limit}`;
  const days = daysLeftPhrase(input.daysLeft);
  if (used === 0) {
    const when = Math.trunc(input.daysLeft) <= 0 ? "and today is your last day" : `with ${days}`;
    return withFreeMonth(input, `${count} done, ${when}. Pick any job to start your first one.`);
  }
  const step = feedbackStep(input);
  if (step.kind === "waiting" && used < input.limit) {
    return withFreeMonth(
      input,
      `${step.halfway ? "You're halfway there! " : ""}${count} done, with ${days}. A two-minute feedback form unlocks ${lastPhrase(step.unlocks)}.`
    );
  }
  if (used === 1 && input.limit > 1) {
    return withFreeMonth(input, `Nice, your first application is done. You're rolling! ${count}, with ${days}.`);
  }
  if (used >= input.limit) return withFreeMonth(input, `${count} done, with ${days}.`);
  if (step.kind === "ahead") {
    return withFreeMonth(input, `${count} done, with ${days}. ${testerNextStepLine(input)}`);
  }
  const left = input.limit - used;
  return withFreeMonth(input, `${count} done, with ${days}. ${left === 1 ? "Just 1 to go!" : `Only ${left} to go.`}`);
}

function linkParagraphs(input: TesterMessageInput, linkLine: string, link = input.link) {
  const freeMonth = testerFreeMonthLine(input);
  return [...(freeMonth ? [freeMonth] : []), `${linkLine} ${link ?? ""}`.trimEnd()];
}

/** The link line and link once the form is next: straight to the form. */
function formLinkParagraphs(input: TesterMessageInput) {
  return linkParagraphs(input, "Here's the form:", input.feedbackLink ?? input.link);
}

function applicationsWord(count: number) {
  return count === 1 ? "application" : "applications";
}

function joinSentences(...parts: (string | null)[]) {
  return parts.filter((part): part is string => Boolean(part)).join(" ");
}

/** One week in, for a tester under the feedback mark. */
export function oneWeekNudge(input: TesterMessageInput): TesterNudgeMessage {
  const used = usedOf(input);
  const days = daysLeftPhrase(input.daysLeft);
  const step = feedbackStep(input);
  const name = `Hi ${greetingName(input.firstName)},`;
  if (used === 0) {
    return {
      subject: "One week into your Apply Pilot test",
      body: [
        name,
        joinSentences(
          `Thanks for joining the Apply Pilot test. You have ${days} to try your ${input.limit} test applications, and your first one is the best place to start.`,
          step.kind === "ahead" ? `After ${input.feedbackAfter}, a two-minute feedback form unlocks ${lastPhrase(step.unlocks)}.` : null
        ),
        ...linkParagraphs(input, "Start here:"),
        "Mathew"
      ].join("\n\n")
    };
  }
  const subject =
    step.kind === "ahead"
      ? `${used} ${applicationsWord(used)} down, ${step.more} to unlock ${lastPhrase(step.unlocks)}`
      : `${used} ${applicationsWord(used)} down in your Apply Pilot test`;
  const opening =
    used === 1
      ? "Your first application is done. Nice work, you're rolling!"
      : `You've done ${used} of ${input.limit} applications so far. Nice work!`;
  return {
    subject,
    body: [
      name,
      joinSentences(
        opening,
        testerNextStepLine(input),
        `You have ${days}, and every application you try helps me make Apply Pilot better.`
      ),
      ...linkParagraphs(input, "Pick up where you left off:"),
      "Mathew"
    ].join("\n\n")
  };
}

/** Two days away. */
export function quietTwoDaysNudge(input: TesterMessageInput): TesterNudgeMessage {
  const used = usedOf(input);
  const days = daysLeftPhrase(input.daysLeft);
  const name = `Hi ${greetingName(input.firstName)},`;
  const ending = "Thanks for helping me test it.\nMathew";
  if (used === 0) {
    return {
      subject: "Ready for your first Apply Pilot application?",
      body: [
        name,
        `Your Apply Pilot test is ready when you are. Open it and it will find fresh jobs that match what you're looking for, and your first application is the best place to start. You have ${days}.`,
        ...linkParagraphs(input, "Here's your Jobs page:"),
        ending
      ].join("\n\n")
    };
  }
  if (formIsNext(input)) {
    return {
      subject: formNextSubject(input),
      body: [
        name,
        joinSentences(
          `You've already done ${used} of ${input.limit} applications. Nice work!`,
          testerNextStepLine(input),
          `You have ${days}.`
        ),
        ...formLinkParagraphs(input),
        ending
      ].join("\n\n")
    };
  }
  return {
    subject: `You're ${used} of ${input.limit} in. Keep it rolling`,
    body: [
      name,
      joinSentences(
        `You've already done ${used} of ${input.limit} applications. Nice work!`,
        testerNextStepLine(input),
        `Open Apply Pilot and it will find fresh jobs that match what you're looking for. You have ${days}.`
      ),
      ...linkParagraphs(input, "Here's your Jobs page:"),
      ending
    ].join("\n\n")
  };
}

/** Five days away, the last nudge for that stretch. */
export function quietFiveDaysNudge(input: TesterMessageInput): TesterNudgeMessage {
  const used = usedOf(input);
  const days = daysLeftPhrase(input.daysLeft);
  const formNext = formIsNext(input);
  const subject =
    used === 0
      ? input.hasJobs
        ? "Your Apply Pilot jobs are ready when you are"
        : "How is Apply Pilot working for you?"
      : formNext
        ? formNextSubject(input)
        : input.hasJobs
          ? "Pick up right where you left off"
          : "How is Apply Pilot working for you?";
  const linkLine = used === 0 ? "Start here:" : "Pick up here:";
  return {
    subject,
    body: [
      `Hi ${greetingName(input.firstName)},`,
      used === 0
        ? `I'd love to hear how Apply Pilot is working for you. You have ${days} to try your ${input.limit} test applications, and there's still time to give it a try.`
        : joinSentences(
            `I'd love to hear how Apply Pilot is working for you. You've done ${used} of ${input.limit} applications, and that progress is saved.`,
            testerNextStepLine(input),
            `You have ${days}.`
          ),
      ...(formNext ? formLinkParagraphs(input) : linkParagraphs(input, linkLine)),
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
