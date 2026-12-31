import type { PrismaClient } from "@prisma/client";

import { isTesterLimitExempt, readTesterLimitConfig } from "@/lib/tester-limit/config";
import { testerFeedbackLink, testerJobsLink, testerNudgeMessage } from "@/lib/tester-limit/nudges";
import { countTesterApplications, isTesterTestingOver, testerStartDate } from "@/lib/tester-limit/service";
import { resolveTesterLimitState, testerFeedbackStillAhead } from "@/lib/tester-limit/state";

/**
 * npm run tester:nudges (scripts/list-tester-nudges.ts): prints every nudge the cron recorded and
 * nobody has sent, with the person's email, first name and the full message, so the owner can send
 * them himself. Read-only, except that `--mark-sent --apply` marks the printed ones sent. The
 * numbers in each message (applications done, days left) are read now, when it is printed.
 */

type NudgeListPrisma = Pick<PrismaClient, "testerNudge" | "application" | "jobPosting">;

export type TesterNudgeListEntry = {
  id: string;
  email: string | null;
  firstName: string | null;
  kind: string;
  dueOn: string;
  subject: string | null;
  body: string | null;
  /**
   * False when the tester has since finished, their time is over, they're now exempt, or (for a
   * 2-day or 5-day nudge) they've been back since it was recorded.
   */
  stillApplies: boolean;
  /** A 2-day or 5-day nudge whose tester has been back (a visit or an application change) since. */
  testerCameBack: boolean;
};

/**
 * Whether a quiet nudge's tester came back after the stretch it counted: a later visit
 * (lastSeenAt) or a later application change than its awayFrom. A nudge with no awayFrom (the
 * one-week nudge) never goes stale this way.
 */
export function testerCameBackSince(
  awayFrom: Date | null | undefined,
  lastSeenAt: Date | null | undefined,
  lastActivityAt: Date | null | undefined
) {
  if (!awayFrom) return false;
  return [lastSeenAt, lastActivityAt].some((date) => date instanceof Date && date.getTime() > awayFrom.getTime());
}

/** The first word of the account's name, or null. */
export function testerFirstName(name: string | null | undefined) {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

export async function listUnsentTesterNudges(options: {
  prismaClient: NudgeListPrisma;
  env?: Record<string, string | undefined>;
  now?: Date;
}): Promise<TesterNudgeListEntry[]> {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const config = readTesterLimitConfig(env);
  const link = testerJobsLink(env) ?? "/jobs";
  const feedbackLink = testerFeedbackLink(env) ?? "/feedback";
  const rows = await options.prismaClient.testerNudge.findMany({
    where: { sentAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      userId: true,
      kind: true,
      dueOn: true,
      awayFrom: true,
      user: {
        select: {
          email: true,
          name: true,
          createdAt: true,
          testerProgress: { select: { feedbackSubmittedAt: true, finishedAt: true, invitedAt: true, lastSeenAt: true } },
          applications: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 }
        }
      }
    }
  });

  const counts = new Map<string, Promise<number>>();
  const entries: TesterNudgeListEntry[] = [];
  for (const row of rows) {
    let applied = counts.get(row.userId);
    if (!applied) {
      applied = countTesterApplications(row.userId, options.prismaClient);
      counts.set(row.userId, applied);
    }
    const exempt = isTesterLimitExempt(row.user.email, env);
    const state = resolveTesterLimitState({
      config,
      exempt,
      applied: await applied,
      feedbackSubmittedAt: row.user.testerProgress?.feedbackSubmittedAt ?? null,
      finishedAt: row.user.testerProgress?.finishedAt ?? null,
      startedAt: testerStartDate(row.user, config.deadlineStartsOn),
      now
    });
    const firstName = testerFirstName(row.user.name);
    const testerCameBack = testerCameBackSince(
      row.awayFrom,
      row.user.testerProgress?.lastSeenAt,
      row.user.applications?.[0]?.updatedAt
    );
    // Only the 5-day nudge mentions their saved jobs, and only when their Jobs list has some.
    const hasJobs =
      row.kind === "QUIET_5_DAYS"
        ? (await options.prismaClient.jobPosting.count({ where: { userId: row.userId } })) > 0
        : undefined;
    const message = testerNudgeMessage(row.kind, {
      hasJobs,
      firstName,
      used: state.used,
      limit: state.limit,
      daysLeft: state.deadline?.daysLeft ?? 0,
      link,
      feedbackLink,
      freeMonth: config.freeMonthOffer,
      // Count down to the feedback unlock, or point to the form, only while it is still to send.
      feedbackAfter: testerFeedbackStillAhead(state) ? state.feedbackAfter : null
    });
    entries.push({
      id: row.id,
      email: row.user.email,
      firstName,
      kind: row.kind,
      dueOn: row.dueOn,
      subject: message?.subject ?? null,
      body: message?.body ?? null,
      stillApplies: state.limited && !isTesterTestingOver(state) && state.deadline !== null && !testerCameBack,
      testerCameBack
    });
  }
  return entries;
}

