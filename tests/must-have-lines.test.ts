import assert from "node:assert/strict";
import test from "node:test";

import { assembleCoverLetterProviderOutput, assembleTailoredResumeProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { validateCoverLetterClaims, type ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { finalizeCoverLetter, finalizeTailoredResume } from "@/lib/ai/application-document-quality";
import { buildCoverLetterSystemPrompt } from "@/lib/ai/documents";
import { buildTailoredResumeSystemPrompt } from "@/lib/ai/resume";
import { tailoredResumeLeftOut, tailoredResumeRestorations } from "@/lib/ai/tailored-resume-keep-rule";
import { readApplicationDocumentEvidence } from "@/lib/jobs/application-document-evidence";

// Live case 2026-12-16: the score credited 13 must-haves only to the owner's saved lines, and the
// résumé written right after used none of them. The document step kept the match's résumé
// citations and dropped its saved-line citations, so nothing said which lines had to be shown.
// Fully synthetic applicant, job and employers.

const REQUIREMENTS = [
  "Experience presenting product demonstrations to customers",
  "Experience building sales enablement material",
  "Ability to travel up to 25% of the time",
  "Strong live presentation skills",
  "Hands-on experience with AI automation",
  "Experience with customer relationship software",
  "Experience mentoring new hires"
];
const DEMOS = "At Northwind Software I ran 4-5 demos a day for clinic owners and closed ~25 deals a month.";
const PLAYBOOK = "Built the Fabrikam Analytics call playbook adopted by 80 agents.";
const TRAVEL = "Yes, I can travel up to 25% of the time.";
const DEMOS_AGAIN = "Delivered 4-5 demos a day for clinic owners at Northwind Software and closed ~25 deals a month.";
const AUTOMATION = "I build agentic automation workflows for local bakeries.";
const CRM = "Logged each account in Salesforce at Northwind Software.";
const UNCREDITED = "I coach a youth chess club.";
const LINES = [DEMOS, PLAYBOOK, TRAVEL, DEMOS_AGAIN, AUTOMATION, CRM, UNCREDITED];

const JOBS = [
  { company: "Northwind Software", title: "Account Executive", header: "Northwind Software | Account Executive | 2021–Present",
    bullets: ["Owned renewals for mid-market accounts.", "Updated Salesforce records after each call."] },
  { company: "Fabrikam Analytics", title: "Sales Representative", header: "Fabrikam Analytics | Sales Representative | 2018–2021",
    bullets: ["Booked 220 qualified meetings for senior sellers.", "Researched target companies across three verticals."] }
];
const SUMMARY = "Account executive with seven years of software sales experience.";
const EDUCATION = "State College | Bachelor of Science in Marketing | 2014–2018";
const rawText = [
  "Jordan Sample", "jordan.sample@example.test | Denver, CO", "",
  "SUMMARY", SUMMARY, "",
  "SKILLS", "Salesforce", "Pipeline forecasting", "",
  "EXPERIENCE", ...JOBS.flatMap((job) => [job.header, ...job.bullets.map((bullet) => `• ${bullet}`)]), "",
  "EDUCATION", EDUCATION
].join("\n");

const reviewedAt = new Date("2026-12-01T12:00:00.000Z");
const requirementRef = (index: number) => ({ ref: `job.requirements[${index}]`, excerpt: REQUIREMENTS[index]! });
const savedLine = (index: number) => ({ ref: `reviewedEvidence.facts[${index}]`, excerpt: LINES[index]!, provenance: "OWNER_ATTESTED" });
const credit = (requirement: number, applicantEvidence: unknown[]) =>
  ({ claim: "Submitted applicant evidence matches job evidence.", supportedKeywords: ["experience"], applicantEvidence, jobEvidence: [requirementRef(requirement)] });
const MATCH = {
  contractVersion: "3",
  factualMatches: [
    ...[0, 1, 2, 3, 4].map((index) => credit(index, [savedLine(index)])),
    // The résumé shows this one itself, so its saved line stays optional.
    credit(5, [savedLine(5), { ref: "resume.workHistory[0]", excerpt: JOBS[0]!.bullets[1]!, provenance: "SUBMITTED_RESUME" }])
  ],
  requirementGaps: [{ requirement: REQUIREMENTS[6], jobRequirement: requirementRef(6), missingKeywords: [] }]
};

function client(match: unknown = MATCH) {
  return {
    jobPosting: {
      findFirstOrThrow: async () => ({
        id: "job-1", userId: "user-1", title: "Associate Solutions Engineer", company: "Example Buyer Co",
        description: REQUIREMENTS.join("\n"), requirements: REQUIREMENTS, preferredQualifications: [], detectedTechStack: [],
        currentEvidenceSnapshotId: "snapshot-1", evidenceSnapshotGeneration: 1,
        currentEvidenceSnapshot: {
          id: "snapshot-1", resumeId: "resume-1", sourceResumeUpdatedAt: reviewedAt, snapshotHash: "a".repeat(64),
          reviewPayload: {
            schema: "apply-pilot/evidence-snapshot-payload/v1",
            decisions: LINES.map((fact, index) => ({
              gapId: `requirement:${index}`, status: "RESOLVED", fact, reuseScope: "JOB_ONLY", masterProfileOptIn: false,
              provenance: { kind: "OWNER_ATTESTED", ownerAttested: true }
            }))
          }
        }
      })
    },
    resume: { findFirst: async () => ({
      id: "resume-1", updatedAt: reviewedAt, rawText, summary: SUMMARY, skills: ["Salesforce", "Pipeline forecasting"], achievements: [],
      workHistory: JOBS.map((job) => ({ sourceText: [job.header, ...job.bullets.map((bullet) => `• ${bullet}`)].join("\n"),
        company: job.company, title: job.title, bullets: job.bullets })),
      projects: [], education: [{ sourceText: EDUCATION, institution: "State College", credential: "Bachelor of Science in Marketing" }], certifications: []
    }) },
    userProfile: { findUnique: async () => null },
    aIAnalysis: { findFirst: async () => match && { output: match } }
  };
}

async function read(options: Parameters<typeof readApplicationDocumentEvidence>[3], match: unknown = MATCH) {
  return (await readApplicationDocumentEvidence(client(match) as never, "user-1", "job-1", options)).payload;
}
const RESUME_READ = { protectMatchEvidence: true, showMustHaveLines: true, leaveOutAnswers: true };
const COVER_READ = { showMustHaveLines: true, leaveOutAnswers: true };
const MUST_HAVE_LINES = [0, 1, 3, 4].map((index) => ({ requirement: REQUIREMENTS[index], refs: [`reviewedEvidence.facts[${index}].fact`] }));

test("both documents are told which must-haves only the owner's saved lines show", async () => {
  const resume = await read(RESUME_READ);
  // Not the travel answer (it stays out of both documents), not the must-have the résumé shows.
  assert.deepEqual(resume.protectedEvidence, {
    citations: [{ ref: "resume.workHistory[0]", excerpt: JOBS[0]!.bullets[1] }],
    mustHaveLines: MUST_HAVE_LINES
  });
  assert.deepEqual((await read(COVER_READ)).protectedEvidence, { mustHaveLines: MUST_HAVE_LINES });
});

test("a job whose score credits no saved line keeps its previous payload", async () => {
  const none = { contractVersion: "3", factualMatches: [], requirementGaps: [] };
  assert.equal("protectedEvidence" in await read(COVER_READ, none), false);
  assert.equal("protectedEvidence" in await read(COVER_READ, null), false);
  assert.deepEqual((await read(RESUME_READ, none)).protectedEvidence, { citations: [] });
});

function tailor(payload: ApplicationDocumentPayload, resumeText: string) {
  return finalizeTailoredResume(payload, assembleTailoredResumeProviderOutput(payload, {
    professionalSummary: "", professionalSummaryFactId: "__NO_APPLICANT_FACT__", skillsSection: [], bulletRewrites: [],
    rolesOrProjectsToEmphasize: [], unsupportedKeywords: [], formattingWarnings: [], resumeText, resumeTextClaims: []
  }));
}
const linesUnder = (text: string, header: string) => {
  const lines = text.split("\n"), start = lines.indexOf(header) + 1;
  const end = lines.findIndex((line, index) => index >= start && !line.startsWith("•"));
  return lines.slice(start, end);
};

test("a résumé Gemini wrote without any saved line still shows each must-have, under the right employer", async () => {
  const payload = await read(RESUME_READ);
  const result = tailor(payload, rawText);
  assert.deepEqual(linesUnder(result.resumeText, JOBS[0]!.header).slice(2), ["• Ran 4-5 demos a day for clinic owners and closed ~25 deals a month."]);
  assert.deepEqual(linesUnder(result.resumeText, JOBS[1]!.header).slice(2), [`• ${PLAYBOOK}`]);
  assert.match(result.resumeText, /Build agentic automation workflows for local bakeries\./u);
  assert.deepEqual(tailoredResumeRestorations(result).map((item) => item.text), [DEMOS, PLAYBOOK, AUTOMATION]);
});

test("a saved line that repeats a kept one, a travel answer and an uncredited line stay out and are listed", async () => {
  const payload = await read(RESUME_READ);
  const result = tailor(payload, rawText);
  assert.ok(!result.resumeText.includes("Delivered 4-5 demos"));
  assert.ok(!/travel|chess/iu.test(result.resumeText));
  const leftOut = tailoredResumeLeftOut(payload, result).filter((item) => item.kind === "owner_attested_fact").map((item) => item.text);
  assert.deepEqual(leftOut, [DEMOS_AGAIN, CRM, UNCREDITED]);
});

test("a résumé that already shows the must-have lines is left as Gemini wrote it", async () => {
  const payload = await read(RESUME_READ);
  const once = tailor(payload, rawText);
  const again = finalizeTailoredResume(payload, structuredClone(once));
  assert.equal(again.resumeText, once.resumeText);
  assert.deepEqual(tailoredResumeRestorations(again), []);
});

test("without a score that credits them, saved lines stay optional", async () => {
  const payload = await read({ protectMatchEvidence: true, leaveOutAnswers: true });
  assert.equal(tailor(payload, rawText).resumeText, rawText);
});

const factIdOf = (payload: ApplicationDocumentPayload, excerpt: string) =>
  buildApplicationDocumentFactCatalog(payload).find((fact) => fact.excerpt === excerpt)!.factId;

test("both prompts list the must-have lines with their fact ids", async () => {
  const resume = await read(RESUME_READ), cover = await read(COVER_READ);
  for (const [prompt, payload] of [[buildTailoredResumeSystemPrompt(resume), resume], [buildCoverLetterSystemPrompt(cover), cover]] as const) {
    const listed = prompt.split("\n").find((line) => line.startsWith("Must-have lines"));
    assert.ok(listed, "the prompt has a must-have list");
    assert.ok(listed.includes(JSON.stringify({ requirement: REQUIREMENTS[1], factIds: [factIdOf(payload, PLAYBOOK)] })), listed);
    assert.ok(!listed.includes(factIdOf(payload, UNCREDITED)));
  }
});

function letter(payload: ApplicationDocumentPayload, extra: string[] = []) {
  const facts = [...JOBS[0]!.bullets, ...JOBS[1]!.bullets];
  const sentence = (fact: string) => `I ${fact[0]!.toLowerCase()}${fact.slice(1)}`;
  const coverLetter = [
    "Jordan Sample\njordan.sample@example.test | Denver, CO", "Dear Example Buyer Co Hiring Team,",
    "I am applying for the Associate Solutions Engineer position at Example Buyer Co.",
    facts.slice(0, 2).map(sentence).join(" "), facts.slice(2).map(sentence).join(" "), ...extra,
    "Thank you for your time and consideration.", "Sincerely,\nJordan Sample"
  ].join("\n\n");
  return finalizeCoverLetter(payload, assembleCoverLetterProviderOutput(payload, {
    title: "Cover letter", coverLetter, angle: "",
    claimsUsed: facts.map((fact) => ({ claim: sentence(fact), factId: factIdOf(payload, fact) }))
  }));
}
const usedLines = (value: ReturnType<typeof letter>) =>
  value.claimsUsed.flatMap((entry) => entry.citations).filter((citation) => citation.ref.startsWith("reviewedEvidence.")).map((citation) => citation.excerpt);

test("a cover letter Gemini wrote without any saved line gets the two closest to the job, each where it belongs", async () => {
  const payload = await read(COVER_READ);
  const result = letter(payload);
  validateCoverLetterClaims(payload, result);
  assert.deepEqual(usedLines(result).sort(), [DEMOS, AUTOMATION].sort());
  const paragraphs = result.coverLetter.split("\n\n");
  const demos = paragraphs.find((paragraph) => paragraph.includes("4-5 demos"))!;
  assert.ok(demos.includes("I owned renewals for mid-market accounts."), result.coverLetter);
});

test("a cover letter that already uses two saved lines gets no more", async () => {
  const payload = await read(COVER_READ);
  const result = letter(payload, [`${DEMOS} ${AUTOMATION}`]);
  assert.deepEqual(usedLines(result).sort(), [DEMOS, AUTOMATION].sort());
});
