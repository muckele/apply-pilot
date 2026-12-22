import assert from "node:assert/strict";
import test from "node:test";

import { validateCoverLetterClaims, type ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { assembleCoverLetterProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter, validateCoverLetterQuality } from "@/lib/ai/application-document-quality";
import { getCoverLetterLeadLines } from "@/lib/ai/cover-letter-lead-lines";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";
import { coverLetterPrompt } from "@/prompts/coverLetterPrompt";

// Live comparison, December 2026 (shape only; every name and fact here is invented): 15 of 24 real
// drafts, from three engines, were refused only as "not varied". Their facts were true and all came
// from work history. The prompt called the whole résumé one kind of source, while the check counted
// each résumé section as its own and wanted two. Résumé facts now satisfy the check on their own,
// whichever section they come from; saved lines alone, or profile facts alone, still do not. Letters
// let in this way name each employer once, never mix two employers in one paragraph, and never pass to
// another employer's work without naming that employer first.

const NOT_VARIED = "Cover letter evidence is not varied across the available source context.";
const WRONG_EMPLOYER = "Cover letter could read as crediting one employer's work to another. If a job on your résumé has no title, company or dates, add them first.";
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
// Says its own employer in one bullet.
const ROTA = "At Northwind Rentals, managed the weekend rota.";
const I_ROTA = "At Northwind Rentals, I managed the weekend rota.";
const RENTALS_NAMED: Job = { ...RENTALS, bullets: [...RENTALS.bullets, ROTA] };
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

function payloadOf({ jobs = [ANALYTICS, RENTALS], projects = PROJECTS.slice(0, 1), saved = [], profile = [], unsorted = [] }: {
  jobs?: Job[]; projects?: string[]; saved?: string[]; profile?: string[]; unsorted?: string[];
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
        ...unsorted, "PROJECTS", ...projects.map((project) => `• ${project}`), "",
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

const paragraphsOf = (letter: string) => letter.split(/\n\s*\n/u);
const timesIn = (letter: string, line: string) => letter.split(line).length - 1;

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
const [FIRST, SECOND, THIRD, FOURTH] = ONLY_JOB.bullets.map(inFirstPerson) as [string, string, string, string];
const ROTA_SAID = { says: I_ROTA, cites: ROTA };
const TWO_JOBS = [[REDUCED, DASHBOARD], [COACHED, TICKETS]];

test("a letter whose facts all come from two jobs passes", () => {
  const result = finalize(payloadOf(), TWO_JOBS);
  assertCites(result, TWO_JOBS.flat(), "resume.workHistory[");
  assert.deepEqual(coverLetterRemovals(result), []);
});

test("so does one whose facts all come from the person's only job", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB] });
  const result = finalize(payload, [[FIRST, SECOND], [THIRD, FOURTH]]);
  assertCites(result, [FIRST, SECOND, THIRD, FOURTH], "resume.workHistory[0]");
  // The job is named once, not at the start of both paragraphs.
  const [lead] = getCoverLetterLeadLines(payload);
  assert.equal(timesIn(result.coverLetter, lead!.line), 1, result.coverLetter);
  assert.deepEqual(paragraphsOf(result.coverLetter).slice(3, 5), [`${lead!.line} ${FIRST} ${SECOND}`, `${THIRD} ${FOURTH}`]);
  assert.deepEqual(coverLetterRemovals(result), []);
  // Checking the finished letter again changes nothing.
  assert.equal(finalizeCoverLetter(payload, result).coverLetter, result.coverLetter);
});

test("a lead line the engine repeats itself is taken out and reported", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB] });
  const lead = getCoverLetterLeadLines(payload)[0]!.line;
  const written = draft(payload, [[FIRST, SECOND], [THIRD, FOURTH]]);
  const coverLetter = written.coverLetter.replace(FIRST, `${lead} ${FIRST}`).replace(THIRD, `${lead} ${THIRD}`);
  const result = finalizeCoverLetter(payload, { ...written, coverLetter });
  assert.equal(timesIn(result.coverLetter, lead), 1, result.coverLetter);
  assert.deepEqual(coverLetterRemovals(result), [{ text: lead, reason: "misplaced_lead_line" }]);
});

