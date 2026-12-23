import assert from "node:assert/strict";
import test from "node:test";

import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import {
  applicationDocumentAtomicStrings,
  assembleCoverLetterProviderOutput,
  assembleTailoredResumeProviderOutput,
  buildApplicationDocumentFactCatalog
} from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter, finalizeTailoredResume } from "@/lib/ai/application-document-quality";
import { typedSentences } from "@/lib/ai/must-have-lines";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";
import { onlyTellsExperience } from "@/lib/saved-answers/screen";

// Live bug, 2026-12-22 (every name and fact here is invented): the built-in sentence splitter ends a
// sentence at the full stop in "St. Example's Clinic", so "At St." and "Example's Clinic, I trained …"
// were two facts. The catalog lists equal facts once, so the next line that opened "At St." lost its
// opening, or it moved to another job's paragraph, and a résumé could hold "Example's Clinic." alone.

const WHOLE = [
  "At St. Example's Clinic, I trained 12 nurses.",
  "At St. Example’s Clinic I trained 12 nurses.",
  "At st. Example's Clinic, I trained 12 nurses.",
  "AT ST. EXAMPLE'S CLINIC, I TRAINED 12 NURSES.",
  "Support Lead | St. Example's Clinic | 2019 – 2021",
  "Support Lead, St. Example's Clinic",
  "Medic, U.S. Army, 2010 – 2014",
  "In the U.S. Army I led 9 soldiers.",
  "Managed 40 contracts for the U.S. Government.",
  "At the U.S. Department of Labor I filed 40 forms a day.",
  "At Example Inc. (Riverton) I trained 12 nurses.",
  "I worked at Mount St. Example Hospital for 2 years.",
  "At Mount St. Example, I trained 12 nurses.",
  "I assisted Dr. Reed with 40 surgeries.",
  "Assisted Dr. Sample on 3 trials.",
  "I assisted Mr. Sample and Mrs. Sample with 40 forms.",
  "St. Example's Clinic hired me to train 12 nurses.",
  "Dr. Sample hired me to run 14 trials.",
  "Mr. Sample and I ran 3 trials.",
  "U.S. Example Bank gave me an award in 2020.",
  "Managed a warehouse of 120,000 Sq. Ft.",
  "Ran the shop on Example Jr. Dr.",
  "I taught 40 students a term at St. Example School.",
  "Ran intake at Mt. Example Hospital.",
  "At Ft. Sample, I led 9 soldiers.",
  "Sr. Support Engineer | Contoso | 2019 – 2021",
  "At Example Inc. I trained 12 agents.",
  "While at Example Corp. I trained 12 agents.",
  "In 2021 at Example, Inc. I trained 12 agents.",
  "While working at Example Inc. I trained 12 agents.",
  "When I worked at Example Inc. I trained 12 agents.",
  "As a lead at Example Inc. I trained 12 agents.",
  "I trained 12 nurses at Example Inc. (Riverton) for 3 years.",
  "Support Lead, Example Inc. (Riverton)",
  "I trained 12 agents at Example Co. Ltd.",
  "Since 2019 at Example Inc. I trained 12 agents.",
  "As a Support Lead at Example Inc. I trained 12 agents.",
  "During my time at Example Inc. I trained 12 agents.",
  "While I was a lead at Example Inc. I trained 12 agents.",
  "While assisting Dr. Sample, I ran 3 trials.",
  "At U.S. Example Bank, I opened 40 accounts.",
  "I opened 40 accounts at U.S. Example Bank for 2 years.",
  "I filed 300 forms for the U.S. Department of Examples.",
  "I served 4 years in the U.S. Army.",
  "I served in the U.S. Army from 2010 to 2014.",
  "I was a U.S. Army medic for 8 years.",
  "In the U.S. Army, I led 9 soldiers.",
  "Teller | U.S. Example Bank | 2019 – 2021",
  "Support Lead, St. Example, 2019 – 2021",
  "Support Lead at Example Inc. (2019 – 2021)",
  "I am a U.S. Navy veteran with 8 years of service.",
  "In the U.S. I trained 12 agents.",
  "At Mt. Cook Hospital, I trained 12 nurses.",
  "At J. P. Example & Co., I closed 25 deals a month.",
  "I folded shirts at J. Example for 2 years."
];

