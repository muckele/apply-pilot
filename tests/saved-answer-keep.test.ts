import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import type { Prisma } from "@prisma/client";

import { APPLICATION_DETAIL_FIELDS } from "@/lib/application-details";
import { JOB_MATCH_MODEL, JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import { buildCurrentJobMatchInput, currentJobMatchInputHash } from "@/lib/jobs/current-job-match";
import { reviewedEvidenceFromSnapshot, type EvidenceSnapshotSaveInput } from "@/lib/jobs/evidence-snapshot-contracts";
import { saveEvidenceSnapshot } from "@/lib/jobs/evidence-snapshots";
import { normalizeText } from "@/lib/normalize";
import { prisma } from "@/lib/prisma";
import { keepAnswers, type AnsweredLine } from "@/lib/saved-answers/keep";
import { SIGN_UP_VAULT_ENTRIES } from "@/lib/sign-up/vault";

// D041: what step 2 of the Apply page keeps in the user's saved answers. Synthetic data only; the
// real transaction is covered by tests/postgres/saved-answers.test.ts (guarded runner).

type Row = {
  id: string; userId: string; category: string; question: string; normalizedQuestion: string;
  answer: string; skills: string[]; sensitive: boolean; isActive: boolean; updatedAt: Date;
};

const row = (id: string, question: string, answer: string, over: Partial<Row> = {}): Row => ({
  id, userId: "user-1", category: "EXPERIENCE", question, normalizedQuestion: normalizeText(question), answer,
  skills: [], sensitive: false, isActive: true, updatedAt: new Date("2026-12-01T00:00:00.000Z"), ...over
});

// In-memory ApplicationAnswer and AuditLog delegates. Every write must carry the owner.
function vault(rows: Row[]) {
  const audits: Array<Record<string, unknown>> = [];
  const tx = {
    applicationAnswer: {
      findMany: async ({ where }: { where: { userId: string } }) => structuredClone(rows.filter((item) => item.userId === where.userId)),
      updateMany: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
        assert.equal(where.userId, "user-1");
        const found = rows.filter((item) => Object.entries(where).every(([key, value]) => item[key as keyof Row] === value));
        for (const item of found) Object.assign(item, data);
        return { count: found.length };
      },
      createMany: async ({ data, skipDuplicates }: { data: Omit<Row, "id">[]; skipDuplicates?: boolean }) => {
        assert.equal(skipDuplicates, true, "a race must not abort the save");
        const fresh = data.filter((item) => !rows.some((other) => other.userId === item.userId && other.normalizedQuestion === item.normalizedQuestion));
        for (const item of fresh) rows.push(row(`new-${rows.length + 1}`, item.question, item.answer, item));
        return { count: fresh.length };
      }
    },
    auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => { audits.push(data); return data; } }
  };
  return { tx: tx as unknown as Prisma.TransactionClient, rows, audits };
}

const typed = (line: string, requirement: string, missingKeywords: string[] = [], replaces: string | null = null): AnsweredLine =>
  ({ line, replaces, asked: { requirement, missingKeywords } });

async function keep(rows: Row[], ...lines: AnsweredLine[]) {
  const store = vault(rows);
  await keepAnswers(store.tx, "user-1", lines);
  return store;
}

const brief = (rows: Row[]) => rows.map(({ question, answer, skills }) => ({ question, answer, skills }));

test("a new line is kept under its requirement, tagged with the skill it shows", async () => {
  const { rows, audits } = await keep([], typed("Ran Salesforce reports for a 12-person team.", "Experience with  Salesforce or HubSpot", ["Salesforce", "HubSpot"]));
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0], id: null, updatedAt: null }, {
    id: null, updatedAt: null, userId: "user-1", category: "EXPERIENCE",
    question: "Experience with Salesforce or HubSpot", normalizedQuestion: "experience with salesforce or hubspot",
    answer: "Ran Salesforce reports for a 12-person team.", skills: ["Salesforce"], sensitive: false, isActive: true
  });
  assert.deepEqual(audits, [{
    userId: "user-1", action: "application-answer.keep", resource: "ApplicationAnswer", metadata: { created: 1, updated: 0 }
  }]);
});

