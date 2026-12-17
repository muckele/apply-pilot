import assert from "node:assert/strict";
import test from "node:test";

import { assembleCoverLetterProviderOutput, assembleTailoredResumeProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { validateCoverLetterClaims, type ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { finalizeCoverLetter, finalizeTailoredResume } from "@/lib/ai/application-document-quality";
import { buildCoverLetterSystemPrompt } from "@/lib/ai/documents";
import { faithfulRewordingFailure } from "@/lib/ai/application-document-rewording";
import { buildTailoredResumeSystemPrompt } from "@/lib/ai/resume";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";
import { assertTailoredResumeKeepRule, tailoredResumeLeftOut, tailoredResumeRestorations } from "@/lib/ai/tailored-resume-keep-rule";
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
const RESUME = {
  id: "resume-1", updatedAt: reviewedAt, rawText, summary: SUMMARY, skills: ["Salesforce", "Pipeline forecasting"], achievements: [],
  workHistory: JOBS.map((job) => ({ sourceText: [job.header, ...job.bullets.map((bullet) => `• ${bullet}`)].join("\n"),
    company: job.company, title: job.title, bullets: job.bullets })),
  projects: [], education: [{ sourceText: EDUCATION, institution: "State College", credential: "Bachelor of Science in Marketing" }], certifications: []
};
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
    resume: { findFirst: async () => RESUME },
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

function tailor(payload: ApplicationDocumentPayload, resumeText: string, resumeTextClaims: Array<{ claim: string; factIds: string[] }> = []) {
  return finalizeTailoredResume(payload, assembleTailoredResumeProviderOutput(payload, {
    professionalSummary: "", professionalSummaryFactId: "__NO_APPLICANT_FACT__", skillsSection: [], bulletRewrites: [],
    rolesOrProjectsToEmphasize: [], unsupportedKeywords: [], formattingWarnings: [], resumeText, resumeTextClaims
  }));
}
const linesUnder = (text: string, header: string) => {
  const lines = text.split("\n"), start = lines.indexOf(header) + 1;
  const end = lines.findIndex((line, index) => index >= start && !line.startsWith("•"));
  return lines.slice(start, end);
};

test("a résumé Gemini wrote without any saved line still shows each must-have, outside every job", async () => {
  const payload = await read(RESUME_READ);
  const result = tailor(payload, rawText);
  // Which job a saved line is about is for Gemini to say; the app never decides it.
  for (const job of JOBS) assert.deepEqual(linesUnder(result.resumeText, job.header).slice(2), []);
  assert.match(result.resumeText, /\nAt Northwind Software, ran 4-5 demos a day for clinic owners and closed ~25 deals a month\.\n/u);
  assert.ok(result.resumeText.split("\n").includes(PLAYBOOK), result.resumeText);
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

test("a cover letter Gemini wrote without any saved line gets the two closest to the job", async () => {
  const payload = await read(COVER_READ);
  const result = letter(payload);
  validateCoverLetterClaims(payload, result);
  // Not DEMOS ("At Northwind Software I ran …"): only a line that opens with I or an action goes in.
  assert.deepEqual(usedLines(result).sort(), [DEMOS_AGAIN, AUTOMATION].sort());
  assert.ok(result.coverLetter.split("\n\n").includes(`I d${DEMOS_AGAIN.slice(1)}`), result.coverLetter);
});

test("a cover letter that already uses two saved lines gets no more", async () => {
  const payload = await read(COVER_READ);
  const result = letter(payload, [`${DEMOS} ${AUTOMATION}`]);
  assert.deepEqual(usedLines(result).sort(), [DEMOS, AUTOMATION].sort());
});

// PR #152 review, 2026-12-16. Each case below is a synthetic version of one the reviewer ran.

// A payload whose score credits each requirement to one saved line and nothing else. One more saved
// line is uncredited; the letters below use it, so they cite more than one kind of source.
function crediting(lines: string[], requirements = lines.map((_, index) => `Requirement ${index}`), resume: unknown = RESUME) {
  return buildApplicationDocumentPayload(
    { title: "Associate Solutions Engineer", company: "Example Buyer Co", description: "", requirements, preferredQualifications: [], detectedTechStack: [] },
    resume, null,
    { schema: "apply-pilot/reviewed-evidence/v1", snapshotId: "snapshot-1", snapshotHash: "a".repeat(64), unresolvedGapIds: [],
      facts: [...lines, UNCREDITED].map((fact, index) => ({ gapId: `requirement:${index}`, fact, provenance: "OWNER_ATTESTED", sourceRef: null })) },
    { citations: [], mustHaveLines: lines.map((line, index) => ({ requirement: requirements[index]!, lines: [line] })) },
    { leaveOutAnswers: true }
  );
}
const factsOf = (payload: ApplicationDocumentPayload) => (payload.reviewedEvidence!.facts as Array<{ fact: string }>).map(({ fact }) => fact).slice(0, -1);
const mustHaveRefs = (payload: ApplicationDocumentPayload) =>
  ((payload.protectedEvidence?.mustHaveLines ?? []) as Array<{ refs: string[] }>).flatMap(({ refs }) => refs);
const additional = (...lines: string[]) => [rawText, "", "ADDITIONAL INFORMATION", ...lines].join("\n");
const letterWith = (...lines: string[]) => letter(crediting(lines), [UNCREDITED]).coverLetter;

test("a saved line that reads like a résumé bullet once in résumé voice does not get the résumé refused", () => {
  const payload = crediting(["I updated Salesforce records after each call.", "I build AI automation for local bakeries."]);
  const result = tailor(payload, additional("I updated Salesforce records after each call."));
  assert.equal(result.resumeText.match(/Updated Salesforce records after each call\./gu)?.length, 1, result.resumeText);
  assert.match(result.resumeText, /Build AI automation for local bakeries\./u);
});

test("a Yes or No answer that shows no experience stays out of both documents, whatever follows the word", () => {
  for (const typed of [
    "Yes I can travel up to 25% of the time.", "Yes - I live in the Denver area.", "Yep, I can travel up to 25%.",
    "Yes; authorized to work in the US.", "No I have not used Gong.", "No - I have only used Outreach.", "Nope, never sold to hospitals.",
    "Yes.", "Yes, I do.", "Yes, absolutely!", "Yes, I've done this for 5 years.", "Yes, 5 years.", "Yes, I have never used Gong.",
    "Yes, but only in school projects.", "Yes, I'm willing to learn.", "Yes, I'm based in Riverton."
  ]) {
    const payload = crediting([typed]);
    assert.deepEqual([typed, factsOf(payload), mustHaveRefs(payload)], [typed, [""], []]);
    assert.equal(tailor(payload, rawText).resumeText, rawText);
  }
});

test("a line that only starts with the word No is experience and stays a must-have line", () => {
  for (const typed of [
    "No direct title, but I ran 40 product demos for clinic owners.", "No. 1 seller in the Denver region in 2020.",
    "No-code booking apps built for five dental offices."
  ]) {
    const payload = crediting([typed]);
    assert.deepEqual([typed, factsOf(payload), mustHaveRefs(payload)], [typed, [typed], ["reviewedEvidence.facts[0].fact"]]);
  }
});

test("what is left of a saved answer is optional", () => {
  const payload = crediting(["Yes, I can travel up to 25%.\nI ran weekly demos for clinic owners."]);
  assert.deepEqual(factsOf(payload), ["I ran weekly demos for clinic owners."]);
  assert.deepEqual(mustHaveRefs(payload), []);
});

test("travel, location, work-authorization and missing-experience lines are optional, not forced in", () => {
  const optional = [
    "I can travel up to 25% of the time.", "Willing to relocate to Austin.", "I'm based in Denver, CO.", "My wife and I live near Denver airport.", "I have lived in Denver since 2019.",
    "Located 20 minutes from the Denver office.", "I am authorized to work in the US without sponsorship.", "US citizen.",
    "I have a valid driver's license.", "Available to start immediately.", "I owned a dental practice in NY and lived in CA.",
    "I did not manage people but coached six new reps.", "I haven't used Gong.", "Never sold to hospitals."
  ];
  const payload = crediting(optional);
  assert.deepEqual(factsOf(payload), optional);
  assert.deepEqual(mustHaveRefs(payload).map((ref) => optional[Number(ref.match(/\d+/u)![0])]), []);
  assert.equal(tailor(payload, rawText).resumeText, rawText);
  assert.equal(letterWith(...optional), letterWith());
});

test("experience that only mentions a place, travel or a visa is still a must-have line", () => {
  const lines = [
    "Sold travel software to 40 agencies.", "I ran live demos in Denver for clinic owners.", "Sold card readers for Visa to 30 shops.",
    "Supported customers located in 12 countries.", "The portal I built went live in three weeks.", "Booked travel for a team of 12."
  ];
  assert.equal(mustHaveRefs(crediting(lines)).length, lines.length);
});

test("only the experience sentence of a mixed saved line is put back in the résumé", () => {
  const payload = crediting(["I coach new reps on live product demos. I also live close to the Denver office."]);
  const result = tailor(payload, rawText);
  assert.match(result.resumeText, /Coach new reps on live product demos\./u);
  assert.ok(!result.resumeText.includes("Denver office"));
  const listed = buildTailoredResumeSystemPrompt(payload).split("\n").find((line) => line.startsWith("Must-have lines"))!;
  assert.ok(listed.includes(factIdOf(payload, "I coach new reps on live product demos.")), listed);
  assert.ok(!listed.includes(factIdOf(payload, "I also live close to the Denver office.")), listed);
});

test("a saved line of several sentences goes back whole, outside every job", () => {
  const playbook = "I built the Fabrikam Analytics call playbook. It was adopted by 80 agents and cut ramp time in half.";
  const demos = "At Northwind Software I ran 4-5 demos a day for clinic owners. I closed ~25 deals a month there.";
  const renewals = "At Northwind Software I trained six reps. While at Northwind Software I wrote the renewal guide.";
  const result = tailor(crediting([playbook, demos, renewals]), rawText);
  assert.deepEqual(linesUnder(result.resumeText, JOBS[1]!.header).slice(2), []);
  assert.deepEqual(linesUnder(result.resumeText, JOBS[0]!.header).slice(2), []);
  assert.match(result.resumeText, /\nAt Northwind Software, trained six reps\. While at Northwind Software I wrote the renewal guide\./u);
  assert.match(result.resumeText, /\nBuilt the Fabrikam Analytics call playbook\. It was adopted by 80 agents and cut ramp time in half\./u);
  assert.match(result.resumeText, /\nAt Northwind Software, ran 4-5 demos a day for clinic owners\. Closed ~25 deals a month there\./u);
});


test("a later sentence never goes back without the one right before it", () => {
  for (const later of ["It was adopted by 80 agents.", "I closed ~25 deals a month there.", "I trained 12 reps on it.", "Within a year it had 4,000 users."]) {
    const first = "At Northwind Software I ran weekly demos for clinic owners.";
    const shown = tailor(crediting([`${first} ${later}`]), bulletOf(first, JOBS[0]!.bullets[1]!)).resumeText;
    assert.ok(!shown.includes(later.slice(2)), shown);
    const gap = tailor(crediting([`${first} ${JOBS[0]!.bullets[1]!} ${later}`]), rawText).resumeText;
    assert.ok(!gap.includes(later.slice(2)), gap);
  }
});

test("a saved line the app adds never goes under an employer", () => {
  for (const typed of [
    "I left Northwind Software and built a booking app for dentists.", "At Contoso I sold 40 licenses to Northwind Software.",
    "After six years at Northwind Software, I built a booking app for dentists.",
    "At Northwind Software Valley Hospital I sold 40 licenses.", "At Northwind Software I was laid off, so I built a booking app for dentists."
  ]) {
    const { resumeText } = tailor(crediting([typed]), rawText);
    assert.deepEqual(linesUnder(resumeText, JOBS[0]!.header).slice(2), [], typed);
    assert.match(resumeText, /ADDITIONAL INFORMATION\n.*(?:booking app|40 licenses)/u);
  }
});

test("rows typed in one answer go back from the first one on, next to each other", () => {
  const rows = tailor(crediting(["At Northwind Software I built a booking app for dentists.\nI trained 12 reps on it."]), rawText).resumeText;
  assert.match(rows, /\nAt Northwind Software, built a booking app for dentists\.\nTrained 12 reps on it\./u);
  const alike = tailor(crediting(["While at Fabrikam Analytics I coached new reps and increased activation by 12%.\nI trained 12 reps on it.",
    "I also coached new reps and increased activation by 12% there. I wrote setup guides and increased activation by 12%."]), rawText).resumeText;
  assert.match(alike, /increased activation by 12%\.\nTrained 12 reps on it\./u);
  const gap = tailor(crediting([`${JOBS[0]!.bullets[1]!}\nIt saved 5 hours a week.`]), rawText).resumeText;
  assert.ok(!gap.includes("It saved 5 hours"), gap);
});

test("nothing lands between the rows of one answer, even when a row ends like another saved line", () => {
  const { resumeText } = tailor(crediting(["I worked at Contoso for four years.\nI also ran demos there and increased activation by 12%.",
    "I ran a bakery for six years.", "I wrote a call playbook and increased activation by 12%."]), rawText);
  assert.match(resumeText, /Worked at Contoso for four years\.\n(?:I )?also ran demos there/iu);
});

test("a saved line Gemini misquoted goes back where it stood", () => {
  for (const between of [" ", "\n"]) {
    const credited = crediting([`I worked at Contoso for four years.${between}I ran demos there for clinic owners.`, "I ran a bakery for six years."]);
    for (const payload of [credited, { ...credited, protectedEvidence: { citations: [] } }]) {
      const claims = [["Worked at Contoso for four years.", "I worked at Contoso for four years."],
        ["Ran demos at Contoso for hospital owners.", "I ran demos there for clinic owners."], ["Ran a bakery for six years.", "I ran a bakery for six years."]];
      const { resumeText } = tailor(payload, additional(claims.map(([claim]) => claim).join("\n")),
        claims.map(([claim, source]) => ({ claim: claim!, factIds: [factIdOf(payload, source!)] })));
      assert.match(resumeText, /Worked at Contoso for four years\.\n(?:I )?ran demos there for clinic owners\.\nRan a bakery/iu);
    }
  }
});

test("a misquoted line of an answer that names an employer later never gets the résumé refused", () => {
  const lines = ["I also negotiated vendor contracts; saved $40k a year there. While at Fabrikam Analytics I coached new reps and increased activation by 12%.",
    "I also built a booking app for dentists there. I've onboarded 1,200 users and increased activation by 12%."];
  const credited = crediting(lines);
  for (const payload of [credited, { ...credited, protectedEvidence: { citations: [] } }]) {
    const { resumeText } = tailor(payload, additional("Negotiated vendor contracts; saved $40k a year there.",
      "While at Fabrikam Analytics I coached new reps and increased activation by hospitals.", "Built a booking app for dentists there."),
    [{ claim: "Built a booking app for dentists there.", factIds: [factIdOf(payload, "I also built a booking app for dentists there.")] }]);
    assert.match(resumeText, /negotiated vendor contracts; saved \$40k a year there\./iu);
  }
});

test("a saved line the app adds goes after the rows Gemini put under the wrong job", () => {
  const first = "At Fabrikam Analytics I built a booking app for dentists. I managed a 10,000 sq. ft. warehouse.\nI trained 12 reps on it.";
  const { resumeText } = tailor(crediting([first, "I taught algebra to 120 students."]),
    bulletOf(first.replace("\n", " ").split(/(?<=\.)\s+(?=[A-Z])/u).join("\n• "), JOBS[0]!.bullets[1]!));
  assert.match(resumeText, /Managed a 10,000 sq\. ft\. warehouse\.\nTrained 12 reps on it\.\nTaught algebra to 120 students\./u);
});

test("a saved answer never goes in without the sentence that limits it", () => {
  for (const limit of ["Not as their manager.", "It was a class project."]) {
    for (const typed of [`I led a team of 12 reps. ${limit}`, `I led a team of 12 reps. ${JOBS[0]!.bullets[1]!} ${limit}`]) {
      const { resumeText } = tailor(crediting([typed]), rawText);
      assert.ok(!/led a team of 12 reps/iu.test(resumeText) || resumeText.includes(limit), resumeText);
    }
  }
});

test("a saved line the app adds to the letter stands alone, whichever employer it opens with", () => {
  for (const typed of [
    "Northwind Software was my biggest customer when I sold CRM licenses at Contoso.", "At Northwind Software Valley Hospital I trained 12 nurses.",
    "At Northwind Software I was laid off, so I built a booking app for dentists."
  ]) {
    const { coverLetter } = letter(crediting([typed]), [UNCREDITED]);
    assert.ok(coverLetter.split("\n\n").includes(typed), coverLetter);
  }
});

test("sentences Gemini merged are not put back joined across the one between them", () => {
  const payload = crediting([`At Northwind Software I ran weekly demos. ${JOBS[0]!.bullets[1]!} I trained 12 reps on it.`]);
  const merged = "Ran weekly demos, updated Salesforce records after each call and trained 12 reps on it.";
  const factIds = ["At Northwind Software I ran weekly demos.", "I trained 12 reps on it."].map((sentence) => factIdOf(payload, sentence));
  const { resumeText } = tailor(payload, bulletOf(merged, JOBS[0]!.bullets[1]!), [{ claim: merged, factIds }]);
  assert.match(resumeText, /Ran weekly demos\./u);
  assert.ok(!/demos\. (?:I )?trained 12 reps/iu.test(resumeText), resumeText);
});

test("a line of one sentence goes back whatever word it opens with", () => {
  assert.match(tailor(crediting(["Since 2021 I have managed 40 accounts."]), rawText).resumeText, /Since 2021 I have managed 40 accounts\./u);
});

test("when the first credited line can't show a must-have by itself, the second one does", () => {
  const payload = crediting([`${JOBS[0]!.bullets[1]!} It saved 5 hours a week.`, AUTOMATION], ["Operations", "Operations"]);
  (payload.protectedEvidence as { mustHaveLines: unknown }).mustHaveLines = [{ requirement: "Operations", refs: mustHaveRefs(payload) }];
  assert.match(tailor(payload, rawText).resumeText, /Build agentic automation workflows/u);
});



test("two unrelated lines that share its words between them do not hide a must-have line", () => {
  const hidden = "I coach new reps on live product demos.";
  const payload = crediting(["Coached new reps on cold calls and objection handling.", "Prepared live product demos for senior sellers to run.", hidden]);
  assert.match(tailor(payload, rawText).resumeText, /Coach new reps on live product demos\./u);
});

test("a saved line counts as shown only when its experience is, not another sentence of it", () => {
  const payload = crediting(["I coach new reps on live product demos. I speak fluent Spanish."]);
  const result = tailor(payload, additional("I speak fluent Spanish."));
  assert.match(result.resumeText, /Coach new reps on live product demos\./u);
  assert.equal(result.resumeText.match(/fluent Spanish/gu)?.length, 1);
});

test("the final résumé check refuses a résumé missing a must-have line", () => {
  const without = tailor(crediting([]), rawText);
  assert.throws(() => assertTailoredResumeKeepRule(crediting([AUTOMATION]), without), /omitted a saved line that alone shows a must-have/u);
});

test("a saved line the letter could only use by splitting or rewording it stays out", () => {
  for (const typed of [
    "Owned renewals for mid-market accounts and improved retention by 12%.",
    "I built the clinic onboarding program, which reduced churn by 8% and increased NPS.",
    "Built, launched, and managed a partner portal used by 40 resellers.",
    "I led 3 reps, then managed 5 and then scaled to 8.",
    "Used daily by 80 agents and 12 managers.",
    "Built in 2020, the booking tool saved five hours a week.",
    "Recognized for closing 25 deals a month.",
    "Increased booked demos by 30%. Coached six new reps.",
    // The letter groups sentences by employer, so it could pull these two apart.
    "At Northwind Software I built a call playbook. It was adopted by 80 agents."
  ]) {
    assert.deepEqual([typed, letterWith(typed)], [typed, letterWith()]);
  }
});


test("a saved line goes into the letter whole, with at most an I in front", () => {
  for (const [typed, written] of [
    ["I built an AI agent that books appointments for dental offices.", "I built an AI agent that books appointments for dental offices."],
    ["Built an AI agent that books appointments for dental offices.", "I built an AI agent that books appointments for dental offices."],
    ["At Northwind Software I ran 4-5 demos a day for clinic owners.", "At Northwind Software I ran 4-5 demos a day for clinic owners."],
    ["Closed ~25 deals a month for three years.", "I closed ~25 deals a month for three years."]
  ] as const) {
    assert.ok(letterWith(typed).includes(written), typed);
  }
});


test("a saved line whose first sentence the letter already says is not added", () => {
  assert.equal(letterWith("I owned renewals for mid-market accounts. I improved retention by 12%."), letterWith());
});

test("a letter the final checks refuse with a saved line added is kept as Gemini wrote it", () => {
  assert.equal(letterWith("I created 3 demos. I created 3 demos."), letterWith());
});

test("the letter takes experience before lines that only echo the ad", () => {
  const demos = "I ran 4-5 live demos a day for clinic owners.", agent = "I built an AI agent that books appointments for dental offices.";
  const payload = crediting(
    ["I can travel up to 25% of the time.", "I live in the Denver area.", "I am passionate about customer success software.", demos, agent],
    ["Ability to travel up to 25% of the time", "Lives in the Denver area", "Passionate about customer success software", "Presentation skills", "AI experience"]
  );
  assert.deepEqual(usedLines(letter(payload, [UNCREDITED])).sort(), [UNCREDITED, demos, agent].sort());
});

test("a closing sentence stays last when a saved line is added after the evidence", () => {
  const closing = "I would welcome the opportunity to discuss the role further.";
  const payload = crediting(["I built an AI agent that books appointments for dental offices."]);
  const { coverLetter } = letter(payload, [`${UNCREDITED} ${closing}`]);
  assert.ok(coverLetter.indexOf("AI agent") > 0 && coverLetter.indexOf("AI agent") < coverLetter.indexOf(closing), coverLetter);
  assert.ok(coverLetter.indexOf(UNCREDITED) < coverLetter.indexOf(closing), coverLetter);
});

test("a saved line naming an employer with two jobs does not say which one it was", () => {
  const jobs = [...RESUME.workHistory, { sourceText: "Northwind Software | Sales Associate | 2016–2018\n• Staffed the front desk.",
    company: "Northwind Software", title: "Sales Associate", bullets: ["Staffed the front desk."] }];
  const text = rawText.replace("\n\nEDUCATION", "\nNorthwind Software | Sales Associate | 2016–2018\n• Staffed the front desk.\n\nEDUCATION");
  const payload = crediting(["At Northwind Software I ran 4-5 demos a day for clinic owners."], undefined, { ...RESUME, rawText: text, workHistory: jobs });
  const result = tailor(payload, text);
  assert.deepEqual(linesUnder(result.resumeText, JOBS[0]!.header).slice(2), []);
  assert.ok(result.resumeText.endsWith("ADDITIONAL INFORMATION\nAt Northwind Software, ran 4-5 demos a day for clinic owners."), result.resumeText);
});

// Second PR #152 review, 2026-12-16: a saved line the résumé can't take must never cost a paid
// résumé that passes without it, and the other lines still go in.
const bulletOf = (text: string, after: string) => rawText.replace(`• ${after}`, `• ${after}\n• ${text}`);

test("a saved line with a comma inside a number goes into the résumé", () => {
  for (const typed of [
    "At Fabrikam Analytics I designed the intake form. It served 2,000 patients.", "I closed $1,500,000 in new deals. I trained 12 nurses."
  ]) {
    assert.match(tailor(crediting([typed]), rawText).resumeText, /2,000 patients|\$1,500,000 in new deals/u);
  }
  const typed = "At Fabrikam Analytics I designed the intake form. It served 2,000 patients.";
  assert.match(tailor(crediting([typed]), bulletOf(typed, JOBS[1]!.bullets[1]!)).resumeText, /served 2,000 patients/u);
});

test("a saved line that repeats a résumé bullet with its employer or a have in front does not get the résumé refused", () => {
  for (const typed of [
    "At Northwind Software I owned renewals for mid-market accounts.", "I have owned renewals for mid-market accounts.",
    "I've owned renewals for mid-market accounts."
  ]) {
    const payload = crediting([typed, AUTOMATION]);
    const { resumeText } = tailor(payload, rawText);
    assert.equal(resumeText.match(/owned renewals for mid-market accounts/giu)?.length, 1, resumeText);
    for (const text of [resumeText, tailor(payload, bulletOf(typed, JOBS[0]!.bullets[1]!)).resumeText]) {
      assert.match(text, /Build agentic automation workflows/u);
    }
  }
});

test("saved lines that would get the résumé refused are left out and listed, and the others still go in", () => {
  // The truth check can't tell which of these two lines the shared ending came from.
  const pair = ["I coached new reps and increased activation by 12%.", "I created onboarding videos and increased activation by 12%."];
  const payload = crediting([...pair, AUTOMATION]);
  const result = tailor(payload, rawText);
  assert.match(result.resumeText, /Build agentic automation workflows/u);
  assert.deepEqual(tailoredResumeLeftOut(payload, result).map((item) => item.text).filter((text) => pair.includes(text)), pair);
});

test("a later sentence about other work never reads under the employer its line starts with", () => {
  for (const later of [
    "I volunteer as a crisis-line counselor.", "This year I volunteer as a crisis-line counselor.", "Then I moved to Contoso and managed 12 reps there.",
    "At Contoso I built a dashboard. It was used by 30 managers.", "I built a booking app for dentists. It served 2,000 patients."
  ]) {
    const { resumeText } = tailor(crediting([`At Northwind Software I ran outage reviews. ${later}`]), rawText);
    assert.deepEqual(linesUnder(resumeText, JOBS[0]!.header).slice(2), [], later);
    assert.match(resumeText, /ADDITIONAL INFORMATION\nAt Northwind Software,? (?:I )?ran outage reviews\. ./u);
  }
});

test("a number with a comma can't move to another clause of its source", () => {
  const source = (excerpt: string) => [{ ref: "resume.workHistory[0]", excerpt, kind: "narrative" as const }];
  assert.ok(faithfulRewordingFailure("Trained 2,000 patients.", source("Served 2,000 patients and trained 12 nurses.")));
  assert.ok(faithfulRewordingFailure("Closed $1,500,000 in deals.", source("Wrote the playbook 80 agents used to close $1,500,000 in deals.")));
});

test("when the first of two saved lines for a must-have can't go in, the second does", () => {
  const pair = ["I coached new reps and increased activation by 12%.", "I created onboarding videos and increased activation by 12%."];
  const payload = crediting([...pair, AUTOMATION], ["Onboarding", "Onboarding", "Onboarding"]);
  const refs = mustHaveRefs(payload);
  (payload.protectedEvidence as { mustHaveLines: unknown }).mustHaveLines = [{ requirement: "Onboarding", refs }];
  assert.match(tailor(payload, rawText).resumeText, /Build agentic automation workflows/u);
});


test("more ways to say where, when or whether the owner can work, or what they lack, stay optional", () => {
  const optional = [
    "I can come into the office 3 days a week.", "I have the right to work in the UK.", "I have an active TN visa.",
    "I will relocate to Austin in January.", "I work weekends.", "I have my own car.", "Comfortable working on-site.", "Open to hybrid roles.",
    "I can also travel for trade shows.", "I can easily commute to Denver.", "I'm open to a hybrid schedule.", "I received my green card in 2021.",
    "I earned my driver's license in 2015.", "I received US citizenship in 2020.", "I work in the US on a green card.", "I have limited experience with Gong.", "I have never used Gong.", "I have no experience with Gong.", "I lack a CS degree.", "I cannot code in Java.", "I can't code in Java."
  ];
  assert.deepEqual(mustHaveRefs(crediting(optional)).map((ref) => optional[Number(ref.match(/\d+/u)![0])]), []);
});

test("work that only uses the same words as those lines is still experience", () => {
  const lines = [
    "Prepared shift schedules for 45 nurses.", "Able to support remote users across 12 sites.", "Comfortable leading on-site installations for hospital clients.",
    "Managed green card and H-1B cases for 60 employees.", "Built a driver's license scanner used by 40 bars.", "I located 12 security gaps in the onboarding portal.",
    "Based in part on my analysis, the team cut churn by 9%.", "Reduced travel 25% by moving demos online.",
    "Never missed a quota in 12 quarters.", "I haven't missed a deadline in four years.", "I have never lost a renewal.",
    "I have no direct title, but I ran 40 demos for clinic owners.", "I trained staff with little experience in sales.",
    "I worked on a Visa payments integration.", "I taught US citizenship classes for 4 years."
  ];
  assert.deepEqual(mustHaveRefs(crediting(lines)).map((ref) => lines[Number(ref.match(/\d+/u)![0])]), lines);
});

test("an employer whose name starts with Yes is not a Yes or No answer", () => {
  const typed = "YES Prep Public Schools: taught algebra to 120 students.";
  assert.deepEqual(factsOf(crediting([typed])), [typed]);
});

test("a saved line never gets an I that changes who did it", () => {
  for (const typed of ["Founded in 2015, Contoso hired me as employee 12.", "Founded in 2015, Contoso grew to 40 people.", "Managed care coordinator for four years.",
    "Wrote the onboarding guide. Used to train 40 reps.", "Designed the intake form. Served 2,000 patients.", "Organized and detail-oriented.",
    "Motivated self-starter.", "Raised in Denver.", "Founded 2015 and sold 2019.", "Used 4,000 times a month.", "Used 3 days a week by 40 agents."]) {
    assert.deepEqual([typed, letterWith(typed)], [typed, letterWith()]);
  }
});

test("the letter takes something the owner did before years of experience or traits", () => {
  const dashboard = "I built a churn dashboard used by 30 managers.", automation = "I automated lead routing for a support team.";
  const payload = crediting(
    ["I have 3+ years of experience in customer success software.", "I work well in a fast-paced environment with minimal supervision.", dashboard, automation],
    ["3+ years of experience in customer success software", "Works well in a fast-paced environment with minimal supervision", "Reporting", "Operations"]
  );
  assert.deepEqual(usedLines(letter(payload, [UNCREDITED])).sort(), [UNCREDITED, dashboard, automation].sort());
});

test("a saved line is not a repeat when its one new word is the requirement", () => {
  const typed = "I updated Salesforce records after each email, chat and phone call.";
  const shown = "Updated Salesforce records after each email and chat call.";
  const payload = crediting([typed], ["Phone support experience"], {
    ...RESUME, rawText: rawText.replace(JOBS[0]!.bullets[1]!, shown),
    workHistory: RESUME.workHistory.map((job, index) => index ? job : { ...job, sourceText: job.sourceText.replace(JOBS[0]!.bullets[1]!, shown), bullets: [job.bullets[0]!, shown] })
  });
  assert.match(tailor(payload, rawText.replace(JOBS[0]!.bullets[1]!, shown)).resumeText, /chat and phone call/u);
});

test("a saved line that only adds its employer to one the résumé shows is not repeated", () => {
  const payload = crediting(["I wrote onboarding guides for new hires.", "I wrote onboarding guides for new hires at Northwind Software."]);
  assert.equal(tailor(payload, rawText).resumeText.match(/onboarding guides for new hires/giu)?.length, 1);
});

test("a saved line never lands between the letter's closing and the name", () => {
  const payload = crediting(["I built an AI agent that books appointments for dental offices."]);
  const facts = JOBS.flatMap((job) => job.bullets), sentence = (fact: string) => `I ${fact[0]!.toLowerCase()}${fact.slice(1)}`;
  const { coverLetter } = finalizeCoverLetter(payload, assembleCoverLetterProviderOutput(payload, {
    title: "Cover letter", angle: "",
    coverLetter: ["Jordan Sample\njordan.sample@example.test | Denver, CO", "Dear Example Buyer Co Hiring Team,",
      "I am applying for the Associate Solutions Engineer position at Example Buyer Co.",
      facts.slice(0, 2).map(sentence).join(" "), [...facts.slice(2).map(sentence), UNCREDITED].join(" "),
      "Thank you for your time and consideration.", "Sincerely,\n\nJordan Sample"].join("\n\n"),
    claimsUsed: [...facts.map((fact) => ({ claim: sentence(fact), factId: factIdOf(payload, fact) })), { claim: "Jordan Sample", factId: factIdOf(payload, "Jordan Sample") }]
  }));
  assert.match(coverLetter, /AI agent/u);
  assert.ok(coverLetter.indexOf("AI agent") < coverLetter.indexOf("Thank you"), coverLetter);
});

test("a saved line of several sentences Gemini copied in pieces never gets the résumé refused, credited or not", () => {
  for (const typed of [
    "I coached new reps and increased activation by 12% at Northwind Software. I managed a 10,000 sq. ft. warehouse.",
    "At Fabrikam Analytics, I closed $1,500,000 in new deals. I also wrote setup guides and increased activation by 12% there."
  ]) {
    const payload = crediting([typed]);
    const pieces = typed.split(/(?<=\.)\s+(?=I)/u).join("\n• ");
    for (const protectedEvidence of [payload.protectedEvidence, { citations: [] }]) {
      const { resumeText } = tailor({ ...payload, protectedEvidence }, bulletOf(pieces, JOBS[0]!.bullets[1]!));
      assert.match(resumeText, /10,000 sq\. ft\. warehouse|\$1,500,000 in new deals/u);
    }
  }
});

test("a sentence that leans on the one before it is never joined to another one", () => {
  const bullet = JOBS[0]!.bullets[1]!;
  const gap = tailor(crediting([`At Northwind Software I ran weekly demos. ${bullet} It saved 5 hours a week.`]), rawText).resumeText;
  assert.ok(!gap.includes("It saved 5 hours"), gap);
  const then = tailor(crediting(["I worked at Contoso for six years.", "At Northwind Software I ran demos for clinics. Then I supported 2,000 users."]), rawText).resumeText;
  assert.match(then, /\nWorked at Contoso for six years\.\n/u);
  assert.match(then, /ran demos for clinics\. Then I supported 2,000 users\./iu);
});

test("sentences of a résumé's own bullets are not joined across one that was skipped", () => {
  const cite = (excerpt: string) => ({ ref: "resume.workHistory[0]", excerpt, kind: "narrative" as const });
  assert.ok(faithfulRewordingFailure("Built a churn dashboard. It was used by 1,200 patients.", [cite("Built a churn dashboard."), cite("It was used by 1,200 patients.")]));
});

// Pre-merge review, 2026-12-16: testers type in a box under each requirement, so a saved line can
// answer the question without being something to print.
const forced = (requirement: string, line: string) => mustHaveRefs(crediting([line], [requirement])).length > 0;

test("a line typed for a requirement about visas, place, schedule or pay is never forced in, however it is worded", () => {
  for (const [requirement, line] of [
    ["Must be authorized to work in the United States", "I'm on H-1B."], ["Must be authorized to work in the United States", "On OPT until 2027."],
    ["US work authorization required; no visa sponsorship", "GC holder"], ["U.S. citizenship is required", "Citizen"], ["Active security clearance", "Secret, renewed in 2023."],
    ["Must live within commuting distance of Denver", "I'm 45 minutes from the office."], ["This role is based in our Austin office", "My family is already there in Austin."],
    ["Ability to travel up to 50%", "I drove 30,000 miles last year."], ["Available to work weekends and holidays", "Worked every Christmas since 2019."],
    ["Salary range: $110,000 to $130,000", "Expected salary is $120,000."], ["Valid driver's license", "Clean record since 2010."],
    ["Based in or near Chicago", "Ten minutes by train."], ["Available to start in January", "Two weeks after an offer."], ["On-call rotation required", "Carried a pager at Contoso."],
    ["Hybrid role, 3 days a week in person", "Done that at Contoso for years."], ["Must be able to lift 50 pounds", "Loaded trucks for two summers."], ["Reliable transportation", "2019 Honda."],
    ["Comfortable working in Pacific time zone hours", "Covered a West Coast desk."], ["Remote (US only)", "Home studio in Ohio."],
    // Independent review of this change, 2026-12-16.
    ["Right to work in the UK", "I was born in Leeds."], ["Employment authorization", "Born in Texas"], ["Must be able to work in the United States without restriction", "Worked here since 2012."],
    ["Must be a U.S. person (ITAR)", "I was naturalized in 2015."], ["Authorized to work in the US and strong communication skills", "I was born in Ohio."],
    ["Excellent communication skills and ability to travel up to 25%", "I drove 30,000 miles last year."], ["Travel to client sites", "Drove to 40 sites a month."], ["Travel up to 25 percent of the time", "Flew to 12 cities last year."],
    ["Extensive travel", "I ran trade shows in 12 states."], ["Local candidates only", "I grew up in Aurora."], ["Denver, CO", "I grew up in Aurora."], ["On-site in Austin", "I moved to Austin in 2020."],
    ["Must work from our Austin HQ", "I worked in Austin for 4 years."], ["Weekend availability required", "Worked 40 weekends last year."], ["12-hour shifts", "Worked twelves for 5 years."], ["Flexible schedule", "My kids are grown."],
    ["Must be 18+", "I turned 21 in March."], ["Clean criminal record", "One DUI in 2014"], ["Must pass a credit check", "I filed bankruptcy in 2016."], ["Must be able to stand for long periods", "I had knee surgery in 2022."],
    ["COVID-19 vaccination required", "Got 3 boosters."], ["Pay: $22/hr", "I made $25 at my last job."], ["Must own a car", "Bought a Honda in 2019."],
    ["Non-smoker", "quit smoking in 2015"], ["Must pass fingerprinting", "Fingerprinted in 2015"], ["Clean MVR", "Drove 12 years without a ticket"], ["No gaps in employment", "Worked since 2008"], ["Dependable attendance", "missed 4 days in 5 years"], ["4am start", "opened at 4am for 3 years"]
  ] as const) {
    const payload = crediting([line], [requirement]);
    assert.deepEqual([line, mustHaveRefs(payload)], [line, []]);
    assert.equal(tailor(payload, rawText).resumeText, rawText);
    assert.equal(letter(payload, [UNCREDITED]).coverLetter, letterWith());
  }
});

test("a visa status or an expected salary is never forced in, whatever the requirement", () => {
  for (const line of ["I'm on H-1B.", "On OPT until 2027.", "I have an EAD.", "GC holder", "Citizen", "Expected salary is $120,000.", "I'm 45 minutes from the office.", "I was born in Ohio.", "I moved to Austin in 2020.", "I filed bankruptcy in 2016.", "I had knee surgery in 2022.",
    "My husband watches the kids.", "I made $95,000 at my last job.", "I want $30/hr", "2 weeks notice", "I was laid off in March.", "I'm local", "20 min commute",
    "I have 3 children", "I am a single mom of 3 boys", "I am a cancer survivor", "I am a recovering addict", "Had knee replacement in 2019", "Served 2 years in prison", "I am a DACA recipient", "Applied for asylum in 2019",
    "Filed for divorce in 2021", "Cared for my sick mother in 2020", "raised 4 kids of my own", "2 speeding tickets in 2018", "Served 2 years probation, done in 2019", "dropped out to have my daughter",
    "Recovered from a knee injury in 2021", "Served in the Army 8 years, 30% disabled", "Used Python at Contoso until I got sick"]) {
    assert.deepEqual([line, forced("Experience with software sales", line)], [line, false]);
  }
});

test("a private sentence beside an experience one is never put in a document", () => {
  for (const other of ["I'm on H-1B.", "I was born in Ohio.", "I moved to Austin in 2020.", "I was laid off in March.", "I made $95,000 at my last job."]) {
    const { resumeText } = tailor(crediting([`I ran demos for two years. ${other}`], ["Product demos"]), rawText);
    assert.match(resumeText, /Ran demos for two years\./iu);
    assert.ok(!resumeText.includes(other), resumeText);
  }
});

test("a requirement about work that only mentions travel, pay or schedules still shows its line", () => {
  for (const [requirement, line] of [
    ["Experience managing corporate travel programs", "I booked travel for a team of 12."], ["Experience leading remote teams", "I led a remote team of 9 designers."],
    ["Knowledge of compensation planning", "I built pay bands for 300 staff."], ["Experience building shift schedules", "I scheduled 45 nurses across three units."],
    ["Experience with H-1B and green card cases", "I filed 60 H-1B petitions."],
    ["Proficient in Microsoft Office", "I built Excel models for 30 stores."], ["Microsoft Office", "I built Excel models for 30 stores."], ["5+ years leading remote teams", "I led a remote team of 9 designers."],
    ["Coordinate travel for executives", "I booked travel for a team of 12."], ["Run payroll for hourly staff", "Ran payroll for 200 hourly staff."], ["Build our hybrid cloud platform", "Built a hybrid cloud on AWS for 3 banks."],
    ["Lead on-site installations for clients", "I led 40 installations at hospitals."], ["Manage our regional office", "ran a 12 person office in Tulsa"], ["Experience working nights in a hospital", "Worked nights on a 40 bed unit for 3 years"], ["Ability to manage complex travel arrangements", "booked flights & hotels for 5 execs"],
    ["Process visa applications for clients", "Filed 60 H-1B petitions"], ["Oversee background checks for new hires", "ran background checks on 300 hires a year"]
  ] as const) assert.deepEqual([line, forced(requirement, line)], [line, true]);
});

test("an answer that only makes sense beside its question is never forced in", () => {
  for (const line of [
    "I've done this for 5 years.", "I used it daily for 3 years at Contoso.", "In my last role I did that every week.", "For 5 years I used it daily.", "I have used both at Contoso.",
    "Did this at Contoso.", "It was my main tool.", "I know them well.", "5 years", "About 3 years at Contoso.", "10+ years of experience", "Expert", "Very comfortable.", "Daily",
    "Since 2019", "See resume", "See my résumé.", "N/A", "Same as above", "I have a lot of experience.", "Absolutely.", "Same thing at Fabrikam", "Two years in my last role", "A few years", "In my current role", "Covered in my resume", "Happy to discuss",
    "But only in school projects.", "And I trained others on it.", "I learn quickly.", "Both at Contoso.", "That's my specialty.", "That is what I do at Contoso.", "More than enough", "My whole career",
    "I think so", "Over a decade", "A little", "Somewhat", "Indeed", "idk", "maybe", "asdf", "already on my resume", "pls see resume", "5 years at contoso", "One of my strengths", "Love doing it", "I handled that for 3 clinics.", "5 yrs, self taught", "listed under Contoso", "test", "I used that tool daily", "I used to have a security clearance", "I think so. It went well.",
    "Answered above", "Described in resume", "Uploaded with my application", "Zero Python", "My Python is weak", "Minimal Python", "Less than a year of Python", "Python? Not much", "Python: yes", "Discussed with recruiter", "Answered in question 3", "Learned on the job", "Practiced at home", "Hardly any Python", "Unfamiliar with Python", "Would need Python training", "I can learn Python in 2 weeks", "Python is not my strong suit", "Tried once", "3 classes", "I am a Virgo", "Failed Python in college"
  ]) assert.deepEqual([line, forced("5+ years of Python", line)], [line, false]);
});

test("a line that says what it is about is still shown, even with a word like it or there later on", () => {
  for (const line of [
    "I ran IT support for 40 staff.", "I built a booking app and it saved 5 hours a week.", "I wrote onboarding guides and shared them with 12 teams.", "5 years of Python.",
    "I've used Python daily for 5 years.", "I built an AI agent that books appointments.", "I closed 40 deals this year.", "At Contoso I led the support team there for 3 years.", "Certified Scrum Master",
    "I worked with Salesforce every day for 5 years.",
    "I supported both iOS and Android releases.", "Our team hit 120% of quota and I closed half of it.", "I know Salesforce well and train others on it.", "I reduced churn, and that saved $200k a year.",
    "Five years as a line cook", "I was promoted twice in three years.", "At my last job I trained all new cashiers.", "Worked the front desk of a dental office.", "I was the first PM hired at a fintech startup.",
    "Self-taught baker (evening classes). I bake 300 loaves a night for two cafes.", "I worked at Contoso for four years.", "I built a tool that is used by 40 agents.", "L2 support for 40 bank branches.", "GC on 12 home remodels.", "We beat the target rate by 10% every quarter."
  ]) assert.deepEqual([line, forced("5+ years of Python", line)], [line, true]);
  for (const [requirement, line] of [
    ["Spanish fluency", "Fluent in Spanish."], ["Sales experience", "10+ years of experience in sales."], ["Customer service background", "customer service for a regional airline"], ["Photoshop", "Expert in Photoshop and Illustrator"],
    ["Experience with HIPAA", "HIPAA audits every quarter at a dental group"], ["BSN required", "Bachelor's degree in nursing"],
    ["Kubernetes", "Kubernetes in production since 2019"]
  ] as const) assert.deepEqual([line, forced(requirement, line)], [line, true]);
});

test("a line typed for a personal requirement is not forced in through another one", () => {
  const requirements = ["Salary range: $110,000 to $130,000", "Experience in software sales"];
  for (const line of ["I made $95,000 at my last job.", "I sold software for 4 years."]) {
    const payload = buildApplicationDocumentPayload(
      { title: "Associate Solutions Engineer", company: "Example Buyer Co", description: "", requirements, preferredQualifications: [], detectedTechStack: [] }, RESUME, null,
      { facts: [{ gapId: "requirement:0", fact: line, provenance: "OWNER_ATTESTED", sourceRef: null }] }, { citations: [], mustHaveLines: [{ requirement: requirements[1]!, lines: [line] }] }, { leaveOutAnswers: true });
    assert.deepEqual([line, mustHaveRefs(payload)], [line, []]);
  }
});

test("experience typed after a Yes is kept without the Yes, and can show its must-have", () => {
  for (const [requirement, typed, kept] of [
    ["5+ years of Python", "Yes, I used Python at Contoso for 4 years.", "I used Python at Contoso for 4 years."], ["5+ years of Python", "Yes I used Python at Contoso for 4 years.", "I used Python at Contoso for 4 years."],
    ["5+ years of Python", "yes i used python for 4 years", "i used python for 4 years"], ["5+ years of Python", "Yea I used Python for 4 years", "I used Python for 4 years"],
    ["5+ years of Python", "Yes - 4 years of Python at Contoso.", "4 years of Python at Contoso."], ["5+ years of Python", "Yes, I do, I used Python for 4 years", "I used Python for 4 years"],
    ["5+ years of Python", "Yes I have, 5 yrs with Python", "5 yrs with Python"], ["5+ years of Python", "Yes/I used Python", "I used Python"], ["Python", "Yes, I built 3 tools in Python", "I built 3 tools in Python"], ["Experience in Python", "Yes, I worked in Python for 6 years", "I worked in Python for 6 years"], ["5+ years of Python", "- yes, used Python at 2 startups", "used Python at 2 startups"], ["5+ years of Python", "Absolutely, used Python for 4 yrs", "used Python for 4 yrs"], ["Spanish", "Yes, fluent in Spanish", "fluent in Spanish"], ["Tableau", "Yep, built 3 dashboards in Tableau.", "Built 3 dashboards in Tableau."], [REQUIREMENTS[0]!, "Yes. I ran demos for two years.", "I ran demos for two years."],
    [REQUIREMENTS[0]!, "Yes, I do. I ran demos for two years.", "I ran demos for two years."], ["Experience managing people", "Yes, I managed 12 cooks. It was before my stroke.", "I managed 12 cooks."],
    ["Experience managing a team", "Yes, I led 12 people on the night crew", "I led 12 people on the night crew"], ["Nursing experience", "Yes, I was a charge nurse for 6 years", "I was a charge nurse for 6 years"],
    ["Skilled nursing experience", "Yes, 10 years as a CNA in long term care", "10 years as a CNA in long term care"], ["5+ years of Python", "Yes, I used Python for 4 years. They fired me in March.", "I used Python for 4 years."],
    // Only the first sentence used to be checked.
    ["5+ years of Python", "Yes, I used Python for 4 years. I'm on H-1B.", "I used Python for 4 years."], ["5+ years of Python", "Yes, I used Python for 4 years. Yes I can travel.", "I used Python for 4 years."],
    ["5+ years of Python", "Yes, I used Python for 4 years. Expected salary is $120,000.", "I used Python for 4 years."], ["5+ years of Python", "Yes, I used Python for 4 years. I was laid off in March.", "I used Python for 4 years."]
  ] as const) {
    const payload = crediting([typed], [requirement]);
    assert.deepEqual([typed, factsOf(payload).map((fact) => fact.toLowerCase()), mustHaveRefs(payload)], [typed, [kept.toLowerCase()], ["reviewedEvidence.facts[0].fact"]]);
    assert.notEqual(tailor(payload, rawText).resumeText, rawText);
  }
});

test("a Yes with nothing after it but talk stays out", () => {
  for (const typed of [
    "Yes, indeed", "Yes, I think so", "Yes, somewhat", "Yes, a little", "Yes, over a decade", "Yes, since college", "Yes, at my church", "Yes, for personal projects", "Yes, tons of experience", "Yes, as shown on my resume",
    "Yes, thank you", "Yes sir", "Yes, self taught", "Yes, I have a little experience", "Yes, I'd love to learn", "Yes, I'd love to learn Python", "Yes, a little Python", "Yes, learning Python now", "Yes, but i need a Python refresher",
    "Yes, I was trained", "Yes, certified", "Yes, rusty though", "Yes, it has been a while", "Yes, minimal", "Yes, 5 yrs at walmart", "Yes, failed Python in college", "Yes, I hated Python", "Yes, 0 years Python", "Yes, used Python once", "Yes, applied to 2 Python jobs", "Yes, used Python (see resume)",
    "Yes, I used Python for 3 yrs (H-1B holder)", "Yes, raised in a Python speaking home", "Yes, I used Python for 3 yrs, can start Monday", "Yes, learned Python on YouTube", "Yes, took a Python class", "- yes, i can travel", "• Yes, I can travel", "\"Yes, I can travel\"", "Yessir", "Absolutely, I can travel", "Yes, I used Python for 3 yrs, my number is 555-0100", "Yes, I used Python for 3 yrs and I can relocate", "Yes, 5 yrs Python, looking for 90k", "Yea", "yess", "Yes, I owned a dental practice in NY and commuted from CA."
  ]) assert.deepEqual([typed, factsOf(crediting([typed], ["5+ years of Python"]))], [typed, [""]]);
});

test("a long run of letters in a job posting or a saved line is read quickly", () => {
  for (const piece of ["A", "İ", "Éa", "É. ", "Ab ", "Ab, ", "to ", "able to ", "Yes ", "1 a "]) {
    const long = piece.repeat(Math.ceil(4000 / piece.length)), started = performance.now();
    crediting([`Yes, I used Python. ${long}`, long], [long, "Python"]);
    assert.ok(performance.now() - started < 500, piece);
  }
});

test("a visa named beside real work keeps that line optional", () => {
  for (const line of ["I used Python for 4 years, now on H-1B", "I used Python for 4 years (H-1B holder)", "4 years of Python at Contoso on H-1B", "5 yrs Python, $60/hr", "5 yrs Python, looking for 90k"]) assert.deepEqual([line, forced("5+ years of Python", line)], [line, false]);
});

test("a name that opens with Yes keeps it", () => {
  for (const [requirement, typed] of [["Broadcast experience", "YES Network producer 2016-2019"], ["Teaching experience", "Yes Prep, taught 5th grade for 4 years"]] as const) {
    assert.deepEqual(factsOf(crediting([typed], [requirement])), [typed]);
  }
});

test("a line typed in capitals keeps its first letter in the letter", () => {
  const written = letterWith("MANAGED 8 REPS AND CLOSED 12 DEALS A MONTH");
  assert.match(written, /I MANAGED 8 REPS AND CLOSED 12 DEALS A MONTH\./u);
  assert.doesNotMatch(written, /I m/u);
});

test("a shouted Yes is still an answer", () => {
  const payload = crediting(["YES PYTHON FOR 4 YEARS"], ["5+ years of Python"]);
  assert.ok(!/\bYES\b/u.test(tailor(payload, rawText).resumeText));
  assert.deepEqual(factsOf(crediting(["Yes British passport"], ["Right to work in the UK"])), [""]);
});

// The live case behind the 2026-12-12 decision: work history typed as the answer to a travel question.
test("a Yes to a travel, place or visa requirement stays out, even when it tells of work", () => {
  for (const [requirement, typed] of [
    ["Ability to travel up to 25%", "Yes, I owned a dental practice in NY and lived in CA."], ["Ability to travel up to 25%", "Yes, I ran trade shows in 12 states."],
    ["Must be located in the Denver area", "Yes, I managed the Denver office for 4 years."],
    ["Travel to client sites", "Yes, I owned a dental practice in NY and commuted from CA"], ["Excellent communication skills and ability to travel up to 25%", "Yes, I owned a dental practice in NY and commuted from CA."],
    ["Right to work in the UK", "Yes, I was born in Leeds."], ["Clean criminal record", "Yes, my record was expunged in 2015"], ["Must pass a credit check", "Yes, I filed bankruptcy in 2016"],
    ["Must be able to stand for long periods", "Yes, I had knee surgery in 2022 and it healed"], ["Must be 18+", "Yes, I turned 21 in March"], ["On-site in Austin", "Yes, I moved to Austin in 2020"],
    ["Chicago-based", "Yes, I moved to Chicago in 2020"], ["Denver, CO", "Yes, I worked in Denver for 4 years"], ["Weekend availability required", "Yes, my husband watches the kids"], ["Night shift", "Yes, worked the night shift for 6 years"],
    ["We do not sponsor H-1B", "Yes, I worked on an H-1B for 6 years"], ["We are unable to sponsor candidates", "Yes, sponsored by my wife"], ["Must be US based", "Yes, I worked in the US for 6 years"], ["UK based", "Yes, I own a flat in the UK"],
    ["Hybrid in Denver", "Yes, Denver resident since 2012"], ["Hybrid (Denver)", "Yes, worked in Denver for 4 years"], ["Near Denver", "Yes, Denver resident since 2012"], ["Denver metro", "Yes, worked in Denver for 4 years"],
    ["Nights and weekends", "Yes, I have 2 weekends a month free"], ["Weekends and holidays", "Yes, worked 40 weekends last year"], ["Business travel", "Yes, I traveled 3 weeks a month for 4 years"], ["Flexibility to travel", "Yes, I traveled 3 weeks a month for 4 years"],
    ["COVID vaccine", "Yes, vaccinated in 2021"], ["Denver", "Yes, I worked in Denver for 9 years"], ["Denver, Colorado", "Yes, I worked in Denver for 9 years"], ["Denver or Boulder", "Yes, I worked in Denver for 9 years"], ["Must be in Denver", "Yes, I worked in Denver for 9 years"],
    ["Close to Denver", "Yes, I worked in Denver for 9 years"], ["3 days a week in Denver", "Yes, I worked in Denver for 9 years"], ["3 weeks a month on the road", "Yes, I drove to 40 client sites a month"], ["I-9 verification", "Yes, I was authorized in 2019"], ["Early start", "Yes, I started at 5am for 3 years"], ["Days only", "Yes, 2 kids so days only"],
    ["Visits to client sites", "Yes, I visited 40 client sites a year"], ["Experience with frequent travel", "Yes, I traveled 3 weeks a month for 4 years"]
  ] as const) assert.deepEqual([typed, factsOf(crediting([typed], [requirement]))], [typed, [""]]);
});
