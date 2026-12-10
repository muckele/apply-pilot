import assert from "node:assert/strict";
import test from "node:test";

import { buildJobMatchSystemPrompt, validateAndNormalizeJobMatchOutput } from "@/lib/ai/job-match";
import { JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import {
  buildCurrentJobMatchContext,
  buildCurrentJobMatchInput,
  currentJobMatchBasis,
  currentJobMatchInputHash,
  scoredOnUnlinkedLines
} from "@/lib/jobs/current-job-match";
import {
  answeredRequirementId,
  buildEvidenceCorrectionReview,
  normalizeEvidenceCorrectionDecisions,
  readReviewGaps,
  requirementIdForJobRef,
  savedLineOrigin,
  type EvidenceCorrectionDecision
} from "@/lib/jobs/evidence-correction-review";
import { reviewedEvidenceFromSnapshot, type AcceptedEvidenceFact } from "@/lib/jobs/evidence-snapshot-contracts";
import { resolveFitEstimate } from "@/lib/jobs/fit-estimate";
import { buildRequirementChecklist } from "@/lib/jobs/requirement-checklist";

// Production 2026-12-08 (synthetic data here): the owner answered every step-2 question, the
// re-score cited none of the lines, and the answered must-haves came back with empty boxes. The
// scorer got each line tagged with an analysis-relative "gap:<n>" (meaningless once re-scored)
// and no requirement text. A line now records the listed requirement it answers.

const JOB_ONLY = { reuseScope: "JOB_ONLY" as const, masterProfileOptIn: false as const };

const requirements = [
  "Experience supporting developers",
  "Write clear technical documentation",
  "Comfortable working in Linux environments",
  "Available full-time in North American time zones"
];
const preferredQualifications = ["Degree in computer science"];

const resume = {
  rawText: ["SUMMARY", "Service operations leader.", "Wrote the runbook library."].join("\n"),
  summary: "Service operations leader.",
  skills: [],
  achievements: [],
  workHistory: [],
  projects: [],
  education: [],
  certifications: []
};

function gap(index: number, list = requirements, field = "requirements") {
  return { requirement: list[index], jobRequirement: { ref: `job.${field}[${index}]`, excerpt: list[index] }, missingKeywords: [] };
}

// A re-score: the documentation requirement matched, the developer and Linux ones flagged.
const analysisOutput = {
  contractVersion: "3",
  promptVersion: JOB_MATCH_PROMPT_VERSION,
  factualMatches: [{
    claim: "Submitted applicant evidence matches job evidence for documentation.",
    applicantEvidence: [{ ref: "resume.rawText", excerpt: "Wrote the runbook library." }],
    jobEvidence: [{ ref: "job.requirements[1]", excerpt: requirements[1] }]
  }],
  requirementGaps: [gap(0), gap(2)]
};

// The analysis the owner first answered: its gaps were numbered differently.
const earlierOutput = {
  ...analysisOutput,
  factualMatches: [],
  requirementGaps: [gap(2), gap(0, preferredQualifications, "preferredQualifications"), gap(0)]
};

function ownerLine(originGapId: string, fact: string): AcceptedEvidenceFact {
  return {
    factId: `fact:${originGapId}`,
    originGapId,
    fact,
    provenance: { kind: "OWNER_ATTESTED", ownerAttested: true },
    ...JOB_ONLY
  };
}

function review(overrides: Partial<Parameters<typeof buildEvidenceCorrectionReview>[0]> = {}) {
  return buildEvidenceCorrectionReview({
    jobId: "job-1",
    resumeId: "resume-1",
    resumeUpdatedAt: "2026-12-01T10:00:00.000Z",
    resume,
    analysisId: "analysis-2",
    analysisOutput,
    job: { requirements, description: null },
    ...overrides
  });
}

const unresolved = (gapId: string): EvidenceCorrectionDecision => ({ gapId, kind: "UNRESOLVED", ...JOB_ONLY });

test("a listed requirement keeps one id across re-scores: its place in the job's list", () => {
  assert.equal(requirementIdForJobRef("job.requirements[2]"), "requirement:2");
  assert.equal(requirementIdForJobRef("job.preferredQualifications[0]"), "preferred:0");
  assert.equal(requirementIdForJobRef("job.description"), null);
  assert.equal(requirementIdForJobRef(null), null);
});

test("a new line records the listed requirement it answers, not the analysis's gap number", () => {
  assert.deepEqual(review().gaps.map((item) => item.id), ["gap:0", "gap:1"]);
  assert.equal(savedLineOrigin(review(), "gap:1"), "requirement:2");
  assert.equal(savedLineOrigin(review(), "requirement:3"), "requirement:3");
});

test("a requirement answered with a line is not asked again after a re-score", () => {
  const answered = review({ acceptedFacts: [ownerLine("requirement:2", "Ran Ubuntu servers for a support lab.")] });
  assert.deepEqual(answered.gaps.map((item) => [item.id, item.requirement]), [["gap:0", requirements[0]]]);
  assert.deepEqual(
    normalizeEvidenceCorrectionDecisions(answered, [unresolved("gap:0")]).map((decision) => decision.gapId),
    ["gap:0"]
  );
  assert.throws(() => normalizeEvidenceCorrectionDecisions(answered, [unresolved("gap:0"), unresolved("gap:1")]), /Unknown disputed gap|every disputed gap/u);
});

test("a line saved with an older gap number is matched through the analysis it answered, when that is known", () => {
  const legacy = [ownerLine("gap:0", "Ran Ubuntu servers for a support lab."), ownerLine("gap:2", "Answered developer tickets.")];
  // Unknown: the line can't be placed, so its requirement is still asked.
  assert.deepEqual(review({ acceptedFacts: legacy }).gaps.map((item) => item.id), ["gap:0", "gap:1"]);
  // Known: earlier gap:0 was the Linux requirement and earlier gap:2 the developer one.
  assert.deepEqual(review({ acceptedFacts: legacy, earlierReviewOutput: earlierOutput }).gaps, []);
});

test("an older gap number maps to its requirement only through the analysis it came from", () => {
  const earlierGaps = readReviewGaps(earlierOutput);
  assert.equal(answeredRequirementId("gap:1", earlierGaps), "preferred:0");
  assert.equal(answeredRequirementId("gap:0", earlierGaps), "requirement:2");
  assert.equal(answeredRequirementId("gap:0", []), null);
  assert.equal(answeredRequirementId("gap:9", earlierGaps), null);
  assert.equal(answeredRequirementId("requirement:3", []), "requirement:3");
  assert.equal(answeredRequirementId("fact:abc", earlierGaps), null);
  assert.equal(answeredRequirementId(null, earlierGaps), null);
});

test("a line answering a gap also covers that requirement when a later score leaves it unchecked", () => {
  const unchecked = review({ analysisOutput: { ...analysisOutput, requirementGaps: [gap(0)] } });
  assert.deepEqual(unchecked.uncheckedRequirements.map((item) => item.id), ["requirement:2", "requirement:3"]);
  const answered = review({
    analysisOutput: { ...analysisOutput, requirementGaps: [gap(0)] },
    acceptedFacts: [ownerLine("gap:0", "Ran Ubuntu servers for a support lab.")],
    earlierReviewOutput: earlierOutput
  });
  assert.deepEqual(answered.uncheckedRequirements.map((item) => item.id), ["requirement:3"]);
});

const job = {
  title: "Support Engineer",
  company: "Example Co",
  location: "Remote",
  remoteStatus: "Remote",
  salaryMin: null,
  salaryMax: null,
  description: "Help developers.",
  requirements,
  preferredQualifications,
  detectedTechStack: []
};

function reviewedEvidence(facts: Array<{ gapId: string; fact: string }>) {
  return {
    schema: "apply-pilot/job-match-reviewed-evidence/v1" as const,
    snapshotId: "snapshot-1",
    snapshotHash: "a".repeat(64),
    facts: facts.map((item) => ({ ...item, provenance: "OWNER_ATTESTED" as const, sourceRef: null })),
    unresolvedGapIds: []
  };
}

test("the scorer is told which listed requirement each line answers", () => {
  const input = buildCurrentJobMatchInput({
    job,
    resume,
    profile: null,
    reviewedEvidence: reviewedEvidence([
      { gapId: "requirement:3", fact: "Based in Pacific time and available full-time." },
      { gapId: "preferred:0", fact: "Studied computer science for two years." },
      { gapId: "gap:1", fact: "Ran Ubuntu servers for a support lab." },
      { gapId: "requirement:99", fact: "Answered developer tickets." }
    ])
  });
  const facts = input.reviewedEvidence!.facts;
  assert.deepEqual(facts[0]!.answersRequirement, { ref: "job.requirements[3]", text: requirements[3] });
  assert.deepEqual(facts[1]!.answersRequirement, { ref: "job.preferredQualifications[0]", text: preferredQualifications[0] });
  // An older analysis-relative number, or a place the list doesn't have, links nothing.
  assert.equal("answersRequirement" in facts[2]!, false);
  assert.equal("answersRequirement" in facts[3]!, false);
});

test("a review with no linkable line keeps its exact scoring input, so its score stays current", () => {
  const evidence = reviewedEvidence([{ gapId: "gap:1", fact: "Ran Ubuntu servers for a support lab." }]);
  const input = buildCurrentJobMatchInput({ job, resume, profile: null, reviewedEvidence: evidence });
  assert.deepEqual(input.reviewedEvidence, evidence);
});

test("the scoring instructions say to weigh each line against the requirement it answers", () => {
  const prompt = buildJobMatchSystemPrompt(buildCurrentJobMatchInput({
    job, resume, profile: null, reviewedEvidence: reviewedEvidence([{ gapId: "requirement:3", fact: "Available full-time." }])
  }));
  assert.match(prompt, /answersRequirement/u);
  assert.match(prompt, /weigh .*reviewedEvidence.* in every score/iu);
  assert.match(prompt, /says the owner lacks/iu);
});

test("a match that cites a line and the requirement it answers is kept and marked as the owner's", () => {
  const input = buildCurrentJobMatchInput({
    job, resume, profile: null, reviewedEvidence: reviewedEvidence([{ gapId: "requirement:3", fact: "Based in Pacific time and available full-time." }])
  });
  const { normalized } = validateAndNormalizeJobMatchOutput(input, {
    contractVersion: "3",
    overallFitScore: 72,
    resumeKeywordScore: 70,
    skillsMatchScore: 70,
    experienceMatchScore: 70,
    careerGoalScore: 70,
    locationWorkStyleScore: 80,
    compensationScore: null,
    confidenceScore: 60,
    confidenceBasis: "Based on the cited submitted fields.",
    factualMatches: [{
      applicantEvidence: [{ ref: "reviewedEvidence.facts[0]", excerpt: "available full-time" }],
      jobEvidence: [{ ref: "job.requirements[3]", excerpt: requirements[3] }],
      supportedKeywords: ["full-time"]
    }],
    requirementGaps: [],
    advice: { keywordsToEmphasize: [], resumeAngle: "Lead with support.", coverLetterAngle: "Lead with support." },
    recommendation: "consider"
  });
  assert.equal(normalized.factualMatches.length, 1);
  assert.equal(normalized.factualMatches[0]!.applicantEvidence[0]!.provenance, "OWNER_ATTESTED");
  assert.equal(normalized.factualMatches[0]!.applicantEvidence[0]!.excerpt, "Based in Pacific time and available full-time.");
});

test("the Match tab shows an owner's line as theirs, never as résumé text", () => {
  const checklist = buildRequirementChecklist(requirements, {
    contractVersion: "3",
    promptVersion: JOB_MATCH_PROMPT_VERSION,
    factualMatches: [
      {
        claim: "Submitted applicant evidence matches job evidence for full-time.",
        applicantEvidence: [{ ref: "reviewedEvidence.facts[0]", excerpt: "Available full-time.", provenance: "OWNER_ATTESTED" }],
        jobEvidence: [{ ref: "job.requirements[3]", excerpt: requirements[3] }]
      },
      {
        claim: "Submitted applicant evidence matches job evidence for documentation.",
        applicantEvidence: [{ ref: "resume.rawText", excerpt: "Wrote the runbook library.", provenance: "SUBMITTED_RESUME" }],
        jobEvidence: [{ ref: "job.requirements[1]", excerpt: requirements[1] }]
      }
    ],
    requirementGaps: []
  }, { description: null });
  const fullTime = checklist.items.find((item) => item.jobRef === "job.requirements[3]")!;
  assert.deepEqual([fullTime.status, fullTime.resumeLines, fullTime.yourLines], ["shown", [], ["Available full-time."]]);
  const documentation = checklist.items.find((item) => item.jobRef === "job.requirements[1]")!;
  assert.deepEqual([documentation.resumeLines, documentation.yourLines], [["Wrote the runbook library."], []]);
});

const resumeUpdatedAt = new Date("2026-12-01T10:00:00.000Z");
const resumeRow = { id: "resume-1", updatedAt: resumeUpdatedAt, ...resume };

function snapshotJob(facts: AcceptedEvidenceFact[]) {
  const reviewPayload = { schema: "apply-pilot/evidence-snapshot-payload/v2", facts, unresolvedGapIds: [] };
  return {
    ...job,
    currentEvidenceSnapshotId: "snapshot-1",
    evidenceSnapshotGeneration: 1,
    currentEvidenceSnapshot: { id: "snapshot-1", resumeId: "resume-1", sourceResumeUpdatedAt: resumeUpdatedAt, snapshotHash: "a".repeat(64), reviewPayload }
  };
}

test("a score from before lines were linked stays visible but asks for an update", () => {
  const facts = [ownerLine("requirement:3", "Available full-time.")];
  const snapshotted = snapshotJob(facts);
  const snapshot = snapshotted.currentEvidenceSnapshot;
  // The input that score was computed from: the same lines without the requirement they answer.
  const unlinkedHash = currentJobMatchInputHash({
    ...buildCurrentJobMatchInput({ job: snapshotted, resume: resumeRow, profile: null, evidenceSnapshotGeneration: 1 }),
    reviewedEvidence: reviewedEvidenceFromSnapshot(snapshot)
  });
  const estimate = resolveFitEstimate({
    job: snapshotted,
    resume: resumeRow,
    profile: null,
    currentSnapshotReviewedAnalysisId: "analysis-1",
    latestAnalysis: {
      id: "analysis-2",
      inputHash: unlinkedHash,
      evidenceSnapshotId: "snapshot-1",
      output: { ...analysisOutput, overallFitScore: 68 },
      createdAt: new Date()
    }
  });
  assert.deepEqual(estimate && [estimate.score, estimate.basis, estimate.isCurrent, estimate.reviewable], [68, "REVIEWED_EVIDENCE_LINES_UNLINKED", false, true]);
});

// The shared current-score rule (documents, Prepare, export) agrees: that score asks for an update.
test("a score from before lines were linked is not current under the shared rule, even when it was the one reviewed", () => {
  const snapshotted = snapshotJob([ownerLine("requirement:3", "Available full-time.")]);
  const context = buildCurrentJobMatchContext({ job: snapshotted, resume: resumeRow, profile: null });
  const unlinkedHash = currentJobMatchInputHash({ ...context.matchInput, reviewedEvidence: context.reviewedEvidence });
  const job = { ...snapshotted, currentEvidenceSnapshot: { ...snapshotted.currentEvidenceSnapshot, reviewedAnalysisId: "analysis-2" } };
  const analysis = { id: "analysis-2", inputHash: unlinkedHash, evidenceSnapshotId: "snapshot-1" };
  assert.equal(currentJobMatchBasis({ job, resume: resumeRow, profile: null, analysis }), null);
  assert.equal(currentJobMatchBasis({ job, resume: resumeRow, profile: null, analysis: { ...analysis, evidenceSnapshotId: null } }), null);
});

// Production 2026-12-08, after #141: lines saved before it still carry "gap:<n>". Only a save
// stores them by requirement, and a plain re-score doesn't save, so step 2 saves them once more.
test("older lines that can be placed are counted, so step 2 saves them once more by requirement", () => {
  const lines = [
    ownerLine("gap:0", "Ran Ubuntu servers for a support lab."),
    ownerLine("gap:2", "Answered developer tickets."),
    ownerLine("gap:9", "A line no earlier gap explains."),
    ownerLine("requirement:3", "Available full-time.")
  ];
  assert.equal(review({ acceptedFacts: lines, earlierReviewOutput: earlierOutput }).savedLinesToLink, 2);
  assert.equal(review({ acceptedFacts: lines }).savedLinesToLink, 0, "unknown when the job has more than one saved review");
  assert.equal(review().savedLinesToLink, 0);
});

test("a score from before lines were linked can still be reviewed: same lines, only the links differ", () => {
  const facts = [ownerLine("requirement:3", "Available full-time."), ownerLine("gap:0", "Ran Ubuntu servers for a support lab.")];
  const snapshotted = snapshotJob(facts);
  const context = buildCurrentJobMatchContext({ job: snapshotted, resume: resumeRow, profile: null });
  const unlinkedHash = currentJobMatchInputHash({ ...context.matchInput, reviewedEvidence: context.reviewedEvidence });
  assert.equal(scoredOnUnlinkedLines({ inputHash: unlinkedHash, evidenceSnapshotId: "snapshot-1" }, context), true);
  assert.equal(scoredOnUnlinkedLines({ inputHash: unlinkedHash, evidenceSnapshotId: "snapshot-0" }, context), false, "another review's score");
  assert.equal(scoredOnUnlinkedLines({ inputHash: "f".repeat(64), evidenceSnapshotId: "snapshot-1" }, context), false, "other lines");
  assert.equal(scoredOnUnlinkedLines({ inputHash: currentJobMatchInputHash(context.matchInput), evidenceSnapshotId: "snapshot-1" }, context), false, "already linked");
  const nothingToLink = buildCurrentJobMatchContext({ job: snapshotJob([ownerLine("gap:0", "Ran Ubuntu servers.")]), resume: resumeRow, profile: null });
  assert.equal(scoredOnUnlinkedLines({ inputHash: currentJobMatchInputHash(nothingToLink.matchInput), evidenceSnapshotId: "snapshot-1" }, nothingToLink), false);
});

test("a line that opens by saying you don't have the requirement is recognised, typed any way", async () => {
  const { ownerFactSaysLacking } = await import("@/lib/jobs/owner-fact-cleanup");
  for (const line of ["No CS degree, but two years of coursework.", "None yet.", "Not yet certified.", "I don't use Linux daily.",
    "I don’t use Linux daily.", "Haven’t led a team.", "I have not led a team.", "Never used Zendesk."]) {
    assert.equal(ownerFactSaysLacking(line), true, line);
  }
  for (const line of ["Node.js support for 40 customers.", "Not only answered tickets but wrote the guides.", "Nothing formal; ran the help desk.",
    "Normally answered within an hour.", "Ran support without a manager for a year."]) {
    assert.equal(ownerFactSaysLacking(line), false, line);
  }
});
