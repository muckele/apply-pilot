import assert from "node:assert/strict";
import test from "node:test";

import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { assembleCoverLetterProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter } from "@/lib/ai/application-document-quality";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";

// Review of PR #158, 2026-12-21 (every name and fact here is invented): two saved lines could share a
// paragraph and read as one job, although each was true: "I trained 12 support agents on Intercom at
// Contoso. I ran Salesforce for 40 reps." The second line never named Contoso. Work that follows an
// employer's name now stays in that paragraph only when it belongs to that employer.

const CONTOSO_LEAD = "Since 2021, I have been Support Lead at Contoso.";
const RENTALS_LEAD = "From 2017 to 2021, I was Account Manager at Northwind Rentals.";
const REVIEW = "Reduced review time by 18%.";
const DASHBOARD = "Built an incident dashboard for 40 agents.";
const MACROS = "Wrote 30 reply macros.";
const CLINICS = "Created onboarding guides for 8 clinics.";
const ACCOUNTS = "Managed 80 partner accounts.";
const TICKETS = "Resolved 40+ rental support tickets a day in Zendesk.";
const TIDES = "Built a tide-table app for 300 sailors.";

const TRAINED = "I trained 12 support agents on Intercom at Contoso.";
const GUIDES = "I wrote their onboarding guides.";
const SALESFORCE = "I ran Salesforce for 40 reps.";
const DEMOS = "I gave four product demos a day.";
const GLOBEX = "At Globex, I hired 6 technicians.";
const RENTERS = "I answered billing calls for 300 renters at Northwind Rentals.";
const LEAD_IN = "Your posting highlights customer support tickets in Zendesk.";
const CLOSING = "I would welcome the opportunity to discuss the role further.";

const I = (fact: string) => `I ${fact[0]!.toLocaleLowerCase()}${fact.slice(1)}`;

function payloadOf(saved: readonly string[], contoso = "Contoso", more: Partial<Record<"contoso" | "rentals" | "volunteering" | "certifications" | "education", string[]>> = {}): ApplicationDocumentPayload {
  const job = (title: string, company: string, startDate: string, endDate: string, bullets: string[]) => ({
    sourceText: [`${title} | ${company} | ${startDate} – ${endDate}`, ...bullets.map((bullet) => `• ${bullet}`)].join("\n"),
    company, title, location: null, startDate, endDate, bullets
  });
  const jobs = [
    job("Support Lead", contoso, "2021", "Present", [REVIEW, DASHBOARD, CLINICS, MACROS, ...more.contoso ?? []]),
    job("Account Manager", "Northwind Rentals", "2017", "2021", [ACCOUNTS, TICKETS, ...more.rentals ?? []])
  ];
  return buildApplicationDocumentPayload(
    {
      title: "Product Support Specialist",
      company: "Example Software",
      requirements: ["Customer support tickets in Zendesk"],
      description: "Support customers."
    },
    {
      rawText: ["Robin Sample", "robin@example.test | +1 555 010 0142 | Riverton", "", "EXPERIENCE",
        ...jobs.map(({ sourceText }) => sourceText), "", "PROJECTS", `• ${TIDES}`, "", "VOLUNTEERING", ...(more.volunteering ?? []).map((line) => `• ${line}`)].join("\n"),
      summary: "",
      skills: [],
      achievements: [],
      workHistory: jobs,
      projects: [{ sourceText: `• ${TIDES}`, name: null, description: null, date: null, technologies: [], bullets: [TIDES] }],
      education: (more.education ?? []).map((line) => ({ sourceText: line, school: null, degree: null, details: [line] })),
      certifications: (more.certifications ?? []).map((name) => ({ sourceText: name, name, details: [] }))
    },
    { skillsToEmphasize: [] },
    {
      schema: "synthetic", snapshotId: "snapshot", snapshotHash: "hash", unresolvedGapIds: [],
      facts: saved.map((fact, index) => ({ gapId: `gap-${index}`, provenance: "OWNER_ATTESTED", sourceRef: null, fact }))
    }
  );
}

