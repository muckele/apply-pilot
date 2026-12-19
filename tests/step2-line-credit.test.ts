import "@/tests/fixtures/dom-globals";
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { FeedCard, type FeedCardView } from "@/components/job-feed/feed-card";
import { MatchCard } from "@/components/job-workspace/match-card";
import { buildJobMatchSystemPrompt, validateAndNormalizeJobMatchOutput, type JobMatchModelOutput } from "@/lib/ai/job-match";
import { JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import { applyProgressFromFacts } from "@/lib/apply-page/load-apply-progress";
import { buildCurrentJobMatchInput, currentJobMatchInputHash } from "@/lib/jobs/current-job-match";
import { buildEvidenceCorrectionReview } from "@/lib/jobs/evidence-correction-review";
import { resolveFitEstimate } from "@/lib/jobs/fit-estimate";
import { buildRequirementChecklist } from "@/lib/jobs/requirement-checklist";
import { createDomHarness } from "@/tests/fixtures/dom-harness";

// Production 2026-12-11 (synthetic data here): the owner answered 12 step-2 requirements in their
// own words and updated the score. Only the 2 lines that repeated a word of their requirement were
// credited; the other 10 were dropped, because a factual match needed one keyword that is a whole
// word in both the line and the requirement. The re-score also skipped a requirement the first
// score had found on the résumé, so step 2 asked about it as new, and once that answer was saved
// every page said "Not scored" instead of showing the 84 as out of date.

const requirements = [
  "Assist in preparing and delivering product demonstrations",
  "Write clear technical documentation",
  "Excellent presentation skills"
];

const resume = {
  summary: "Customer support lead.",
  rawText: "Customer support lead.\nWrote technical documentation for the support team.",
  skills: [],
  achievements: [],
  workHistory: [],
  projects: [],
  education: [],
  certifications: []
};

const job = {
  title: "Associate Solutions Engineer",
  company: "Example Co",
  location: "Remote",
  remoteStatus: "Remote",
  salaryMin: null,
  salaryMax: null,
  description: "Help customers see the product.",
  requirements,
  preferredQualifications: [],
  detectedTechStack: []
};

const DEMO_LINE = "Ran three live demos a day for hotel owners, tied to each owner's goals.";

function inputWithLines(facts: Array<{ gapId: string; fact: string }>) {
  return buildCurrentJobMatchInput({
    job,
    resume,
    profile: null,
    reviewedEvidence: {
      schema: "apply-pilot/job-match-reviewed-evidence/v1",
      snapshotId: "snapshot-1",
      snapshotHash: "a".repeat(64),
      facts: facts.map((item) => ({ ...item, provenance: "OWNER_ATTESTED" as const, sourceRef: null })),
      unresolvedGapIds: []
    }
  });
}

type ModelMatch = JobMatchModelOutput["factualMatches"][number];

const resumeMatch: ModelMatch = {
  applicantEvidence: [{ ref: "resume.rawText", excerpt: "Wrote technical documentation for the support team." }],
  jobEvidence: [{ ref: "job.requirements[1]", excerpt: requirements[1]! }],
  supportedKeywords: ["technical documentation"]
};

function lineMatch(requirementIndex: number, supportedKeywords: string[]): ModelMatch {
  return {
    applicantEvidence: [{ ref: "reviewedEvidence.facts[0]", excerpt: "Ran three live demos a day" }],
    jobEvidence: [{ ref: `job.requirements[${requirementIndex}]`, excerpt: requirements[requirementIndex]! }],
    supportedKeywords
  };
}

function modelOutput(factualMatches: ModelMatch[]): JobMatchModelOutput {
  return {
    contractVersion: "3",
    overallFitScore: 84,
    resumeKeywordScore: 80,
    skillsMatchScore: 80,
    experienceMatchScore: 80,
    careerGoalScore: 80,
    locationWorkStyleScore: 90,
    compensationScore: null,
    confidenceScore: 88,
    confidenceBasis: "Based on the cited submitted fields.",
    factualMatches,
    requirementGaps: [],
    advice: { keywordsToEmphasize: [], resumeAngle: "Lead with the demos.", coverLetterAngle: "Lead with the demos." },
    recommendation: "consider"
  };
}

test("a line that answers a requirement in your own words is credited for that requirement", () => {
  const input = inputWithLines([{ gapId: "requirement:0", fact: DEMO_LINE }]);
  const { normalized, repairs } = validateAndNormalizeJobMatchOutput(input, modelOutput([
    resumeMatch,
    lineMatch(0, ["product demonstrations"])
  ]));
  assert.deepEqual(repairs, []);
  assert.equal(normalized.factualMatches.length, 2);
  assert.equal(normalized.factualMatches[1]!.applicantEvidence[0]!.provenance, "OWNER_ATTESTED");
  const checklist = buildRequirementChecklist(requirements, { ...normalized, promptVersion: JOB_MATCH_PROMPT_VERSION });
  assert.equal(checklist.items[0]!.status, "shown");
  assert.deepEqual(checklist.items[0]!.yourLines, [DEMO_LINE]);
});

test("a line that says you don't have it is never credited, in any words", () => {
  const input = inputWithLines([{ gapId: "requirement:0", fact: "Never ran a demo for a customer." }]);
  const { normalized, repairs } = validateAndNormalizeJobMatchOutput(input, modelOutput([
    resumeMatch,
    { ...lineMatch(0, ["product demonstrations"]), applicantEvidence: [{ ref: "reviewedEvidence.facts[0]", excerpt: "Never ran a demo" }] }
  ]));
  assert.equal(normalized.factualMatches.length, 1);
  assert.deepEqual(repairs.map((repair) => repair.action), ["DROPPED_KEYWORD", "DROPPED_FACTUAL_MATCH"]);
});

test("a line counts only for the requirement it answers", () => {
  // Saved as the answer to "Excellent presentation skills", cited for the demonstrations requirement.
  const input = inputWithLines([{ gapId: "requirement:2", fact: DEMO_LINE }]);
  const { normalized } = validateAndNormalizeJobMatchOutput(input, modelOutput([
    resumeMatch,
    lineMatch(0, ["product demonstrations"])
  ]));
  assert.equal(normalized.factualMatches.length, 1);
});

test("the keyword of a credited line must still be a whole term of its requirement", () => {
  const input = inputWithLines([{ gapId: "requirement:0", fact: DEMO_LINE }]);
  const { normalized } = validateAndNormalizeJobMatchOutput(input, modelOutput([
    resumeMatch,
    lineMatch(0, ["live demos"])
  ]));
  assert.equal(normalized.factualMatches.length, 1);
});

test("the scoring instructions say an answer may use the owner's own words and to check every requirement", () => {
  const prompt = buildJobMatchSystemPrompt(inputWithLines([{ gapId: "requirement:0", fact: DEMO_LINE }]));
  assert.match(prompt, /owner's own words/u);
  assert.match(prompt, /every listed requirement/u);
});

// Step 2: a requirement an earlier score found on the résumé isn't asked again when a re-score skips it.

function analysis(factualMatches: unknown[]) {
  return { contractVersion: "3", promptVersion: JOB_MATCH_PROMPT_VERSION, factualMatches, requirementGaps: [] };
}

// The latest score checked only the demonstrations requirement.
const latest = analysis([{
  claim: "Submitted applicant evidence matches job evidence for demos.",
  applicantEvidence: [{ ref: "reviewedEvidence.facts[0]", excerpt: DEMO_LINE, provenance: "OWNER_ATTESTED" }],
  jobEvidence: [{ ref: "job.requirements[0]", excerpt: requirements[0] }]
}]);

// An earlier score found the documentation requirement on the résumé.
const earlier = analysis([{
  claim: "Submitted applicant evidence matches job evidence for technical documentation.",
  applicantEvidence: [{ ref: "resume.rawText", excerpt: "Wrote technical documentation for the support team.", provenance: "SUBMITTED_RESUME" }],
  jobEvidence: [{ ref: "job.requirements[1]", excerpt: requirements[1] }]
}]);

function unchecked(overrides: Partial<Parameters<typeof buildEvidenceCorrectionReview>[0]> = {}) {
  return buildEvidenceCorrectionReview({
    jobId: "job-1",
    resumeId: "resume-1",
    resumeUpdatedAt: "2026-12-01T10:00:00.000Z",
    resume,
    analysisId: "analysis-2",
    analysisOutput: latest,
    job: { requirements, description: null },
    ...overrides
  }).uncheckedRequirements.map((item) => item.id);
}

test("a requirement an earlier score found on your résumé isn't asked again when a re-score skips it", () => {
  assert.deepEqual(unchecked(), ["requirement:1", "requirement:2"]);
  assert.deepEqual(unchecked({ earlierMatchOutputs: [earlier] }), ["requirement:2"]);
});

test("it is asked again once that résumé line is gone", () => {
  const edited = { ...resume, rawText: "Customer support lead." };
  assert.deepEqual(unchecked({ resume: edited, earlierMatchOutputs: [earlier] }), ["requirement:1", "requirement:2"]);
});

test("it is asked again when the job's requirement at that place now reads differently", () => {
  const changed = [requirements[0]!, "Comfortable working in Linux environments", requirements[2]!];
  assert.deepEqual(unchecked({ job: { requirements: changed, description: null }, earlierMatchOutputs: [earlier] }), ["requirement:1", "requirement:2"]);
});

test("an earlier credit from one of your own lines doesn't count once the line is gone", () => {
  const fromLine = analysis([{
    claim: "Submitted applicant evidence matches job evidence for presentation skills.",
    applicantEvidence: [{ ref: "reviewedEvidence.facts[1]", excerpt: "Presented to 40 hotel owners.", provenance: "OWNER_ATTESTED" }],
    jobEvidence: [{ ref: "job.requirements[2]", excerpt: requirements[2] }]
  }]);
  assert.deepEqual(unchecked({ earlierMatchOutputs: [fromLine] }), ["requirement:1", "requirement:2"]);
});

// A score from before your lines, résumé or the job changed is shown as out of date, not hidden.

const jobRow = {
  ...job,
  currentEvidenceSnapshotId: null as string | null,
  evidenceSnapshotGeneration: 0,
  currentEvidenceSnapshot: null
};
const resumeRow = { id: "resume-1", updatedAt: new Date("2026-12-01T10:00:00.000Z"), ...resume };

test("a score from before something changed is shown as out of date, never as current", () => {
  const scoredOn = currentJobMatchInputHash(buildCurrentJobMatchInput({ job: jobRow, resume: resumeRow, profile: null }));
  const estimate = resolveFitEstimate({
    job: { ...jobRow, description: "Changed posting." },
    resume: resumeRow,
    profile: null,
    currentSnapshotReviewedAnalysisId: null,
    latestAnalysis: { id: "analysis-1", inputHash: scoredOn, evidenceSnapshotId: null, output: { ...analysis([]), overallFitScore: 84 }, createdAt: new Date() }
  });
  assert.deepEqual(estimate && [estimate.score, estimate.basis, estimate.isCurrent, estimate.reviewable], [84, "OUT_OF_DATE", false, false]);
});

const estimateView = {
  score: 84,
  basis: "OUT_OF_DATE" as const,
  scoredAt: "2026-12-11T10:00:00.000Z",
  compensation: null,
  resumeAngle: null,
  coverLetterAngle: null
};

test("the match card shows an out-of-date score as out of date, with Update my score", async () => {
  const checklist = buildRequirementChecklist(requirements, null);
  const harness = createDomHarness();
  try {
    await harness.render(React.createElement(MatchCard, {
      jobId: "job-1",
      estimate: estimateView,
      checklist: { items: checklist.items, counts: checklist.counts }
    }));
    const text = harness.text();
    assert.match(text, /84%/u);
    assert.match(text, /Out of date/u);
    assert.equal(harness.button("Update my score") !== null, true);
    assert.doesNotMatch(text, /Not scored/u);
  } finally {
    await harness.close();
  }
});

test("the job list shows an out-of-date score as out of date", () => {
  const card: FeedCardView = {
    id: "job-1", title: job.title, company: job.company, location: "Remote", workStyle: "Remote", salary: null,
    postedAge: "8 weeks ago", source: "Greenhouse", score: 84, scoreOutOfDate: true, href: "/jobs?job=job-1",
    selected: false, trackerStatus: null, quickApply: false
  };
  const html = renderToStaticMarkup(React.createElement(FeedCard, { job: card }));
  assert.match(html, /84% fit/u);
  assert.match(html, /out of date/u);
  assert.doesNotMatch(html, /Not scored/u);
});

test("an out-of-date score keeps step 1 current and says Update my score", () => {
  const progress = applyProgressFromFacts({
    hasMasterResume: true, estimateBasis: "OUT_OF_DATE", application: null,
    documents: { resume: "none", cover: "none" }, coverRequired: true, automationAvailable: false, run: null, runOutOfDate: false, applyHost: null
  });
  assert.equal(progress.current, 1);
  assert.equal(progress.now, "Update my score");
});
