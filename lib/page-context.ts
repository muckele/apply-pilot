import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { agreeNextPath, hasAcceptedCurrentTerms } from "@/lib/terms-acceptance";
import { recordTesterLastSeen } from "@/lib/tester-limit/service";
import { UnauthorizedError, requireUserId } from "@/lib/user-context";

/**
 * The first page a signed-in person opens each day starts that day's paid job search, and saving a
 * changed job list starts another (up to three a day, lib/job-sources/daily-search.ts). It runs after
 * the response is sent, so nobody waits for it, and later page views stop at its daily check.
 * Only the live site does this: a preview, a laptop or a test run must not spend search credits.
 * True when a search may have started.
 */
export function startDailyJobSearch(userId: string) {
  if (process.env.VERCEL_ENV !== "production") return false;
  after(async () => {
    // Loaded here so pages don't carry the job search code.
    const { runDailyJobSearch } = await import("@/lib/job-sources/daily-search");
    await runDailyJobSearch(userId);
  });
  return true;
}

export async function requirePageUserId() {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }

    throw error;
  }

  // However someone signed in, the app waits until they agree to the current terms. Nothing,
  // the paid daily search included, runs for them before that.
  if (!(await hasAcceptedCurrentTerms(userId))) {
    const requested = (await headers()).get("x-apply-pilot-path");
    redirect(requested ? `/agree?next=${encodeURIComponent(agreeNextPath(requested))}` : "/agree");
  }

  // A tester's last visit, for the quiet nudges (lib/tester-limit): at most one write an hour, and
  // it never fails the page.
  await recordTesterLastSeen(userId);
  startDailyJobSearch(userId);
  return userId;
}
