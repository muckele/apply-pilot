import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PrismaClient } from "@prisma/client";

import { JOB_MATCH_MODEL, JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import type { MatchInput } from "@/lib/ai/job-match";
import { PublicApiError } from "@/lib/api-errors";
import {
  acceptedEvidenceFactsFromSnapshot,
  CURRENT_EVIDENCE_SNAPSHOT_SELECT,
  type AcceptedFactActionInput,
  type EvidenceSnapshotSaveInput,
  reviewedEvidenceFromSnapshot
} from "@/lib/jobs/evidence-snapshot-contracts";
import { saveEvidenceSnapshot } from "@/lib/jobs/evidence-snapshots";
import { createJobMatchRunner } from "@/lib/jobs";
import {
  buildCurrentJobMatchContext,
  buildCurrentJobMatchInput,
  currentJobMatchBasis,
  currentJobMatchInputHash
} from "@/lib/jobs/current-job-match";
import { readApplicationDocumentEvidence } from "@/lib/jobs/application-document-evidence";
import { loadJobDetail } from "@/lib/jobs/job-detail";
import {
  assertPostgresTestMajorVersion,
  validatePostgresTestEnvironment,
  verifyLivePostgresTestDatabase
} from "@/tests/postgres/postgres-test-harness";

const requirement = "Bachelor's degree in business or equivalent experience";

test("PR35 independent reproduction: a later review must retain an already resolved job-only attestation", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "independent-carry-forward");
  const fact = "Synthetic owner has business operations experience.";
  try {
    const firstRequest = sourceRequest(fixture, `independent-first-${randomUUID()}`);
    firstRequest.decisions = [{ gapId: "gap:0", kind: "OWNER_ATTESTATION", attestedFact: fact,
      ownerAttested: true, reuseScope: "JOB_ONLY", masterProfileOptIn: false }];
    const first = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, firstRequest);
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => {
      assert.equal(input.reviewedEvidence?.facts[0]?.fact, fact);
      return reassessmentResult(input);
    } });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    const analysis = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: first.snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    const second = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      ...sourceRequest(fixture, `independent-second-${randomUUID()}`),
      reviewedAnalysis: { id: analysis.id, inputHash: analysis.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION }, decisions: []
    });
    const snapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: second.snapshot.id } });
    assert.ok(reviewedEvidenceFromSnapshot(snapshot).facts.some((item) => item.fact === fact),
      "Saving the no-gap reassessment silently removed the previously reviewed job-only fact");
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("v2 review explicitly removes a current job-only fact without reviving it by gap position", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "explicit-remove");
  const fact = "Synthetic owner has business operations experience.";
  try {
    const firstRequest = sourceRequest(fixture, `remove-first-${randomUUID()}`);
    firstRequest.decisions = [{ gapId: "gap:0", kind: "OWNER_ATTESTATION", attestedFact: fact,
      ownerAttested: true, reuseScope: "JOB_ONLY", masterProfileOptIn: false }];
    const first = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, firstRequest);
    const firstSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: first.snapshot.id } });
    const accepted = acceptedEvidenceFactsFromSnapshot(firstSnapshot);
    assert.equal(accepted.length, 1);
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => reassessmentResult(input) });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    const analysis = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: first.snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    const second = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `remove-second-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: analysis.id, inputHash: analysis.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{ factId: accepted[0].factId, action: "REMOVE" }]
    });
    const secondSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: second.snapshot.id } });
    assert.deepEqual(reviewedEvidenceFromSnapshot(secondSnapshot).facts, []);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("v2 review persists explicit source retain and owner-attested replacement", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "explicit-retain-replace");
  try {
    const first = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `retain-first-${randomUUID()}`)
    );
    const firstSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: first.snapshot.id } });
    const firstAccepted = acceptedEvidenceFactsFromSnapshot(firstSnapshot);
    assert.equal(firstAccepted[0]?.provenance.kind, "EXISTING_SOURCE");
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => reassessmentResult(input) });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    const firstReassessment = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: first.snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    const retained = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `retain-second-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: firstReassessment.id, inputHash: firstReassessment.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{ factId: firstAccepted[0]!.factId, action: "RETAIN" }]
    });
    const retainedSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: retained.snapshot.id } });
    assert.deepEqual(acceptedEvidenceFactsFromSnapshot(retainedSnapshot), firstAccepted);

    await runner(fixture.user.id, fixture.job.id, { force: true });
    const secondReassessment = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: retained.snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    const replacementFact = "Synthetic owner confirms equivalent business operations experience.";
    const replaced = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `replace-third-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: secondReassessment.id, inputHash: secondReassessment.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{
        factId: firstAccepted[0]!.factId,
        action: "REPLACE_OWNER_ATTESTATION",
        attestedFact: replacementFact,
        ownerAttested: true,
        reuseScope: "JOB_ONLY",
        masterProfileOptIn: false
      }]
    });
    const replacedSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: replaced.snapshot.id } });
    // A changed line keeps the requirement the original answered (job.requirements[0]).
    assert.deepEqual(reviewedEvidenceFromSnapshot(replacedSnapshot).facts, [{
      gapId: "requirement:0",
      fact: replacementFact,
      provenance: "OWNER_ATTESTED",
      sourceRef: null
    }]);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("v2 retain rejects source provenance that does not match the current submitted source", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "stale-retained-source");
  try {
    const factId = "fact:stale-source-provenance";
    const snapshot = await client.evidenceSnapshot.create({ data: {
      userId: fixture.user.id,
      jobPostingId: fixture.job.id,
      resumeId: fixture.resume.id,
      reviewedAnalysisId: fixture.analysis.id,
      requestId: `stale-source-${randomUUID()}`,
      requestHash: "a".repeat(64),
      sourceResumeUpdatedAt: fixture.resume.updatedAt,
      snapshotHash: "b".repeat(64),
      sourceProjectionHash: "c".repeat(64),
      gapProjectionHash: "d".repeat(64),
      reviewPayload: {
        schema: "apply-pilot/evidence-snapshot-payload/v2",
        facts: [{
          factId,
          originGapId: "gap:0",
          fact: "Synthetic source line that is not present.",
          provenance: {
            kind: "EXISTING_SOURCE",
            sourceFactId: "fact:resume.rawText",
            sourceRef: "resume.rawText",
            sourceExcerpt: "Synthetic source line that is not present."
          },
          reuseScope: "JOB_ONLY",
          masterProfileOptIn: false
        }],
        unresolvedGapIds: []
      }
    } });
    await client.jobPosting.update({ where: { id: fixture.job.id }, data: {
      currentEvidenceSnapshotId: snapshot.id,
      evidenceSnapshotGeneration: { increment: 1 }
    } });
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => reassessmentResult(input) });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    const reassessment = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    await assert.rejects(saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `stale-retain-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: reassessment.id, inputHash: reassessment.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{ factId, action: "RETAIN" }]
    }), (error: unknown) => errorCode(error) === "EVIDENCE_REVIEW_INVALID");
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("owner facts with pasted notes or stray quote marks are refused when added, changed or kept", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "owner-fact-cleanup");
  const dirty = "Synthetic owner ran onboarding through go-live.\u201d Adjust it to what actually happened.";
  try {
    const added = sourceRequest(fixture, `dirty-owner-added-${randomUUID()}`);
    added.decisions = [{ gapId: "gap:0", kind: "OWNER_ATTESTATION", attestedFact: dirty,
      ownerAttested: true, reuseScope: "JOB_ONLY", masterProfileOptIn: false }];
    await assert.rejects(saveEvidenceSnapshot(fixture.user.id, fixture.job.id, added),
      (error: unknown) => errorCode(error) === "OWNER_FACT_NEEDS_CLEANUP");

    const factId = "fact:dirty-owner-attestation";
    const snapshot = await client.evidenceSnapshot.create({ data: {
      userId: fixture.user.id,
      jobPostingId: fixture.job.id,
      resumeId: fixture.resume.id,
      reviewedAnalysisId: fixture.analysis.id,
      requestId: `dirty-owner-${randomUUID()}`,
      requestHash: "a".repeat(64),
      sourceResumeUpdatedAt: fixture.resume.updatedAt,
      snapshotHash: "b".repeat(64),
      sourceProjectionHash: "c".repeat(64),
      gapProjectionHash: "d".repeat(64),
      reviewPayload: {
        schema: "apply-pilot/evidence-snapshot-payload/v2",
        facts: [{
          factId,
          originGapId: "gap:0",
          fact: dirty,
          provenance: { kind: "OWNER_ATTESTED", ownerAttested: true },
          reuseScope: "JOB_ONLY",
          masterProfileOptIn: false
        }],
        unresolvedGapIds: []
      }
    } });
    await client.jobPosting.update({ where: { id: fixture.job.id }, data: {
      currentEvidenceSnapshotId: snapshot.id,
      evidenceSnapshotGeneration: { increment: 1 }
    } });
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => reassessmentResult(input) });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    const reassessment = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    const request = (action: AcceptedFactActionInput[]): EvidenceSnapshotSaveInput => ({
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `dirty-owner-save-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: reassessment.id, inputHash: reassessment.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: action
    });
    const needsCleanup = (error: unknown) => errorCode(error) === "OWNER_FACT_NEEDS_CLEANUP";
    await assert.rejects(saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request([{ factId, action: "RETAIN" }])), needsCleanup);
    await assert.rejects(saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request([{ factId, action: "REPLACE_OWNER_ATTESTATION",
      attestedFact: `${dirty} Again.`, ownerAttested: true, reuseScope: "JOB_ONLY", masterProfileOptIn: false }])), needsCleanup);
    const clean = "Synthetic owner ran onboarding through go-live.";
    const saved = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request([{ factId, action: "REPLACE_OWNER_ATTESTATION",
      attestedFact: clean, ownerAttested: true, reuseScope: "JOB_ONLY", masterProfileOptIn: false }]));
    const savedSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: saved.snapshot.id } });
    assert.deepEqual(reviewedEvidenceFromSnapshot(savedSnapshot).facts.map((item) => item.fact), [clean]);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("v2 review rejects a fact ID copied from another job", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "cross-job-fact-target");
  const foreign = await createFixture(client, "cross-job-fact-source");
  try {
    const current = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `cross-job-current-${randomUUID()}`)
    );
    const foreignRequest = sourceRequest(foreign, `cross-job-foreign-${randomUUID()}`);
    foreignRequest.decisions = [{
      gapId: "gap:0",
      kind: "OWNER_ATTESTATION",
      attestedFact: "Distinct synthetic evidence accepted only for the foreign job.",
      ownerAttested: true,
      reuseScope: "JOB_ONLY",
      masterProfileOptIn: false
    }];
    const foreignSaved = await saveEvidenceSnapshot(foreign.user.id, foreign.job.id, foreignRequest);
    const foreignSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: foreignSaved.snapshot.id } });
    const foreignFactId = acceptedEvidenceFactsFromSnapshot(foreignSnapshot)[0]!.factId;
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => reassessmentResult(input) });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    const reassessment = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: current.snapshot.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    await assert.rejects(saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `cross-job-attempt-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: reassessment.id, inputHash: reassessment.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{ factId: foreignFactId, action: "RETAIN" }]
    }), (error: unknown) => errorCode(error) === "EVIDENCE_REVIEW_INVALID");
  } finally {
    await client.user.deleteMany({ where: { id: { in: [fixture.user.id, foreign.user.id] } } });
    await client.$disconnect();
  }
});

