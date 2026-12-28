import assert from "node:assert/strict";
import test from "node:test";

import { assembleCoverLetterProviderOutput, assembleTailoredResumeProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { finalizeCoverLetter, finalizeTailoredResume } from "@/lib/ai/application-document-quality";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";

// Follow-up to PR #154, 2026-12-18. The fact catalog cuts a sentence before "and" plus a verb, and
// the truth check counted the part after it as evidence on its own. From the saved line "I never
// handled refunds and managed cash drawers." a cover letter could say "I managed cash drawers.",
// with the "never" left behind, and "The store manager set targets and managed vendor orders." gave
// the manager's work to the applicant. A résumé was already safe: its keep rule puts back the whole
// bullet or saved line when Gemini keeps only part of one. Fully synthetic applicant, job and employers.

const HEADER = "Northwind Market | Shift Lead | 2021–Present";
const OWN = ["Opened the store on weekdays.", "Counted the safe each night.", "Trained two new cashiers."];
// Always cited, so the letter keeps evidence from a saved line when the tested sentence goes.
const ALWAYS_SAVED = "I restocked the dairy aisle every morning.";
function payloadWith(bullets: string[], saved: string[] = []): ApplicationDocumentPayload {
  const all = [...OWN, ...bullets];
  const lines = [ALWAYS_SAVED, ...saved];
  const sourceText = [HEADER, ...all.map((bullet) => `• ${bullet}`)].join("\n");
  const rawText = ["Jordan Sample", "jordan.sample@example.test | Denver, CO", "", "EXPERIENCE", sourceText].join("\n");
  return buildApplicationDocumentPayload(
    { title: "Store Supervisor", company: "Example Buyer Co", description: "", requirements: lines.map((_, index) => `Retail requirement ${index}`), preferredQualifications: [], detectedTechStack: [] },
    { rawText, summary: "", skills: [], achievements: [], workHistory: [{ sourceText, company: "Northwind Market", title: "Shift Lead", endDate: "Present", bullets: all }], projects: [], education: [], certifications: [] },
    null,
    { schema: "apply-pilot/reviewed-evidence/v1", snapshotId: "snapshot-1", snapshotHash: "a".repeat(64), unresolvedGapIds: [],
      facts: lines.map((fact, index) => ({ gapId: `requirement:${index}`, fact, provenance: "OWNER_ATTESTED", sourceRef: null })) },
    undefined,
    { leaveOutAnswers: true }
  );
}

const bare = (value: string) => value.trim().replace(/[.!]+$/u, "").toLowerCase();
const factId = (payload: ApplicationDocumentPayload, excerpt: string) =>
  buildApplicationDocumentFactCatalog(payload).find((fact) => bare(fact.excerpt) === bare(excerpt))!.factId;
// Every way Gemini could cite the source for a line: each catalog fact that holds its words.
const factsHolding = (payload: ApplicationDocumentPayload, words: string) =>
  buildApplicationDocumentFactCatalog(payload).filter((fact) => fact.excerpt.toLowerCase().includes(words.toLowerCase()));

function resume(payload: ApplicationDocumentPayload, line: string, cited: string[]) {
  const text = ["Jordan Sample", "jordan.sample@example.test | Denver, CO", "", "EXPERIENCE", HEADER, ...OWN.map((bullet) => `• ${bullet}`), `• ${line}`].join("\n");
  return finalizeTailoredResume(payload, assembleTailoredResumeProviderOutput(payload, {
    professionalSummary: "", professionalSummaryFactId: "__NO_APPLICANT_FACT__", skillsSection: [], bulletRewrites: [],
    rolesOrProjectsToEmphasize: [], unsupportedKeywords: [], formattingWarnings: [], resumeText: text,
    resumeTextClaims: [{ claim: line, factIds: cited }]
  })).resumeText;
}

function letter(payload: ApplicationDocumentPayload, sentence: string, cited: string) {
  const own = [...OWN, ALWAYS_SAVED].map((line) => ({ claim: line.startsWith("I ") ? line : `I ${line[0]!.toLowerCase()}${line.slice(1)}`, factId: factId(payload, line) }));
  return finalizeCoverLetter(payload, assembleCoverLetterProviderOutput(payload, {
    title: "Cover letter", angle: "",
    coverLetter: [
      "Jordan Sample\njordan.sample@example.test | Denver, CO", "Dear Example Buyer Co Hiring Team,",
      "I am applying for the Store Supervisor position at Example Buyer Co.",
      `${own[0]!.claim} ${own[1]!.claim}`, `${own[2]!.claim} ${own[3]!.claim} ${sentence}`,
      "Thank you for your time and consideration.", "Sincerely,\nJordan Sample"
    ].join("\n\n"),
    claimsUsed: [...own, { claim: sentence, factId: cited }]
  })).coverLetter;
}

const NEGATED = [
  ["I never handled refunds and managed cash drawers.", "managed cash drawers"],
  ["Did not own a sales quota and supported the floor team.", "supported the floor team"],
  ["I wasn't trained on the register and used the scanner daily.", "used the scanner daily"],
  ["I didnt handle refunds and managed cash drawers.", "managed cash drawers"]
] as const;
const SOMEONE_ELSE = [
  ["The store manager set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["My team lead wrote the schedule and coordinated deliveries.", "coordinated deliveries"],
  ["Worked beside buyers who priced the stock and managed supplier returns.", "managed supplier returns"],
  ["Leadership set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Sam set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["At Northwind Market the manager set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Previously, the manager set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["When I started, the manager set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["I set the targets while the manager approved budgets and managed vendor orders.", "managed vendor orders"],
  ["My manager and I set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Sam & I set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Together with Sam, I set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Kelly set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Marketing set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Purchasing approved weekly targets and managed vendor orders.", "managed vendor orders"],
  ["Alfred was in charge of ordering and managed vendor orders.", "managed vendor orders"],
  ["(My manager) set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["kelly set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["The general manager of our store set weekly targets and managed vendor orders.", "managed vendor orders"],
  ["The manager was in charge of ordering and managed vendor orders.", "managed vendor orders"],
  ["Because I was new, the manager set weekly targets and managed vendor orders.", "managed vendor orders"]
] as const;
const sources = (source: string) => [payloadWith([source]), payloadWith([], [source])];

test("a letter never says the part after and on its own, whichever fact Gemini cites", () => {
  for (const [source, part] of [...NEGATED, ...SOMEONE_ELSE]) {
    const sentence = `I ${part}.`;
    for (const payload of sources(source)) {
      for (const fact of factsHolding(payload, part)) {
        const text = letter(payload, sentence, fact.factId);
        assert.ok(!text.includes(sentence) && text.includes(ALWAYS_SAVED), `${source} → ${text}`);
      }
    }
  }
});

test("a résumé never says the part after and on its own, and keeps the whole line instead", () => {
  for (const [source, part] of [...NEGATED, ...SOMEONE_ELSE]) {
    const line = `${part[0]!.toUpperCase()}${part.slice(1)}.`;
    const payload = payloadWith([source]);
    for (const fact of factsHolding(payload, part)) {
      const lines = resume(payload, line, [fact.factId]).split("\n");
      assert.ok(!lines.includes(`• ${line}`) && lines.includes(`• ${source}`), `${source} → ${lines.join(" / ")}`);
    }
  }
});

// The parts are still facts of the source line: a résumé may keep the whole line, citing them.
test("a résumé keeps a whole bullet whose parts lean on each other", () => {
  for (const source of [
    "Built a pipeline that cut costs 30% and led the rollout.",
    "The store manager set weekly targets and managed vendor orders.",
    "Handled refunds with no errors and managed cash drawers.",
    "I never handled refunds and managed cash drawers."
  ]) {
    const payload = payloadWith([source]);
    const parts = buildApplicationDocumentFactCatalog(payload).filter((fact) => source.includes(fact.excerpt.replace(/\.$/u, "")));
    for (const cited of [parts.map((fact) => fact.factId), [parts[0]!.factId]]) {
      assert.ok(resume(payload, source, cited).split("\n").includes(`• ${source}`), source);
    }
  }
});

// What the cut is for still works: two things the applicant did are each a fact, and a letter may
// say either one.
test("two things the applicant did are still two facts", () => {
  for (const [source, parts] of [
    ["Opened the store and managed cash drawers.", ["Opened the store", "managed cash drawers"]],
    ["I trained new cashiers and led the Saturday shift.", ["I trained new cashiers", "led the Saturday shift"]],
    ["At Northwind Market I counted the safe, then reduced shrink by 10%.", ["At Northwind Market I counted the safe", "reduced shrink by 10%"]],
    ["Never missed a shift; managed cash drawers.", ["Never missed a shift", "managed cash drawers"]],
    ["Never missed a quota, and managed cash drawers.", ["Never missed a quota", "managed cash drawers"]],
    ["I didn't miss a shift and managed cash drawers.", ["I didn't miss a shift", "managed cash drawers"]],
    ["This year I set weekly targets and managed vendor orders.", ["This year I set weekly targets", "managed vendor orders"]],
    ["Each week I counted the safe and managed cash drawers.", ["Each week I counted the safe", "managed cash drawers"]],
    ["Handled refunds with no errors and managed cash drawers.", ["Handled refunds with no errors", "managed cash drawers"]],
    ["Trained cashiers without a formal program and led the Saturday shift.", ["Trained cashiers without a formal program", "led the Saturday shift"]],
    ["Handled that account and managed renewals.", ["Handled that account", "managed renewals"]],
    ["I set the targets and managed vendor orders.", ["I set the targets", "managed vendor orders"]],
    ["As a cashier I handled refunds and managed cash drawers.", ["As a cashier I handled refunds", "managed cash drawers"]],
    ["Opened the store before the launch and managed cash drawers.", ["Opened the store before the launch", "managed cash drawers"]],
    ["Without a manager, led the Saturday shift and managed cash drawers.", ["Without a manager, led the Saturday shift", "managed cash drawers"]],
    ["Leadership: led a team of 5 and launched the loyalty program.", ["Leadership: led a team of 5", "launched the loyalty program"]],
    ["Operations: managed vendor orders and reduced shrink by 10%.", ["Operations: managed vendor orders", "reduced shrink by 10%"]],
    ["(Contract) Built dashboards and managed inventory counts.", ["(Contract) Built dashboards", "managed inventory counts"]],
    ["Responsible for automated deployments and led the migration.", ["Responsible for automated deployments", "led the migration"]],
    ["Key contributor to the redesigned checkout and led the rollout.", ["Key contributor to the redesigned checkout", "led the rollout"]],
    ["Spearhead initiatives focused on retention and grew revenue 12%.", ["Spearhead initiatives focused on retention", "grew revenue 12%"]],
    ["Hired as a cashier, promoted to lead, and managed cash drawers.", ["Hired as a cashier, promoted to lead", "managed cash drawers"]],
    ["Served as the lead for the redesigned checkout and managed vendor orders.", ["Served as the lead for the redesigned checkout", "managed vendor orders"]],
    ["Booked 220 qualified meetings and managed cash drawers.", ["Booked 220 qualified meetings", "managed cash drawers"]],
    ["Recovered lost revenue and reduced churn 10%.", ["Recovered lost revenue", "reduced churn 10%"]],
    ["Owned paid social and grew signups 30%.", ["Owned paid social", "grew signups 30%"]],
    ["Responsible for a store that has 40 staff and managed cash drawers.", ["Responsible for a store that has 40 staff", "managed cash drawers"]],
    ["Building automated tests and led the migration.", ["Building automated tests", "led the migration"]],
    ["With the manager out, I set weekly targets and managed vendor orders.", ["With the manager out, I set weekly targets", "managed vendor orders"]],
    ["With my team of 5, I launched the app and managed vendor orders.", ["With my team of 5, I launched the app", "managed vendor orders"]],
    ["Previously, I opened the store and managed cash drawers.", ["Previously, I opened the store", "managed cash drawers"]],
    ["At Northwind Market I counted the safe, and trained cashiers, then reduced shrink by 10%.", ["At Northwind Market I counted the safe, and trained cashiers", "reduced shrink by 10%"]]
  ] as const) {
    for (const payload of sources(source)) {
      const facts = buildApplicationDocumentFactCatalog(payload).map((fact) => bare(fact.excerpt));
      for (const part of parts) assert.ok(facts.includes(part.toLowerCase()), `${source}: ${JSON.stringify(facts)}`);
      const sentence = `I ${parts[1]}.`;
      assert.ok(letter(payload, sentence, factId(payload, parts[1])).includes(sentence), source);
    }
  }
});