test("a job is named again when another job's paragraph came between", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB, { ...RENTALS, bullets: RENTALS.bullets.slice(1) }] });
  const [only, rentals] = getCoverLetterLeadLines(payload).map(({ line }) => line);
  const result = finalize(payload, [[FIRST, SECOND], [TICKETS], [THIRD, FOURTH]]);
  assert.deepEqual(paragraphsOf(result.coverLetter).slice(3, 6),
    [`${only} ${FIRST} ${SECOND}`, `${rentals} ${TICKETS}`, `${only} ${THIRD} ${FOURTH}`]);
});

// Letters that passed before this change keep every word, the repeated line included.
test("a letter that also cites a project reads as it did before", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB] });
  const lead = getCoverLetterLeadLines(payload)[0]!.line;
  const project = inFirstPerson(PROJECTS[0]!);
  const result = finalize(payload, [[FIRST, SECOND], [THIRD, FOURTH], [project]]);
  assert.deepEqual(paragraphsOf(result.coverLetter).slice(3, 6), [`${lead} ${FIRST} ${SECOND}`, `${lead} ${THIRD} ${FOURTH}`, project]);
});

// Grouped by employer this letter has one paragraph of "I …" sentences where the writing check wants
// two, so the engine's own order is checked next, where the 18% reads as Northwind's.
test("a true fact that reads as another employer's is refused", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB, RENTALS_NAMED] });
  assert.throws(() => finalize(payload, [[ROTA_SAID, FIRST, SECOND], [FOURTH, TICKETS]]), refusedWith(WRONG_EMPLOYER));
});

// A job with one of these missing has no lead line, so nothing would tell its paragraph from the
// one before it.
for (const [missing, field] of [["title", "title"], ["company", "company"], ["start date", "startDate"], ["end date", "endDate"]] as const) {
  test(`work of a job with no ${missing} is refused after another employer's`, () => {
    const payload = payloadOf({ jobs: [ANALYTICS, { ...RENTALS, [field]: "" }] });
    assert.throws(() => finalize(payload, TWO_JOBS), refusedWith(WRONG_EMPLOYER));
  });
}

test("a first paragraph that names no employer reads as no one else's", () => {
  const payload = payloadOf({ jobs: [{ ...ANALYTICS, startDate: "" }, RENTALS] });
  const [rentals] = getCoverLetterLeadLines(payload);
  assert.deepEqual(paragraphsOf(finalize(payload, TWO_JOBS).coverLetter).slice(3, 5),
    [`${REDUCED} ${DASHBOARD}`, `${rentals!.line} ${COACHED} ${TICKETS}`]);
});

// Grouped by employer these letters are refused for their paragraphs, so the engine's order decides.
test("a job with no lead line is named by its first sentence, and the next job is named again", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB, { ...RENTALS_NAMED, startDate: "" }] });
  const lead = getCoverLetterLeadLines(payload)[0]!.line;
  const result = finalize(payload, [[FIRST, SECOND], [ROTA_SAID, TICKETS], [THIRD, FOURTH]]);
  assert.deepEqual(paragraphsOf(result.coverLetter).slice(3, 6),
    [`${lead} ${FIRST} ${SECOND}`, `${I_ROTA} ${TICKETS}`, `${lead} ${THIRD} ${FOURTH}`]);
  // Named only by a later sentence, the first one still reads as the other employer's.
  assert.throws(() => finalize(payload, [[FIRST, SECOND], [TICKETS, ROTA_SAID], [THIRD, FOURTH]]), refusedWith(WRONG_EMPLOYER));
});

test("going back to a job with no lead line is refused too", () => {
  const payload = payloadOf({ jobs: [{ ...ONLY_JOB, startDate: "" }, RENTALS] });
  // TICKETS alone: both jobs have COACHED's words, so with it the middle paragraph would mix the two.
  assert.throws(() => finalize(payload, [[FIRST, SECOND], [TICKETS], [THIRD, FOURTH]]), refusedWith(WRONG_EMPLOYER));
});