// G-6: "Nothing to add" saves a review of exactly the master-résumé match and adds no lines. That
// match then counts as current (lib/jobs/current-job-match.ts#currentJobMatchBasis), so no second
// paid score is needed, and a new review still can't be saved against it.
test("a 'nothing to add' review keeps the master-résumé match current, with no second score", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "nothing-to-add");
  const unresolved = [{ gapId: "gap:0", kind: "UNRESOLVED" as const, reuseScope: "JOB_ONLY" as const, masterProfileOptIn: false as const }];
  try {
    await client.aIAnalysis.update({
      where: { id: fixture.analysis.id },
      data: { output: {
        ...analysisOutput(), overallFitScore: 90, confidenceScore: 80,
        factualMatches: [{ applicantEvidence: [{ ref: "resume.skills[0]", excerpt: "Discovery" }] }]
      } }
    });
    const saved = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      ...sourceRequest(fixture, `nothing-to-add-${randomUUID()}`),
      decisions: unresolved
    });
    assert.equal(saved.snapshot.isCurrent, true);

    const [job, resume, analysis] = await Promise.all([
      client.jobPosting.findUniqueOrThrow({
        where: { id: fixture.job.id },
        include: { currentEvidenceSnapshot: { select: { ...CURRENT_EVIDENCE_SNAPSHOT_SELECT, reviewedAnalysisId: true } } }
      }),
      client.resume.findUniqueOrThrow({ where: { id: fixture.resume.id } }),
      client.aIAnalysis.findUniqueOrThrow({ where: { id: fixture.analysis.id } })
    ]);
    assert.equal(currentJobMatchBasis({ job, resume, profile: null, analysis }), "NOTHING_TO_ADD");
    assert.equal(await client.aIAnalysis.count({ where: { jobPostingId: fixture.job.id } }), 1, "no second score");

    const detail = await loadJobDetail(fixture.user.id, fixture.job.id);
    assert.equal(detail?.estimate?.basis, "MASTER_RESUME_NO_NEW_FACTS");
    assert.equal(detail?.currentConfidenceScore, 80);
    assert.equal(detail?.evidenceReview?.analysisId ?? null, null, "step 2 shows the saved state, not a new review");
    // Documents can be written from the saved review in force, and tailoring keeps what that match cited.
    const evidence = await readApplicationDocumentEvidence(client, fixture.user.id, fixture.job.id, { protectMatchEvidence: true });
    assert.deepEqual(evidence.payload.protectedEvidence, { citations: [{ ref: "resume.skills[0]", excerpt: "Discovery" }] });

    // Saving a new review against that unbound match is still refused.
    await assert.rejects(
      saveEvidenceSnapshot(fixture.user.id, fixture.job.id, { ...sourceRequest(fixture, `nothing-to-add-again-${randomUUID()}`), decisions: unresolved }),
      (error) => errorCode(error) === "EVIDENCE_ANALYSIS_STALE"
    );
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