// Where one of these does end a sentence, the two sentences stay two.
const APART: ReadonlyArray<readonly [string, string]> = [
  ["I trained 12 agents at Example Inc.", "I closed 25 deals a month."],
  ["Trained 12 agents at Example Inc.", "Closed 25 deals a month."],
  ["I trained 12 agents at Example Inc.", "At Contoso, I closed 25 deals a month."],
  ["I trained 12 agents at Example Inc.", "Contoso Sales playbooks were adopted by 80 agents."],
  ["I trained 12 agents at Example Inc.", "Northwind Rentals hired me in 2021."],
  ["I managed 40 accounts across the U.S.", "I closed 25 deals a month."],
  ["I managed 40 accounts across the U.S.", "Customers rated me 4.9 out of 5."],
  ["I managed 40 accounts across the U.S.", "Contoso Sales playbooks were adopted by 80 agents."],
  ["I managed 40 accounts across the U.S.", "Previously, I closed 25 deals a month."],
  ["I managed 40 accounts across the U.S.", "Led Contoso for 2 years."],
  ["I ran the shop on Main St.", "I hired 6 cooks."],
  ["I ran the shop on Main St.", "Managed 4 staff."],
  ["I ran the shop on Main St.", "Customers loved it."],
  ["I ran the shop on 5th St.", "Hired 6 cooks."],
  ["I delivered to 40 Example Dr.", "Drove 90 miles a day."],
  ["Main St.", "Managed 4 staff."],
  ["I coached Robin Sample Jr.", "I hired 6 cooks."],
  ["At Contoso, coached Robin Reed Jr.", "Repaired 14 pumps a week."],
  ["I wrote firmware in C.", "Python came next."],
  // Review of this fix, 2026-12-22: an illness, a degree, a state or work hours were read as a title.
  ["Cared for 25 patients with MS.", "Trained 12 aides."],
  ["Cared for 25 patients with MS.", "HIPAA training for 12 aides."],
  ["Completed an MS.", "Taught 40 students a term."],
  ["Ran a clinic in Jackson, MS.", "Trained 12 nurses."],
  ["Ran a clinic in Jackson, Ms.", "Home Health Aide for 3 years."],
  ["Installed 14 pumps in Billings, MT.", "Contoso Sales gave me an award."],
  ["Generated $2M in rev.", "Managed 40 accounts."],
  ["Owned backups and DR.", "Migrated 14 services."],
  ["Worked FT.", "Managed 4 clerks."],
  ["Promoted from Jr. to Sr.", "Managed 4 staff."],
  ["Handled intake for Dr.", "Managed 40 charts a day."],
  ["Ran the shop on main St.", "Customers loved it."],
  ["Ran the kitchen at 12 Main St.", "Use Salesforce and HubSpot for 6 reports a week."],
  ["Moved 90 loads a week across the U.S.", "Customs approved 14 shipments the first time."],
  ["Kept books for 30 clients across the U.S.", "Bank reconciliations took 2 days a month."],
  ["Counseled 40 clients a week in the U.S.", "Veterans made up 15 of them."],
  ["Sold to 40 accounts across the U.S.", "Government accounts grew 14%."],
  ["Sold to 40 bases across the U.S.", "Army and Navy contracts grew 14%."],
  ["Sell to 40 accounts across the U.S.", "Use Salesforce and HubSpot for 6 reports a week."],
  ["Support 40 stores across the U.S.", "Train Contoso Sales on 12 tools."],
  ["Haul 40 loads a month in the U.S.", "Hold TWIC and Hazmat since 2019."],
  ["Moved 90 loads a week across the U.S.", "(Customs approved 14 shipments.)"],
  ["Programmed 14 controllers in C.", "SQL Server and Python for reports."],
  ["Trained 12 agents for C.", "SQL Server and Python for reports."],
  ["Worked as an R.N.", "Charge Nurse on 3 night shifts a week."],
  // Second review: "Co-led" was read as "Co.", a job title as a place, and what follows as a name.
  ["Managed 40 accounts at Example Inc.", "Co-led 4 hiring drives."],
  ["Audited 14 shops in Denver, CO.", "Co-managed 6 staff."],
  ["Trained 12 agents at Example Inc.", "LLC filings took 2 days."],
  ["Trained 12 agents at Example Inc.", "Inc. 5000 list in 2020."],
  ["Managed 14 staff at Example Motor Co.", "Inc. 5000 honoree in 2021."],
  ["Managed 14 staff at Example Motor Co.", "Inc. named us a top workplace in 2021."],
  ["Sold to 40 accounts across the U.S.", "Government accounts grew 14%."],
  ["Served 6 years in the U.S.", "Government and state contracts grew 14%."],
  ["Trained 12 agents at Example Inc.", "(Promoted 2019)"],
  ["Sold to 40 bases across the U.S.", "Army, Navy and state contracts grew 14%."],
  ["Since 2019, Support Lead at Example Inc.", "Managed 40 accounts."],
  ["Since 2019, Support Lead at Example Inc.", "I managed 40 accounts."],
  ["Since 2019, Owner of Example Landscaping Co.", "Not certified in Salesforce."],
  ["In charge of 40 accounts at Example Inc.", "I trained 12 agents."],
  ["At Example Inc.", "Managed 40 accounts."],
  ["Moved 90 loads a week in the U.S.", "Army veteran with 8 years of service."],
  ["Delivered 90 packages a day on Main St.", "Commercial Driver's License since 2015."],
  ["Ran the clinic on Main St.", "Master's Degree in Nursing."],
  ["Studied at 40 Oak Dr.", "Dean's List in 2019."],
  ["Ran the shop on Cook St.", "Customers rated it 4.9 out of 5."],
  ["Ran the shop on Mildred St.", "Customers rated it 4.9 out of 5."],
  ["Regional Sales Lead, U.S.", "Willing to relocate."],
  ["Site Lead, Billings, Mt.", "Willing to relocate."],
  ["Moved 90 loads a week across the U.S.", "Cross-trained 12 aides."],
  ["During my degree I worked at Example Inc.", "I trained 12 agents."],
  ["While at Contoso I trained 12 agents for Example Inc.", "I closed 25 deals a month."],
  ["As a student we built 4 apps for Example Inc.", "I closed 25 deals a month."],
  ["As a lead trained 12 agents at Example Inc.", "I closed 25 deals a month."],
  ["When promoted led 12 agents at Example Inc.", "I closed 25 deals a month."],
  ["I am good at C.", "SQL Server and Python for 3 years."],
  ["Ran the shop on spring St.", "Customers loved it."],
  // Third review: what follows "for U.S." or "for K." is no proof of a name.
  ["Managed payroll for U.S.", "Team Lead since 2019."],
  ["Led sales for U.S.", "President's Club in 2020."],
  ["Covered U.S.", "Night Shift Lead for 3 years."],
  ["Regional Sales Lead | U.S.", "Willing to relocate."],
  ["I am authorized to work in the U.S.", "Citizen."],
  ["Managed 14 bank accounts in the U.S.", "Treasury, tax and audit work for 3 years."],
  ["Sold to 40 bases in the U.S.", "Army and state contracts grew 14%."],
  ["Maintained 14 lines at Example Inc.", "PLC, HMI and robot repair for 3 years."],
  ["Taught reading for K.", "Summer School Teacher since 2020."],
  ["Cared for Mrs. C.", "Family Support Volunteer since 2020."],
  ["Licensed in Ms.", "Commercial Driver since 2015."],
  // Fourth review: X is an employer, and "Mt." may be a state.
  ["I managed 40 accounts at X.", "Willing to relocate."],
  ["Managed ad accounts at X.", "Quota of $2M in 2020."],
  ["Drove loads in Idaho and Mt.", "Average of 40 loads a week."],
  ["Trained 12 nurses at Example Inc.", "(Riverton) Willing to relocate."],
  // A half-told sentence, which is removed, must not take the true one after it along.
  ["I ran it at St.", "I closed 25 deals a month."],
  ["I ran it at St.", "At Contoso, I closed 25 deals a month."],
  ["Ran it at St.", "Closed 25 deals a month."],
  ["I trained 12 nurses.", "I hired 6 cooks."]
];