test("a line that says no, or is about eligibility or something personal, is never kept", async () => {
  const refused: AnsweredLine[] = [
    typed("I haven't used HubSpot.", "HubSpot"),
    typed("I have never used HubSpot.", "HubSpot"),
    typed("Ran Salesforce reports weekly. No HubSpot experience.", "Salesforce or HubSpot"),
    typed("I am authorized to work in the US.", "Service delivery"),
    typed("Ran Salesforce reports weekly. I live in Denver.", "Salesforce"),
    typed("Happy to be on the road every week.", "Must be willing to travel 25%"),
    typed("Any weekend works.", "Weekend shifts"),
    typed("Ran Salesforce reports weekly. My salary was 90k.", "Salesforce"),
    typed("I negotiated a salary of 90k.", "Negotiation"),
    typed("I served in the military for four years.", "Leadership"),
    typed("I received disability benefits.", "Claims handling"),
    typed("I requested an accommodation at my last job.", "Communication"),
    typed("I passed a drug test.", "Safety"),
    typed("I hold a secret clearance.", "Government projects"),
    typed("I built Salesforce flows as a disabled veteran.", "Salesforce"),
    typed("Ran a support desk while pregnant.", "Support"),
    typed("Managed a store despite a disability.", "Retail"),
    typed("Ran a support desk for four years.", "Active security clearance or citizenship")
  ];
  for (const line of refused) {
    const { rows, audits } = await keep([], line);
    assert.deepEqual([rows.length, audits.length], [0, 0], line.line);
  }
});

test("work with pay, visas, health or people of an age is experience, and is kept", async () => {
  const work: Array<[line: string, requirement: string]> = [
    ["Ran payroll for hourly wages.", "Payroll experience"],
    ["Processed visa applications for 30 clients.", "Experience processing visa applications"],
    ["Ran new-hire orientation for 40 people.", "Onboarding"],
    ["Managed consent forms for a clinic.", "Clinic administration"],
    ["Supported military families at a clinic.", "Family support"],
    ["Led age-group swim classes.", "Coaching"]
  ];
  for (const [line, requirement] of work) assert.deepEqual((await keep([], typed(line, requirement))).rows.map(({ answer }) => answer), [line]);
});

test("a requirement that only sounds personal keeps an answer that tells of work", async () => {
  const requirements = [
    "Salesforce administration within a B2B company", "Hybrid cloud architecture", "Local SEO", "Commission-based sales",
    "Own the sales pipeline for the US market", "Kubernetes in production, 99.9% uptime", "Drug safety reporting", "Able to lift 50 pounds"
  ];
  for (const requirement of requirements) assert.equal((await keep([], typed("Ran weekly audits for 12 shops for two years.", requirement))).rows.length, 1, requirement);
});

test("changing an answer to a no pauses it, so the old claim never comes back", async () => {
  const saved = () => [row("a", "HubSpot", "Ran HubSpot campaigns for a year.", { skills: ["HubSpot"] }), row("b", "SQL", "Wrote SQL reports.")];
  const changed = await keep(saved(), typed("I haven't used HubSpot.", "HubSpot", ["HubSpot"], "Ran HubSpot campaigns for a year."));
  assert.deepEqual(changed.rows.map(({ answer, isActive }) => [answer, isActive]), [["Ran HubSpot campaigns for a year.", false], ["Wrote SQL reports.", true]]);
  assert.deepEqual(changed.audits.map((entry) => entry.metadata), [{ created: 0, updated: 0, paused: 1 }]);
  // The same on a later job that asks for the same thing.
  const later = await keep(saved(), typed("No HubSpot experience.", "HubSpot", ["HubSpot"]));
  assert.deepEqual(later.rows.map(({ isActive }) => isActive), [false, true]);
  // A personal line isn't a no, and a no to something else says nothing about this answer.
  for (const line of [typed("I live in Denver.", "HubSpot"), typed("I haven't used Marketo.", "Marketo")]) {
    const other = await keep(saved(), line);
    assert.deepEqual([other.rows.map(({ isActive }) => isActive), other.audits.length], [[true, true], 0], line.line);
  }
});

test("a no never touches the sign-up's own answers or a masked one", async () => {
  const own = SIGN_UP_VAULT_ENTRIES.yearsExperience;
  for (const kept of [row("a", own.question, "Six years."), row("a", "HubSpot", "Ran HubSpot.", { sensitive: true })]) {
    const { rows, audits } = await keep([kept], typed("I have never done this.", kept.question));
    assert.deepEqual([rows[0]!.isActive, audits.length], [true, 0]);
  }
});

