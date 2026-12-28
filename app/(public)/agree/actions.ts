"use server";

import { redirect } from "next/navigation";

import { agreeNextPath, recordTermsAcceptance } from "@/lib/terms-acceptance";
import { UnauthorizedError, requireUserId } from "@/lib/user-context";

// The box is required in the page, and checked again here, so the agreement is only ever recorded
// for someone who ticked it.
export async function agreeToTerms(formData: FormData) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect("/login?callbackUrl=%2Fagree");
    throw error;
  }
  const next = agreeNextPath(formData.get("next"));
  if (formData.get("agree") !== "yes") {
    redirect(`/agree?missing=1&next=${encodeURIComponent(next)}`);
  }
  await recordTermsAcceptance(userId, "agree-page");
  redirect(next);
}
