import type { PrismaClient } from "@prisma/client";

import { formatPacificDay, pacificDate, parsePacificDay, startOfPacificDay } from "@/lib/tester-limit/days";

/**
 * npm run tester:invite-date -- --email x --date YYYY-MM-DD [--apply]
 * (scripts/set-tester-invite-date.ts). Sets one tester's invitedAt, the start date their deadline
 * counts from in place of the later of their first sign-in and TESTER_DEADLINE_STARTS_ON. The date is a Pacific date and is saved as the
 * start of that day. It prints what it would change and writes only with --apply.
 */

type InviteDatePrisma = Pick<PrismaClient, "user" | "testerProgress">;

export const TESTER_INVITE_DATE_USAGE = "Usage: npm run tester:invite-date -- --email person@example.com --date YYYY-MM-DD [--apply]";

export class TesterInviteDateUsageError extends Error {}

function flagValue(argv: readonly string[], name: string) {
  const index = argv.indexOf(name);
  if (index === -1) return null;
  const value = argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

export function parseTesterInviteDateArgs(argv: readonly string[]) {
  const email = flagValue(argv, "--email")?.trim().toLowerCase() ?? "";
  const date = flagValue(argv, "--date")?.trim() ?? "";
  if (!email || !email.includes("@")) throw new TesterInviteDateUsageError(`Give the tester's sign-in email. ${TESTER_INVITE_DATE_USAGE}`);
  const day = parsePacificDay(date);
  if (day === null) throw new TesterInviteDateUsageError(`Give the date as YYYY-MM-DD. ${TESTER_INVITE_DATE_USAGE}`);
  return { email, day, invitedAt: startOfPacificDay(day), apply: argv.includes("--apply") };
}

function describe(value: Date | null | undefined) {
  return value ? `${pacificDate(value)} (${value.toISOString()})` : "not set";
}

export async function runSetTesterInviteDate(argv: readonly string[], options: { prismaClient: InviteDatePrisma }) {
  const args = parseTesterInviteDateArgs(argv);
  const user = await options.prismaClient.user.findFirst({
    where: { email: { equals: args.email, mode: "insensitive" } },
    select: { id: true, email: true, createdAt: true, testerProgress: { select: { invitedAt: true } } }
  });
  if (!user) return { output: `No account signs in with ${args.email}. Nothing was changed.\n`, written: false };

  const lines = [
    `Tester: ${user.email}`,
    `First sign-in: ${describe(user.createdAt)}`,
    `invitedAt now: ${describe(user.testerProgress?.invitedAt)}`,
    `invitedAt after: ${formatPacificDay(args.day)} (${args.invitedAt.toISOString()})`
  ];
  if (!args.apply) {
    lines.push("Dry run: nothing was changed. Add --apply to save it.");
    return { output: `${lines.join("\n")}\n`, written: false };
  }
  await options.prismaClient.testerProgress.upsert({
    where: { userId: user.id },
    create: { userId: user.id, invitedAt: args.invitedAt },
    update: { invitedAt: args.invitedAt },
    select: { id: true }
  });
  lines.push("Saved.");
  return { output: `${lines.join("\n")}\n`, written: true };
}