async function guardedDatabaseUrl() {
  const config = validatePostgresTestEnvironment(process.env);
  const live = await verifyLivePostgresTestDatabase(config);
  assertPostgresTestMajorVersion(live);
  return config.url;
}

function analysisOutput() {
  return {
    contractVersion: "3",
    promptVersion: JOB_MATCH_PROMPT_VERSION,
    requirementGaps: [{
      requirement,
      jobRequirement: { ref: "job.requirements[0]", excerpt: requirement },
      missingKeywords: ["business"]
    }]
  };
}

async function createFixture(client: PrismaClient, label: string) {
  const suffix = randomUUID();
  const user = await client.user.create({
    data: { email: `${label}-${suffix}@example.test` },
    select: { id: true }
  });
  const job = await client.jobPosting.create({
    data: {
      userId: user.id,
      title: "Synthetic solutions operator",
      normalizedTitle: `synthetic-solutions-${suffix}`,
      company: "Synthetic Example",
      normalizedCompany: `synthetic-example-${suffix}`,
      normalizedLocation: `remote-${suffix}`,
      sourceUrl: `https://example.test/jobs/${suffix}`,
      normalizedApplyUrl: `https://example.test/apply/${suffix}`,
      description: "Synthetic role requiring business education.",
      requirements: [requirement],
      preferredQualifications: [],
      benefits: [],
      detectedTechStack: [],
      sourceType: "MANUAL",
      missingKeywords: [],
      supportedKeywords: [],
      concerns: []
    }
  });
  const resume = await client.resume.create({
    data: {
      userId: user.id,
      isMaster: true,
      title: "Synthetic source",
      rawText: "Bachelor of Arts in Business Administration",
      summary: "Customer-facing technical operator.",
      skills: ["Discovery"],
      achievements: [],
      workHistory: [],
      projects: [],
      education: [{
        sourceText: "Bachelor of Arts in Business Administration",
        institution: "Synthetic University",
        credential: "Bachelor of Arts",
        fieldOfStudy: "Business Administration",
        startDate: null,
        endDate: null,
        details: []
      }],
      certifications: []
    }
  });
  const plainInput = buildCurrentJobMatchInput({ job, resume, profile: null, reviewedEvidence: null });
  const analysis = await client.aIAnalysis.create({
    data: {
      userId: user.id,
      jobPostingId: job.id,
      type: "JOB_MATCH",
      model: JOB_MATCH_MODEL,
      promptName: "jobMatchPrompt",
      promptVersion: JOB_MATCH_PROMPT_VERSION,
      inputHash: currentJobMatchInputHash(plainInput),
      input: { fixture: true },
      output: analysisOutput()
    }
  });
  const resumeVersion = await client.resumeVersion.create({
    data: {
      userId: user.id,
      resumeId: resume.id,
      jobPostingId: job.id,
      title: "Historical synthetic resume",
      skills: [],
      fullText: "Historical synthetic resume"
    }
  });
  const cover = await client.generatedDocument.create({
    data: {
      userId: user.id,
      jobPostingId: job.id,
      type: "COVER_LETTER",
      title: "Historical synthetic cover",
      content: "Historical synthetic cover"
    }
  });
  await client.application.create({
    data: {
      userId: user.id,
      jobPostingId: job.id,
      resumeVersionId: resumeVersion.id,
      coverLetterVersionId: cover.id
    }
  });
  return { user, job, resume, analysis, resumeVersion, cover };
}

