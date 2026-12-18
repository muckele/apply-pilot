import assert from "node:assert/strict";
import test from "node:test";

import { repairCoverLetterEvidence, validateCoverLetterClaims, type ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { applicationDocumentAtomicStrings, assembleCoverLetterProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter } from "@/lib/ai/application-document-quality";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";

// Live case 2026-12-16: Gemini wrote a saved line into the letter word for word ("At <Org> I ran 3-4
// demos a day …; closed ~30 deals a month …") and cited it. The line is two facts and a claim cites
// one, so the letter lost the sentence. Uncited, it was cut in two, which independent review found
// could make it false ("I never handled refunds. I managed cash drawers."). Synthetic data.

const JOBS = [
  { company: "Northwind Software", title: "Account Executive", endDate: "Present", header: "Northwind Software | Account Executive | 2021–Present",
    bullets: ["Owned renewals for mid-market accounts.", "Used Salesforce data to assess project performance; created product training guides and coached sales teams on new procedures.", "Trained new hires on call reviews; recognized for customer care.", "Configure software workflows and train users through launch; translate business requirements into delivery steps."] },
  { company: "Fabrikam Analytics", title: "Sales Representative", endDate: "2021", header: "Fabrikam Analytics | Sales Representative | 2018–2021",
    bullets: ["Booked 220 qualified meetings for senior sellers.", "Researched target companies across three verticals; trained new hires on call reviews.", "Managed supplier contracts; led by example."] }
];
const DEMOS = "At Northwind Software I ran 4-5 demos a day for clinic owners, tying features to their goals; closed ~25 deals a month.";
const CLUB = "I coach a youth chess club.";
const bulletsOf = (job: (typeof JOBS)[number]) => job.bullets.map((bullet) => `• ${bullet}`);

function payloadOf(saved: string[], jobs: readonly (typeof JOBS)[number][] = JOBS, { club = true, mustHave = false } = {}): ApplicationDocumentPayload {
  return buildApplicationDocumentPayload(
    { title: "Associate Solutions Engineer", company: "Example Buyer Co", description: "", requirements: ["Product demonstrations", "Coaching"], preferredQualifications: [], detectedTechStack: ["Salesforce"] },
    { id: "resume-1", rawText: ["Jordan Sample", "jordan.sample@example.test | Denver, CO", "", "EXPERIENCE", ...jobs.flatMap((job) => [job.header, ...bulletsOf(job)])].join("\n"),
      summary: "", skills: [], achievements: [], projects: [], education: [], certifications: [],
      workHistory: jobs.map((job) => ({ sourceText: [job.header, ...bulletsOf(job)].join("\n"), company: job.company, title: job.title, endDate: job.endDate, bullets: job.bullets })) },
    null,
    { schema: "apply-pilot/reviewed-evidence/v1", snapshotId: "snapshot-1", snapshotHash: "a".repeat(64), unresolvedGapIds: [],
      facts: [...saved, ...club ? [CLUB] : []].map((fact, index) => ({ gapId: `requirement:${index}`, fact, provenance: "OWNER_ATTESTED", sourceRef: null })) },
    { citations: [], ...mustHave ? { mustHaveLines: saved.map((line, index) => ({ requirement: `Requirement ${index}`, lines: [line] })) } : {} }, { leaveOutAnswers: true });
}

// What Gemini sends: each sentence, and the start of the one fact it cites.
type Cited = readonly [sentence: string, fact: string | null];
const BASE: Cited[] = [["I owned renewals for mid-market accounts.", "Owned renewals"], ["I booked 220 qualified meetings for senior sellers.", "Booked 220"]];

// listed: claims Gemini lists besides its own sentences'.
function draft(payload: ApplicationDocumentPayload, all: Cited[], listed: Cited[] = []) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const factId = (start: string) => {
    const fact = facts.find(({ excerpt }) => excerpt.startsWith(start));
    assert.ok(fact, start);
    return fact.factId;
  };
  return assembleCoverLetterProviderOutput(payload, {
    title: "Cover letter", angle: "",
    coverLetter: ["Jordan Sample\njordan.sample@example.test | Denver, CO", "Dear Example Buyer Co Hiring Team,", "I am applying for the Associate Solutions Engineer position at Example Buyer Co.",
      ...all.map(([sentence]) => sentence), "Thank you for your time and consideration.", "Sincerely,\nJordan Sample"].join("\n\n"),
    claimsUsed: [...all, ...listed].flatMap(([claim, fact]) => fact === null ? [] : [{ claim, factId: factId(fact) }])
  });
}

