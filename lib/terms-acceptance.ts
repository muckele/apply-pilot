import { LEGAL_DETAILS } from "@/lib/legal-details";
import { prisma } from "@/lib/prisma";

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