test("a name with an abbreviation in it is one fact", () => {
  for (const line of WHOLE) {
    assert.deepEqual(applicationDocumentAtomicStrings(line), [line]);
    assert.deepEqual(typedSentences(line), [line]);
  }
});

test("an abbreviation that ends its sentence still ends it", () => {
  for (const [first, second] of APART) {
    assert.deepEqual(applicationDocumentAtomicStrings(`${first} ${second}`), [first, second]);
    assert.deepEqual(typedSentences(`${first} ${second}`), [first, second]);
  }
  assert.deepEqual(applicationDocumentAtomicStrings("Nurse, St.\nExample hired me."), ["Nurse, St.", "Example hired me."]);
});

// Fourth review: the catalog reads a saved line alone, the letter reads it after another sentence. Were
// they cut differently, the letter would lose it.
test("a sentence is cut the same whatever stands before it", () => {
  const sentences = [...WHOLE, ...APART.map(([, second]) => second)].filter((line) => /[.]$/u.test(line) && !/^(?:Army|Citizen|I ran 3|Navy)/u.test(line));
  for (const before of ["I answered 40 calls a day.", "I ran support for SQL.", "I cut costs by 4%.", "I moved to NY.", "I wrote firmware in C.", "I trained 12 agents at Example Inc.", "I ran the shop on Main St.", "I managed a warehouse of 120,000 Sq. Ft."]) {
    for (const sentence of sentences) assert.deepEqual(typedSentences(`${before} ${sentence}`), [before, sentence]);
  }
  const [calls, clinic] = ["I answered 40 calls a day.", "St. Example's Clinic hired me to train 12 nurses."];
  for (const [saved, written] of [[[calls, clinic], [calls, clinic]], [[`${calls} ${clinic}`], [clinic, calls]]] as const) {
    assert.ok(finish(payloadOf(saved), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), ...written]]).body.join(" ").includes(clinic));
  }
  // After ";" too: "R.", "U.S." and "Mt." end a list there.
  for (const pair of [["Built reports with Excel; SQL; R.", "Tableau dashboards for 40 users."], ["Sold in Canada; Mexico; U.S.", "Team Lead since 2019."], ["Moved 40 loads a week in Idaho; Mt.", "Willing to relocate."]]) assert.deepEqual(typedSentences(pair.join(" ")), pair);
});

// The built-in splitter cuts "Sq." from "Ft.", so "Ft." stands alone and is no name.
test("a sentence after two abbreviations stays whole and stays in the letter", () => {
  for (const first of ["Managed a warehouse of 120,000 Sq. Ft.", "Installed 400 Lin. Ft.", "Cleaned homes up to 4,000 sq. Ft.", "Cut 12,000 Bd. Ft.", "Ran the shop on Example Jr. Dr.", "Ran the shop on M.L.K. Dr.", "Worked in Bldg. C.", "Lived in Washington, D. C."]) {
    for (const second of ["Supervised 14 associates.", "Customers rated me 4.9 out of 5."]) assert.equal(applicationDocumentAtomicStrings(`${first} ${second}`).at(-1), second);
  }
  const supervised = "I supervised 14 associates.";
  const saved = `I managed a warehouse of 120,000 Sq. Ft. ${supervised}`;
  assert.ok(finish(payloadOf([saved]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), saved]]).body.join(" ").includes(supervised));
});

test("a sentence after a name with an abbreviation is its own fact", () => {
  assert.deepEqual(applicationDocumentAtomicStrings("I trained 12 nurses. At St. Example's Clinic, I hired 6 cooks. St. Example's Clinic gave me an award. I closed 25 deals."),
    ["I trained 12 nurses.", "At St. Example's Clinic, I hired 6 cooks.", "St. Example's Clinic gave me an award.", "I closed 25 deals."]);
  assert.deepEqual(typedSentences("I served in the U.S. Army and led 9 soldiers. I closed 25 deals."), ["I served in the U.S. Army and led 9 soldiers.", "I closed 25 deals."]);
});

// Saved answers are cut with the same splitter: work at such an employer can be kept for other jobs, and
// what follows an abbreviation is still read on its own, so "Willing to relocate." is never kept.
test("a saved answer is screened sentence by sentence around an abbreviation", () => {
  assert.equal(onlyTellsExperience("At St. Example's Clinic, I trained 12 nurses."), true);
  for (const text of ["Cared for 25 patients with MS. Willing to relocate.", "Ran 40 loads a week to Billings, MT. Authorized to work in Canada.",
    "Grew $2M in rev. Based in Riverton.", "I ran intake at St. Example's Clinic. Willing to relocate.", "Since 2019, Support Lead at Example Inc. Willing to relocate.",
    "Since 2019, Owner of Example Landscaping Co. Not certified in Salesforce.", "Ran the clinic on Main St. Driver's License since 2015.", "Regional Sales Lead, U.S. Willing to relocate.",
    "Regional Sales Lead for U.S. Willing to relocate.", "Regional Sales Lead | U.S. Willing to relocate.", "Managed a warehouse of 120,000 Sq. Ft. Willing to relocate."]) assert.equal(onlyTellsExperience(text), false, text);
});

