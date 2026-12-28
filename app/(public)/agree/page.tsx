import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PublicTextPage } from "@/components/public-text-page";
import { SignOutButton } from "@/components/sign-out-button";
import { auth, signOut } from "@/lib/auth";
import { LEGAL_DETAILS } from "@/lib/legal-details";
import { agreeNextPath, hasAcceptedCurrentTerms } from "@/lib/terms-acceptance";
import { UnauthorizedError, requireUserId } from "@/lib/user-context";

import { agreeToTerms } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agree to the terms — Apply Pilot",
  description: "Agree to Apply Pilot's terms of use before you start."
};

// Every app page sends someone here until they agree to the current terms (lib/page-context.ts),
// whether they came through sign-up, the sign-in page or a link.
export default async function AgreePage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect("/login?callbackUrl=%2Fagree");
    throw error;
  }
  const params = await searchParams;
  const next = agreeNextPath(params.next);
  if (await hasAcceptedCurrentTerms(userId)) redirect(next);

  const missing = params.missing === "1";
  const email = (await auth())?.user?.email;

  return (
    <PublicTextPage title="One step before you start">
      <p>
        Please read Apply Pilot&apos;s terms of use and privacy policy, dated {LEGAL_DETAILS.effectiveDate}. You need to
        agree to them to use Apply Pilot{email ? ` as ${email}` : ""}.
      </p>
      <form action={agreeToTerms} className="agree-form">
        <input type="hidden" name="next" value={next} />
        <label className="signup-check">
          <input type="checkbox" name="agree" value="yes" required />
          <span>
            I&apos;m {LEGAL_DETAILS.minimumAge} or over, and I agree to Apply Pilot&apos;s{" "}
            <a href="/terms" target="_blank" rel="noopener noreferrer">terms of use</a>. The{" "}
            <a href="/privacy" target="_blank" rel="noopener noreferrer">privacy policy</a> says what happens to your data.
          </span>
        </label>
        {missing ? <p role="alert">Tick the box to agree, then press Continue.</p> : null}
        <button type="submit" className="public-button public-button-primary">Continue</button>
      </form>
      <SignOutButton
        withIcon={false}
        className="public-button public-button-secondary"
        action={async () => {
          "use server";
          await signOut({ redirectTo: "/" });
        }}
      />
    </PublicTextPage>
  );
}
