import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { isSupportedApplicationHost } from "@/lib/browser-extension/targets";

// Whether the employer's application form page still answers, so Apply doesn't open a dead page.
// A job board can stop serving its pages while its listing API still lists the job (an employer
// that moved applications to its own site, or a closed posting).

export type ApplyPageStatus = "gone" | "live" | "unknown";

export const APPLY_PAGE_GONE = "The employer's application page is gone, so Apply can't open it.";
/** Step 5's second sentence, where there's room for the likely reasons. */
export const APPLY_PAGE_GONE_WHY = "The job may have closed, or the employer now takes applications on its own site.";

const TIMEOUT_MS = 3000;

/** Only a 404 or a 410 says the page is gone; anything unclear (a redirect, a refusal, an error) isn't. */
export function applyPageStatusFromHttp(status: number): ApplyPageStatus {
  if (status === 404 || status === 410) return "gone";
  return status >= 200 && status < 300 ? "live" : "unknown";
}

/**
 * One HEAD request for the exact form page, on the job boards the extension fills only (no other
 * host is ever requested). Redirects aren't followed, and a failure or timeout is "unknown".
 */
export async function checkApplyPage(url: string | null | undefined, fetchImpl: typeof fetch = fetch): Promise<ApplyPageStatus> {
  const target = url ? parseExecutionTargetUrl(url) : null;
  if (!target || !isSupportedApplicationHost(target.host)) return "unknown";
  try {
    const response = await fetchImpl(target.url.toString(), {
      method: "HEAD",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
    return applyPageStatusFromHttp(response.status);
  } catch {
    return "unknown";
  }
}