// So an invented mix of the two is not printed.
test("a résumé line can't mix two sentences around an abbreviation", () => {
  for (const [bullet, mixed] of [["Cared for 25 patients with MS. Trained 12 aides.", "Trained 25 patients with MS."], ["Generated $2M in rev. Managed 40 accounts.", "Managed $2M in rev."],
    ["Promoted from Jr. to Sr. Managed 4 staff.", "Promoted 4 staff from Jr. to Sr."], ["Trained 12 agents at Example Inc. Co-founded a support guild of 30 people.", "Co-founded Example Inc."],
    ["Moved 90 loads a week in the U.S. Army veteran with 8 years of service.", "Moved 90 loads a week in the U.S. Army."], ["Delivered 90 packages a day on Main St. Commercial Driver's License since 2015.", "Delivered 90 packages a day since 2015."],
    ["Managed payroll for U.S. Team Lead since 2019.", "Managed payroll since 2019."], ["Maintained 14 lines at Example Inc. PLC, HMI and robot repair for 3 years.", "Maintained 14 lines at Example Inc. for 3 years."], ["Moved 90 loads a week across the U.S. Customs approved 14 shipments.", "Moved 14 shipments a week across the U.S."]] as const) {
    const lines = tailor(payloadOf([], { bullets: [bullet] }), [bullet], [], { [bullet]: mixed });
    assert.ok(!lines.includes(`• ${mixed}`), lines.join("\n"));
  }
});

const REVIEW = "Reduced review time by 18%.";
const DASHBOARD = "Built an incident dashboard for 40 agents.";
const ACCOUNTS = "Managed 80 partner accounts.";
const TICKETS = "Resolved 40+ rental support tickets a day in Zendesk.";
const RENTALS_LEAD = "From 2017 to 2021, I was Account Manager at Northwind Rentals.";
const I = (fact: string) => `I ${fact[0]!.toLocaleLowerCase()}${fact.slice(1)}`;
// The names people write, as they open a sentence.
const EMPLOYERS = ["St. Example's Clinic", "Mt. Example Hospital", "Ft. Example Depot", "U.S. Example Bank", "Dr. Example Dental", "Example Inc.", "J. Example & Co."];

function payloadOf(saved: readonly string[], { company = "Contoso", bullets = [], mustHave = false, mark = "•", between = " | " }: { company?: string; bullets?: string[]; mustHave?: boolean; mark?: string; between?: string } = {}): ApplicationDocumentPayload {
  const job = (title: string, name: string, startDate: string, endDate: string, own: string[]) => ({
    sourceText: [`${title}${between}${name}${between}${startDate} – ${endDate}`, ...own.map((bullet) => `${mark} ${bullet}`)].join("\n"),
    company: name, title, location: null, startDate, endDate, bullets: own
  });
  const jobs = [job("Support Lead", company, "2021", "Present", [REVIEW, DASHBOARD, ...bullets]), job("Account Manager", "Northwind Rentals", "2017", "2021", [ACCOUNTS, TICKETS])];
  const requirements = ["Customer support tickets in Zendesk", ...mustHave ? saved.map((_, index) => `Experience with task ${index}`) : []];
  return buildApplicationDocumentPayload(
    { title: "Product Support Specialist", company: "Example Software", requirements, description: "Support customers." },
    {
      rawText: ["Robin Sample", "robin@example.test | Riverton", "", "EXPERIENCE", ...jobs.map(({ sourceText }) => sourceText)].join("\n"),
      summary: "", skills: [], achievements: [], workHistory: jobs, projects: [], education: [], certifications: []
    },
    { skillsToEmphasize: [] },
    {
      schema: "synthetic", snapshotId: "snapshot", snapshotHash: "hash", unresolvedGapIds: [],
      facts: saved.map((fact, index) => ({ gapId: `gap-${index}`, provenance: "OWNER_ATTESTED", sourceRef: null, fact }))
    },
    { citations: [], mustHaveLines: mustHave ? saved.map((line, index) => ({ requirement: `Experience with task ${index}`, lines: [line] })) : [] },
    { leaveOutAnswers: true }
  );
}

const letterOf = (body: readonly string[][]) => [
  "Robin Sample\nrobin@example.test | Riverton",
  "Dear Example Software Hiring Team,",
  "I am applying for the Product Support Specialist position at Example Software.",
  ...body.map((paragraph) => paragraph.join(" ")),
  "Thank you for your time and consideration.",
  "Sincerely,\nRobin Sample"
].join("\n\n");

// The engine cites the fact of each sentence that is one, else the longest one the sentence holds.
function finish(payload: ApplicationDocumentPayload, body: readonly string[][]) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const claimsUsed = body.flat().flatMap((claim) => {
    const fact = facts.find(({ excerpt }) => excerpt === claim || I(excerpt) === claim) ??
      facts.filter(({ excerpt }) => claim.includes(excerpt)).sort((left, right) => right.excerpt.length - left.excerpt.length)[0];
    return fact ? [{ claim, factId: fact.factId }] : [];
  });
  const letter = finalizeCoverLetter(payload, assembleCoverLetterProviderOutput(payload, { title: "Cover letter", angle: "Support", coverLetter: letterOf(body), claimsUsed }));
  return { letter, body: letter.coverLetter.split("\n\n").slice(3, -2) };
}