function write({ saved = [DEMOS], jobs = JOBS, base = BASE, sentences, listed = [], club = true, mustHave = false }:
  { saved?: string[]; jobs?: readonly (typeof JOBS)[number][]; base?: Cited[]; sentences: Cited[]; listed?: Cited[]; club?: boolean; mustHave?: boolean }) {
  const payload = payloadOf(saved, jobs, { club, mustHave });
  const all: Cited[] = [...base, ...sentences, ...club ? [[CLUB, "I coach"] as const] : []];
  const result = finalizeCoverLetter(payload, draft(payload, all, listed));
  validateCoverLetterClaims(payload, result);
  return { text: result.coverLetter, removed: coverLetterRemovals(result).map(({ text, reason }) => [reason, text]), claims: result.claimsUsed };
}
const letter = (...sentences: Cited[]) => write({ sentences });
const paragraphWith = (text: string, sentence: string) => text.split("\n\n").find((paragraph) => paragraph.includes(sentence)) ?? "";

const USED = "I used Salesforce data to assess project performance; created product training guides and coached sales teams on new procedures.";

test("a sentence that is a whole saved line or bullet stays as it was typed, whatever it cites", () => {
  for (const [sentence, facts] of [
    [DEMOS, ["At Northwind Software I ran", "closed ~25", "Owned renewals", null]],
    [USED, ["Used Salesforce", "created product training", null]],
    ["I configure software workflows and train users through launch; translate business requirements into delivery steps.", ["Configure software", "translate business", null]]
  ] as const) for (const fact of facts) {
    const { text, removed, claims } = letter([sentence, fact]);
    assert.ok(text.includes(sentence), `${fact}: ${text}`);
    assert.deepEqual(removed, []);
    assert.equal(claims.filter(({ claim }) => claim === sentence).length, 1);
  }
});

test("a whole sentence is never cut where that changes what it says", () => {
  for (const line of [
    "I never handled refunds and managed cash drawers.", "I have not led a team and managed a budget at the same time.", "I assisted the engineers who designed and built the mobile app.",
    "I was mentored and supported through a career change.", "I sold new and used vehicles to 15 customers a month.", "I developed and implemented a training program for 40 tellers.",
    "I oversaw hiring; training; scheduling.", "I ran weekly standups; code reviews and release planning.", "At Northwind Software I ran demos for clinics; closed about a third of them the same week."
  ]) for (const cited of [true, false]) {
    const { text, removed } = write({ saved: [line], sentences: [[line, cited ? applicationDocumentAtomicStrings(line)[0]! : null]] });
    assert.ok(text.includes(line), `${line} ${cited}: ${text}`);
    assert.deepEqual(removed, []);
  }
});

test("one sentence listed as two claims, one per fact, stays whole", () => {
  const halves: Cited[] = [["At Northwind Software I ran 4-5 demos a day for clinic owners, tying features to their goals", "At Northwind Software I ran"], ["closed ~25 deals a month.", "closed ~25"]];
  const { text, removed, claims } = write({ sentences: [[DEMOS, null]], listed: halves });
  assert.ok(text.includes(DEMOS));
  assert.deepEqual(removed, []);
  assert.deepEqual(claims.filter(({ citations }) => citations[0]!.ref === "reviewedEvidence.facts[0].fact").map(({ claim }) => claim), [DEMOS]);
});

test("part of a sentence the letter has whole is not said again", () => {
  for (const order of [[DEMOS, "I closed ~25 deals a month."], ["I closed ~25 deals a month.", DEMOS]]) {
    const { text, removed } = letter(...order.map((sentence): Cited => [sentence, "closed ~25"]));
    assert.equal(text.split("closed ~25 deals a month").length, 2);
    assert.ok(text.includes(DEMOS));
    assert.deepEqual(removed, [["repeated_fact", "I closed ~25 deals a month."]]);
  }
});

test("two whole sentences that share a part both stay", () => {
  const other = "I coached four reps through their first quarter; closed ~25 deals a month.";
  const { text, removed } = write({ saved: [DEMOS, other], sentences: [[DEMOS, "At Northwind Software I ran"], [other, "I coached"]] });
  assert.ok(text.includes(DEMOS) && text.includes(other));
  assert.deepEqual(removed, []);
});

test("a true sentence that cites the wrong fact keeps its own", () => {
  const { text, removed, claims } = letter(["I closed ~25 deals a month.", "Owned renewals"]);
  assert.match(text, /I closed ~25 deals a month\./u);
  assert.deepEqual(removed, []);
  assert.equal(claims.find(({ claim }) => claim.startsWith("I closed"))?.citations[0]!.excerpt, "closed ~25 deals a month.");
});

