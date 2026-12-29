/**
 * Prints every tester's feedback answers at once, read-only.
 *
 *   npm run tester-feedback:export            # CSV
 *   npm run tester-feedback:export -- --json  # JSON
 *   npm run tester-feedback:export -- --without-contact  # no names or emails, for an AI tool
 *
 * It reads DATABASE_URL like the app does and writes nothing to the database. Accounts in
 * TESTER_LIMIT_EXEMPT_EMAILS (the owner's own tests) are left out. Redirect the output
 * to a file to keep it, for example: npm run tester-feedback:export > tester-feedback.csv
 */
import { prisma } from "@/lib/prisma";
import { testerFeedbackCsv, testerFeedbackJson, withoutExemptTesters } from "@/lib/tester-limit/export";

async function main() {
  const rows = await prisma.testerProgress.findMany({
    where: { OR: [{ feedbackSubmittedAt: { not: null } }, { finalNote: { not: null } }, { finishedAt: { not: null } }] },
    orderBy: { createdAt: "asc" },
    select: {
      feedbackAnswers: true,
      feedbackSubmittedAt: true,
      finalNote: true,
      finishedAt: true,
      user: { select: { email: true, name: true } }
    }
  });
  const flat = withoutExemptTesters(rows.map(({ user, ...row }) => ({ ...row, email: user.email, name: user.name })));
  const options = { withoutContact: process.argv.includes("--without-contact") };
  process.stdout.write(
    process.argv.includes("--json") ? `${testerFeedbackJson(flat, options)}\n` : testerFeedbackCsv(flat, options)
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