// The engine's letter, one list per paragraph, and its finished evidence paragraphs. The engine cites the
// fact of each sentence that is one; the repair finds the others. `invented` is a sentence cited to the
// first saved line, which does not say it.
function finish(payload: ApplicationDocumentPayload, body: readonly string[][], invented?: string) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const claimsUsed = body.flat().flatMap((claim) => {
    const fact = claim === invented ? facts.find(({ ref }) => ref.startsWith("reviewedEvidence."))
      : facts.find(({ excerpt }) => excerpt === claim || I(excerpt) === claim);
    return fact ? [{ claim, factId: fact.factId }] : [];
  });
  const coverLetter = [
    "Robin Sample\nrobin@example.test | +1 555 010 0142 | Riverton",
    "Dear Example Software Hiring Team,",
    "I am applying for the Product Support Specialist position at Example Software.",
    ...body.map((paragraph) => paragraph.join(" ")),
    "Thank you for your time and consideration.",
    "Sincerely,\nRobin Sample"
  ].join("\n\n");
  const letter = finalizeCoverLetter(payload, assembleCoverLetterProviderOutput(payload, { title: "Cover letter", angle: "Support", coverLetter, claimsUsed }));
  return { letter, body: letter.coverLetter.split("\n\n").slice(3, -2) };
}

test("a saved line that names no job leaves the paragraph of one that does", () => {
  const { letter, body } = finish(payloadOf([TRAINED, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, SALESFORCE]]);
  assert.deepEqual(body, [`${CONTOSO_LEAD} ${I(REVIEW)} ${I(DASHBOARD)}`, TRAINED, SALESFORCE]);
  assert.deepEqual(coverLetterRemovals(letter), []);
});

test("so does one after a job that is not on the résumé", () => {
  const { body } = finish(payloadOf([GLOBEX, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, SALESFORCE]]);
  assert.deepEqual(body.slice(1), [GLOBEX, SALESFORCE]);
});

// Each line had a résumé fact beside it, so the grouping by employer gathers the two in one paragraph.
test("lines the app itself brings together are kept apart too", () => {
  const { body } = finish(payloadOf([TRAINED, SALESFORCE]), [[I(REVIEW), TRAINED], [I(ACCOUNTS), SALESFORCE]]);
  assert.deepEqual(body, [`${CONTOSO_LEAD} ${I(REVIEW)}`, `${RENTALS_LEAD} ${I(ACCOUNTS)}`, TRAINED, SALESFORCE]);
});

test("a saved line of several sentences stays whole", () => {
  const line = `${TRAINED} ${GUIDES} I ran the weekly review.`;
  const { body } = finish(payloadOf([line, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, GUIDES, "I ran the weekly review.", SALESFORCE]]);
  assert.deepEqual(body.slice(1), [line, SALESFORCE]);
});

// Review, 2026-12-22: putting a sentence back beside the rest of its line made the ones after it read as
// that line's job. No sentence moves; the letter only gets new paragraphs.
test("a saved line the engine scattered is left in the engine's order", () => {
  const scripts = ["I tested 37 call scripts.", "I ran those calls for Contoso."];
  const written = finish(payloadOf([scripts.join(" "), DEMOS, RENTERS]), [[I(REVIEW), I(DASHBOARD)], [scripts[0]!, DEMOS, RENTERS, scripts[1]!]]);
  assert.deepEqual(written.body.slice(1), [`${scripts[0]} ${DEMOS} ${RENTERS}`, scripts[1]]);
  const parted = finish(payloadOf([`${TRAINED} ${GUIDES}`, RENTERS]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, RENTERS, GUIDES]]);
  assert.deepEqual(parted.body.slice(1), [`${TRAINED} ${RENTERS}`, GUIDES]);
});

// Review, 2026-12-22: "St." reads as the end of a sentence, and the fact catalog credits "At St." to the
// first source that has it, so the two halves seemed to come from two jobs.
test("a sentence is never cut inside a name such as St. Example's Clinic", () => {
  const nurses = "At St. Example’s Clinic, I trained 12 nurses.";
  const aides = "At St. Example’s Clinic, I scheduled 40 aides a week.";
  for (const saved of [[nurses, aides, SALESFORCE], [aides, SALESFORCE]]) {
    for (const company of ["Contoso", "St. Example’s Clinic"]) {
      const { body } = finish(payloadOf(saved, company), [[I(REVIEW), I(DASHBOARD)], [aides, SALESFORCE]]);
      assert.ok(body.some((paragraph) => paragraph.includes(aides) && !paragraph.includes(SALESFORCE)), body.join("\n\n"));
    }
  }
  const desk = "I scheduled 40 aides a week. At St. Example’s Clinic, I also ran the front desk.";
  assert.deepEqual(finish(payloadOf([nurses, desk]), [[I(REVIEW), I(DASHBOARD)], [desk]]).body.slice(1), [desk]);
});