test("a sentence nothing supports is still removed, whole, once, with its reason", () => {
  for (const sentence of [
    "I ran 40 demos a day for clinic owners.", "I led the sales team.", DEMOS.replace("~25", "~250"), DEMOS.replace("Northwind Software", "Fabrikam Analytics"), DEMOS.replace("; closed", "; never closed"),
    "I never closed ~25 deals a month; owned renewals for mid-market accounts.", "I used Salesforce data to assess project performance; managed supplier contracts.",
    "I created product training guides and coached sales teams on new procedures; used Salesforce data to assess project performance."
  ]) for (const claimed of [sentence, sentence.slice(0, -1)]) {
    const { text, removed } = write({ sentences: [[sentence, null]], listed: [[claimed, "At Northwind Software I ran"]] });
    assert.ok(!text.includes(sentence.slice(0, 30)), sentence);
    assert.doesNotMatch(text, /~25|40 demos|Salesforce/u);
    assert.deepEqual(removed.map(([, value]) => value!.replace(/\.$/u, "")), [sentence.slice(0, -1)]);
    assert.notEqual(removed[0]![0], "no_source_cited", sentence);
  }
});

test("a whole sentence goes with the job it is listed under", () => {
  const { text } = letter(["I researched target companies across three verticals; trained new hires on call reviews.", "Researched"], [USED, "Used Salesforce"]);
  assert.match(paragraphWith(text, "I researched target companies"), /I booked 220 qualified meetings/u);
  assert.match(paragraphWith(text, USED), /I owned renewals/u);
});

test("a letter whose only evidence was two-part sentences is not refused", () => {
  const { text } = write({ base: [], sentences: [[DEMOS, "At Northwind Software I ran"], [USED, "Used Salesforce"]] });
  assert.ok(text.includes(DEMOS) && text.includes(USED));
});

test("evidence is counted by fact, so two whole sentences can carry a letter", () => {
  const fabrikam = "I researched target companies across three verticals; trained new hires on call reviews.";
  const { text } = write({ base: [], club: false, sentences: [[DEMOS, "At Northwind Software I ran"], [fabrikam, "Researched"]] });
  assert.ok(text.includes(DEMOS) && text.includes(fabrikam), text);
});

// Second review, 2026-12-16: the grouping files a sentence under the first employer it names, so
// the sentences after "…; at Fabrikam Analytics I …" read as Fabrikam's.
test("a line naming two employers is not kept whole", () => {
  const two = "At Northwind Software I owned onboarding; at Fabrikam Analytics I managed renewals end to end.";
  for (const line of [two, ...["; At Fabrikam Analytics,", "; while at Fabrikam Analytics,", "; for Fabrikam Analytics,", "; Fabrikam Analytics:", "; earlier, at Fabrikam Analytics,"]
    .map((other) => `At Northwind Software, I owned onboarding${other} managed renewals end to end.`)]) for (const fact of [null, "At Northwind Software"]) {
    const { text } = write({ saved: [line], sentences: [[line, fact]] });
    assert.ok(!text.includes(line), text);
    // Nothing of Northwind's comes after Fabrikam is named.
    const northwind = paragraphWith(text, "I owned renewals for mid-market accounts.");
    assert.ok(!northwind.includes("Fabrikam") || northwind.indexOf("Fabrikam") > northwind.indexOf("I owned renewals"), text);
  }
  // Without a citation it is cut where the second employer begins, as before.
  const { text } = write({ saved: [two], sentences: [[two, null]] });
  assert.match(paragraphWith(text, "I booked 220"), /At Fabrikam Analytics I managed renewals end to end\./u, text);
});

test("an I the app adds never reaches a later part that was done to the applicant", () => {
  for (const [line, said] of [
    ["Trained new hires; promoted to shift lead in 2020.", "I trained new hires; promoted to shift lead in 2020."],
    ["Managed 12 reps; awarded top seller in 2021.", "I managed 12 reps; awarded top seller in 2021."],
    ["Managed 12 reps; selected for the leadership program.", "I managed 12 reps; selected for the leadership program."],
    ["Ran the front desk; hired as permanent staff after 3 months.", "I ran the front desk; hired as permanent staff after 3 months."],
    ["Playbooks adopted by 60 reps; managed the rollout.", "Playbooks were adopted by 60 reps; managed the rollout."]
  ]) for (const sentence of [line, said]) for (const cited of [true, false]) {
    const { text } = write({ saved: [line], sentences: [[sentence, cited ? applicationDocumentAtomicStrings(line)[0]! : null]] });
    assert.ok(!text.includes(said.slice(0, -1)) && !text.includes(line.slice(0, -1)), `${sentence} ${cited}: ${text}`);
  }
});

test("a word in front does not hide a part done to the applicant", () => {
  for (const line of ["Trained new hires; later promoted to shift lead in 2020.", "Trained new hires; twice promoted for results.", "Trained new hires; laid off in 2020."]) for (const cited of [true, false]) {
    const said = `I ${line[0]!.toLowerCase()}${line.slice(1)}`;
    const { text } = write({ saved: [line], sentences: [[said, cited ? "Trained new hires" : null]] });
    assert.ok(!text.includes(said.slice(0, -1)), `${line} ${cited}: ${text}`);
  }
});

