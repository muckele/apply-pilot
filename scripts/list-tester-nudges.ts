/**
 * Prints every tester nudge the daily cron recorded and nobody has sent: the person's email,
 * first name and the full message, so you can send them yourself. Apply Pilot sends nothing.
 *
 *   npm run tester:nudges                              # read-only
 *   npm run tester:nudges -- --mark-sent               # shows what would be marked sent
 *   npm run tester:nudges -- --mark-sent --apply       # marks the printed nudges sent
 *
 * It reads DATABASE_URL like the app does. Marking them sent is its only write, and only with both
 * --mark-sent and --apply. Set APP_BASE_URL (or AUTH_URL) so the links are full addresses.
 */
import { prisma } from "@/lib/prisma";
import { runTesterNudgeList } from "@/lib/tester-limit/nudge-list";

async function main() {
  const { output } = await runTesterNudgeList(process.argv.slice(2), { prismaClient: prisma });
  process.stdout.write(output);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
