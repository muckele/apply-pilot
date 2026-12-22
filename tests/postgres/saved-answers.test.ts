import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { PrismaClient } from "@prisma/client";

import { JOB_MATCH_MODEL, JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import { buildCurrentJobMatchContext, currentJobMatchInputHash } from "@/lib/jobs/current-job-match";
import {
  acceptedEvidenceFactsFromSnapshot,
  CURRENT_EVIDENCE_SNAPSHOT_SELECT,
  type AcceptedFactActionInput,
  type EvidenceSnapshotSaveInput
} from "@/lib/jobs/evidence-snapshot-contracts";
import { saveEvidenceSnapshot } from "@/lib/jobs/evidence-snapshots";
import { loadJobDetail } from "@/lib/jobs/job-detail";
import {
  assertPostgresTestMajorVersion,
  validatePostgresTestEnvironment,
  verifyLivePostgresTestDatabase
} from "@/tests/postgres/postgres-test-harness";

// D041 against real PostgreSQL: what step 2 keeps in the saved answers, in the same transaction as
// the job's review. Synthetic data only.

const JOB_ONLY = { reuseScope: "JOB_ONLY" as const, masterProfileOptIn: false as const };
const LINE = "Ran Salesforce reports for a 12-person team.";

async function withClient(run: (client: PrismaClient) => Promise<void>) {
  const config = validatePostgresTestEnvironment(process.env);
  assertPostgresTestMajorVersion(await verifyLivePostgresTestDatabase(config));
  const client = new PrismaClient({ datasources: { db: { url: config.url } } });
  try {
    await run(client);
  } finally {
    await client.$disconnect();
  }
}

async function createUser(client: PrismaClient, label: string) {
  const user = await client.user.create({ data: { email: `${label}-${randomUUID()}@example.test` }, select: { id: true } });
  const resume = await client.resume.create({
    data: {
      userId: user.id, isMaster: true, title: "Synthetic source", rawText: "Ran a support desk.", summary: "Support lead.", skills: ["Support"],
      achievements: [], workHistory: [], projects: [], education: [], certifications: []
    }
  });
  return { userId: user.id, resume };
}
type Owner = Awaited<ReturnType<typeof createUser>>;

async function createJob(client: PrismaClient, owner: Owner, requirement: string, missingKeywords: string[]) {
  const suffix = randomUUID();
  const job = await client.jobPosting.create({
    data: {
      userId: owner.userId, title: "Synthetic operator", normalizedTitle: `synthetic-${suffix}`, company: "Synthetic Example",
      normalizedCompany: `synthetic-${suffix}`, normalizedLocation: `remote-${suffix}`, sourceUrl: `https://example.test/jobs/${suffix}`,
      normalizedApplyUrl: `https://example.test/apply/${suffix}`, description: "Synthetic role.", requirements: [requirement],
      preferredQualifications: [], benefits: [], detectedTechStack: [], sourceType: "MANUAL", missingKeywords: [], supportedKeywords: [], concerns: []
    }
  });
  await score(client, owner, job.id, requirement, missingKeywords);
  return { id: job.id, requirement, missingKeywords };
}
type Job = Awaited<ReturnType<typeof createJob>>;

// A score of the job as it stands, bound to its current review when it has one.
async function score(client: PrismaClient, owner: Owner, jobId: string, requirement: string, missingKeywords: string[]) {
  const job = await client.jobPosting.findUniqueOrThrow({
    where: { id: jobId }, include: { currentEvidenceSnapshot: { select: CURRENT_EVIDENCE_SNAPSHOT_SELECT } }
  });
  const context = buildCurrentJobMatchContext({ job, resume: owner.resume, profile: null });
  await client.aIAnalysis.create({
    data: {
      userId: owner.userId, jobPostingId: jobId, type: "JOB_MATCH", model: JOB_MATCH_MODEL, promptName: "jobMatchPrompt",
      promptVersion: JOB_MATCH_PROMPT_VERSION, evidenceSnapshotId: context.effectiveEvidenceSnapshotId,
      inputHash: currentJobMatchInputHash(context.matchInput), input: { fixture: true },
      output: {
        contractVersion: "3", promptVersion: JOB_MATCH_PROMPT_VERSION, factualMatches: [],
        requirementGaps: [{ requirement, jobRequirement: { ref: "job.requirements[0]", excerpt: requirement }, missingKeywords }]
      }
    }
  });
}

async function request(client: PrismaClient, owner: Owner, job: Job, line: string | null, acceptedFactActions: AcceptedFactActionInput[] = []): Promise<EvidenceSnapshotSaveInput> {
  const analysis = await client.aIAnalysis.findFirstOrThrow({ where: { jobPostingId: job.id }, orderBy: { createdAt: "desc" } });
  return {
    schema: "apply-pilot/evidence-snapshot-save/v2", requestId: `saved-answers-${randomUUID()}`,
    resumeId: owner.resume.id, resumeUpdatedAt: owner.resume.updatedAt.toISOString(),
    reviewedAnalysis: { id: analysis.id, inputHash: analysis.inputHash!, model: JOB_MATCH_MODEL, promptVersion: JOB_MATCH_PROMPT_VERSION },
    decisions: line === null ? [] : [{ gapId: "gap:0", kind: "OWNER_ATTESTATION", attestedFact: line, ownerAttested: true, ...JOB_ONLY }],
    acceptedFactActions
  };
}

const answersOf = (client: PrismaClient, owner: Owner) => client.applicationAnswer.findMany({
  where: { userId: owner.userId }, orderBy: { createdAt: "asc" }, select: { category: true, question: true, answer: true, skills: true }
});
const auditsOf = (client: PrismaClient, owner: Owner) => client.auditLog.findMany({
  where: { userId: owner.userId, action: "application-answer.keep" }, orderBy: { createdAt: "asc" }, select: { metadata: true }
});
const kept = (question: string, answer: string, skills: string[]) => ({ category: "EXPERIENCE", question, answer, skills });

test("a line explained on one job is kept once, comes back on the next, and follows its changes", async () => {
  await withClient(async (client) => {
    const owner = await createUser(client, "saved-answers");
    const other = await createUser(client, "saved-answers-other");
    try {
      const first = await createJob(client, owner, "Salesforce reporting", ["Salesforce"]);
      const save = await request(client, owner, first, LINE);
      await saveEvidenceSnapshot(owner.userId, first.id, save);
      assert.deepEqual(await answersOf(client, owner), [kept("Salesforce reporting", LINE, ["Salesforce"])]);

      // The same request again is a replay: a saved answer deleted since doesn't come back.
      const deleted = await client.applicationAnswer.findFirstOrThrow({ where: { userId: owner.userId } });
      await client.applicationAnswer.delete({ where: { id: deleted.id } });
      assert.equal((await saveEvidenceSnapshot(owner.userId, first.id, save)).replayed, true);
      assert.deepEqual(await answersOf(client, owner), []);
      await client.applicationAnswer.create({ data: deleted });

      // The next job that asks for the skill gets it; another user's job doesn't.
      const second = await createJob(client, owner, "Two years in a CRM", ["Salesforce", "reports"]);
      const theirs = await createJob(client, other, "Salesforce reporting", ["Salesforce"]);
      assert.deepEqual((await loadJobDetail(owner.userId, second.id))?.savedAnswers, [{ key: "Two years in a CRM", text: LINE, fit: "whole", same: false, sure: true }]);
      assert.deepEqual((await loadJobDetail(other.userId, theirs.id))?.savedAnswers, []);

      // Used unchanged there: one answer, one more skill.
      await saveEvidenceSnapshot(owner.userId, second.id, await request(client, owner, second, LINE));
      assert.deepEqual(await answersOf(client, owner), [kept("Salesforce reporting", LINE, ["Salesforce", "reports"])]);

      // Another user saving the same words gets their own row.
      await saveEvidenceSnapshot(other.userId, theirs.id, await request(client, other, theirs, LINE));
      assert.deepEqual(await answersOf(client, other), [kept("Salesforce reporting", LINE, ["Salesforce"])]);

      // Changed on the first job: the saved answer it came from changes, and only the owner's.
      await score(client, owner, first.id, first.requirement, first.missingKeywords);
      const job = await client.jobPosting.findUniqueOrThrow({
        where: { id: first.id }, include: { currentEvidenceSnapshot: { select: CURRENT_EVIDENCE_SNAPSHOT_SELECT } }
      });
      const [fact] = acceptedEvidenceFactsFromSnapshot(job.currentEvidenceSnapshot!);
      const changed = "Ran Salesforce for 15 people.";
      await saveEvidenceSnapshot(owner.userId, first.id, await request(client, owner, first, null, [
        { factId: fact!.factId, action: "REPLACE_OWNER_ATTESTATION", attestedFact: changed, ownerAttested: true, ...JOB_ONLY }
      ]));
      assert.deepEqual(await answersOf(client, owner), [kept("Salesforce reporting", changed, ["Salesforce"])]);
      assert.deepEqual(await answersOf(client, other), [kept("Salesforce reporting", LINE, ["Salesforce"])]);

      assert.deepEqual((await auditsOf(client, owner)).map((entry) => entry.metadata), [
        { created: 1, updated: 0 }, { created: 0, updated: 1 }, { created: 0, updated: 1 }
      ]);
    } finally {
      await client.user.deleteMany({ where: { id: { in: [owner.userId, other.userId] } } });
    }
  });
});

test("the job's review and the saved answer are kept together or not at all", async () => {
  await withClient(async (client) => {
    const owner = await createUser(client, "saved-answers-rollback");
    const job = await createJob(client, owner, "Salesforce reporting", ["Salesforce"]);
    const name = `saved_answers_fail_${randomUUID().replace(/-/gu, "")}`;
    // The audit entry is the last write of the save; for this one user it fails.
    await client.$executeRawUnsafe(`CREATE FUNCTION "${name}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$`);
    await client.$executeRawUnsafe(`CREATE TRIGGER "${name}" BEFORE INSERT ON "AuditLog" FOR EACH ROW WHEN (NEW."userId" = '${owner.userId}') EXECUTE FUNCTION "${name}"()`);
    try {
      await assert.rejects(saveEvidenceSnapshot(owner.userId, job.id, await request(client, owner, job, LINE)));
      assert.deepEqual(await answersOf(client, owner), []);
      assert.equal(await client.evidenceSnapshot.count({ where: { jobPostingId: job.id } }), 0);
      assert.equal((await client.jobPosting.findUniqueOrThrow({ where: { id: job.id } })).currentEvidenceSnapshotId, null);
    } finally {
      await client.$executeRawUnsafe(`DROP TRIGGER "${name}" ON "AuditLog"`);
      await client.$executeRawUnsafe(`DROP FUNCTION "${name}"()`);
      await client.user.delete({ where: { id: owner.userId } });
    }
  });
});

test("two identical saves at once keep one answer", async () => {
  await withClient(async (client) => {
    const owner = await createUser(client, "saved-answers-concurrent");
    try {
      const job = await createJob(client, owner, "Salesforce reporting", ["Salesforce"]);
      const save = await request(client, owner, job, LINE);
      const results = await Promise.all([saveEvidenceSnapshot(owner.userId, job.id, save), saveEvidenceSnapshot(owner.userId, job.id, save)]);
      assert.deepEqual(results.map((result) => result.replayed).sort(), [false, true]);
      assert.deepEqual(await answersOf(client, owner), [kept("Salesforce reporting", LINE, ["Salesforce"])]);
      assert.equal((await auditsOf(client, owner)).length, 1);
    } finally {
      await client.user.delete({ where: { id: owner.userId } });
    }
  });
});
