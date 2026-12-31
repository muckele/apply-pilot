import type { PrismaClient } from "@prisma/client";

import { captureException } from "@/lib/monitoring/logger";
import { prisma } from "@/lib/prisma";
import { isTesterLimitExempt, readTesterLimitConfig } from "@/lib/tester-limit/config";
import { decideTesterNudge, type TesterNudgeKind } from "@/lib/tester-limit/nudges";
import { countTesterApplications, testerStartDate, testerStillTestingUserWhere } from "@/lib/tester-limit/service";
import { resolveTesterLimitState } from "@/lib/tester-limit/state";

/**
 * The daily nudge phase (run by the cron, app/api/cron/job-discovery/route.ts). Behind
 * TESTER_NUDGES_ENABLED, off by default. It only records the nudges that are due as TesterNudge
 * rows with no sentAt; nothing is sent (see TesterNudgeSender in lib/tester-limit/nudges.ts). It
 * never throws: every failure is caught, reported and counted in the summary, so it can't break
 * the job search.
 */

type NudgePrisma = Pick<PrismaClient, "user" | "application" | "testerNudge">;

export type TesterNudgePhaseOptions = {
  prismaClient?: NudgePrisma;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  /** Extra check per person, e.g. the private deployment's sign-in allowlist. */
  isAllowed?: (email: string | null) => boolean;
  /** Stop starting new people at this time (epoch ms). */
  deadline?: number;
};

export type TesterNudgePhaseSummary = {
  enabled: boolean;
  considered: number;
  recorded: number;
  byKind: Partial<Record<TesterNudgeKind, number>>;
  failed: number;
  deferred: number;
  error?: string;
};

/** Upper bound on testers looked at in one run; least recently created first. */
export const MAX_TESTER_NUDGE_USERS_PER_RUN = 200;

function isUniqueConstraintError(error: unknown) {
  return Boolean(error) && typeof error === "object" && (error as { code?: unknown }).code === "P2002";
}

export async function recordDueTesterNudges(options: TesterNudgePhaseOptions = {}): Promise<TesterNudgePhaseSummary> {
  const env = options.env ?? process.env;
  const config = readTesterLimitConfig(env);
  const summary: TesterNudgePhaseSummary = { enabled: false, considered: 0, recorded: 0, byKind: {}, failed: 0, deferred: 0 };
  if (!config.enabled || !config.nudgesEnabled) return summary;
  summary.enabled = true;

  try {
    const client = options.prismaClient ?? prisma;
    const now = (options.now ?? (() => new Date()))();
    const users = await client.user.findMany({
      where: testerStillTestingUserWhere(now, config.deadlineDays, config.deadlineStartsOn),
      select: {
        id: true,
        email: true,
        createdAt: true,
        testerProgress: { select: { feedbackSubmittedAt: true, finishedAt: true, invitedAt: true, lastSeenAt: true } },
        testerNudges: { select: { kind: true, dueOn: true, dedupeKey: true } },
        applications: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 }
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: MAX_TESTER_NUDGE_USERS_PER_RUN
    });

    for (const user of users) {
      if (isTesterLimitExempt(user.email, env)) continue;
      if (options.isAllowed && !options.isAllowed(user.email)) continue;
      if (options.deadline !== undefined && Date.now() >= options.deadline) {
        summary.deferred += 1;
        continue;
      }
      summary.considered += 1;
      try {
        const applied = await countTesterApplications(user.id, client);
        const state = resolveTesterLimitState({
          config,
          exempt: false,
          applied,
          feedbackSubmittedAt: user.testerProgress?.feedbackSubmittedAt ?? null,
          finishedAt: user.testerProgress?.finishedAt ?? null,
          startedAt: testerStartDate(user, config.deadlineStartsOn),
          now
        });
        const due = decideTesterNudge({
          state,
          now,
          lastSeenAt: user.testerProgress?.lastSeenAt ?? null,
          lastActivityAt: user.applications?.[0]?.updatedAt ?? null,
          recorded: user.testerNudges
        });
        if (!due) continue;
        try {
          await client.testerNudge.create({
            data: { userId: user.id, kind: due.kind, dueOn: due.dueOn, awayFrom: due.awayFrom, dedupeKey: due.dedupeKey }
          });
        } catch (error) {
          // Another run recorded this nudge, or another nudge today, first: nothing to add.
          if (isUniqueConstraintError(error)) continue;
          throw error;
        }
        summary.recorded += 1;
        summary.byKind[due.kind] = (summary.byKind[due.kind] ?? 0) + 1;
      } catch (error) {
        summary.failed += 1;
        captureException(error, { source: "tester-limit.nudges.user", userId: user.id });
      }
    }
  } catch (error) {
    summary.failed += 1;
    summary.error = error instanceof Error ? error.message : "The tester nudge phase failed.";
    captureException(error, { source: "tester-limit.nudges" });
  }
  return summary;
}