test("two saved lines that open with the same name both keep it", () => {
  for (const employer of EMPLOYERS) {
    for (const comma of [",", ""]) {
      const [nurses, aides] = [`At ${employer}${comma} I trained 12 nurses.`, `At ${employer}${comma} I scheduled 40 aides a week.`];
      const { letter, body } = finish(payloadOf([nurses, aides]), [[I(REVIEW), I(DASHBOARD)], [nurses, aides]]);
      assert.deepEqual(body.slice(1), [`${nurses} ${aides}`]);
      assert.deepEqual(coverLetterRemovals(letter), []);
    }
  }
});

test("a résumé bullet and a saved line that open with the same name both keep it", () => {
  for (const employer of EMPLOYERS) {
    const bullet = `At ${employer}, trained 12 nurses.`;
    const [nurses, aides] = [`At ${employer}, I trained 12 nurses.`, `At ${employer}, I scheduled 40 aides a week.`];
    const other = finish(payloadOf([aides], { bullets: [bullet] }), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), aides, I(ACCOUNTS)]]);
    assert.ok(other.body.some((paragraph) => paragraph.includes(aides)), other.body.join("\n\n"));
    assert.ok(!other.body.some((paragraph) => /\bAt [^ ]+$/u.test(paragraph)), other.body.join("\n\n"));
    const both = finish(payloadOf([aides], { company: employer, bullets: [bullet] }), [[I(REVIEW), I(DASHBOARD), nurses], [aides, I(TICKETS), I(ACCOUNTS)]]);
    assert.ok(both.body.some((paragraph) => paragraph.includes(nurses) && paragraph.includes(aides)), both.body.join("\n\n"));
    assert.ok(both.body.includes(`${RENTALS_LEAD} ${I(TICKETS)} ${I(ACCOUNTS)}`), both.body.join("\n\n"));
    assert.deepEqual(coverLetterRemovals(both.letter), []);
  }
});

// The cache keeps the engine's draft with the facts it cited, and today's checks run on it again.
test("a draft written when the name was two facts keeps its sentences whole", () => {
  const [nurses, aides] = ["At St. Example's Clinic, I trained 12 nurses.", "At St. Example's Clinic, I scheduled 40 aides a week."];
  const payload = payloadOf([nurses, aides]);
  const cite = (claim: string, ref: string, excerpt: string) => ({ claim, citations: [{ ref, excerpt }] });
  const letter = finalizeCoverLetter(payload, {
    title: "Cover letter", angle: "Support", coverLetter: letterOf([[I(REVIEW), I(DASHBOARD)], [nurses, aides]]),
    claimsUsed: [
      cite(I(REVIEW), "resume.workHistory[0]", REVIEW), cite(I(DASHBOARD), "resume.workHistory[0]", DASHBOARD),
      cite("At St.", "reviewedEvidence.facts[0].fact", "At St."),
      cite(nurses, "reviewedEvidence.facts[0].fact", "Example's Clinic, I trained 12 nurses."),
      cite(aides, "reviewedEvidence.facts[1].fact", "Example's Clinic, I scheduled 40 aides a week.")
    ]
  });
  assert.equal(letter.coverLetter.split("\n\n")[4], `${nurses} ${aides}`);
});

test("two different names that open alike are two jobs", () => {
  const [nurses, desk] = ["At St. Example's Clinic, I trained 12 nurses.", "I ran the front desk."];
  const cooked = "At St. Sample's Home, I cooked for 60 residents.";
  const { body } = finish(payloadOf([`${nurses} ${desk}`, cooked]), [[I(REVIEW), I(DASHBOARD)], [nurses, cooked, desk]]);
  assert.deepEqual(body.slice(1), [`${nurses} ${cooked}`, desk]);
});

test("a company is the same job wherever its name stands in the sentence", () => {
  for (const company of ["Globex Inc.", "Globex Co.", "St. Globex Corp."]) {
    const [trained, desk] = [`I trained 12 agents at ${company}`, "I ran the front desk."];
    const hired = `At ${company}, I hired 6 technicians.`;
    const { body } = finish(payloadOf([`${trained} ${desk}`, hired]), [[I(REVIEW), I(DASHBOARD)], [trained, hired, desk]]);
    assert.deepEqual(body.slice(1), [[trained, hired, desk].join(" ")]);
  }
});

// Fifth review: these names are still cut, and the second half has no source of its own. The letter ended up
// saying "In the U.S. I wrote 9 guides.", which nobody wrote.
test("a letter with a name that stays cut is still finished, without its first half", () => {
  for (const place of ["At Example & Co. LLC", "Since 2019 at Example Corp. USA", "In the U.S. Senate"]) {
    const { body } = finish(payloadOf([`${place}, managed 40 accounts.`, "I wrote 9 guides."]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), `${place}, I managed 40 accounts.`, "I wrote 9 guides."]]);
    assert.ok(body.some((sentences) => sentences.startsWith("I wrote 9 guides.") || sentences.includes("Zendesk. I wrote 9 guides.")), body.join("\n\n"));
  }
});

// Sixth review: each first half is judged by itself, not by what follows it at that moment.
test("two such sentences in a row, or one before a repeated line, leave no first half behind", () => {
  const [accounts, aides, guides] = ["At Example & Co. LLC, I managed 40 accounts.", "At Example & Co. LLC, I trained 12 aides.", "I wrote 9 guides."];
  const agents = "At Contoso, I trained 14 agents.";
  const saved = [accounts, aides].map((line) => line.replace("I ", ""));
  for (const [facts, body] of [
    [[...saved, guides], [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), accounts, aides, guides]]],
    [[saved.join(" "), guides], [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), accounts, aides, guides]]],
    [[saved[0]!, agents, guides], [[I(REVIEW), I(DASHBOARD), agents], [I(TICKETS), accounts, agents, guides]]]
  ] as const) {
    const text = finish(payloadOf(facts), body.map((paragraph) => [...paragraph])).body.flat().join(" ");
    assert.ok(text.includes(guides) && !text.includes("Example & Co."), text);
  }
});

