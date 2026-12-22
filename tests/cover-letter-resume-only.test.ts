import assert from "node:assert/strict";
import test from "node:test";

import { validateCoverLetterClaims, type ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { assembleCoverLetterProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter } from "@/lib/ai/application-document-quality";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";
import { coverLetterPrompt } from "@/prompts/coverLetterPrompt";

// Live comparison, December 2026 (shape only; every name and fact here is invented): 15 of 24 real
// drafts, from three engines, were refused only as "not varied". Their facts were true and all came
// from work history. The prompt called the whole résumé one kind of source, while the check counted
// each résumé section as its own and wanted two. Résumé facts now satisfy the check on their own,
// whichever section they come from; saved lines alone, or profile facts alone, still do not.

const NOT_VARIED = "Cover letter evidence is not varied across the available source context.";
const NOT_ENOUGH = "Cover letter does not use enough distinct available applicant evidence.";

type Job = { header: string; company: string; title: string; startDate: string; endDate: string; bullets: string[] };
const ANALYTICS: Job = {
  header: "Operations Lead | Example Analytics | 2021 – Present",
  company: "Example Analytics", title: "Operations Lead", startDate: "2021", endDate: "Present",
  bullets: ["Reduced review time by 18%.", "Built an incident dashboard for 40 agents."]
};
const RENTALS: Job = {
  header: "Support Lead | Northwind Rentals | 2017 – 2021",
  company: "Northwind Rentals", title: "Support Lead", startDate: "2017", endDate: "2021",
  bullets: ["Coached six new support agents.", "Resolved 40+ rental support tickets a day in Zendesk."]
};
// One person's only job, with enough in it for a whole letter.
const ONLY_JOB: Job = { ...ANALYTICS, bullets: [...ANALYTICS.bullets, "Coached six new support agents.", "Managed 80 partner accounts."] };
// No first-person rule rewords these, so the repair has no résumé fact to add.
const FRAGMENTS_ONLY: Job = { ...ANALYTICS, bullets: ["Escalated urgent customer support tickets in Zendesk.", "Responsible for the weekly rota."] };

// Three projects of one bullet each.
const PROJECTS = ["Built a tide-table app for 300 sailors.", "Designed a bus-route map in Python.", "Launched a campus tool library."];
const SKILLS = ["Zendesk", "SQL"];
const EDUCATION = "BA in History, Example State College, 2016";
const SAVED = [
  "I write clear bug reports with repro steps and logs.",
  "I answer customer tickets within one business day.",
  "I’m based in Riverton, on Pacific Time."
];
const PROFILE = ["Clear weekly status reports", "Calm phone support", "Careful handover notes"];

function payloadOf({ jobs = [ANALYTICS, RENTALS], projects = PROJECTS.slice(0, 1), saved = [], profile = [] }: {
  jobs?: Job[]; projects?: string[]; saved?: string[]; profile?: string[];
} = {}): ApplicationDocumentPayload {
  return buildApplicationDocumentPayload(
    {
      title: "Product Support Specialist",
      company: "Example Software",
      requirements: ["Clear bug reports and incident escalation", "Customer support tickets in Zendesk"],
      description: "Support customers."
    },
    {
      rawText: [
        "Robin Sample", "robin@example.test | +1 555 010 0142 | Riverton", "",
        ...jobs.length ? ["EXPERIENCE", ...jobs.flatMap((job) => [job.header, ...job.bullets.map((bullet) => `• ${bullet}`), ""])] : [],
        "PROJECTS", ...projects.map((project) => `• ${project}`), "",
        "SKILLS", SKILLS.join(", "), "",
        "EDUCATION", EDUCATION
      ].join("\n"),
      summary: "",
      skills: SKILLS,
      achievements: [],
      workHistory: jobs.map(({ header, ...job }) => ({
        ...job, location: null, sourceText: [header, ...job.bullets.map((bullet) => `• ${bullet}`)].join("\n")
      })),
      projects: projects.map((project) => ({ sourceText: `• ${project}`, name: null, description: null, date: null, technologies: [], bullets: [project] })),
      education: [{ sourceText: EDUCATION, institution: "Example State College", credential: "BA", fieldOfStudy: "History", startDate: null, endDate: "2016", details: [] }],
      certifications: []
    },
    { skillsToEmphasize: profile },
    {
      schema: "synthetic", snapshotId: "snapshot", snapshotHash: "hash", unresolvedGapIds: [],
      facts: saved.map((fact, index) => ({ gapId: `gap-${index}`, provenance: "OWNER_ATTESTED", sourceRef: null, fact }))
    }
  );
}

const inFirstPerson = (fact: string) => `I ${fact[0]!.toLocaleLowerCase()}${fact.slice(1)}`;

// A sentence of the letter and the fact it cites. A string is a true sentence.
type Sentence = string | { says: string; cites: string };
const said = (sentence: Sentence) => typeof sentence === "string" ? sentence : sentence.says;

// The engine's letter: each inner list is one paragraph.
function draft(payload: ApplicationDocumentPayload, body: readonly Sentence[][]) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const claimsUsed = body.flat().map((sentence) => {
    const fact = facts.find(({ excerpt }) => typeof sentence === "string"
      ? sentence === excerpt || sentence === inFirstPerson(excerpt) || sentence === `${excerpt}.`
      : sentence.cites === excerpt);
    assert.ok(fact, `synthetic fact for: ${said(sentence)}`);
    return { claim: said(sentence), factId: fact.factId };
  });
  const coverLetter = [
    "Robin Sample\nrobin@example.test | +1 555 010 0142 | Riverton",
    "Dear Example Software Hiring Team,",
    "I am applying for the Product Support Specialist position at Example Software.",
    ...body.map((paragraph) => paragraph.map(said).join(" ")),
    "Thank you for your time and consideration.",
    "Sincerely,\nRobin Sample"
  ].join("\n\n");
  return assembleCoverLetterProviderOutput(payload, { title: "Cover letter", angle: "Support", coverLetter, claimsUsed });
}

