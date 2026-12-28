import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";

import { agreeNextPath, hasAcceptedCurrentTerms } from "@/lib/terms-acceptance";
import { UnauthorizedError, requireUserId } from "@/lib/user-context";

/**
 * The first page a signed-in person opens each day starts that day's paid job search. It runs after
 * the page is sent, so nobody waits for it, and later page views stop at its once-a-day check.
 * Only the live site does this: a preview, a laptop or a test run must not spend search credits.
 */
function searchOnFirstVisitOfTheDay(userId: string) {
  if (process.env.VERCEL_ENV !== "production") return;
  after(async () => {
    // Loaded here so pages don't carry the job search code.
    const { runDailyJobSearch } = await import("@/lib/job-sources/daily-search");
    await runDailyJobSearch(userId);
  });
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

  searchOnFirstVisitOfTheDay(userId);
  return userId;
}