// Seventh review: "…, then at Example Inc." and "I managed …" are two facts, and each is backed. Split at
// its comma, the first one ended in "At Example Inc.", which reads as one sentence with "I managed …" and
// had no source of its own, so the whole letter was refused.
test("a letter is finished when two backed parts read as one sentence", () => {
  for (const name of ["Example Inc.", "Example, Inc.", "Example Co.", "Example & Co.", "Example & Co. LLC", "Example Corp. USA", "Contoso"]) {
    for (const link of [", then at", ", while at", ", but at", "; at"]) {
      const line = `I trained 12 agents at Northwind${link} ${name} I managed 40 accounts.`;
      for (const payload of [payloadOf([line, "I wrote 9 guides."]), payloadOf(["I wrote 9 guides."], { bullets: [line] })]) {
        for (const written of [[line], [line, line], [line.replace("40", "99")], ["I trained 12 agents at Northwind.", `At ${name} I managed 40 accounts.`]]) {
          const text = finish(payload, [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), ...written, "I wrote 9 guides."]]).body.flat().join(" ");
          if (written[0]!.includes("99") && /LLC|USA/u.test(name)) assert.ok(text.includes("I trained 12 agents at Northwind."), text);
          assert.ok(text.includes("I wrote 9 guides.") && text.split("40 accounts").length <= 2, `${line}\n${text}`);
          // Never under another employer, and never half a name on its own.
          assert.doesNotMatch(text, /99 accounts|Northwind\. (?:I managed|LLC|USA)|(?:Inc|Co|Corp)\. I wrote|(?<!Co\. |Corp\. )(?:LLC|USA) I/u, `${line}\n${text}`);
        }
      }
    }
  }
});

// Two lines with the same second half: the repeat goes, and "With Example & Co." is not left before "I wrote".
test("a repeat that goes leaves no opening before the next sentence", () => {
  const lines = ["At Example & Co. LLC, I managed 40 accounts.", "With Example & Co. LLC, I managed 40 accounts.", "I wrote 9 guides."];
  const text = finish(payloadOf(lines), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), I(ACCOUNTS)], lines]).body.flat().join(" ");
  assert.ok(text.includes("At Example & Co. LLC, I managed 40 accounts.") && text.includes("I wrote 9 guides."), text);
  assert.doesNotMatch(text, /With Example & Co\. I wrote/u);
});

// Ninth review: "… for the U.S. Government." was one sentence, but "… for the U.S. Government and led …" two,
// so the catalog's first part of the long line had no "Government" and the letter lost a true sentence.
const NAMES = ["the U.S. Army", "the U.S. Navy", "the U.S. Marine Corps", "the U.S. Air Force", "the U.S. Postal Service", "the U.S. Department of Labor", "the U.S. Government",
  "the U.S. Senate", "a U.S. bank", "U.S. Example Bank", "St. Example's Clinic", "Mt. Example Hospital", "Ft. Example Depot", "Dr. Sample", "Example Inc.", "Example Co. Ltd.", "Example Co. Inc.", "Example & Co. LLC",
  "J.B. Example Services, Inc.", "Example Inc. (Riverton)", "Contoso"];

test("a name is cut the same in a long line and in each part of it", () => {
  for (const name of NAMES) {
    for (const start of ["Managed 40 contracts for", "I served 6 years in", "At"]) {
      const alone = applicationDocumentAtomicStrings(`${start} ${name}`.replace(/\.?$/u, "."));
      for (const link of [" and led", " but led", " then led", " while led", ", and led", ", but led", ", then led", "; led", " and then led", " and successfully led", " where I led", " before I led"]) {
        const long = applicationDocumentAtomicStrings(`${start} ${name}${link} 12 analysts.`);
        const bare = (parts: readonly string[]) => parts.map((part) => part.replace(/\.$/u, ""));
        // The parts before the last hold the name's own cuts; the last part goes on after the name.
        assert.deepEqual(bare(long.slice(0, alone.length - 1)), bare(alone.slice(0, -1)), long.join(" ¦ "));
        assert.ok(long[alone.length - 1]!.startsWith(bare(alone).at(-1)!), long.join(" ¦ "));
      }
    }
  }
});

test("a line about such a name keeps every part in the letter", () => {
  for (const name of ["the U.S. Government", "the U.S. Army", "the U.S. Department of Labor", "Example Co. Ltd.", "Contoso"]) {
    for (const link of [" and led", " then led", "; led"]) {
      const end = name.endsWith(".") ? "" : ".";
      const line = `Managed 40 contracts for ${name}${link} 12 analysts.`;
      for (const written of [[I(line)], [`I managed 40 contracts for ${name}${end}`, "I led 12 analysts."]]) {
        const text = finish(payloadOf([line, "I wrote 9 guides."]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), I(ACCOUNTS)], [...written, "I wrote 9 guides."]]).body.flat().join(" ");
        assert.ok(text.includes(`I managed 40 contracts for ${name}`) && text.includes("led 12 analysts."), `${line}\n${text}`);
      }
    }
  }
});

test("a name that opens the second part of a line stays in the letter", () => {
  for (const name of ["St. Example's Clinic", "Ft. Example Depot", "Dr. Sample", "Contoso"]) {
    for (const link of ["; ", ", then ", ", but "]) {
      const second = `${name} hired me to audit 40 contracts.`;
      const text = finish(payloadOf([`Led 12 analysts${link}${second}`, "I wrote 9 guides."]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), I(ACCOUNTS)], ["I led 12 analysts.", second, "I wrote 9 guides."]]).body.flat().join(" ");
      assert.ok(text.includes(`I led 12 analysts. ${second}`), text);
    }
  }
});