export function formatTesterNudgeList(entries: readonly TesterNudgeListEntry[], options: { linkConfigured: boolean }) {
  if (entries.length === 0) return "No unsent tester nudges.\n";
  const lines: string[] = [`${entries.length} unsent tester ${entries.length === 1 ? "nudge" : "nudges"}.`];
  if (!options.linkConfigured) lines.push("Note: APP_BASE_URL (or AUTH_URL) isn't set, so the links below are only /jobs and /feedback.");
  entries.forEach((entry, index) => {
    lines.push(
      "",
      `--- ${index + 1} of ${entries.length} (${entry.kind}, due ${entry.dueOn}, id ${entry.id}) ---`,
      `To: ${entry.email ?? "(no email)"}`,
      `First name: ${entry.firstName ?? "(none, the message says \"there\")"}`
    );
    if (entry.testerCameBack) {
      lines.push("Note: this tester has been back since this nudge was recorded, so it's no longer needed.");
    } else if (!entry.stillApplies) {
      lines.push("Note: this tester has since finished or their testing time is over; you may not want to send it.");
    }
    if (entry.subject === null || entry.body === null) {
      lines.push(`Note: unknown nudge kind ${entry.kind}; no message.`);
      return;
    }
    lines.push(`Subject: ${entry.subject}`, "", entry.body);
  });
  return `${lines.join("\n")}\n`;
}

export type TesterNudgeListResult = { output: string; marked: number };

/**
 * The whole command: prints the list, and only with both --mark-sent and --apply marks the
 * printed nudges sent: only those still unsent and still worth sending (not for someone who has
 * since finished, run out of time or come back), so a second run changes nothing.
 */
function skippedNote(skipped: number) {
  return skipped > 0 ? ` ${skipped} left unsent, because they're no longer needed (see the notes above).` : "";
}

export async function runTesterNudgeList(
  argv: readonly string[],
  options: { prismaClient: NudgeListPrisma; env?: Record<string, string | undefined>; now?: Date }
): Promise<TesterNudgeListResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const entries = await listUnsentTesterNudges({ ...options, env, now });
  let output = formatTesterNudgeList(entries, { linkConfigured: testerJobsLink(env) !== null });
  const markSent = argv.includes("--mark-sent");
  const apply = argv.includes("--apply");
  const toMark = entries.filter((entry) => entry.stillApplies);
  if (!markSent || toMark.length === 0) return { output, marked: 0 };
  if (!apply) {
    output += `\nDry run: nothing was changed. Add --apply to mark ${toMark.length} as sent.${skippedNote(entries.length - toMark.length)}\n`;
    return { output, marked: 0 };
  }
  const result = await options.prismaClient.testerNudge.updateMany({
    where: { id: { in: toMark.map((entry) => entry.id) }, sentAt: null },
    data: { sentAt: now }
  });
  output += `\nMarked ${result.count} as sent.${skippedNote(entries.length - toMark.length)}\n`;
  return { output, marked: result.count };
}