function sourceRequest(fixture: Awaited<ReturnType<typeof createFixture>>, requestId: string): EvidenceSnapshotSaveInput {
  return {
    schema: "apply-pilot/evidence-snapshot-save/v1",
    requestId,
    resumeId: fixture.resume.id,
    resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
    reviewedAnalysis: {
      id: fixture.analysis.id,
      inputHash: fixture.analysis.inputHash!,
      model: JOB_MATCH_MODEL,
      promptVersion: JOB_MATCH_PROMPT_VERSION
    },
    decisions: [{
      gapId: "gap:0",
      kind: "SOURCE_CORRECTION",
      sourceFactId: "fact:resume.rawText",
      sourceExcerpt: "Bachelor of Arts in Business Administration",
      correctedFact: "Bachelor of Arts in Business Administration",
      reuseScope: "JOB_ONLY",
      masterProfileOptIn: false
    }]
  };
}

function errorCode(error: unknown) {
  return error instanceof PublicApiError ? error.details?.code : null;
}

function reassessmentResult(input: MatchInput) {
  return {
    contractVersion: "3" as const,
    overallFitScore: 88,
    resumeKeywordScore: 86,
    skillsMatchScore: 87,
    experienceMatchScore: 89,
    careerGoalScore: 90,
    locationWorkStyleScore: 91,
    compensationScore: null,
    confidenceScore: 85,
    confidenceBasis: "Synthetic reviewed evidence is explicit.",
    factualMatches: [],
    requirementGaps: [],
    advice: { keywordsToEmphasize: [], resumeAngle: "Use reviewed evidence.", coverLetterAngle: "Use reviewed evidence." },
    recommendation: "apply now" as const,
    compensationAssessment: { score: null, reason: "missing_both" as const },
    confidenceAssessment: {
      score: 85,
      label: "Uncalibrated model self-assessment" as const,
      basis: "Synthetic reviewed evidence is explicit."
    },
    whyGoodMatch: ["Reviewed evidence supports the requirement."],
    concerns: [],
    missingKeywords: [],
    supportedKeywords: ["business"],
    keywordsToEmphasize: [],
    suggestedResumeAngle: "Use reviewed evidence.",
    suggestedCoverLetterAngle: "Use reviewed evidence.",
    model: JOB_MATCH_MODEL,
    promptVersion: JOB_MATCH_PROMPT_VERSION,
    inputHash: currentJobMatchInputHash(input),
    usage: {
      provider: "gemini" as const,
      model: JOB_MATCH_MODEL,
      promptVersion: JOB_MATCH_PROMPT_VERSION,
      requestHash: currentJobMatchInputHash(input),
      inputTokens: 1,
      outputTokens: 1,
      cachedInputTokens: 0,
      estimatedCostMicros: 1,
      mocked: true
    }
  };
}