// Eighth review: "In the U.S. Army, I …" was one sentence and "In the U.S. Army I …" two, so a line typed
// without the comma found no source once the letter had one.
test("a comma before I makes no difference", () => {
  for (const [opening, name] of [["At", "the U.S. Army"], ["At", "the U.S. Postal Service"], ["Most recently at", "the U.S. Government"], ["At", "Example Inc. (Riverton)"], ["Currently at", "Example Inc. (Riverton)"], ["At", "Example Inc."],
    ["At", "Example Co. Ltd."], ["At", "St. Example's Clinic"], ["Currently at", "Contoso"]] as const) {
    const [bare, comma] = [`${opening} ${name} I trained 14 medics.`, `${opening} ${name}, I trained 14 medics.`];
    for (const [saved, written] of [[bare, comma], [comma, bare]] as const) {
      const text = finish(payloadOf([saved, "I wrote 9 guides."]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), written, "I wrote 9 guides."]]).body.flat().join(" ");
      assert.ok(text.includes(written), `${saved}\n${text}`);
    }
  }
});

// Eighth review: a lead line stood between the two parts, and was moved away after the parts were checked.
test("a lead line between two parts does not hide that they read as one", () => {
  const lead = "From 2017 to 2021, I was Account Manager at Northwind Rentals.";
  for (const place of ["At Example & Co. LLC", "At Example Corp. USA", "In the U.S. Senate", "At Contoso"]) {
    const line = `${place}, managed 40 accounts.`;
    for (const payload of [payloadOf([line, "I wrote 9 guides."]), payloadOf(["I wrote 9 guides."], { bullets: [line] })]) {
      const text = finish(payload, [[I(REVIEW), I(DASHBOARD)], [`${place}, I managed 40 accounts.`, lead, I(TICKETS), I(ACCOUNTS)]]).body.flat().join(" ");
      assert.ok(text.includes(`${lead} ${I(TICKETS)}`), text);
      assert.doesNotMatch(text, /(?:Co|Corp|U\.S)\. I resolved/u);
    }
  }
});

// The sentence after a loose opening still counts as said, so its repeat goes too.
test("a sentence after a loose opening is not said twice", () => {
  const text = finish(payloadOf(["In the U.S. Senate, managed 40 accounts.", "I wrote 9 guides."]),
    [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), I(ACCOUNTS)], ["In the U.S. Senate, I managed 40 accounts.", "I wrote 9 guides."], ["I wrote 9 guides."]]).body.flat().join(" ");
  assert.equal(text.split("I wrote 9 guides.").length, 2, text);
  assert.doesNotMatch(text, /In the U\.S\. I wrote/u);
});

test("but not a changed second part", () => {
  const line = "I trained 12 agents at Northwind, then at Example Inc. I managed 40 accounts.";
  for (const invented of ["At Example Inc. I managed 99 accounts.", "At Example Co. I managed 40 accounts."]) {
    const { body } = finish(payloadOf([line, "I wrote 9 guides."]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), invented, "I wrote 9 guides."]]);
    assert.ok(!body.flat().join(" ").includes(invented), invented);
  }
});

test("a changed or half-told sentence about such a name is still cut", () => {
  const never = "I never handled refunds at St. Example's Clinic.";
  const nurses = "At St. Example's Clinic, I trained 12 nurses.";
  for (const invented of ["At St. Example's Clinic, I trained 99 nurses.", "At St. Sample's Clinic, I trained 12 nurses.", "I handled refunds at St. Example's Clinic.", "I never handled refunds at St."]) {
    const { letter, body } = finish(payloadOf([nurses, never]), [[I(REVIEW), I(DASHBOARD)], [nurses, I(TICKETS), invented]]);
    assert.ok(!body.join(" ").includes(invented), body.join("\n\n"));
    assert.ok(coverLetterRemovals(letter).length > 0);
  }
});

const HEADINGS = new Set(["EXPERIENCE", "ADDITIONAL INFORMATION"]);
function tailor(payload: ApplicationDocumentPayload, bullets: readonly string[], extra: readonly string[], reworded: Record<string, string> = {}) {
  const headers = (payload.resume!.workHistory as Array<{ sourceText: string }>).map(({ sourceText }) => sourceText.split("\n")[0]!);
  const resumeText = ["Robin Sample", "robin@example.test | Riverton", "", "EXPERIENCE", headers[0]!, ...[REVIEW, DASHBOARD, ...bullets].map((bullet) => `• ${reworded[bullet] ?? bullet}`),
    "", headers[1]!, `• ${TICKETS}`, `• ${ACCOUNTS}`, ...extra.length ? ["", "ADDITIONAL INFORMATION", ...extra] : []].join("\n");
  const facts = buildApplicationDocumentFactCatalog(payload);
  const resumeTextClaims = resumeText.split("\n").map((line) => line.replace(/^•\s+/u, "")).filter((line) => line && !HEADINGS.has(line)).flatMap((claim) => {
    const factIds = facts.filter(({ excerpt }) => excerpt === claim).map(({ factId }) => factId);
    return factIds.length ? [{ claim, factIds }] : [];
  });
  for (const [bullet, claim] of Object.entries(reworded)) resumeTextClaims.push({ claim, factIds: facts.filter(({ excerpt }) => bullet.includes(excerpt)).map(({ factId }) => factId) });
  return finalizeTailoredResume(payload, assembleTailoredResumeProviderOutput(payload, {
    professionalSummary: "", professionalSummaryFactId: "__NO_APPLICANT_FACT__", skillsSection: [], bulletRewrites: [], rolesOrProjectsToEmphasize: [],
    resumeTextClaims, unsupportedKeywords: [], formattingWarnings: [], resumeText
  })).resumeText.split("\n");
}