test("the same answer again only adds a skill it names, and nothing is written when nothing changes", async () => {
  const saved = [row("a", "Salesforce", "Ran Salesforce and Zendesk for support.", { skills: ["Salesforce"] })];
  const more = await keep(saved, typed("ran  Salesforce and Zendesk for support.", "Zendesk administration", ["Zendesk"]));
  assert.deepEqual(brief(more.rows), [{ question: "Salesforce", answer: "Ran Salesforce and Zendesk for support.", skills: ["Salesforce", "Zendesk"] }]);
  assert.deepEqual(more.audits.map((entry) => entry.metadata), [{ created: 0, updated: 1 }]);
  // Used for a requirement whose only skill the answer doesn't name: no tag, or a line about
  // Salesforce would come back as Kubernetes experience.
  const same = await keep(more.rows, typed("Ran Salesforce and Zendesk for support.", "Kubernetes", ["Kubernetes"]));
  assert.deepEqual(same.rows[0]!.skills, ["Salesforce", "Zendesk"]);
  assert.equal(same.rows.length, 1);
  assert.equal(same.audits.length, 0);
});

test("a shortened form of a longer saved answer leaves the longer one alone", async () => {
  const long = "Ran Salesforce reports weekly. Trained 12 reps on it. Wrote the playbook.";
  const { rows } = await keep([row("a", "Salesforce", long)], typed("Ran Salesforce reports weekly.", "Salesforce", ["Salesforce"]));
  assert.deepEqual(brief(rows), [{ question: "Salesforce", answer: long, skills: ["Salesforce"] }]);
});

test("part of a word, or words inside a saved \"no\", is not the same answer", async () => {
  const rows = [
    row("a", "Databases", "Reran SQL reports weekly."),
    row("b", "Calls", "I haven't managed Salesforce accounts.")
  ];
  await keep(rows, typed("ran SQL reports weekly.", "SQL queries", ["SQL"]), typed("managed Salesforce accounts", "CRM accounts", ["Salesforce"]));
  assert.deepEqual(rows.slice(0, 2).map((item) => item.skills), [[], []]);
  assert.deepEqual(rows.slice(2).map((item) => item.answer), ["ran SQL reports weekly.", "managed Salesforce accounts"]);
});

test("a changed line updates the saved answer it came from", async () => {
  const saved = [row("a", "Salesforce or HubSpot", "Ran Salesforce and HubSpot.", { skills: ["Salesforce", "HubSpot", "CRM"] })];
  const { rows } = await keep(saved, typed("Ran Salesforce for two years.", "Salesforce or HubSpot", ["Salesforce", "HubSpot"], "Ran Salesforce and HubSpot."));
  // "CRM" was the user's own tag; HubSpot went with the words that showed it.
  assert.deepEqual(brief(rows), [{ question: "Salesforce or HubSpot", answer: "Ran Salesforce for two years.", skills: ["Salesforce", "CRM"] }]);
});

test("taking a sentence out of a line takes it out of the saved answer too", async () => {
  const saved = [row("a", "Salesforce", "Ran Salesforce reports. Trained 12 reps.", { skills: ["Salesforce"] })];
  const { rows } = await keep(saved, typed("Ran Salesforce reports.", "Salesforce", [], "Ran Salesforce reports. Trained 12 reps."));
  assert.deepEqual(brief(rows), [{ question: "Salesforce", answer: "Ran Salesforce reports.", skills: ["Salesforce"] }]);
});

test("a changed line whose requirement isn't known updates its saved answer and creates nothing", async () => {
  const line = { line: "Ran two regional audits.", replaces: "Ran one audit.", asked: null };
  assert.deepEqual(brief((await keep([row("a", "Audits", "Ran one audit.")], line)).rows), [{ question: "Audits", answer: "Ran two regional audits.", skills: [] }]);
  assert.equal((await keep([], line)).rows.length, 0);
});

test("a different answer to the same requirement updates it", async () => {
  const saved = [row("a", "Salesforce or HubSpot", "Ran Salesforce.", { skills: ["Salesforce"] })];
  const { rows } = await keep(saved, typed("Ran HubSpot campaigns.", "salesforce or  HubSpot", ["Salesforce", "HubSpot"]));
  assert.deepEqual(brief(rows), [{ question: "Salesforce or HubSpot", answer: "Ran HubSpot campaigns.", skills: ["HubSpot"] }]);
});

test("a saved answer too long for step 2 is never replaced by a line from it", async () => {
  const long = `${"Ran Salesforce reports for the whole sales team every week. ".repeat(4)}`.trim();
  assert.ok(long.length > 200);
  const { rows, audits } = await keep([row("a", "Salesforce", long)], typed("Ran weekly CRM reports.", "Salesforce", ["Salesforce"]));
  assert.deepEqual(brief(rows), [{ question: "Salesforce", answer: long, skills: [] }]);
  assert.equal(audits.length, 0);
});

