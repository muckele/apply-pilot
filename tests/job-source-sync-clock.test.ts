import assert from "node:assert/strict";
import { test } from "node:test";

import { evaluateForImport } from "@/lib/job-sources/prefilter";
import { scoreJobRelevance } from "@/lib/job-sources/relevance";
import type { NormalizedJob } from "@/lib/job-sources/types";

// A sync is given its own clock (`now`). The posting-age cutoff and the freshness score used the
// machine's clock instead, so a board sync replayed for a fixed night judged postings by today's
// date: a test posting dated 2026-10-28 began failing on 2026-11-27, when it turned 30 days old
// by the real clock. Both must age a posting against the clock the caller passes. Synthetic data.

const postedAt = new Date("2020-01-06T12:00:00.000Z");
const dayAfter = new Date("2020-01-07T12:00:00.000Z");
const twoMonthsLater = new Date("2020-03-07T12:00:00.000Z");

function posting(): NormalizedJob {
  return {
    title: "Product Manager",
    company: "Example Co",
    location: "New York, NY",
    remoteStatus: "Hybrid",
    sourceUrl: "https://example.com/jobs/1",
    description:
      "As a product manager you will own the roadmap, run experimentation with SQL and analytics, partner with stakeholders and customers, and lead user research for our B2B SaaS platform.",
    requirements: [],
    preferredQualifications: [],
    benefits: [],
    detectedTechStack: [],
    sourceType: "GREENHOUSE",
    datePosted: postedAt
  };
}

const productManager = {
  preferredRoles: ["Product Manager"],
  preferredLocations: ["New York, NY"],
  location: "New York, NY",
  remotePreference: "HYBRID",
  skillsToEmphasize: ["Roadmap", "SQL", "Experimentation", "User research", "Analytics"],
  dealBreakers: [],
  salaryTargetMin: null,
  salaryTargetMax: null
} as never;

test("freshness is measured from the caller's clock, not the machine's", () => {
  const nextDay = scoreJobRelevance({ job: posting(), profile: productManager, now: dayAfter });
  const later = scoreJobRelevance({ job: posting(), profile: productManager, now: twoMonthsLater });
  assert.equal(nextDay.breakdown.freshnessScore, 100);
  assert.equal(later.breakdown.freshnessScore, 30);
});

test("the posting-age cutoff uses the caller's clock, not the machine's", () => {
  const nextDay = evaluateForImport({ job: posting(), profile: productManager, queries: ["Product Manager"], now: dayAfter });
  const later = evaluateForImport({ job: posting(), profile: productManager, queries: ["Product Manager"], now: twoMonthsLater });
  assert.equal(nextDay.passed, true);
  assert.equal(later.passed, false);
});