// The truth check takes ’ and ' for the same, so one line's words can be credited to the other.
test("nor is it cut when two lines write its apostrophe differently", () => {
  const [nurses, aides] = ["I trained 12 nurses at St. Example’s Clinic for two years.", "I scheduled 40 aides at St. Example's Clinic for two years."];
  const { body } = finish(payloadOf([nurses, aides]), [[I(REVIEW), I(DASHBOARD)], [aides, I(TICKETS)]]);
  assert.ok(body.includes(aides), body.join("\n\n"));
});

// Both lines have "At St.", which must not make one line's next sentence read as the other line's job.
test("two jobs whose names open alike are kept apart", () => {
  const [cooked, menus] = ["At St. Sample’s Home, I cooked for 60 residents.", "I planned the weekly menus."];
  const aides = "At St. Example’s Clinic, I scheduled 40 aides a week.";
  const saved = [`${cooked} ${menus}`, aides];
  assert.deepEqual(finish(payloadOf(saved), [[I(REVIEW), I(DASHBOARD)], [aides, menus]]).body.slice(1), [aides, menus]);
  assert.deepEqual(finish(payloadOf(saved), [[I(REVIEW), I(DASHBOARD)], [cooked, menus]]).body.slice(1), [saved[0]]);
});

test("a line that shares one fact with the line before it is still another job", () => {
  const hired = "At Globex, I hired 6 technicians; wrote 12 repair guides.";
  const { body } = finish(payloadOf([hired, "Wrote 12 repair guides; closed 25 deals a month."]), [[I(REVIEW), I(DASHBOARD)], [hired, "I closed 25 deals a month."]]);
  assert.deepEqual(body.slice(1), [hired, "I closed 25 deals a month."]);
});

// The app puts the job's own fact there, and the place or company in it is not where the line's work was.
test("a saved line stays whole around a résumé fact that mentions another place", () => {
  const trained = "At Contoso, I trained 12 support agents on Intercom.";
  for (const bullet of ["Managed the help desk booth at Dreamforce.", "Migrated 40 accounts from Northwind Rentals."]) {
    const { body } = finish(payloadOf([`${trained} ${GUIDES}`], "Contoso", { contoso: [bullet] }), [[I(bullet), trained, GUIDES], [I(ACCOUNTS), I(TICKETS)]]);
    assert.ok(body.includes(`${trained} ${I(bullet)} ${GUIDES}`), body.join("\n\n"));
  }
});

test("a line that names the same job again stays with it", () => {
  for (const [first, again] of [[TRAINED, "I ran weekend support for Contoso."], [TRAINED, "I rebuilt Contoso’s help center."], [GLOBEX, "I ran weekend support for Globex."]] as const) {
    const { body } = finish(payloadOf([first, again, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [first, again, SALESFORCE]]);
    assert.deepEqual(body.slice(1), [`${first} ${again}`, SALESFORCE]);
  }
});

test("two lines about the same job can take turns in one paragraph", () => {
  const [weekend, phones] = ["I ran weekend support at Contoso.", "I answered the phones."];
  const { body } = finish(payloadOf([`${TRAINED} ${GUIDES}`, `${weekend} ${phones}`]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, weekend, phones, GUIDES]]);
  assert.deepEqual(body.slice(1), [`${TRAINED} ${weekend} ${phones} ${GUIDES}`]);
});

test("lines that name no job stay together, and before the one that does", () => {
  const { body } = finish(payloadOf([TRAINED, SALESFORCE, DEMOS]), [[I(REVIEW), I(DASHBOARD)], [SALESFORCE, DEMOS, TRAINED]]);
  assert.deepEqual(body.slice(1), [`${SALESFORCE} ${DEMOS} ${TRAINED}`]);
});

test("a line that names its own job stays where it is, and the line after it does not read as that job's", () => {
  const { body } = finish(payloadOf([TRAINED, RENTERS, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, RENTERS, SALESFORCE]]);
  assert.deepEqual(body.slice(1), [`${TRAINED} ${RENTERS}`, SALESFORCE]);
});

