import { CircleSlash2 } from "lucide-react";

// Shown when a Google account isn't on the invite list: right after Google sends them back
// (Auth.js's AccessDenied, see pages.error in lib/auth.ts), or when a signed-in account is taken
// off the list. It names no setting and nothing about how the list is kept.
export function AccessDeniedNotice({ action }: { action?: React.ReactNode }) {
  return (
    <div className="public-access-denied" role="status">
      <CircleSlash2 aria-hidden="true" />
      <div>
        <strong>This Google account isn&apos;t on the invite list.</strong>
        <p>
          Apply Pilot is invite-only while we test it. If you were invited, sign in with the Google account for the
          email address your invite went to.
        </p>
      </div>
      {action}
    </div>
  );
}

export function SignInFailedNotice() {
  return (
    <div className="public-access-denied" role="status">
      <CircleSlash2 aria-hidden="true" />
      <div>
        <strong>Sign-in didn&apos;t finish.</strong>
        <p>Something went wrong on the way back from Google. Please try again.</p>
      </div>
    </div>
  );
}
