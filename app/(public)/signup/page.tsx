import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PublicAuthPage } from "@/components/public-auth/public-auth-page";
import { SignOutButton } from "@/components/sign-out-button";
import { SignUpFlow } from "@/components/sign-up/sign-up-flow";
import { auth, signOut } from "@/lib/auth";
import { isEmailAllowedForAuth } from "@/lib/auth-access";
import { loadSignUpState } from "@/lib/sign-up/store";
import { isDemoUserFallbackEnabled, requireUserId } from "@/lib/user-context";

import { startGoogleSignUp } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign up — Apply Pilot",
  description: "Answer a few quick questions, one at a time, and see jobs that match you."
};

export default async function SignupPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const again = (await searchParams).again === "1";
  const session = await auth();

  if (session?.user && !isEmailAllowedForAuth(session.user.email)) {
    return (
      <PublicAuthPage
        mode="signup"
        authState="denied"
        deniedAction={
          <SignOutButton
            withIcon={false}
            className="public-button public-button-secondary public-denied-button"
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/signup" });
            }}
          />
        }
      />
    );
  }

  // Signed in: the flow prefills from the saved profile and answers. Only local demos count
  // the fictional demo user as signed in; isDemoUserFallbackEnabled() is false in production.
  const userId = session?.user?.id ?? (isDemoUserFallbackEnabled() ? await requireUserId() : null);
  const initial = userId ? await loadSignUpState(userId) : null;
  if (initial?.completed && !again) {
    redirect("/dashboard");
  }

  return (
    <SignUpFlow
      initial={initial}
      signedIn={Boolean(userId)}
      googleConfigured={Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)}
      startGoogle={startGoogleSignUp}
      restart={again}
    />
  );
}
