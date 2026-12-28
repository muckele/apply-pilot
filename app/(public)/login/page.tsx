import { SignOutButton } from "@/components/sign-out-button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { CompanionSignInForm } from "@/components/companion-sign-in-form";
import { GoogleSignInButton } from "@/components/google-sign-in-button";
import { PublicAuthPage, signInErrorFromParam } from "@/components/public-auth/public-auth-page";
import { auth, signOut } from "@/lib/auth";
import { isEmailAllowedForAuth } from "@/lib/auth-access";
import { companionCallbackForLogin, loginPageTitle } from "@/lib/companion-sign-in";
import { signInRedirectPath } from "@/lib/sign-in-redirect";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = await searchParams;
  return {
    title: loginPageTitle(params.callbackUrl),
    description: "Continue your job search with Apply Pilot using your Google account."
  };
}

export default async function LoginPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // Only the Apply Pilot browser window opens a run's control page signed out, and Google
  // refuses to sign in there, so on that way the page leads with the sign-in code instead.
  const companionCallbackUrl = companionCallbackForLogin(params.callbackUrl);
  const session = await auth();
  const sessionEmailAllowed = session?.user ? isEmailAllowedForAuth(session.user.email) : false;

  if (session?.user && sessionEmailAllowed) {
    redirect(signInRedirectPath(params.callbackUrl));
  }

  const googleConfigured = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  const authState = session?.user && !sessionEmailAllowed
    ? "denied"
    : googleConfigured
      ? "available"
      : "unavailable";

  return (
    <PublicAuthPage
      mode="login"
      authState={authState}
      googleAction={googleConfigured ? <GoogleSignInButton variant="public" callbackUrl={params.callbackUrl} /> : undefined}
      codeSignIn={companionCallbackUrl ? <CompanionSignInForm callbackUrl={companionCallbackUrl} /> : undefined}
      signInError={signInErrorFromParam(params.error)}
      deniedAction={
        <SignOutButton
          withIcon={false}
          className="public-button public-button-secondary public-denied-button"
          action={async () => {
            "use server";
            await signOut({ redirectTo: "/login" });
          }}
        />
      }
    />
  );
}
