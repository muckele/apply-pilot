import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { signInRedirectPath } from "@/lib/sign-in-redirect";

const JOB_APPLY = "/jobs/clz8w7m9a0004qwer1234tyui/apply";

test("sign-in returns to the same-origin page the user was sent from", () => {
  assert.equal(signInRedirectPath(JOB_APPLY), JOB_APPLY);
  assert.equal(signInRedirectPath(`${JOB_APPLY}?step=2#answers`), `${JOB_APPLY}?step=2#answers`);
  assert.equal(signInRedirectPath("/application-runs/clz8w7m9a0004qwer1234tyui/browser"), "/application-runs/clz8w7m9a0004qwer1234tyui/browser");
});

test("sign-in falls back to the dashboard without a usable callbackUrl", () => {
  assert.equal(signInRedirectPath(undefined), "/dashboard");
  assert.equal(signInRedirectPath(""), "/dashboard");
  assert.equal(signInRedirectPath([JOB_APPLY, "/jobs"]), "/dashboard");
  assert.equal(signInRedirectPath("jobs/abc/apply"), "/dashboard");
  assert.equal(signInRedirectPath(`/${"a".repeat(2000)}`), "/dashboard");
});

test("sign-in never leaves the site or loops back to the login page", () => {
  for (const callbackUrl of [
    "https://evil.example/phish",
    "https://apply-pilot-sepia.vercel.app/jobs",
    "http:evil.example",
    "javascript:alert(1)",
    "//evil.example",
    "//evil.example/jobs",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/login",
    "/login?callbackUrl=%2Flogin"
  ]) {
    assert.equal(signInRedirectPath(callbackUrl), "/dashboard", callbackUrl);
  }
});

test("the login page sends Google sign-in and signed-in visitors to the callbackUrl", () => {
  const button = readFileSync("components/google-sign-in-button.tsx", "utf8");
  assert.doesNotMatch(button, /redirectTo: "\/dashboard"/, "the Google button must not hard-code the dashboard");
  assert.match(button, /signIn\("google", \{ redirectTo: signInRedirectPath\(callbackUrl\) \}\)/);

  const page = readFileSync("app/(public)/login/page.tsx", "utf8");
  assert.match(page, /<GoogleSignInButton variant="public" callbackUrl=\{params\.callbackUrl\} \/>/);
  assert.match(page, /redirect\(signInRedirectPath\(params\.callbackUrl\)\)/);
  assert.doesNotMatch(page, /redirect\("\/dashboard"\)/);
});