// On the résumé or not, by its full name or a short one.
test("a letter where each line names its own job stays as it was", () => {
  const paragraph = [TRAINED, "I hired 6 technicians at Globex.", "At Wingtip Traders I sold spare parts.", "While at Northwind, I trained two teams."];
  const { body } = finish(payloadOf(paragraph), [[I(REVIEW), I(DASHBOARD)], paragraph]);
  assert.deepEqual(body.slice(1), [paragraph.join(" ")]);
});

test("a capital after \"at\" is not a job when an ordinary word or a number follows it", () => {
  for (const line of ["I kept uptime at SLA levels.", "I sold to buyers at Fortune 500 companies.", "I sold at VP and director level."]) {
    const kept = finish(payloadOf([line, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [line, SALESFORCE]]);
    assert.deepEqual(kept.body.slice(1), [`${line} ${SALESFORCE}`]);
    // Nor does it say where its own work was done.
    const parted = finish(payloadOf([TRAINED, line]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, line]]);
    assert.deepEqual(parted.body.slice(1), [TRAINED, line]);
  }
});

test("a job is recognized however the line says it", () => {
  for (const line of ["I ran support at Globex for two years.", "At Ernst & Example, I ran support.", "At Globex’s help desk I ran support.", "At Globex’s Riverton office, I ran support.",
    "I ran support at Bank of Example.", "At the University of Example, I ran support.",
    "I ran support at Globex and in two stores.", "I ran support at Globex every week.", "I ran support at Globex because I like people.",
    "I ran support at Globex part-time.", "I ran support at Globex (2015).", "I ran support at Globex 5 days a week.", "My job at Globex was to run support.",
    "I ran support at Globex last year.", "I ran support at Globex answering billing calls.", "Northwind Rentals was my biggest customer when I ran support.",
    "I ran support for Contoso.", "As Contoso’s support lead, I ran the queue."]) {
    const { body } = finish(payloadOf([line, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [line, SALESFORCE]]);
    assert.ok(!body.some((paragraph) => paragraph.includes(line) && paragraph.includes(SALESFORCE)), body.join("\n\n"));
  }
});

test("a job's own résumé facts stay with the saved line that writes its name another way", () => {
  for (const [company, line] of [["Contoso Software", "At Contoso, I trained 12 agents."], ["CONTOSO", "At Contoso, I trained 12 agents."], ["CONTOSO", "I trained 12 agents for Contoso."],
    ["Contoso, Inc.", "At Contoso, I trained 12 agents."], ["Contoso, Inc.", "I trained 12 agents for Contoso."],
    ["The Contoso Group", "I trained 12 agents at the Contoso Group."], ["St. Example’s Clinic", "At St. Example’s Clinic, I trained 12 agents."],
    ["St. Example's Clinic", "At St. Example’s Clinic, I trained 12 agents."], ["Contoso.com Services", "At Contoso, I trained 12 agents."],
    ["Contoso Software", "I trained 12 agents at contoso software."]] as const) {
    const written = [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), line, I(CLINICS)]];
    assert.deepEqual(finish(payloadOf([line], company), written).body[1], written[1]!.join(" "), company);
    const parted = finish(payloadOf([line, SALESFORCE], company), [[I(REVIEW), I(DASHBOARD)], [line, SALESFORCE]]);
    assert.ok(!parted.body.some((paragraph) => paragraph.includes(line) && paragraph.includes(SALESFORCE)), company);
  }
});

test("an ordinary word that is also an employer's name is not that job", () => {
  for (const line of ["I kept costs at target levels.", "I opened 80 target accounts."]) {
    const { body } = finish(payloadOf([line, SALESFORCE], "Target"), [[I(REVIEW), I(DASHBOARD)], [line, SALESFORCE]]);
    assert.deepEqual(body.slice(1), [`${line} ${SALESFORCE}`]);
  }
});