const finalize = (payload: ApplicationDocumentPayload, body: readonly Sentence[][]) => finalizeCoverLetter(payload, draft(payload, body));

const refusedWith = (message: string) => (error: { message?: string; details?: { code?: string; fieldPath?: string } }) => {
  assert.equal(error.message, message);
  assert.equal(error.details?.code, "APPLICATION_DOCUMENT_INCOMPLETE");
  assert.equal(error.details?.fieldPath, "claimsUsed");
  return true;
};

// Every sentence is in the letter and cites only this kind of source, and nothing else is cited.
function assertCites(result: ReturnType<typeof finalize>, sentences: readonly string[], source: string) {
  for (const sentence of sentences) {
    assert.ok(result.coverLetter.includes(sentence), `${sentence}\n---\n${result.coverLetter}`);
    const cited = result.claimsUsed.filter(({ claim }) => claim === sentence);
    assert.equal(cited.length, 1, sentence);
    assert.ok(cited[0]!.citations.length > 0 && cited[0]!.citations.every(({ ref }) => ref.startsWith(source)), JSON.stringify(cited));
  }
  assert.equal(result.claimsUsed.length, sentences.length);
}

const [REDUCED, DASHBOARD] = ANALYTICS.bullets.map(inFirstPerson) as [string, string];
const [COACHED, TICKETS] = RENTALS.bullets.map(inFirstPerson) as [string, string];
const TWO_JOBS = [[REDUCED, DASHBOARD], [COACHED, TICKETS]];

test("a letter whose facts all come from two jobs passes", () => {
  const result = finalize(payloadOf(), TWO_JOBS);
  assertCites(result, TWO_JOBS.flat(), "resume.workHistory[");
  assert.deepEqual(coverLetterRemovals(result), []);
});

test("so does one whose facts all come from the person's only job", () => {
  const [first, second, third, fourth] = ONLY_JOB.bullets.map(inFirstPerson) as [string, string, string, string];
  const result = finalize(payloadOf({ jobs: [ONLY_JOB] }), [[first, second], [third, fourth]]);
  assertCites(result, [first, second, third, fourth], "resume.workHistory[0]");
});

