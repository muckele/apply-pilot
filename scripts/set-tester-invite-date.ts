/**
 * Sets the date one tester was invited, so their deadline (TESTER_DEADLINE_DAYS) counts from it
 * instead of the later of their first sign-in and TESTER_DEADLINE_STARTS_ON.
 *
 *   npm run tester:invite-date -- --email person@example.com --date 2026-12-28           # shows the change
 *   npm run tester:invite-date -- --email person@example.com --date 2026-12-28 --apply   # saves it
 *
 * The date is a Pacific date. It reads DATABASE_URL like the app does and writes only with --apply.
 */
import { prisma } from "@/lib/prisma";
import { runSetTesterInviteDate } from "@/lib/tester-limit/invite-date";

async function main() {
  const { output } = await runSetTesterInviteDate(process.argv.slice(2), { prismaClient: prisma });
  process.stdout.write(output);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