test("paused, masked and other rows are never changed or copied", async () => {
  const text = "Ran Salesforce reports.";
  for (const over of [{ isActive: false }, { sensitive: true }] as Partial<Row>[]) {
    const saved = [row("a", "Salesforce", text, over)];
    const before = structuredClone(saved);
    await keep(saved, typed(text, "Salesforce reporting", ["Salesforce"]), ...(over.sensitive ? [typed("Trained 12 reps on Salesforce.", "Salesforce", ["Salesforce"])] : []));
    assert.deepEqual(saved, before);
  }
  const general = [row("a", "Salesforce", "My CRM.", { category: "GENERAL" })];
  await keep(general, typed(text, "Salesforce", ["Salesforce"]));
  assert.deepEqual(brief(general), [{ question: "Salesforce", answer: "My CRM.", skills: [] }]);
});

test("a new answer to a requirement whose saved answer is paused takes its place and is used again", async () => {
  const { rows, audits } = await keep([row("a", "Salesforce", "Ran Salesforce for 40 reps.", { isActive: false, skills: ["Salesforce"] })],
    typed("Trained 12 reps on Salesforce.", "Salesforce", ["Salesforce"]));
  assert.deepEqual(rows.map(({ answer, isActive }) => [answer, isActive]), [["Trained 12 reps on Salesforce.", true]]);
  assert.deepEqual(audits.map((entry) => entry.metadata), [{ created: 0, updated: 1 }]);
});

test("the sign-up's own answers are never changed, and their questions are never taken", async () => {
  const proud = SIGN_UP_VAULT_ENTRIES.proud.question;
  const saved = [row("proud", proud, "Built a support desk from nothing.")];
  await keep(saved, typed("Built a support desk from nothing.", "Service desk setup"));
  assert.deepEqual(brief(saved), [
    { question: proud, answer: "Built a support desk from nothing.", skills: [] },
    { question: "Service desk setup", answer: "Built a support desk from nothing.", skills: [] }
  ]);
  for (const question of [proud, SIGN_UP_VAULT_ENTRIES.yearsExperience.question, APPLICATION_DETAIL_FIELDS[0]!.question]) {
    const { rows } = await keep([], typed("Built a support desk from nothing.", question));
    assert.equal(rows.length, 0, question);
  }
});

test("requirements that only look alike once symbols go don't overwrite each other", async () => {
  const { rows } = await keep([],
    typed("Wrote C# services for billing.", "C# experience"),
    typed("Wrote C++ drivers for printers.", "C++ experience"));
  assert.deepEqual(brief(rows).map((item) => item.answer), ["Wrote C# services for billing."]);
});

test("a requirement with no letters or digits the vault can key is skipped", async () => {
  assert.equal((await keep([], typed("Ran the support desk.", "カスタマーサポート"))).rows.length, 0);
});

test("skills never exceed twelve", async () => {
  const skills = Array.from({ length: 12 }, (_, index) => `skill ${index}`);
  const { rows, audits } = await keep([row("a", "CRM", "Ran Salesforce.", { skills })], typed("Ran Salesforce.", "Salesforce", ["Salesforce"]));
  assert.deepEqual(rows[0]!.skills, skills);
  assert.equal(audits.length, 0);
});

// ---- Through the real save --------------------------------------------------------------------

const JOB_ONLY = { reuseScope: "JOB_ONLY" as const, masterProfileOptIn: false as const };
const OWNER = { kind: "OWNER_ATTESTED" as const, ownerAttested: true as const };
const resumeUpdatedAt = new Date("2026-11-01T10:00:00.000Z");
const resume = {
  id: "resume-1", userId: "user-1", isMaster: true, updatedAt: resumeUpdatedAt,
  rawText: "Ran quarterly vendor reviews.", summary: null, skills: [], achievements: [], workHistory: [], projects: [], education: [], certifications: []
};
const requirements = ["Salesforce administration", "Zendesk macros", "Vendor reviews", "Kubernetes operations"];
const priorFacts = [
  { factId: "fact:kept", originGapId: "requirement:3", fact: "Ran Kubernetes clusters.", provenance: OWNER, ...JOB_ONLY },
  { factId: "fact:changed", originGapId: "requirement:1", fact: "Built Zendesk macros.", provenance: OWNER, ...JOB_ONLY }
];
const snapshot = {
  id: "snapshot-0", resumeId: resume.id, sourceResumeUpdatedAt: resumeUpdatedAt, snapshotHash: "a".repeat(64),
  reviewPayload: { schema: "apply-pilot/evidence-snapshot-payload/v2", facts: priorFacts, unresolvedGapIds: [] }
};
const job = {
  id: "job-1", userId: "user-1", title: "Synthetic operator", company: "Synthetic Example", location: "Remote", remoteStatus: null,
  salaryMin: null, salaryMax: null, description: "Synthetic role.", requirements, preferredQualifications: [], detectedTechStack: [],
  currentEvidenceSnapshotId: snapshot.id, evidenceSnapshotGeneration: 2, currentEvidenceSnapshot: snapshot
};
const analysis = {
  id: "analysis-1", model: JOB_MATCH_MODEL, promptVersion: JOB_MATCH_PROMPT_VERSION, evidenceSnapshotId: snapshot.id,
  inputHash: currentJobMatchInputHash(buildCurrentJobMatchInput({
    job, resume, profile: null, reviewedEvidence: reviewedEvidenceFromSnapshot(snapshot), evidenceSnapshotGeneration: 2
  })),
  output: {
    contractVersion: "3", promptVersion: JOB_MATCH_PROMPT_VERSION,
    requirementGaps: [0, 1, 2].map((index) => ({
      requirement: requirements[index], jobRequirement: { ref: `job.requirements[${index}]`, excerpt: requirements[index] },
      missingKeywords: [["Salesforce"], ["Zendesk", "macros"], []][index]
    }))
  }
};