test("a tailored résumé shows each saved line with the employer's whole name", () => {
  for (const employer of EMPLOYERS) {
    const [aides, week, guides] = [`At ${employer}, I trained 14 aides.`, `At ${employer} I scheduled 40 aides a week.`, `I wrote 9 guides at ${employer} for 2 years.`];
    for (const company of ["Contoso", employer]) {
      // Left out by the engine, then put back because each is the only line for a must-have.
      const lines = tailor(payloadOf([aides, week, guides], { company, mustHave: true }), [], []);
      assert.ok(lines.includes(`Support Lead | ${company} | 2021 – Present`), lines.join("\n"));
      for (const line of [`At ${employer}, trained 14 aides.`, `At ${employer}, scheduled 40 aides a week.`, `Wrote 9 guides at ${employer} for 2 years.`]) assert.ok(lines.includes(line), lines.join("\n"));
    }
  }
});

test("and keeps its lines when the engine wrote them", () => {
  for (const employer of EMPLOYERS) {
    const bullet = `Ran the front desk at ${employer} for 2 years.`;
    const [aides, week] = [`At ${employer}, I trained 14 aides.`, `At ${employer} I scheduled 40 aides a week.`];
    const lines = tailor(payloadOf([aides, week], { company: employer, bullets: [bullet] }), [bullet], [aides, week]);
    for (const text of ["trained 14 aides.", "scheduled 40 aides a week."]) assert.ok(lines.some((line) => line.replace(/^• /u, "") === `At ${employer}, ${text}`), lines.join("\n"));
    assert.ok(lines.includes(`• ${bullet}`), lines.join("\n"));
  }
});

// Fifth review: these names are still cut. The lone "Example Services, Inc." was put back as a saved line of
// its own, which failed the truth check, and the whole résumé was refused.
test("a résumé is still finished when it cites half of a name that stays cut", () => {
  for (const company of ["J.B. Example Services, Inc.", "Example Bros. Inc.", "U.S. Example Services, Inc.", "U.S. Example Co. Ltd.", "St. J. Example Co.", "J. Example & Co."]) {
    for (const start of ["Managed 40 accounts for", "I managed 40 accounts at", "Trained 12 staff from"]) {
      const line = `${start} ${company}`;
      for (const between of [" | ", ", ", " — "]) {
        const lines = tailor(payloadOf([line], { company, between }), [], [line], { [line]: line });
        assert.ok(lines.includes(`• ${REVIEW}`) && !lines.some((shown) => shown && company.endsWith(shown)), lines.join("\n"));
      }
    }
  }
});

// The catalog cuts a line before its bullet mark is taken off, the truth check after.
test("a line is cut in the same places with a bullet mark as without", () => {
  for (const line of [...WHOLE, ...APART.map((pair) => pair.join(" "))]) {
    for (const mark of ["•", "-", "–", "*", "▪", "◦"]) assert.deepEqual(applicationDocumentAtomicStrings(`${mark} ${line}`), applicationDocumentAtomicStrings(line));
  }
});

test("a résumé is still finished when the engine leaves out a bullet that opens with such a place", () => {
  for (const mark of ["•", "-"]) {
    for (const bullet of ["At Example Inc. I trained 12 nurses.", "In the U.S. I trained 12 nurses.", "While at Example Corp. I trained 12 nurses."]) {
      const lines = tailor(payloadOf([], { bullets: [bullet], mark }), [], []);
      assert.ok(lines.includes(`• ${REVIEW}`), lines.join("\n"));
    }
  }
});

// A saved draft is checked again when the user asks for the same résumé, and saved drafts don't expire.
test("a résumé draft written when the name was two facts keeps its lines", () => {
  const clinic = "St. Example's Clinic";
  const [aides, cooks, guides] = [`At ${clinic}, trained 14 aides.`, `At ${clinic}, hired 6 cooks.`, `At ${clinic}, I wrote 9 guides.`];
  const payload = payloadOf([guides], { bullets: [aides, cooks] });
  const [job, saved] = ["resume.workHistory[0]", "reviewedEvidence.facts[0].fact"];
  const cite = (claim: string, ref: string, ...excerpts: string[]) => ({ claim, citations: excerpts.map((excerpt) => ({ ref: excerpt === "At St." ? job : ref, excerpt })) });
  const header = "Support Lead | Contoso | 2021 – Present";
  const other = "Account Manager | Northwind Rentals | 2017 – 2021";
  const lines = finalizeTailoredResume(payload, {
    professionalSummary: "", skillsSection: [], bulletRewrites: [{ original: "Example's Clinic, hired 6 cooks.", rewrite: `Hired 6 cooks at ${clinic}.`, reason: "Shorter" }],
    rolesOrProjectsToEmphasize: [], unsupportedKeywords: [], formattingWarnings: [],
    resumeText: ["Robin Sample", "robin@example.test | Riverton", "", "EXPERIENCE", header, `• ${REVIEW}`, `• ${DASHBOARD}`, `• ${aides}`, `• Hired 6 cooks at ${clinic}.`, "", other, `• ${TICKETS}`, `• ${ACCOUNTS}`, "", "ADDITIONAL INFORMATION", guides].join("\n"),
    claimEvidence: [
      cite(header, job, header), cite(REVIEW, job, REVIEW), cite(DASHBOARD, job, DASHBOARD), cite(aides, job, "At St.", "Example's Clinic, trained 14 aides."), cite(`Hired 6 cooks at ${clinic}.`, job, "Example's Clinic, hired 6 cooks."),
      cite(other, "resume.workHistory[1]", other), cite(TICKETS, "resume.workHistory[1]", TICKETS), cite(ACCOUNTS, "resume.workHistory[1]", ACCOUNTS), cite(guides, saved, "At St.", "Example's Clinic, I wrote 9 guides.")
    ]
  }).resumeText.split("\n");
  for (const line of [`• ${aides}`, `• Hired 6 cooks at ${clinic}.`, `At ${clinic}, wrote 9 guides.`]) assert.ok(lines.includes(line), lines.join("\n"));
});