test("a job whose name starts with another job's name is told from it", () => {
  const { body } = finish(payloadOf([RENTERS], "Northwind"), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), RENTERS, I(CLINICS)]]);
  assert.ok(!body.some((paragraph) => paragraph.includes(RENTERS) && paragraph.includes(I(CLINICS))), body.join("\n\n"));
  const aides = "At St. Example’s Clinic, I scheduled 40 aides a week.";
  const clinics = finish(payloadOf([aides], "St. Sample’s Home"), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), aides, I(CLINICS)]]);
  assert.ok(!clinics.body.some((paragraph) => paragraph.includes(aides) && paragraph.includes(I(CLINICS))), clinics.body.join("\n\n"));
  const opened = "I opened 30 accounts at U.S. Sample Bank last year.";
  const bank = finish(payloadOf([opened], "U.S. Example Bank"), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), opened, I(CLINICS)]]);
  assert.ok(!bank.body.some((paragraph) => paragraph.includes(opened) && paragraph.includes(I(CLINICS))), bank.body.join("\n\n"));
});

// "At Dreamforce" does not say which job the guides were part of; the résumé does.
test("a résumé fact with a place in it belongs to its own job", () => {
  const booth = "Created onboarding guides for 8 clinics at Dreamforce.";
  for (const saved of [[GLOBEX], [GLOBEX, booth]]) {
    const { body } = finish(payloadOf(saved, "Contoso", { contoso: [booth] }), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, I(booth), I(TICKETS)]]);
    assert.deepEqual(body.slice(1), [GLOBEX, `${CONTOSO_LEAD} ${I(booth)}`, `${RENTALS_LEAD} ${I(TICKETS)}`]);
  }
  const own = "Created onboarding guides for 8 clinics at Contoso.";
  const named = finish(payloadOf([GLOBEX], "Contoso", { contoso: [own] }), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, I(own), I(TICKETS)]]);
  assert.deepEqual(named.body.slice(1), [`${GLOBEX} ${I(own)}`, `${RENTALS_LEAD} ${I(TICKETS)}`]);
  const client = "Created onboarding guides for 8 clinics for Northwind Rentals.";
  const other = finish(payloadOf([GLOBEX], "Contoso", { contoso: [client] }), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, I(client), I(TICKETS)]]);
  assert.deepEqual(other.body.slice(1), [GLOBEX, `${CONTOSO_LEAD} ${I(client)}`, `${RENTALS_LEAD} ${I(TICKETS)}`]);
  // Two roles at one company, one fact from each.
  const { body } = finish(payloadOf([], "Northwind Rentals", { contoso: [booth] }), [[I(REVIEW), I(DASHBOARD)], [I(booth), I(TICKETS)]]);
  assert.ok(body.some((paragraph) => paragraph.includes(`${I(booth)} ${I(TICKETS)}`)), body.join("\n\n"));
});

test("facts that only the résumé's text holds are kept apart, and whole", () => {
  const [meals, algebra] = ["At St. Example’s Clinic, I served 90 meals a week.", "I taught algebra to 12 students."];
  const { body } = finish(payloadOf([], "Contoso", { volunteering: [meals, REVIEW, algebra] }), [[I(REVIEW), I(DASHBOARD)], [meals, algebra]]);
  assert.deepEqual(body.slice(1), [meals, algebra]);
});

test("a fact two jobs share stays with the job named before it", () => {
  const { body } = finish(payloadOf([RENTERS], "Contoso", { rentals: [CLINICS] }), [[I(REVIEW), I(DASHBOARD)], [RENTERS, I(CLINICS), I(TICKETS)]]);
  assert.deepEqual(body[1], `${RENTERS} ${I(CLINICS)} ${I(TICKETS)}`);
});

test("a personal project does not read as work at the job named before it", () => {
  const { body } = finish(payloadOf([GLOBEX]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, I(TIDES)]]);
  assert.ok(!body.some((paragraph) => paragraph.includes(GLOBEX) && paragraph.includes(I(TIDES))), body.join("\n\n"));
});

test("a certificate, a degree or a language stays: no one reads it as work at the job before it", () => {
  const [held, degree] = ["I hold a CompTIA A+ certification.", "I earned a degree in history."];
  for (const said of [held, degree, "I am fluent in Spanish.", "I’m bilingual.", "I am certified in Zendesk.", "I am certified in first aid by St. Example Ambulance.", "I am licensed to drive forklifts.", "I have a forklift license.",
    "I speak fluent Spanish.", "I speak Spanish, French and English.", "I'm a certified nursing assistant.", "I hold a certificate in first aid.", "I have a diploma in design.",
    "I hold a forklift licence.", "I earned a Bachelor of Science in Biology.", "I have a master’s in history."]) {
    const saved = said === held || said === degree ? [GLOBEX, SALESFORCE] : [GLOBEX, SALESFORCE, said];
    const { body } = finish(payloadOf(saved, "Contoso", { certifications: [held], education: [degree] }), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, said, SALESFORCE]]);
    assert.deepEqual(body.slice(1), [`${GLOBEX} ${said}`, SALESFORCE]);
  }
  const french = "I am fluent in French.";
  const { body } = finish(payloadOf([GLOBEX], "Contoso", { volunteering: [french] }), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, french]]);
  assert.deepEqual(body.slice(1), [`${GLOBEX} ${french}`]);
});

