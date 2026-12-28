import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("saving the job list runs the free boards and starts the daily search, which decides whether to pay", () => {
  const route = read("app/api/jobs/discover/route.ts");
  assert.match(route, /includePaid: false/);
  assert.match(route, /startDailyJobSearch\(userId\)/);
  assert.match(read("lib/page-context.ts"), /VERCEL_ENV !== "production"\) return false/);
});

test("the jobs page has no search button, only the saved list", () => {
  const panel = read("components/automated-job-discovery-panel.tsx");
  assert.doesNotMatch(panel, /Run automated discovery/);
  assert.match(panel, /Save my job list/);
  assert.match(read("app/(product)/jobs/page.tsx"), /needsJobList/);
});