test("an I the applicant typed stays where it is", () => {
  for (const [line, said] of [
    ["Managers built the plan; I used it daily.", "I managers built the plan; used it daily."],
    ["Partnered with sales reps, who I trained on demos; built the deck.", "I partnered with sales reps, who trained on demos; built the deck."],
    ["Partnered with sales reps, who I trained on demos.", "I partnered with sales reps, who trained on demos."]
  ]) for (const cited of [true, false]) {
    const { text } = write({ saved: [line], sentences: [[said, cited ? applicationDocumentAtomicStrings(line)[0]!.slice(0, 12) : null]] });
    assert.ok(!text.includes(said.slice(0, -1)), `${said} ${cited}: ${text}`);
  }
});

test("a present-tense word in one part does not make another part present", () => {
  const line = "Responsible for payroll; reports are filed monthly.";
  for (const cited of [true, false]) {
    const { text } = write({ saved: [line], sentences: [["I am responsible for payroll; reports are filed monthly.", cited ? "Responsible for payroll" : null]] });
    assert.doesNotMatch(text, /I am responsible/u, text);
  }
});

test("an I before present work needs a current role", () => {
  const past = "Configure clinic intake forms for new sites.";
  const { text } = write({ saved: [past], sentences: [[`I ${past[0]!.toLowerCase()}${past.slice(1)}`, "Configure clinic"]] });
  assert.doesNotMatch(text, /I configure clinic/u, text);
  // Nor does a present word in another part make it one.
  const whole = "Configure clinic intake forms; our reports are on time.";
  assert.doesNotMatch(write({ saved: [whole], sentences: [[`I c${whole.slice(1)}`, "Configure clinic"]] }).text, /I configure clinic/u);
});

test("the record lists a sentence that stayed, or a removed one inside a longer sentence, correctly", () => {
  const framed = "At Northwind Software, ran weekly demos for clinic owners; closed ~25 deals a month.";
  const kept = write({ saved: [framed], sentences: [[framed, "At Northwind Software, ran"]] });
  assert.ok(kept.text.includes("At Northwind Software, I ran weekly demos for clinic owners; closed ~25 deals a month."), kept.text);
  assert.deepEqual(kept.removed, []);
  const gone = letter(["I owned renewals.", "Owned renewals"]);
  assert.ok(gone.text.includes("I owned renewals for mid-market accounts."), gone.text);
  assert.ok(gone.removed.some(([, text]) => text === "I owned renewals."), JSON.stringify(gone.removed));
});

test("a part said whole under another job is not said again", () => {
  const { text } = letter(["I researched target companies across three verticals; trained new hires on call reviews.", "Researched"], ["I trained new hires on call reviews.", "Trained new hires"]);
  assert.equal(text.toLowerCase().split("trained new hires on call reviews").length, 2, text);
});

// Second review: nothing pinned the last resort. One of 12,000 made-up letters: the whole saved
// lines leave the résumé's one line a repeat, and a letter citing saved lines alone is refused as
// not varied. The repair before 2026-12-16 keeps that letter, so it is repaired that way.
test("a letter the repair before 2026-12-16 kept is never refused", () => {
  const jobs = [{ ...JOBS[0]!, endDate: "2015", header: "Northwind Software | Account Executive | 2012–2015", bullets: ["Assisted with payroll for 50 staff."] }];
  const saved = ["Created product training guides, but booked 220 qualified meetings.", "I never missed a quota, then grew the book of business to 90 clients, then developed a Python reporting tool.",
    "Reduced returns by 15%, but assisted with payroll for 50 staff."];
  const { text } = write({ saved, jobs, base: [], club: false, mustHave: true, sentences: [
    [`I created product training guides. ${saved[1]} I developed a Python reporting tool.`, null],
    ["I created product training guides. I reduced returns by 15%, but assisted with payroll for 50 staff. Reduced returns by 15%, but assisted with payroll for 50 staff.", null]
  ], listed: [["I created product training guides.", "Created product"], [saved[1]!, "I never missed"], ["I developed a Python reporting tool.", "developed a Python"],
    ["I reduced returns by 15%, but assisted with payroll for 50 staff", "Assisted with payroll"], ["Reduced returns by 15%, but assisted with payroll for 50 staff.", "Assisted with payroll"]] });
  assert.match(text, /Assisted with payroll for 50 staff\./u);
});

test("that repair is the live one: it keeps no I before present work", () => {
  const payload = payloadOf([DEMOS]);
  const sentence = "I configure software workflows and train users through launch.";
  const output = draft(payload, [...BASE, [sentence, "Configure software"]]);
  assert.ok(repairCoverLetterEvidence(payload, output).coverLetter.includes(sentence));
  assert.ok(!repairCoverLetterEvidence(payload, output, { keepMore: false }).coverLetter.includes(sentence));
});
