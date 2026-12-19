import assert from "node:assert/strict";
import { test } from "node:test";

import { isHostAllowedForExecution, isHostBlocked, parseJobApplicationTarget } from "@/lib/application-runs/host-policy";
import { isExactRunTarget } from "@/lib/browser-extension/targets";

// Greenhouse lists some employers' jobs at boards.greenhouse.io and redirects each to the same
// path at job-boards.greenhouse.io. On 2026-12-18 that was 4 of 31 boards and a third of the
// Greenhouse jobs in the directory; the extension called every one of those forms the wrong page.

test("a Greenhouse job at the old address is aimed at the page Greenhouse really opens", () => {
  const listed = "https://boards.greenhouse.io/synthetic-co/jobs/4000001?gh_jid=4000001";
  const opened = "https://job-boards.greenhouse.io/synthetic-co/jobs/4000001?gh_jid=4000001";
  const target = parseJobApplicationTarget(listed);
  assert.equal(target?.host, "job-boards.greenhouse.io");
  assert.equal(target?.url.toString(), opened);
  assert.equal(isExactRunTarget(opened, target!.url.toString()), true);
  assert.equal(isExactRunTarget(opened.replace("4000001?", "4000002?"), target!.url.toString()), false);
});

test("every other address is kept exactly as listed", () => {
  for (const url of [
    "https://job-boards.greenhouse.io/synthetic-co/jobs/4000001",
    "https://boards.greenhouse.io/embed/job_app?for=synthetic-co&token=4000001",
    "https://boards.greenhouse.io/synthetic-co",
    "https://boards.greenhouse.io:8443/synthetic-co/jobs/4000001",
    "https://boards.greenhouse.io.example.test/synthetic-co/jobs/4000001",
    "https://jobs.lever.co/synthetic-co/11111111-2222-3333-4444-555555555555/apply"
  ]) assert.equal(parseJobApplicationTarget(url)?.url.toString(), url);
  assert.equal(parseJobApplicationTarget("http://boards.greenhouse.io/synthetic-co/jobs/1"), null);
});

test("blocking either Greenhouse address blocks the form, whichever one the job lists", () => {
  for (const blocked of ["boards.greenhouse.io", "job-boards.greenhouse.io"]) {
    const policy = { allowedHosts: ["greenhouse.io"], blockedHosts: [blocked] };
    for (const host of ["boards.greenhouse.io", "job-boards.greenhouse.io"]) {
      assert.equal(isHostBlocked(host, policy), true, `${host} with ${blocked} blocked`);
      assert.equal(isHostAllowedForExecution(host, policy), false);
    }
  }
  assert.equal(isHostBlocked("job-boards.greenhouse.io", { blockedHosts: ["jobs.lever.co"] }), false);
});