test("save reconstructs canonical authority, advances the pointer, and reports stale selected artifacts", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-save");

  try {
    const result = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `save-${randomUUID()}`)
    );
    assert.equal(result.replayed, false);
    assert.equal(result.snapshot.isCurrent, true);
    assert.deepEqual(result.invalidations, {
      assessmentIds: [fixture.analysis.id],
      resumeDocumentIds: [fixture.resumeVersion.id],
      coverLetterDocumentIds: [fixture.cover.id],
      totalCount: 3,
      reason: "EVIDENCE_SNAPSHOT_CHANGED"
    });

    const [job, snapshot] = await Promise.all([
      client.jobPosting.findUniqueOrThrow({
        where: { id: fixture.job.id },
        select: { currentEvidenceSnapshotId: true, evidenceSnapshotGeneration: true }
      }),
      client.evidenceSnapshot.findUniqueOrThrow({ where: { id: result.snapshot.id } })
    ]);
    assert.equal(job.currentEvidenceSnapshotId, snapshot.id);
    assert.equal(job.evidenceSnapshotGeneration, 1);
    assert.equal(snapshot.requestHash.length, 64);
    assert.equal(snapshot.sourceProjectionHash.length, 64);
    assert.equal(snapshot.gapProjectionHash.length, 64);
    assert.equal(snapshot.snapshotHash, result.snapshot.hash);
    assert.doesNotMatch(JSON.stringify(snapshot.reviewPayload), /Customer-facing technical operator/);
    assert.doesNotMatch(JSON.stringify(snapshot.reviewPayload), /Synthetic University/);
    assert.match(JSON.stringify(snapshot.reviewPayload), /Business Administration/);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("exact historical replay is read-only and a changed body under the same request ID conflicts", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-replay");
  const firstRequest = sourceRequest(fixture, `replay-${randomUUID()}`);

  try {
    const first = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, firstRequest);
    const firstSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: first.snapshot.id } });
    const reviewedEvidence = reviewedEvidenceFromSnapshot(firstSnapshot);
    const currentJob = await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } });
    const currentResume = await client.resume.findUniqueOrThrow({ where: { id: fixture.resume.id } });
    const reassessedInput = buildCurrentJobMatchInput({
      job: currentJob,
      resume: currentResume,
      profile: null,
      reviewedEvidence
    });
    const reassessment = await client.aIAnalysis.create({
      data: {
        userId: fixture.user.id,
        jobPostingId: fixture.job.id,
        evidenceSnapshotId: first.snapshot.id,
        type: "JOB_MATCH",
        model: JOB_MATCH_MODEL,
        promptName: "jobMatchPrompt",
        promptVersion: JOB_MATCH_PROMPT_VERSION,
        inputHash: currentJobMatchInputHash(reassessedInput),
        input: { fixture: true },
        output: analysisOutput()
      }
    });
    const secondRequest: EvidenceSnapshotSaveInput = {
      ...sourceRequest(fixture, `second-${randomUUID()}`),
      reviewedAnalysis: {
        id: reassessment.id,
        inputHash: reassessment.inputHash!,
        model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION
      },
      // The re-score flags the requirement the first save already answered; it isn't asked again,
      // so this second review only keeps that line.
      decisions: []
    };
    const second = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, secondRequest);

    const replay = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, firstRequest);
    assert.equal(replay.replayed, true);
    assert.equal(replay.snapshot.id, first.snapshot.id);
    assert.equal(replay.snapshot.isCurrent, false);
    assert.equal(
      (await client.jobPosting.findUniqueOrThrow({
        where: { id: fixture.job.id },
        select: { currentEvidenceSnapshotId: true, evidenceSnapshotGeneration: true }
      })).currentEvidenceSnapshotId,
      second.snapshot.id
    );
    assert.equal(
      (await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } }))
        .evidenceSnapshotGeneration,
      2
    );

    await assert.rejects(
      saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
        ...firstRequest,
        decisions: [{
          gapId: "gap:0",
          kind: "UNRESOLVED",
          reuseScope: "JOB_ONLY",
          masterProfileOptIn: false
        }]
      }),
      (error: unknown) => errorCode(error) === "EVIDENCE_IDEMPOTENCY_CONFLICT"
    );
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("stale source, analysis, and cross-owner requests fail without changing snapshot state", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-stale");
  const other = await createFixture(client, "evidence-other-owner");

  try {
    const staleSource = sourceRequest(fixture, `stale-source-${randomUUID()}`);
    await client.resume.update({
      where: { id: fixture.resume.id },
      data: { summary: "Changed after review." }
    });
    await assert.rejects(
      saveEvidenceSnapshot(fixture.user.id, fixture.job.id, staleSource),
      (error: unknown) => errorCode(error) === "EVIDENCE_SOURCE_STALE"
    );
    await assert.rejects(
      saveEvidenceSnapshot(other.user.id, fixture.job.id, sourceRequest(fixture, `cross-owner-${randomUUID()}`)),
      (error: unknown) => errorCode(error) === "EVIDENCE_JOB_NOT_FOUND"
    );
    assert.equal(await client.evidenceSnapshot.count({ where: { jobPostingId: fixture.job.id } }), 0);
    assert.equal(
      (await client.jobPosting.findUniqueOrThrow({
        where: { id: fixture.job.id },
        select: { currentEvidenceSnapshotId: true }
      })).currentEvidenceSnapshotId,
      null
    );
  } finally {
    await client.user.deleteMany({ where: { id: { in: [fixture.user.id, other.user.id] } } });
    await client.$disconnect();
  }
});

