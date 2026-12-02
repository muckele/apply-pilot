import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

test("/signup serves the one-question flow and keeps the allowlist's denied state", () => {
  const source = read("app/(public)/signup/page.tsx");
  assert.match(source, /await auth\(\)/);
  assert.match(source, /isEmailAllowedForAuth\(session\.user\.email\)/);
  assert.match(source, /authState="denied"/, "a signed-in account outside the allowlist sees the existing denied notice");
  assert.match(source, /<SignUpFlow\b/);
  assert.match(source, /loadSignUpState\(userId\)/, "a signed-in person's saved profile prefills the flow");
  assert.match(source, /isDemoUserFallbackEnabled\(\)/, "only the local demo user counts as signed in without a session");
});

test("Google sign-in at screen 4 returns to the flow, and the allowlist check is unchanged", () => {
  const actions = read("app/(public)/signup/actions.ts");
  assert.match(actions, /^"use server";/u);
  assert.match(actions, /await signIn\("google", \{ redirectTo: "\/signup" \}\);/);
  const authConfig = read("lib/auth.ts");
  assert.match(authConfig, /signIn\(\{ profile \}\) \{\s*return isEmailAllowedForAuth\(profile\?\.email\);/u);
});

test("a person who finished sign-up goes to the dashboard, unless they chose to go through it again", () => {
  const source = read("app/(public)/signup/page.tsx");
  assert.match(source, /if \(initial\?\.completed && !again\) \{\s*redirect\("\/dashboard"\);/u);
  assert.match(source, /restart=\{again\}/u);
  assert.match(read("components/profile-settings-form.tsx"), /href="\/signup\?again=1"/u);
});