test("saved lines and profile skills the letter leaves out do not cost it", () => {
  const result = finalize(payloadOf({ saved: SAVED, profile: PROFILE }), TWO_JOBS);
  assertCites(result, TWO_JOBS.flat(), "resume.workHistory[");
});

test("a new graduate's letter whose facts all come from projects passes", () => {
  const [first, second, third] = PROJECTS.map(inFirstPerson) as [string, string, string];
  const result = finalize(payloadOf({ jobs: [], projects: PROJECTS }), [[first, second], [third]]);
  assertCites(result, [first, second, third], "resume.projects[");
});

// The guard against loosening the rule too far: the résumé has facts, but none the repair can add.
test("a letter of saved lines alone is still refused", () => {
  const payload = payloadOf({ jobs: [FRAGMENTS_ONLY], saved: SAVED });
  assert.throws(() => finalize(payload, [[SAVED[0]!, SAVED[1]!], [SAVED[2]!]]), refusedWith(NOT_VARIED));
});

test("a letter of profile facts alone is still refused", () => {
  const payload = payloadOf({ jobs: [FRAGMENTS_ONLY], profile: PROFILE });
  const [first, second, third] = PROFILE.map((fact) => `${fact}.`) as [string, string, string];
  assert.throws(() => finalize(payload, [[first, second], [third]]), refusedWith(NOT_VARIED));
});

// The letters that pass now get the same truth check as every other: a sentence its fact does not
// support leaves the letter and is reported, and the true ones stay.
for (const [name, invented] of [
  ["an invented sentence given a real fact's ID", { says: "I led a team of 25 engineers.", cites: ANALYTICS.bullets[0]! }],
  ["a true sentence with its number changed", { says: "I reduced review time by 80%.", cites: ANALYTICS.bullets[0]! }],
  ["a true fact credited to the wrong employer", { says: "At Northwind Rentals, I reduced review time by 18%.", cites: ANALYTICS.bullets[0]! }]
] as const) {
  test(`${name} is cut from a letter that cites only work history`, () => {
    const result = finalize(payloadOf(), [[invented, DASHBOARD], [COACHED, TICKETS]]);
    assertCites(result, [DASHBOARD, COACHED, TICKETS], "resume.workHistory[");
    assert.equal(result.coverLetter.includes(invented.says), false);
    assert.doesNotMatch(result.coverLetter, /25 engineers|80%|18%/u);
    assert.deepEqual(coverLetterRemovals(result).map(({ text }) => text), [invented.says]);
  });
}

const INVENTED = [
  { says: "I led a team of 25 engineers.", cites: ANALYTICS.bullets[0]! },
  { says: "I won a national service award.", cites: ANALYTICS.bullets[1]! },
  { says: "I doubled revenue in one year.", cites: RENTALS.bullets[0]! }
];

test("a letter that cites only work history and is all, or nearly all, invented is refused", () => {
  assert.throws(() => finalize(payloadOf(), [INVENTED.slice(0, 2), INVENTED.slice(2)]), refusedWith(NOT_ENOUGH));
  assert.throws(() => finalize(payloadOf(), [INVENTED, [TICKETS]]), refusedWith(NOT_ENOUGH));
});

test("the truth check itself still rejects an invented claim cited to work history", () => {
  const payload = payloadOf();
  assert.throws(
    () => validateCoverLetterClaims(payload, draft(payload, [[INVENTED[0]!, DASHBOARD], [COACHED, TICKETS]])),
    (error: { details?: { code?: string } }) => error.details?.code === "APPLICATION_DOCUMENT_UNSUPPORTED_CLAIM"
  );
});

test("the prompt states the rule the check applies", () => {
  assert.match(coverLetterPrompt, /resume facts alone satisfy this rule, whichever resume section they come from/u);
  assert.match(coverLetterPrompt, /profile or reviewed_evidence facts alone never satisfy this rule/u);
  assert.doesNotMatch(coverLetterPrompt, /applicant facts from at least two provenance kinds/u);
});