test("reassessment consumes reviewed provenance and binds the published analysis to the exact snapshot", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-reassess");

  try {
    const saved = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `reassess-${randomUUID()}`)
    );
    const capturedInputs: MatchInput[] = [];
    const run = createJobMatchRunner({
      prismaClient: client,
      score: async (input) => {
        capturedInputs.push(input);
        return reassessmentResult(input);
      }
    });

    const result = await run(fixture.user.id, fixture.job.id, { force: true });
    assert.equal(result.cached, false);
    const capturedInput = capturedInputs[0]!;
    assert.equal(capturedInput.reviewedEvidence?.snapshotId, saved.snapshot.id);
    // The line records the listed requirement it answers, and the scorer is told which one.
    assert.deepEqual(capturedInput.reviewedEvidence?.facts, [{
      gapId: "requirement:0",
      fact: "Bachelor of Arts in Business Administration",
      provenance: "SUBMITTED_RESUME",
      sourceRef: "resume.rawText",
      answersRequirement: { ref: "job.requirements[0]", text: requirement }
    }]);
    const published = await client.aIAnalysis.findFirstOrThrow({
      where: { id: { not: fixture.analysis.id }, jobPostingId: fixture.job.id },
      orderBy: { createdAt: "desc" }
    });
    assert.equal(published.evidenceSnapshotId, saved.snapshot.id);
    assert.equal(published.inputHash, currentJobMatchInputHash(capturedInput));
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("reassessment refuses to publish when the current snapshot changes during scoring", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-reassess-race");

  try {
    const saved = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `race-first-${randomUUID()}`)
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let scorerStarted!: () => void;
    const started = new Promise<void>((resolve) => { scorerStarted = resolve; });
    const run = createJobMatchRunner({
      prismaClient: client,
      score: async (input) => {
        scorerStarted();
        await gate;
        return reassessmentResult(input);
      }
    });
    const pending = run(fixture.user.id, fixture.job.id, { force: true });
    await started;

    const first = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: saved.snapshot.id } });
    const newer = await client.evidenceSnapshot.create({
      data: {
        userId: first.userId,
        jobPostingId: first.jobPostingId,
        resumeId: first.resumeId,
        reviewedAnalysisId: first.reviewedAnalysisId,
        requestId: `race-newer-${randomUUID()}`,
        requestHash: "1".repeat(64),
        schemaVersion: first.schemaVersion,
        sourceResumeUpdatedAt: first.sourceResumeUpdatedAt,
        snapshotHash: "2".repeat(64),
        sourceProjectionHash: first.sourceProjectionHash,
        gapProjectionHash: first.gapProjectionHash,
        reviewPayload: first.reviewPayload!
      }
    });
    await client.jobPosting.update({
      where: { id: fixture.job.id },
      data: {
        currentEvidenceSnapshotId: newer.id,
        evidenceSnapshotGeneration: { increment: 1 }
      }
    });
    release();

    await assert.rejects(pending, (error: unknown) => errorCode(error) === "JOB_MATCH_INPUT_STALE");
    assert.equal(await client.aIAnalysis.count({ where: { jobPostingId: fixture.job.id } }), 1);
    assert.equal(
      (await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } })).overallFitScore,
      null
    );
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("a replaced master resume rebases through a fresh null-bound analysis and advances generation", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-source-rebase");

  try {
    const first = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `rebase-first-${randomUUID()}`)
    );
    await client.resume.update({ where: { id: fixture.resume.id }, data: { isMaster: false } });
    const replacement = await client.resume.create({
      data: {
        userId: fixture.user.id,
        isMaster: true,
        title: "Replacement synthetic source",
        rawText: "Bachelor of Arts in Business Administration",
        summary: "Replacement customer-facing operator.",
        skills: ["Discovery"],
        achievements: [],
        workHistory: [],
        projects: [],
        education: [{
          sourceText: "Bachelor of Arts in Business Administration",
          institution: "Synthetic University",
          credential: "Bachelor of Arts",
          fieldOfStudy: "Business Administration",
          startDate: null,
          endDate: null,
          details: []
        }],
        certifications: []
      }
    });
    const captured: MatchInput[] = [];
    const run = createJobMatchRunner({
      prismaClient: client,
      score: async (input) => {
        captured.push(input);
        return reassessmentResult(input);
      }
    });
    await run(fixture.user.id, fixture.job.id, { force: true });
    assert.equal(captured[0]?.reviewedEvidence, null);
    assert.equal(captured[0]?.evidenceSnapshotGeneration, 1);
    const rebaseAnalysis = await client.aIAnalysis.findFirstOrThrow({
      where: { jobPostingId: fixture.job.id, id: { not: fixture.analysis.id } },
      orderBy: { createdAt: "desc" }
    });
    assert.equal(rebaseAnalysis.evidenceSnapshotId, null);

    const second = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v1",
      requestId: `rebase-second-${randomUUID()}`,
      resumeId: replacement.id,
      resumeUpdatedAt: replacement.updatedAt.toISOString(),
      reviewedAnalysis: {
        id: rebaseAnalysis.id,
        inputHash: rebaseAnalysis.inputHash!,
        model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION
      },
      decisions: []
    });
    const job = await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } });
    assert.equal(job.currentEvidenceSnapshotId, second.snapshot.id);
    assert.notEqual(job.currentEvidenceSnapshotId, first.snapshot.id);
    assert.equal(job.evidenceSnapshotGeneration, 2);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("deleting current evidence never rewinds generation or revives an earlier null-bound analysis", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-delete-generation");

  try {
    const saved = await saveEvidenceSnapshot(
      fixture.user.id,
      fixture.job.id,
      sourceRequest(fixture, `delete-generation-${randomUUID()}`)
    );
    await client.evidenceSnapshot.delete({ where: { id: saved.snapshot.id } });
    const afterDeletion = await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } });
    assert.equal(afterDeletion.currentEvidenceSnapshotId, null);
    assert.equal(afterDeletion.evidenceSnapshotGeneration, 1);

    let scorerCalls = 0;
    const run = createJobMatchRunner({
      prismaClient: client,
      score: async (input) => {
        scorerCalls += 1;
        assert.equal(input.evidenceSnapshotGeneration, 1);
        return reassessmentResult(input);
      }
    });
    await run(fixture.user.id, fixture.job.id);
    assert.equal(scorerCalls, 1);
    const replacement = await client.aIAnalysis.findFirstOrThrow({
      where: { jobPostingId: fixture.job.id },
      orderBy: { createdAt: "desc" }
    });
    assert.notEqual(replacement.id, fixture.analysis.id);
    assert.equal(replacement.evidenceSnapshotId, null);
    assert.notEqual(replacement.inputHash, fixture.analysis.inputHash);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("concurrent identical saves converge to one immutable snapshot and one current pointer", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-concurrent-replay");
  const request = sourceRequest(fixture, `concurrent-${randomUUID()}`);

  try {
    const [left, right] = await Promise.all([
      saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request),
      saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request)
    ]);
    assert.equal(left.snapshot.id, right.snapshot.id);
    assert.deepEqual([left.replayed, right.replayed].sort(), [false, true]);
    assert.equal(await client.evidenceSnapshot.count({ where: { jobPostingId: fixture.job.id } }), 1);
    assert.equal(
      (await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } })).currentEvidenceSnapshotId,
      left.snapshot.id
    );
    assert.equal(
      (await client.jobPosting.findUniqueOrThrow({ where: { id: fixture.job.id } }))
        .evidenceSnapshotGeneration,
      1
    );
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("a save may answer a listed requirement the analysis never checked, and the rescore receives it", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "evidence-unchecked-requirement");
  const unchecked = "Write clear technical documentation for partner teams";
  const fact = "Synthetic owner wrote the partner integration guide.";
  const jobOnly = { reuseScope: "JOB_ONLY" as const, masterProfileOptIn: false as const };
  try {
    // Requirement 1 is a heading an older import stored; requirement 2 was never judged.
    const job = await client.jobPosting.update({
      where: { id: fixture.job.id },
      data: { requirements: [requirement, "What You'll Do", unchecked] }
    });
    const input = buildCurrentJobMatchInput({ job, resume: fixture.resume, profile: null, reviewedEvidence: null });
    const analysis = await client.aIAnalysis.create({
      data: {
        userId: fixture.user.id,
        jobPostingId: fixture.job.id,
        type: "JOB_MATCH",
        model: JOB_MATCH_MODEL,
        promptName: "jobMatchPrompt",
        promptVersion: JOB_MATCH_PROMPT_VERSION,
        inputHash: currentJobMatchInputHash(input),
        input: { fixture: true },
        output: analysisOutput()
      }
    });
    const request = (requestId: string, gapId: string): EvidenceSnapshotSaveInput => ({
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: analysis.id, inputHash: analysis.inputHash!, model: JOB_MATCH_MODEL, promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [
        { gapId: "gap:0", kind: "UNRESOLVED", ...jobOnly },
        { gapId, kind: "OWNER_ATTESTATION", attestedFact: fact, ownerAttested: true, ...jobOnly }
      ],
      acceptedFactActions: []
    });

    await assert.rejects(
      saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request(`unchecked-heading-${randomUUID()}`, "requirement:1")),
      (error: unknown) => errorCode(error) === "EVIDENCE_REVIEW_INVALID"
    );
    assert.equal(await client.evidenceSnapshot.count({ where: { jobPostingId: fixture.job.id } }), 0);

    const saved = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, request(`unchecked-${randomUUID()}`, "requirement:2"));
    const snapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: saved.snapshot.id } });
    const reviewed = reviewedEvidenceFromSnapshot(snapshot);
    assert.deepEqual(reviewed.facts, [{ gapId: "requirement:2", fact, provenance: "OWNER_ATTESTED", sourceRef: null }]);
    assert.deepEqual(reviewed.unresolvedGapIds, ["gap:0"]);

    const captured: MatchInput[] = [];
    const run = createJobMatchRunner({ prismaClient: client, score: async (matchInput) => {
      captured.push(matchInput);
      return reassessmentResult(matchInput);
    } });
    await run(fixture.user.id, fixture.job.id, { force: true });
    assert.equal(captured[0]?.reviewedEvidence?.snapshotId, saved.snapshot.id);
    assert.deepEqual(captured[0]?.reviewedEvidence?.facts.map((item) => item.fact), [fact]);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