test("an employer's name counts as written, or in any case after \"at\", but ordinary words are not a name", () => {
  const after = (company: string, bullets: string[], sentence: string) => finalize(
    payloadOf({ jobs: [ANALYTICS, { ...RENTALS, company, startDate: "", bullets }] }),
    [[REDUCED, DASHBOARD], [{ says: sentence, cites: bullets[0]! }, inFirstPerson(bullets[1]!)]]);
  const shouted = "At NORTHWIND RENTALS, I managed the weekend rota.";
  assert.ok(after("Northwind Rentals", [shouted.replace("I ", ""), RENTALS.bullets[0]!], shouted).coverLetter.includes(shouted));
  const atBeacon = "At Beacon, I managed the weekend rota.";
  assert.ok(after("Beacon", [atBeacon.replace("I ", ""), RENTALS.bullets[0]!], atBeacon).coverLetter.includes(atBeacon));
  const frontDesk = "I managed the Northwind Rentals front desk.";
  assert.ok(after("Northwind Rentals", [frontDesk.replace("I m", "M"), RENTALS.bullets[0]!], frontDesk).coverLetter.includes(frontDesk));
  assert.throws(() => after("Beacon", ["Managed 80 beacon installs.", RENTALS.bullets[0]!], "I managed 80 beacon installs."), refusedWith(WRONG_EMPLOYER));
  // A one-word name can be a product, or an ordinary word after "at": only as written, and after "at".
  assert.throws(() => after("Beacon", ["Managed Beacon renewals.", RENTALS.bullets[0]!], "I managed Beacon renewals."), refusedWith(WRONG_EMPLOYER));
  assert.throws(() => after("Target", ["Kept support costs at target for two years.", RENTALS.bullets[0]!], "I kept support costs at target for two years."), refusedWith(WRONG_EMPLOYER));
  assert.throws(() => after("Best Buy", ["Managed the best buy display.", RENTALS.bullets[0]!], "I managed the best buy display."), refusedWith(WRONG_EMPLOYER));
});

test("two roles at one employer share a paragraph only when it names the employer", () => {
  const promoted: Job = { ...RENTALS, header: "Support Agent | Northwind Rentals | 2015 – 2017", title: "Support Agent", startDate: "2015", endDate: "2017", bullets: ["Managed 80 partner accounts."] };
  const payload = payloadOf({ jobs: [ANALYTICS, RENTALS, promoted] });
  const leads = getCoverLetterLeadLines(payload).map(({ line }) => line);
  assert.throws(() => finalize(payload, [[REDUCED, DASHBOARD], [COACHED, TICKETS, FOURTH]]), refusedWith(WRONG_EMPLOYER));
  // Written as a paragraph per role, each opens with its own lead line.
  const perRole = finalize(payload, [[REDUCED, DASHBOARD], [COACHED, TICKETS], [FOURTH]]);
  assert.deepEqual(paragraphsOf(perRole.coverLetter).slice(3, 6),
    [`${leads[0]} ${REDUCED} ${DASHBOARD}`, `${leads[1]} ${COACHED} ${TICKETS}`, `${leads[2]} ${FOURTH}`]);
  // A sentence that names the employer opens the paragraph they share.
  const named = finalize(payloadOf({ jobs: [ANALYTICS, RENTALS_NAMED, promoted] }), [[REDUCED, DASHBOARD], [COACHED, TICKETS, FOURTH, ROTA_SAID]]);
  assert.deepEqual(paragraphsOf(named.coverLetter).slice(3, 5), [`${leads[0]} ${REDUCED} ${DASHBOARD}`, `${I_ROTA} ${COACHED} ${TICKETS} ${FOURTH}`]);
});

// The document diagnostics and the review bundle call the check itself, with no finalizer.
test("the check on its own applies the same rule", () => {
  const payload = payloadOf({ jobs: [ONLY_JOB, RENTALS] });
  const check = (body: readonly Sentence[][]) => validateCoverLetterQuality(payload, validateCoverLetterClaims(payload, draft(payload, body)));
  assert.doesNotThrow(() => check([[FIRST, SECOND], [THIRD, FOURTH]]));
  assert.throws(() => check([[FIRST, TICKETS], [SECOND, FOURTH]]), refusedWith(WRONG_EMPLOYER));
});

// Lines the résumé reader left outside every section carry no employer, so nothing shows whether
// a paragraph mixes two.
test("a letter of résumé lines that belong to no section is still refused", () => {
  const payload = payloadOf({ jobs: [], unsorted: [...ANALYTICS.bullets, ...RENTALS.bullets] });
  assert.throws(() => finalize(payload, TWO_JOBS), refusedWith(NOT_VARIED));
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
  assert.match(coverLetterPrompt, /resume facts alone satisfy the variety part of this rule, whichever resume section they come from/u);
  assert.match(coverLetterPrompt, /profile or reviewed_evidence facts alone never satisfy this rule/u);
  assert.doesNotMatch(coverLetterPrompt, /applicant facts from at least two provenance kinds/u);
});
