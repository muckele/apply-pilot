"use server";

import { signIn } from "@/lib/auth";

// Screen 4 of the sign-up: Google sign-in, then straight back into the flow. The production
// allowlist still applies in authConfig's signIn callback.
export async function startGoogleSignUp() {
  await signIn("google", { redirectTo: "/signup" });
}