// Production 2026-12-08: lines saved with an analysis-relative "gap:<n>" lost their requirement
// at the next re-score. On the job's only saved review, that number is read through the analysis
// the line answered, and a kept line is stored by the listed requirement from then on.
test("a line saved with an older gap number is stored by its requirement when kept on the job's only review", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "legacy-gap-origin");
  const fact = "Synthetic owner completed a business operations diploma.";
  try {
    const factId = "fact:legacy-gap-origin";
    const legacy = await client.evidenceSnapshot.create({ data: {
      userId: fixture.user.id,
      jobPostingId: fixture.job.id,
      resumeId: fixture.resume.id,
      reviewedAnalysisId: fixture.analysis.id,
      requestId: `legacy-gap-${randomUUID()}`,
      requestHash: "a".repeat(64),
      sourceResumeUpdatedAt: fixture.resume.updatedAt,
      snapshotHash: "b".repeat(64),
      sourceProjectionHash: "c".repeat(64),
      gapProjectionHash: "d".repeat(64),
      reviewPayload: {
        schema: "apply-pilot/evidence-snapshot-payload/v2",
        facts: [{
          factId,
          originGapId: "gap:0",
          fact,
          provenance: { kind: "OWNER_ATTESTED", ownerAttested: true },
          reuseScope: "JOB_ONLY",
          masterProfileOptIn: false
        }],
        unresolvedGapIds: []
      }
    } });
    await client.jobPosting.update({ where: { id: fixture.job.id }, data: {
      currentEvidenceSnapshotId: legacy.id,
      evidenceSnapshotGeneration: { increment: 1 }
    } });
    const captured: MatchInput[] = [];
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => {
      captured.push(input);
      return reassessmentResult(input);
    } });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    // The scorer can't place the older number on its own, so it gets the line unlinked.
    assert.deepEqual(captured[0]?.reviewedEvidence?.facts, [{ gapId: "gap:0", fact, provenance: "OWNER_ATTESTED", sourceRef: null }]);
    const reassessment = await client.aIAnalysis.findFirstOrThrow({ where: {
      userId: fixture.user.id, jobPostingId: fixture.job.id, evidenceSnapshotId: legacy.id,
      type: "JOB_MATCH" }, orderBy: { createdAt: "desc" } });
    const kept = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `legacy-gap-keep-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: reassessment.id, inputHash: reassessment.inputHash!, model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{ factId, action: "RETAIN" }]
    });
    const keptSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: kept.snapshot.id } });
    assert.deepEqual(acceptedEvidenceFactsFromSnapshot(keptSnapshot).map((item) => [item.factId, item.originGapId]), [[factId, "requirement:0"]]);
    await runner(fixture.user.id, fixture.job.id, { force: true });
    assert.deepEqual(captured.at(-1)?.reviewedEvidence?.facts[0]?.answersRequirement, { ref: "job.requirements[0]", text: requirement });
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

// Production 2026-12-08, after #141: a job whose only review mixed both kinds of line. Its
// "requirement:<k>" line now links, so the score scored before linking is no longer current, and
// a plain re-score would leave the "gap:<n>" line unlinked. The save accepts that score (same
// lines, only the links differ) and stores every kept line by its requirement.
test("a score from before linking can be saved against, and kept older lines are stored by requirement", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "mixed-legacy-origins");
  const gapFact = "Synthetic owner completed a business operations diploma.";
  const requirementFact = "Synthetic owner ran a business office for three years.";
  try {
    const ownerFact = (factId: string, originGapId: string, fact: string) => ({
      factId, originGapId, fact,
      provenance: { kind: "OWNER_ATTESTED", ownerAttested: true },
      reuseScope: "JOB_ONLY", masterProfileOptIn: false
    });
    const legacy = await client.evidenceSnapshot.create({ data: {
      userId: fixture.user.id,
      jobPostingId: fixture.job.id,
      resumeId: fixture.resume.id,
      reviewedAnalysisId: fixture.analysis.id,
      requestId: `mixed-legacy-${randomUUID()}`,
      requestHash: "a".repeat(64),
      sourceResumeUpdatedAt: fixture.resume.updatedAt,
      snapshotHash: "b".repeat(64),
      sourceProjectionHash: "c".repeat(64),
      gapProjectionHash: "d".repeat(64),
      reviewPayload: {
        schema: "apply-pilot/evidence-snapshot-payload/v2",
        facts: [ownerFact("fact:mixed-gap", "gap:0", gapFact), ownerFact("fact:mixed-requirement", "requirement:0", requirementFact)],
        unresolvedGapIds: []
      }
    } });
    const job = await client.jobPosting.update({
      where: { id: fixture.job.id },
      data: { currentEvidenceSnapshotId: legacy.id, evidenceSnapshotGeneration: { increment: 1 } },
      include: { currentEvidenceSnapshot: { select: CURRENT_EVIDENCE_SNAPSHOT_SELECT } }
    });
    const context = buildCurrentJobMatchContext({ job, resume: fixture.resume, profile: null });
    // The score the owner got before #141: the same lines, sent without links.
    const unlinkedHash = currentJobMatchInputHash({ ...context.matchInput, reviewedEvidence: context.reviewedEvidence });
    assert.notEqual(unlinkedHash, currentJobMatchInputHash(context.matchInput));
    const before = await client.aIAnalysis.create({ data: {
      userId: fixture.user.id,
      jobPostingId: fixture.job.id,
      evidenceSnapshotId: legacy.id,
      type: "JOB_MATCH",
      model: JOB_MATCH_MODEL,
      promptName: "jobMatchPrompt",
      promptVersion: JOB_MATCH_PROMPT_VERSION,
      inputHash: unlinkedHash,
      input: { fixture: true },
      output: analysisOutput()
    } });
    const kept = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      schema: "apply-pilot/evidence-snapshot-save/v2",
      requestId: `mixed-legacy-keep-${randomUUID()}`,
      resumeId: fixture.resume.id,
      resumeUpdatedAt: fixture.resume.updatedAt.toISOString(),
      reviewedAnalysis: { id: before.id, inputHash: unlinkedHash, model: JOB_MATCH_MODEL, promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: [],
      acceptedFactActions: [{ factId: "fact:mixed-gap", action: "RETAIN" }, { factId: "fact:mixed-requirement", action: "RETAIN" }]
    });
    const keptSnapshot = await client.evidenceSnapshot.findUniqueOrThrow({ where: { id: kept.snapshot.id } });
    assert.deepEqual(acceptedEvidenceFactsFromSnapshot(keptSnapshot).map((item) => [item.factId, item.originGapId]),
      [["fact:mixed-gap", "requirement:0"], ["fact:mixed-requirement", "requirement:0"]]);
    const captured: MatchInput[] = [];
    const runner = createJobMatchRunner({ prismaClient: client, score: async (input) => {
      captured.push(input);
      return reassessmentResult(input);
    } });
    await runner(fixture.user.id, fixture.job.id, { force: true });
    assert.deepEqual(captured[0]?.reviewedEvidence?.facts.map((item) => item.answersRequirement?.ref),
      ["job.requirements[0]", "job.requirements[0]"]);
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});

test("a score on other lines is still refused as out of date", async () => {
  const databaseUrl = await guardedDatabaseUrl();
  const client = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  const fixture = await createFixture(client, "unlinked-other-lines");
  try {
    const first = await saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      ...sourceRequest(fixture, `unlinked-other-first-${randomUUID()}`),
      decisions: [{ gapId: "gap:0", kind: "OWNER_ATTESTATION", attestedFact: "Synthetic owner ran a business office.",
        ownerAttested: true, reuseScope: "JOB_ONLY", masterProfileOptIn: false }]
    });
    const stale = await client.aIAnalysis.create({ data: {
      userId: fixture.user.id,
      jobPostingId: fixture.job.id,
      evidenceSnapshotId: first.snapshot.id,
      type: "JOB_MATCH",
      model: JOB_MATCH_MODEL,
      promptName: "jobMatchPrompt",
      promptVersion: JOB_MATCH_PROMPT_VERSION,
      inputHash: "e".repeat(64),
      input: { fixture: true },
      output: analysisOutput()
    } });
    await assert.rejects(saveEvidenceSnapshot(fixture.user.id, fixture.job.id, {
      ...sourceRequest(fixture, `unlinked-other-second-${randomUUID()}`),
      reviewedAnalysis: { id: stale.id, inputHash: "e".repeat(64), model: JOB_MATCH_MODEL, promptVersion: JOB_MATCH_PROMPT_VERSION },
      decisions: []
    }), (error: unknown) => errorCode(error) === "EVIDENCE_ANALYSIS_STALE");
  } finally {
    await client.user.delete({ where: { id: fixture.user.id } });
    await client.$disconnect();
  }
});
