import { PublicApiError } from "@/lib/api-errors";
import { LEGAL_DETAILS } from "@/lib/legal-details";
import { prisma } from "@/lib/prisma";
import { signInRedirectPath } from "@/lib/sign-in-redirect";
import { requireUserId } from "@/lib/user-context";

export const TERMS_ACCEPTED_ACTION = "sign-up.terms-accepted";

/**
 * The terms and privacy policy a person agrees to, named by their effective date. When the date
 * changes, everyone is asked to agree again before they can use the app.
 */
export const CURRENT_TERMS_VERSION = LEGAL_DETAILS.effectiveDate;

export type TermsAcceptanceSource = "sign-up" | "agree-page";

const currentAcceptance = (userId: string) => ({
  userId,
  action: TERMS_ACCEPTED_ACTION,
  metadata: { path: ["termsVersion"], equals: CURRENT_TERMS_VERSION }
});

export async function hasAcceptedCurrentTerms(userId: string) {
  return Boolean(await prisma.auditLog.findFirst({ where: currentAcceptance(userId), select: { id: true } }));
}

/** Records that the person ticked "I'm 18 or over, and I agree", with the version and the time. */
export async function recordTermsAcceptance(userId: string, source: TermsAcceptanceSource) {
  if (await hasAcceptedCurrentTerms(userId)) return { changed: false };
  await prisma.auditLog.create({
    data: {
      userId,
      action: TERMS_ACCEPTED_ACTION,
      resource: "User",
      resourceId: userId,
      metadata: { source, termsVersion: CURRENT_TERMS_VERSION }
    }
  });
  return { changed: true };
}

/** Where /agree sends someone after they agree: the app page that sent them there, or the dashboard. */
export function agreeNextPath(value: unknown) {
  const path = signInRedirectPath(value);
  return /^\/agree(?:[/?#]|$)/.test(path) ? "/dashboard" : path;
}

export const TERMS_NOT_ACCEPTED_MESSAGE =
  "Please agree to Apply Pilot's terms first. Open Apply Pilot and it will ask you.";

/** For API routes that spend money or act for the person: the same terms gate the pages have. */
export async function requireAgreedUserId() {
  const userId = await requireUserId();
  if (!(await hasAcceptedCurrentTerms(userId))) throw new PublicApiError(TERMS_NOT_ACCEPTED_MESSAGE, 403);
  return userId;
}
