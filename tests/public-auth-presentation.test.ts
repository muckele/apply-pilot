import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";

const repositoryRoot = process.cwd();
const publicAuthComponentPath = path.join(
  repositoryRoot,
  "components/public-auth/public-auth-page.tsx"
);

async function renderPublicAuthPage(
  mode: "signup" | "login",
  authState: "available" | "denied" | "unavailable"
) {
  assert.equal(existsSync(publicAuthComponentPath), true, "shared public auth presentation must exist");
  const { PublicAuthPage } = await import("@/components/public-auth/public-auth-page");
  return renderToStaticMarkup(
    React.createElement(PublicAuthPage, {
      mode,
      authState,
      googleAction: React.createElement("button", null, "Continue with Google"),
      deniedAction: React.createElement("button", null, "Sign out")
    })
  );
}

test("signup presents the approved acquisition surface without promising public access", async () => {
  const html = await renderPublicAuthPage("signup", "available");

  assert.match(html, /Your next opportunity starts here\./);
  assert.match(html, /Create your account\./);
  assert.match(html, /approved Google account/i);
  assert.match(html, /sign-in policy/i);
  assert.match(html, /Already have an account\?/);
  assert.match(html, /href="\/login"/);
  assert.match(html, /Gmail permissions are separate and are not requested here\./);
  assert.doesNotMatch(html, /free trial|billing|open signup|any Google account/i);
});

test("login presents the approved returning-user surface", async () => {
  const html = await renderPublicAuthPage("login", "available");

  assert.match(html, /Welcome back\./);
  assert.match(html, /Continue your job search with Apply Pilot\./);
  assert.match(html, /Sign in to Apply Pilot\./);
  assert.match(html, /Continue with Google to return to your workspace\./);
  assert.match(html, /New to Apply Pilot\?/);
  assert.match(html, /href="\/signup"/);
});

test("denied and unavailable auth states are safe and disclose no deployment configuration", async () => {
  const deniedHtml = await renderPublicAuthPage("login", "denied");
  const unavailableHtml = await renderPublicAuthPage("login", "unavailable");
  const rendered = `${deniedHtml}${unavailableHtml}`;

  assert.match(deniedHtml, /This Google account isn.+?t on the invite list\./);
  assert.match(deniedHtml, /Apply Pilot is invite-only while we test it\./);
  assert.match(deniedHtml, /Sign out/);
  assert.match(unavailableHtml, /Google sign-in is temporarily unavailable\./);
  assert.doesNotMatch(
    rendered,
    /AUTH_ALLOWED_EMAILS|AUTH_ALLOW_PUBLIC_SIGNUPS|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|\.env/i
  );
});

test("signup and login keep the allowlist check; login redirects approved sessions; Google OAuth is unchanged", () => {
  const signupPath = path.join(repositoryRoot, "app/(public)/signup/page.tsx");
  const loginPath = path.join(repositoryRoot, "app/(public)/login/page.tsx");
  const googleButtonPath = path.join(repositoryRoot, "components/google-sign-in-button.tsx");

  assert.equal(existsSync(signupPath), true, "signup route must exist");

  for (const routePath of [signupPath, loginPath]) {
    const source = readFileSync(routePath, "utf8");
    assert.match(source, /await auth\(\)/);
    assert.match(source, /isEmailAllowedForAuth/);
  }
  // Signup is the one-question flow (QA-0): an approved session continues it instead of leaving.
  // Login sends an approved session back to its callbackUrl, or the dashboard.
  assert.match(readFileSync(loginPath, "utf8"), /redirect\(signInRedirectPath\(params\.callbackUrl\)\)/);

  const googleButtonSource = readFileSync(googleButtonPath, "utf8");
  assert.match(
    googleButtonSource,
    /await signIn\("google", \{ redirectTo: signInRedirectPath\(callbackUrl\) \}\);/
  );
});

test("a Google account that isn't invited comes back to our sign-in page, which says so and lets them try another", async () => {
  const { PublicAuthPage, signInErrorFromParam } = await import("@/components/public-auth/public-auth-page");
  const render = (error: unknown) =>
    renderToStaticMarkup(
      React.createElement(PublicAuthPage, {
        mode: "login",
        authState: "available",
        googleAction: React.createElement("button", null, "Continue with Google"),
        signInError: signInErrorFromParam(error)
      })
    );

  const notInvited = render("AccessDenied");
  assert.match(notInvited, /This Google account isn.+?t on the invite list\./);
  assert.match(notInvited, /Continue with Google/);
  assert.doesNotMatch(notInvited, /AUTH_ALLOWED_EMAILS|allowlist/i);

  assert.match(render("OAuthCallbackError"), /Sign-in didn.+?t finish\./);
  assert.doesNotMatch(render(undefined), /invite list|Sign-in didn/);
  assert.doesNotMatch(render(["AccessDenied"]), /invite list|Sign-in didn/);

  const { authConfig } = await import("@/lib/auth");
  assert.equal(authConfig.pages?.error, "/login", "Auth.js's own error page would show instead");
});