function installSave(t: TestContext, rows: Row[], replayed = false) {
  const store = vault(rows);
  const input: EvidenceSnapshotSaveInput = {
    schema: "apply-pilot/evidence-snapshot-save/v2", requestId: "keep-answers-1", resumeId: resume.id, resumeUpdatedAt: resumeUpdatedAt.toISOString(),
    reviewedAnalysis: { id: analysis.id, inputHash: analysis.inputHash, model: JOB_MATCH_MODEL, promptVersion: JOB_MATCH_PROMPT_VERSION },
    decisions: [
      { gapId: "gap:0", kind: "OWNER_ATTESTATION", attestedFact: "Ran Salesforce for 40 users.", ownerAttested: true, ...JOB_ONLY },
      { gapId: "gap:2", kind: "SOURCE_CORRECTION", sourceFactId: "fact:resume.rawText", sourceExcerpt: resume.rawText, correctedFact: resume.rawText, ...JOB_ONLY }
    ],
    acceptedFactActions: [
      { factId: "fact:kept", action: "RETAIN" },
      { factId: "fact:changed", action: "REPLACE_OWNER_ATTESTATION", attestedFact: "Built 30 Zendesk macros.", ownerAttested: true, ...JOB_ONLY }
    ]
  };
  let requestHash = "";
  const tx = {
    ...store.tx,
    $queryRaw: async () => [{ id: job.id }],
    jobPosting: { findUniqueOrThrow: async () => job, update: async () => ({}) },
    evidenceSnapshot: {
      findUnique: async () => replayed && requestHash ? { id: "snapshot-1", jobPostingId: job.id, requestHash, snapshotHash: "b".repeat(64), createdAt: new Date() } : null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        requestHash = String(data.requestHash);
        return { id: "snapshot-1", snapshotHash: data.snapshotHash, createdAt: new Date() };
      }
    },
    resume: { findFirst: async () => resume },
    userProfile: { findUnique: async () => null },
    aIAnalysis: { findFirst: async () => analysis },
    application: { findUnique: async () => null }
  };
  const client = prisma as unknown as { $transaction: unknown };
  const original = client.$transaction;
  client.$transaction = async (callback: (transaction: typeof tx) => unknown) => callback(tx);
  t.after(() => { client.$transaction = original; });
  return { ...store, input };
}

test("saving step 2 keeps the new and changed lines only", async (t) => {
  const { rows, audits, input } = installSave(t, []);
  await saveEvidenceSnapshot("user-1", job.id, input);
  // Not the kept line (its saved answer may have been deleted in Settings), nor the résumé line.
  assert.deepEqual(brief(rows), [
    { question: "Salesforce administration", answer: "Ran Salesforce for 40 users.", skills: ["Salesforce"] },
    { question: "Zendesk macros", answer: "Built 30 Zendesk macros.", skills: ["Zendesk", "macros"] }
  ]);
  assert.deepEqual(audits.map((entry) => entry.metadata), [{ created: 2, updated: 0 }]);
  assert.equal(JSON.stringify(audits).includes("Salesforce"), false, "the audit log never holds the text");
});

test("repeating the same save keeps nothing twice", async (t) => {
  const { rows, audits, input } = installSave(t, [], true);
  await saveEvidenceSnapshot("user-1", job.id, input);
  rows.splice(0);
  const again = await saveEvidenceSnapshot("user-1", job.id, input);
  assert.equal(again.replayed, true);
  assert.deepEqual([rows.length, audits.length], [0, 1]);
});
