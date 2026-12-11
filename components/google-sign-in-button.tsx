import { LogIn } from "lucide-react";

import { GoogleMark } from "@/components/google-mark";
import { signIn } from "@/lib/auth";
import { signInRedirectPath } from "@/lib/sign-in-redirect";

export function GoogleSignInButton({
  callbackUrl,
  disabled = false,
  variant = "product"
}: {
  callbackUrl?: string | string[];
  disabled?: boolean;
  variant?: "product" | "public";
}) {
  return (
    <form
      action={async () => {
        "use server";
        await signIn("google", { redirectTo: signInRedirectPath(callbackUrl) });
      }}
    >
      <button
        disabled={disabled}
        className={
          variant === "public"
            ? "public-google-button"
            : "inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        }
      >
        {variant === "public" ? <GoogleMark /> : <LogIn size={16} aria-hidden="true" />}
        Continue with Google
      </button>
    </form>
  );
}