// Review of the rule above, 2026-12-22: it split a saved line that goes on after such a sentence.
test("a line that says more than that is kept whole and apart", () => {
  const line = ["I am fluent in Spanish.", "I answered 40 Spanish calls a day."];
  assert.deepEqual(finish(payloadOf([GLOBEX, line.join(" ")]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, ...line]]).body.slice(1), [GLOBEX, line.join(" ")]);
  const calls = "I speak Spanish with 40 customers a day.";
  assert.deepEqual(finish(payloadOf([GLOBEX, calls]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, calls]]).body.slice(1), [GLOBEX, calls]);
  const pallets = "I am licensed to drive forklifts and moved 90 pallets a day at Globex.";
  assert.deepEqual(finish(payloadOf([pallets, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [pallets, SALESFORCE]]).body.slice(1), [pallets, SALESFORCE]);
  const team = "I led a 12-person robotics team.";
  assert.deepEqual(finish(payloadOf([GLOBEX], "Contoso", { education: [team] }), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, team]]).body.slice(1), [GLOBEX, team]);
});

// 2026-12-22: "I am a certified nursing assistant and cared for 25 patients a day." stayed too, and read as
// 25 patients a day at the job before it.
test("a certificate followed by work with a number does not read as work at the job before it", () => {
  for (const line of ["I am a certified nursing assistant and cared for 25 patients a day.", "I'm fluent in Spanish and answered 40 calls a day.", "I am fluent in Spanish and personally handled calls for 9 clinics.",
    "I am a certified nursing assistant who cared for 25 patients a day.", "I hold a forklift license and moved 90 pallets a day.", "I earned a certificate in first aid and taught 12 nurses."]) {
    const { letter, body } = finish(payloadOf([GLOBEX, line]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, line]]);
    assert.deepEqual(body.slice(1), [GLOBEX, line]);
    assert.deepEqual(coverLetterRemovals(letter), []);
  }
});

test("a number that belongs to the certificate, the degree or the language moves nothing", () => {
  for (const said of ["I am fluent in 3 languages.", "I am certified in Microsoft 365.", "I am certified in Zendesk and Microsoft 365.", "I am certified in ISO 9001 and ISO 14001.", "I am licensed and insured in 2 states.",
    "I am certified in first aid and licensed in 2 states.", "I am a licensed electrician with 8 years of experience.", "I am a licensed electrician and certified welder with 8 years of experience.",
    "I am certified in first aid and completed 40 hours of training.", "I am certified in first aid and trained in 3 kinds of CPR.", "I hold a Class 2 forklift license.", "I have a degree in design, earned in 2019.", "I have a degree in nursing, awarded 2019.", "I am certified in first aid, renewed 2024.", "I have a degree in nursing, received 2019.", "I am certified in first aid, recertified 2024.",
    "I hold a certification in Excel and advanced SQL from 2021.", "I am fluent in Spanish and need 2 weeks' notice.",
    "I hold a master's degree in design and graduated 2nd in my class.", "I am certified in first aid, updated 2023.",
    "I am a certified, dedicated nurse with 10 years of experience.", "I am a licensed and motivated electrician with 12 years in the trade.", "I have a degree in biology and related sciences from 2015.", "I earned a bachelor's degree in nursing and maintained a 3.8 GPA.",
    "I am fluent in Spanish and learned 2 other languages.", "I hold a Class A license, endorsed for 3 trailers.",
    "I am certified in SQL and used it for 3 years.", "I am licensed, bonded and insured since 2015.", "I have a degree in history and studied abroad for 2 years."]) {
    const { body } = finish(payloadOf([GLOBEX, said]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, said]]);
    assert.deepEqual(body.slice(1), [`${GLOBEX} ${said}`]);
  }
});

