import assert from "node:assert/strict";
import test from "node:test";

import { deriveApplyProgress } from "@/lib/apply-page/apply-progress";
import { comingSoonPlatform } from "@/lib/browser-extension/coming-soon-platforms";
import { isSupportedApplicationHost } from "@/lib/browser-extension/targets";

test("Workday, iCIMS and Taleo hosts are named as coming soon", () => {
  for (const [host, name] of [
    ["acme.wd5.myworkdayjobs.com", "Workday"],
    ["acme.wd1.myworkdayjobs.com", "Workday"],
    ["wd3.myworkdaysite.com", "Workday"],
    ["ACME.WD12.MyWorkdayJobs.com.", "Workday"],
    ["careers-acme.icims.com", "iCIMS"],
    ["acme.taleo.net", "Taleo"],
    ["acme.tbe.taleo.net", "Taleo"]
  ] as const) {
    assert.equal(comingSoonPlatform(host), name, host);
  }
});

test("look-alike, company and supported hosts are not named", () => {
  for (const host of [
    "myworkdayjobs.com.example.com",
    "notmyworkdayjobs.com",
    "icims.com.evil.test",
    "careers.acme.com",
    "jobs.ashbyhq.com",
    "boards.greenhouse.io",
    "",
    null,
    undefined
  ]) {
    assert.equal(comingSoonPlatform(host), null, String(host));
  }
});

test("a coming-soon site is never treated as fillable", () => {
  for (const host of ["acme.wd5.myworkdayjobs.com", "careers-acme.icims.com", "acme.taleo.net"]) {
    assert.equal(isSupportedApplicationHost(host), false, host);
  }
});

const BASE = {
  hasMasterResume: true,
  hasCurrentMatch: true,
  reviewSaved: true,
  resumeAttached: true,
  coverAttached: false,
  coverRequired: false,
  automationAvailable: true,
  run: { state: "READY", companionState: null },
  runOutOfDate: false,
  applied: false
};

test("step 5 names a coming-soon site and says to apply directly for now", () => {
  const p = deriveApplyProgress({ ...BASE, siteSupported: false, applyHost: "acme.wd5.myworkdayjobs.com" });
  assert.equal(p.current, 5);
  assert.equal(
    p.now,
    "Apply Pilot can't fill Workday forms yet. Workday is coming soon, so apply directly for now: press Apply to open the employer's form, copy your answers from Apply on my own, then press the employer's Submit."
  );
});

test("any other unsupported site keeps the general note", () => {
  const p = deriveApplyProgress({ ...BASE, siteSupported: false, applyHost: "careers.acme.com" });
  assert.equal(p.now, "Apply Pilot can't fill this site yet. Press Apply to open the employer's form, copy your answers from Apply on my own, then press the employer's Submit.");
});
