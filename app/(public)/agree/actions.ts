"use server";

import { redirect } from "next/navigation";

import { recordTermsAcceptance } from "@/lib/terms-acceptance";
import { requireUserId } from "@/lib/user-context";

// The box is required in the page, and checked again here, so the agreement is only ever recorded
// for someone who ticked it.
export async function agreeToTerms(formData: FormData) {
  const userId = await requireUserId();
  if (formData.get("agree") !== "yes") {
    redirect("/agree?missing=1");
  }
  await recordTermsAcceptance(userId, "agree-page");
  redirect("/dashboard");
}