// Three facts from one job and one from the other can't make the two connected paragraphs the writing
// check asks for, so the letter keeps the engine's order, where the tickets read as Globex work.
test("a letter that keeps the engine's order is kept apart as well", () => {
  const { body } = finish(payloadOf([GLOBEX]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, I(CLINICS), I(TICKETS)]]);
  assert.deepEqual(body, [`${CONTOSO_LEAD} ${I(REVIEW)} ${I(DASHBOARD)}`, GLOBEX, `${I(CLINICS)} ${I(TICKETS)}`]);
});

// The same rule must not put two jobs back together either.
test("a letter is kept apart even when that leaves one connected paragraph", () => {
  const { body } = finish(payloadOf([GLOBEX]), [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), GLOBEX, I(CLINICS)]]);
  assert.deepEqual(body, [`${CONTOSO_LEAD} ${I(REVIEW)} ${I(DASHBOARD)}`, `${I(TICKETS)} ${GLOBEX}`, `${CONTOSO_LEAD} ${I(CLINICS)}`]);
});

test("a requirement and the closing sentence go with the line they belong to", () => {
  const { body } = finish(payloadOf([GLOBEX, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, LEAD_IN, SALESFORCE, CLOSING]]);
  assert.deepEqual(body.slice(1), [GLOBEX, `${LEAD_IN} ${SALESFORCE} ${CLOSING}`]);
  const last = finish(payloadOf([GLOBEX, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX, SALESFORCE, LEAD_IN]]);
  assert.deepEqual(last.body.slice(1), [GLOBEX, `${SALESFORCE} ${LEAD_IN}`]);
  // With no evidence between them, the two keep their order.
  const bare = finish(payloadOf([GLOBEX]), [[I(REVIEW), I(DASHBOARD)], [GLOBEX], [LEAD_IN, CLOSING]]);
  assert.deepEqual(bare.body.slice(1), [GLOBEX, `${LEAD_IN} ${CLOSING}`]);
});

test("a résumé job with no company name is not found in every line", () => {
  const queue = "When tickets piled up, I ran the queue.";
  const { body } = finish(payloadOf([queue], ""), [[I(REVIEW), I(DASHBOARD)], [queue, I(CLINICS), I(TICKETS)]]);
  assert.deepEqual(body.slice(1), [`${queue} ${I(CLINICS)} ${I(TICKETS)}`]);
});

test("a sentence that ends like an earlier one starts its own paragraph", () => {
  const longer = "Last year I ran Salesforce for 40 reps.";
  const { body } = finish(payloadOf([longer, GLOBEX, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [longer, GLOBEX, SALESFORCE]]);
  assert.deepEqual(body.slice(1), [`${longer} ${GLOBEX}`, SALESFORCE]);
});

test("line breaks inside a paragraph stay", () => {
  const list = `${DEMOS}\n${GLOBEX}\n${SALESFORCE}`;
  assert.deepEqual(finish(payloadOf([DEMOS, GLOBEX, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [list]]).body.slice(1), [`${DEMOS}\n${GLOBEX}`, SALESFORCE]);
});

test("an invented sentence is still cut", () => {
  const invented = "I led a team of 25 engineers.";
  const { letter, body } = finish(payloadOf([TRAINED, SALESFORCE]), [[I(REVIEW), I(DASHBOARD)], [TRAINED, invented, SALESFORCE]], invented);
  assert.deepEqual(body.slice(1), [TRAINED, SALESFORCE]);
  assert.deepEqual(coverLetterRemovals(letter).map(({ text }) => text), [invented]);
});

test("a job is not introduced twice in a row", () => {
  const written = [[I(REVIEW), I(DASHBOARD)], [I(TICKETS), GLOBEX, I(CLINICS)], [I(MACROS)]];
  const { body } = finish(payloadOf([GLOBEX]), written);
  assert.deepEqual(body.slice(1), [`${I(TICKETS)} ${GLOBEX}`, `${CONTOSO_LEAD} ${I(CLINICS)}`, I(MACROS)]);
});

test("checking the finished letter again changes nothing", () => {
  const payload = payloadOf([TRAINED, SALESFORCE]);
  const { letter } = finish(payload, [[I(REVIEW), TRAINED], [I(ACCOUNTS), SALESFORCE]]);
  assert.equal(finalizeCoverLetter(payload, letter).coverLetter, letter.coverLetter);
});
