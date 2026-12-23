import { z } from "zod";

import { PublicApiError } from "@/lib/api-errors";
import {
  tailoredResumeLinesWithoutEvidence,
  unverifiedTailoredResumeClaims,
  validateRestoredResumeClaimEvidence,
  type ApplicationDocumentClaimEvidence,
  type ApplicationDocumentPayload
} from "@/lib/ai/application-document-claims";
import {
  applicationDocumentAtomicStrings,
  applicationDocumentSectionOf,
  buildApplicationDocumentFactCatalog,
  normalizeApplicationDocumentSourceLine,
  type ApplicationDocumentFact,
  type ApplicationDocumentSection
} from "@/lib/ai/application-document-facts";
import { applicationDocumentPriorityOpportunities } from "@/lib/ai/application-document-priorities";
import { jobWords, mustHaveLines, saysEligible, saysNothingNew, showsExperience } from "@/lib/ai/must-have-lines";
import { protectedResumeCitations } from "@/lib/ai/resume-tailoring-payload";
import { hideNameStops, sentenceSegmenter } from "@/lib/ai/sentences";

// Owner-approved tailoring rule (2026-11-05): a tailored résumé may trim extras but always keeps
// every job.
// - Always kept: identity/contact header lines, the summary, every work-history record header
//   (title, company, dates), every education record and every certification/licence record.
// - May be trimmed: skills, achievements, projects and bullets, down to the floors below.
// - Protected: résumé items the job match cited and skills whose words all appear in the job's
//   requirements. Owner decision 2026-12-12: an owner-attested fact saved for this job is used
//   where it fits; one Gemini leaves out stays out and is listed as left out. Fits means what the
//   score says (2026-12-16): a must-have the score credits only to saved lines is always shown, by
//   one of those lines, unless kept lines already say it (lib/ai/must-have-lines.ts).
// - Whole items only: a kept bullet, achievement, summary line or skill is its complete source
//   item (reworded faithfully or verbatim), never part of an item split at a semicolon or comma.
//   A partial rendering is replaced in place by the complete source line.
// - Source headings are kept: a renamed heading (CERTIFICATIONS for LICENSES) is put back.
// Anything required, protected or below a floor that Gemini omits is restored verbatim from the
// master résumé instead of discarding a paid result.
// Owner decision 2026-11-06: a line whose wording fails the truth check is reverted the same way:
// the line is removed and the source items it cited return verbatim in their own place.
export const TAILORED_RESUME_FLOORS = Object.freeze({ jobBullets: 2, skills: 10, achievements: 2 });

export type TailoredResumeItemKind =
  | "skill"
  | "achievement"
  | "bullet"
  | "record"
  | "line"
  | "owner_attested_fact"
  | "profile_skill";

// One trimmed (left-out) or server-restored item, with paste-ready verbatim source text.
export type TailoredResumeItem = Readonly<{
  ref: string;
  kind: TailoredResumeItemKind;
  context: string | null;
  text: string;
}>;

type ResumeOutput = { resumeText: string; claimEvidence: ApplicationDocumentClaimEvidence[] };

type Section = ApplicationDocumentSection;
type Placement = Section | "HEADER";
type RecordField = "workHistory" | "projects" | "education" | "certifications";
type UnitKind =
  | "header" | "summary" | "skill" | "achievement" | "record_header" | "bullet" | "other"
  | "owner_attested_fact" | "profile_skill";

type SourceLine = Readonly<{ text: string; key: string; facts: readonly ApplicationDocumentFact[] }>;
type Unit = {
  id: number;
  ref: string;
  kind: UnitKind;
  placement: Placement | null;
  record: SourceRecord | null;
  order: number;
  lines: SourceLine[];
  facts: ApplicationDocumentFact[];
  attachRef: string | null;
};
type SourceRecord = {
  ref: string;
  field: RecordField;
  order: number;
  // The employer (jobs) or project name an owner-attested sentence can name.
  name: string | null;
  headers: Unit[];
  bullets: Unit[];
  leading: Unit[];
};
type OwnerFactHome = Readonly<{ names: readonly string[]; cited: SourceRecord | null }>;
// loose: a labelled source line that is not a clean category (see buildSourceModel); it only
// labels skills of it that are kept on their own and never switches regrouping on.
type SkillCategory = Readonly<{ label: string | null; fact: ApplicationDocumentFact | undefined; skills: readonly Unit[]; loose: boolean }>;
type SourceModel = {
  factByKey: ReadonlyMap<string, ApplicationDocumentFact>;
  factByCitation: ReadonlyMap<string, ApplicationDocumentFact>;
  units: Unit[];
  records: SourceRecord[];
  sectionOrder: Section[];
  requiredSections: Section[];
  sourceHeadingText: ReadonlyMap<Section, string>;
  sourceLineKeys: ReadonlySet<string>;
  bulletedSourceLines: ReadonlySet<string>;
  ownerKeys: ReadonlyMap<string, readonly Unit[]>;
  skillCategories: readonly SkillCategory[];
  // Per owner-attested fact (clause): the employer or project names it reads under, and the record
  // its correction cites (sourceRef). One name places it under that employer; none or several, under
  // no job.
  ownerFactHomes: ReadonlyMap<string, OwnerFactHome>;
  // The typed owner line (fact index and line) each owner-attested sentence comes from.
  ownerLineOf: ReadonlyMap<Unit, string>;
  // Its place in the owner's answer, counting every sentence of the answer.
  ownerPartOf: ReadonlyMap<Unit, number>;
  // A whole multi-sentence owner line, copied as typed, expresses each of its sentences.
  ownerLineFacts: ReadonlyMap<string, readonly ApplicationDocumentFact[]>;
  sourceHeadingCounts: ReadonlyMap<Section, number>;
  // An owner-attested line in résumé voice, when the unchanged truth check accepts that wording.
  inResumeVoice: (text: string, citations: ApplicationDocumentClaimEvidence["citations"], under?: SourceRecord | null) => string;
};

const RECORD_FIELDS: readonly RecordField[] = ["workHistory", "projects", "education", "certifications"];
const RECORD_SECTION: Record<RecordField, Section> = {
  workHistory: "EXPERIENCE",
  projects: "PROJECTS",
  education: "EDUCATION",
  certifications: "CERTIFICATIONS"
};
const DEFAULT_SECTION_ORDER: readonly Section[] = [
  "SUMMARY", "SKILLS", "EXPERIENCE", "PROJECTS", "EDUCATION", "CERTIFICATIONS", "ACHIEVEMENTS", "ADDITIONAL INFORMATION"
];
const markerPattern = /^([-*•▪◦–—])\s+/u;

function sectionOf(line: string): Section | null {
  return applicationDocumentSectionOf(line);
}

// The catalog's own de-duplication key, and the same key for a rendered (possibly bulleted) line.
function factKey(value: string) {
  return value.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
}
function lineKey(value: string) {
  return factKey(normalizeApplicationDocumentSourceLine(value));
}

// Whole-word, case- and spacing-insensitive containment: the completeness semantics the
// quality validator has always used, so SQL is never "present" inside PostgreSQL.
function comparable(value: string) {
  return value.trim().replace(/^[-*•▪◦–—]\s+/u, "").replace(/\s+/gu, " ").toLocaleLowerCase();
}
function escapeRegularExpression(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
function containsNormalized(normalizedHaystack: string, value: string) {
  const normalizedValue = comparable(value);
  if (!normalizedValue) return false;
  const left = /^[\p{L}\p{N}]/u.test(normalizedValue) ? "(?:^|[^\\p{L}\\p{N}])" : "";
  const right = /[\p{L}\p{N}]$/u.test(normalizedValue) ? "(?![\\p{L}\\p{N}])" : "";
  return new RegExp(`${left}${escapeRegularExpression(normalizedValue)}${right}`, "u").test(normalizedHaystack);
}
export function containsComparableText(haystack: string, value: string) {
  return containsNormalized(comparable(haystack), value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function nonblankLines(value: string) {
  return value.split(/\r?\n/u).filter((line) => line.trim());
}
function uniqueFacts(facts: readonly ApplicationDocumentFact[]) {
  const seen = new Set<string>();
  return facts.filter((fact) => !seen.has(fact.factId) && Boolean(seen.add(fact.factId)));
}
// "Label: a, b, c" -> label and lower-cased items (the same parse the rewording list check uses).
function listParts(text: string) {
  const trimmed = normalizeApplicationDocumentSourceLine(text).replace(/[.;]+$/u, "");
  const labelled = trimmed.match(/^([^:,;|]{1,40}):\s*(.+)$/u);
  const items = (labelled ? labelled[2]! : trimmed).split(/\s*[,;|·•]\s*/u).map(factKey).filter(Boolean);
  return { label: labelled ? labelled[1]!.trim() : null, items };
}

// The items of a "Label: a (x, y), b" line split only outside parentheses, each without its
// trailing parenthetical detail: ["a", "b"].
function itemsOutsideParentheses(text: string) {
  const trimmed = normalizeApplicationDocumentSourceLine(text).replace(/[.;]+$/u, "");
  const body = trimmed.match(/^[^:,;|]{1,40}:\s*(.+)$/u)?.[1] ?? trimmed;
  const items: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of body) {
    if (character === "(") depth += 1;
    if (character === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && /[,;|·•]/u.test(character)) {
      items.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  items.push(current);
  return items.map((item) => factKey(item.replace(/\s*\([^()]*\)\s*$/u, ""))).filter(Boolean);
}

export function tailoredResumeSourceHeaderLines(payload: ApplicationDocumentPayload) {
  if (typeof payload.resume?.rawText !== "string") return [];
  const lines: string[] = [];
  for (const rawLine of payload.resume.rawText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (sectionOf(line)) break;
    if (line) lines.push(line);
  }
  return lines.slice(0, 3);
}

function buildSourceModel(payload: ApplicationDocumentPayload): SourceModel {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const factByKey = new Map(facts.map((fact) => [factKey(fact.excerpt), fact]));
  const factByCitation = new Map(facts.map((fact) => [`${fact.ref}\u0000${comparable(fact.excerpt)}`, fact]));
  const factsOf = (text: string) => uniqueFacts(applicationDocumentAtomicStrings(text)
    .flatMap((atom) => factByKey.get(factKey(atom)) ?? []));
  const sourceLine = (text: string): SourceLine => {
    const normalized = normalizeApplicationDocumentSourceLine(text);
    return { text: normalized, key: factKey(normalized), facts: factsOf(text) };
  };
  const units: Unit[] = [];
  const add = (input: Omit<Unit, "id" | "facts" | "attachRef"> & { attachRef?: string | null }) => {
    const lines = input.lines.filter((line) => line.text && line.facts.length);
    const unitFacts = uniqueFacts(lines.flatMap((line) => line.facts));
    if (!unitFacts.length) return null;
    const unit: Unit = { ...input, attachRef: input.attachRef ?? null, lines, facts: unitFacts, id: units.length };
    units.push(unit);
    return unit;
  };

  tailoredResumeSourceHeaderLines(payload).forEach((text, order) => add({
    ref: "resume.rawText", kind: "header", placement: "HEADER", record: null, order, lines: [sourceLine(text)]
  }));
  if (typeof payload.resume?.summary === "string") {
    nonblankLines(payload.resume.summary).forEach((text, order) => add({
      ref: "resume.summary", kind: "summary", placement: "SUMMARY", record: null, order, lines: [sourceLine(text)]
    }));
  }
  for (const [field, kind, placement] of [
    ["skills", "skill", "SKILLS"],
    ["achievements", "achievement", "ACHIEVEMENTS"]
  ] as const) {
    const values = payload.resume?.[field];
    const seen = new Set<string>();
    if (!Array.isArray(values)) continue;
    values.forEach((value, index) => {
      if (typeof value !== "string" || !value.trim()) return;
      const lines = nonblankLines(value).map(sourceLine);
      const key = lines.map((line) => line.key).join("\n");
      if (seen.has(key)) return;
      seen.add(key);
      add({ ref: `resume.${field}[${index}]`, kind, placement, record: null, order: index, lines });
    });
  }

  const records: SourceRecord[] = [];
  for (const field of RECORD_FIELDS) {
    const values = payload.resume?.[field];
    if (!Array.isArray(values)) continue;
    values.forEach((value, index) => {
      if (!isRecord(value)) return;
      const ref = `resume.${field}[${index}]`;
      const nameValue = field === "workHistory" ? value.company : field === "projects" ? value.name : null;
      const name = typeof nameValue === "string" && nameValue.trim() ? nameValue.trim() : null;
      const record: SourceRecord = { ref, field, order: index, name, headers: [], bullets: [], leading: [] };
      const detailKey = field === "education" || field === "certifications" ? "details" : "bullets";
      const seenBullets = new Set<string>();
      const bulletLines = (Array.isArray(value[detailKey]) ? value[detailKey] as unknown[] : [])
        .filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        .map((bullet) => nonblankLines(bullet).map(sourceLine))
        .filter((lines) => {
          const key = lines.map((line) => line.key).join("\n");
          return !seenBullets.has(key) && Boolean(seenBullets.add(key));
        });
      const bulletFactIds = new Set(bulletLines.flat().flatMap((line) => line.facts.map((fact) => fact.factId)));
      const ownedByBullets = (text: string) => {
        const lineFacts = factsOf(text);
        return lineFacts.length > 0 && lineFacts.every((fact) => bulletFactIds.has(fact.factId));
      };
      const headerTexts = typeof value.sourceText === "string" && value.sourceText.trim()
        ? nonblankLines(value.sourceText).filter((text) => !ownedByBullets(text))
        : Object.entries(value)
          .filter(([key]) => key !== "sourceText" && key !== detailKey)
          .flatMap(([, item]) => applicationDocumentAtomicStrings(item))
          .filter((text) => !ownedByBullets(text));
      const seenHeaders = new Set<string>();
      headerTexts.forEach((text, order) => {
        const line = sourceLine(text);
        if (seenHeaders.has(line.key)) return;
        seenHeaders.add(line.key);
        const unit = add({ ref, kind: "record_header", placement: RECORD_SECTION[field], record, order, lines: [line] });
        if (unit) record.headers.push(unit);
      });
      bulletLines.forEach((lines, order) => {
        const unit = add({ ref, kind: "bullet", placement: RECORD_SECTION[field], record, order, lines });
        if (unit) record.bullets.push(unit);
      });
      if (record.headers.length || record.bullets.length) records.push(record);
    });
  }
  for (const opportunity of applicationDocumentPriorityOpportunities(payload)) {
    const record = records.find((candidate) => candidate.ref === opportunity.ref);
    if (!record) continue;
    record.leading = record.bullets.filter((unit) =>
      unit.facts.some((fact) => opportunity.leadingFactIds.includes(fact.factId)));
  }

  const resumeCovered = new Set(units.flatMap((unit) => unit.facts.map((fact) => fact.factId)));
  const unitLineKeys = new Set(units.flatMap((unit) => unit.lines.map((line) => line.key)));
  const skillsByKey = new Map(units.filter((unit) => unit.kind === "skill" && unit.lines.length === 1)
    .map((unit) => [unit.lines[0]!.key, unit]));
  // Raw-only lines that are not résumé content of their own: unrecognized section headings and
  // list lines whose every part is already a parsed item (e.g. "Sales tools: Salesforce, Gong").
  const structuralOrDuplicate = (text: string) => {
    if (/^[\p{Lu}][\p{Lu}\s&/+,-]{1,48}$/u.test(text) && !/\p{Ll}/u.test(text)) return true;
    const parts = listParts(text).items;
    return parts.length >= 2 && parts.every((part) => unitLineKeys.has(part));
  };
  const sourceLineKeys = new Set<string>();
  const bulletedSourceLines = new Set<string>();
  const sourceHeadings: Section[] = [];
  const sourceHeadingCounts = new Map<Section, number>();
  const headingTexts = new Map<Section, Set<string>>();
  const skillCategories: SkillCategory[] = [];
  if (typeof payload.resume?.rawText === "string") {
    let placement: Placement = "HEADER";
    let order = 0;
    const seen = new Set<string>();
    for (const raw of payload.resume.rawText.split(/\r?\n/u)) {
      const heading = sectionOf(raw);
      if (heading) {
        placement = heading;
        if (!sourceHeadings.includes(heading)) sourceHeadings.push(heading);
        sourceHeadingCounts.set(heading, (sourceHeadingCounts.get(heading) ?? 0) + 1);
        headingTexts.set(heading, (headingTexts.get(heading) ?? new Set()).add(raw.trim()));
        continue;
      }
      if (!raw.trim()) continue;
      const line = sourceLine(raw);
      sourceLineKeys.add(line.key);
      if (markerPattern.test(raw.trim())) bulletedSourceLines.add(line.key);
      if (placement === "SKILLS") {
        const parts = listParts(raw);
        const skills = parts.items.map((item) => skillsByKey.get(item));
        // Live case 2026-11-14: a line grouped with semicolons ("Tools: a, b; c, d; e") is several
        // catalog facts, not one, so its label was dropped ("c, d" printed alone). The label is
        // then cited by the fact that holds it ("Tools: a, b").
        const labelFact = factByKey.get(line.key) ?? (parts.label === null ? undefined : line.facts.find((fact) =>
          comparable(normalizeApplicationDocumentSourceLine(fact.excerpt)).startsWith(comparable(`${parts.label}:`))));
        if ((parts.label !== null || skills.length >= 2) && skills.length && skills.every(Boolean)) {
          skillCategories.push({ label: parts.label, fact: labelFact, skills: skills as Unit[], loose: false });
        } else if (parts.label !== null && labelFact) {
          // Live case 2026-11-06: a labelled line whose items carry parenthetical detail ("Vendor
          // management (Contoso, Fabrikam), …") is not a clean category and is never regrouped, but a
          // skill of it that comes back alone still prints under its label.
          const listed = [...new Set(itemsOutsideParentheses(raw).flatMap((item) => skillsByKey.get(item) ?? []))];
          if (listed.length) skillCategories.push({ label: parts.label, fact: labelFact, skills: listed, loose: true });
        }
      }
      if (!line.facts.length || line.facts.every((fact) => resumeCovered.has(fact.factId)) || seen.has(line.key) ||
        structuralOrDuplicate(line.text)) continue;
      seen.add(line.key);
      add({ ref: "resume.rawText", kind: "other", placement, record: null, order: order++, lines: [line] });
    }
  }

  const applicantCovered = new Set(units.flatMap((unit) => unit.facts.map((fact) => fact.factId)));
  const ownerFactHomes = new Map<string, OwnerFactHome>();
  const ownerLineOf = new Map<Unit, string>();
  const ownerPartOf = new Map<Unit, number>();
  const ownerLineFacts = new Map<string, readonly ApplicationDocumentFact[]>();
  const reviewedFacts = payload.reviewedEvidence?.facts;
  // "Managed 40 accounts for J.B. Example Services, Inc." is cut after "J.B.", and the rest is a part of the
  // employer's name, not a line to put back.
  const nameParts = new Set(records.flatMap(({ field, name }) => field === "workHistory" && name ? applicationDocumentAtomicStrings(name).map(factKey) : []));
  if (Array.isArray(reviewedFacts)) {
    reviewedFacts.forEach((value, index) => {
      if (!isRecord(value) || typeof value.fact !== "string") return;
      const cited = typeof value.sourceRef === "string" ? records.find((record) => record.ref === value.sourceRef) ?? null : null;
      // Live case 2026-11-09: one owner line naming several employers was a single item, so a line
      // that kept part of it was replaced by the whole first-person paragraph under one job. Each
      // sentence is now its own item, and each of its facts reads under the employer it names.
      let place = 0;
      nonblankLines(value.fact).forEach((typed, lineIndex) => {
        const typedKey = `${index}:${lineIndex}`;
        const sentences = [...sentenceSegmenter.segment(typed)].map(({ segment }) => segment.trim()).filter(Boolean);
        if (sentences.length > 1) ownerLineFacts.set(factKey(normalizeApplicationDocumentSourceLine(typed)), factsOf(typed));
        sentences.forEach((sentence, part) => {
          const at = place++;
          const line = sourceLine(sentence);
          if (line.facts.every((fact) => applicantCovered.has(fact.factId) || nameParts.has(factKey(fact.excerpt)))) return;
          const sentenceNames = namesIn(records, sentence);
          const named = sentenceNames.length === 1 ? recordsNamed(records, sentenceNames) : [];
          for (const fact of line.facts) {
            // A clause naming no employer belongs where its sentence does ("At A I did X and did Y").
            const own = namesIn(records, fact.excerpt);
            ownerFactHomes.set(fact.factId, { names: own.length ? own : sentenceNames, cited });
          }
          const unit = add({
            ref: `reviewedEvidence.facts[${index}].fact`, kind: "owner_attested_fact", placement: "ADDITIONAL INFORMATION",
            record: null, order: index + (lineIndex * 100 + part) / 10_000, lines: [line],
            // Two jobs at one employer: the line does not say which, so it goes under neither.
            attachRef: cited?.ref ?? (named.length === 1 ? named[0]!.ref : null)
          });
          if (!unit) return;
          unit.facts.forEach((fact) => applicantCovered.add(fact.factId));
          ownerLineOf.set(unit, typedKey);
          ownerPartOf.set(unit, at);
        });
      });
    });
  }
  const profileSkills = payload.profile?.skillsToEmphasize;
  if (Array.isArray(profileSkills)) {
    profileSkills.forEach((value, index) => {
      if (typeof value !== "string" || !value.trim()) return;
      const lines = nonblankLines(value).map(sourceLine);
      if (lines.flatMap((line) => line.facts).every((fact) => applicantCovered.has(fact.factId))) return;
      const unit = add({
        ref: `profile.skillsToEmphasize[${index}]`, kind: "profile_skill", placement: null, record: null, order: index, lines
      });
      unit?.facts.forEach((fact) => applicantCovered.add(fact.factId));
    });
  }

  const ownerKeys = new Map<string, Unit[]>();
  for (const unit of units) {
    for (const line of unit.lines) ownerKeys.set(line.key, [...(ownerKeys.get(line.key) ?? []), unit]);
  }
  const hasUnits = (kind: UnitKind) => units.some((unit) => unit.kind === kind);
  const hasRecords = (field: RecordField) => records.some((record) => record.field === field);
  const requiredContent: Array<[Section, boolean]> = [
    ["SUMMARY", hasUnits("summary")],
    ["SKILLS", hasUnits("skill")],
    ["EXPERIENCE", hasRecords("workHistory")],
    ["EDUCATION", hasRecords("education")],
    ["CERTIFICATIONS", hasRecords("certifications")],
    ["ACHIEVEMENTS", hasUnits("achievement")]
  ];
  return {
    factByKey,
    factByCitation,
    units,
    records,
    sectionOrder: [...sourceHeadings, ...DEFAULT_SECTION_ORDER.filter((section) => !sourceHeadings.includes(section))],
    requiredSections: requiredContent.flatMap(([section, present]) =>
      present && sourceHeadings.includes(section) ? [section] : []),
    sourceHeadingText: new Map([...headingTexts].flatMap(([section, texts]) =>
      texts.size === 1 ? [[section, [...texts][0]!] as const] : [])),
    sourceLineKeys,
    bulletedSourceLines,
    ownerKeys,
    skillCategories,
    ownerFactHomes,
    ownerLineOf,
    ownerPartOf,
    ownerLineFacts,
    sourceHeadingCounts,
    inResumeVoice: (text, citations, under) => {
      const voiced = withoutOwnEmployer(ownerLineInResumeVoice(text), under);
      if (voiced === text) return text;
      try {
        // The check restored lines face; any refusal keeps the owner's own wording.
        validateRestoredResumeClaimEvidence(payload, [{ claim: voiced, citations: [...citations] }]);
        return voiced;
      } catch {
        return text;
      }
    }
  };
}

// Live case 2026-11-14: an owner line under the job it names repeated it ("At Wayfair, worked
// closely with engineering…" under the Wayfair heading). There the leading "At <that employer>,"
// goes; anywhere else it stays, since it says where the work happened.
function withoutOwnEmployer(text: string, under: SourceRecord | null | undefined) {
  const name = under?.name?.trim();
  if (!name) return text;
  const lead = text.match(/^At\s+([^,]{1,60}),\s+(?=\p{L})/u);
  if (!lead || comparable(lead[1]!) !== comparable(name)) return text;
  const rest = text.slice(lead[0].length);
  return `${rest.charAt(0).toLocaleUpperCase()}${rest.slice(1)}`;
}

// The employer and project names a text names (whole words, any case), one entry per distinct name.
function namesIn(records: readonly SourceRecord[], text: string) {
  return [...new Set(records.flatMap((record) =>
    record.name && containsComparableText(text, record.name) ? [comparable(record.name)] : []))];
}
// Every record with one of these names (two roles at one employer share it).
function recordsNamed(records: readonly SourceRecord[], names: readonly string[]) {
  return records.filter((record) => record.name && names.includes(comparable(record.name)));
}

// A fact is in the document when its exact excerpt appears (whole words) or when a claim that
// appears in the document cites it.
function globallyIncluded(output: ResumeOutput) {
  const haystack = comparable(output.resumeText);
  const cited = new Set(output.claimEvidence
    .filter((entry) => containsNormalized(haystack, entry.claim))
    .flatMap((entry) => entry.citations.map((citation) => `${citation.ref}\u0000${comparable(citation.excerpt)}`)));
  const cache = new Map<string, boolean>();
  return (fact: ApplicationDocumentFact) => {
    let value = cache.get(fact.factId);
    if (value === undefined) {
      value = containsNormalized(haystack, fact.excerpt) || cited.has(`${fact.ref}\u0000${comparable(fact.excerpt)}`);
      cache.set(fact.factId, value);
    }
    return value;
  };
}

function protectedUnits(model: SourceModel, payload: ApplicationDocumentPayload) {
  const citations = protectedResumeCitations(isRecord(payload.protectedEvidence) ? payload.protectedEvidence.citations : null);
  const resumeUnits = model.units.filter((unit) => unit.ref.startsWith("resume."));
  const selected = new Set<Unit>();
  for (const { ref, excerpt } of citations) {
    const target = comparable(excerpt);
    const pool = ref === "resume.rawText" ? resumeUnits : resumeUnits.filter((unit) => unit.ref === ref);
    if (!target || !pool.length) continue;
    const exact = pool.filter((unit) => unit.lines.some((line) => comparable(line.text) === target));
    const within = pool.filter((unit) => unit.lines.some((line) => containsComparableText(excerpt, line.text)));
    const containing = pool.filter((unit) => unit.lines.some((line) => containsComparableText(line.text, excerpt)));
    const chosen = exact.length ? exact : within.length ? within
      : ref === "resume.rawText" ? containing.slice(0, 1) : containing;
    for (const unit of chosen) selected.add(unit);
  }
  // A skill whose words all appear in the job's requirements is kept.
  const requirements = Array.isArray(payload.job?.requirements)
    ? new Set(payload.job.requirements.flatMap((value) => typeof value === "string" ? jobWords(value) : []))
    : new Set<string>();
  for (const unit of model.units) {
    if (unit.kind !== "skill") continue;
    const words = jobWords(unit.lines.map((line) => line.text).join(" "));
    if (words.length && words.every((word) => requirements.has(word))) selected.add(unit);
  }
  return selected;
}

// Fact IDs Gemini must keep: résumé items the job match cited and skills whose words all appear
// in the job's requirements.
export function tailoredResumeProtectedFactIds(payload: ApplicationDocumentPayload) {
  const model = buildSourceModel(payload);
  const selected = protectedUnits(model, payload);
  return uniqueFacts(model.units.filter((unit) => selected.has(unit)).flatMap((unit) => unit.facts))
    .map((fact) => fact.factId);
}

// The owner-attested sentences still missing from a résumé that must show them: for each must-have
// the score credits only to saved lines, the experience of one of its lines, when none is all there.
function missingMustHaveUnits(model: SourceModel, payload: ApplicationDocumentPayload, isKept: (unit: Unit) => boolean) {
  const missing = new Set<Unit>();
  const shown = model.units.filter(isKept).map(unitText);
  const has = (unit: Unit) => isKept(unit) || missing.has(unit);
  for (const { requirement, refs } of mustHaveLines(payload)) {
    const lines = refs.map((ref) => model.units.filter((unit) =>
      unit.kind === "owner_attested_fact" && unit.ref === ref && showsExperience(unitText(unit))));
    if (lines.some((units) => units.every(has))) continue;
    const nothingNew = (unit: Unit, before: readonly Unit[]) => {
      const text = unitText(unit);
      const names = model.records.flatMap((record) => record.name && containsComparableText(text, record.name) ? [record.name] : []);
      return saysNothingNew(text, [...shown, ...before.map(unitText)], { requirement, names });
    };
    // A line that is partly there comes before another; one the truth check refuses in the owner's
    // words makes way for another credited one.
    for (const units of lines.sort((left, right) => Number(right.some(has)) - Number(left.some(has)))) {
      // A later sentence may lean on the one before it ("I trained 12 reps on it.") or limit it ("Not
      // as their manager."), so an answer goes in from its first sentence on, and only when every
      // sentence left out is already shown or just says where or when the owner can work.
      const added: Unit[] = [];
      for (const unit of units) {
        if (has(unit) || model.ownerPartOf.get(unit) !== added.length || nothingNew(unit, added)) break;
        added.push(unit);
      }
      if (!added.length) {
        if (units.some(has) || units.every((unit) => nothingNew(unit, []))) break;
        continue;
      }
      const leftOut = model.units.filter((unit) => unit.ref === added[0]!.ref && unit.kind === added[0]!.kind && !added.includes(unit));
      if (leftOut.some((unit) => !has(unit) && !saysEligible(unitText(unit)) && !nothingNew(unit, added))) continue;
      if (typedLines(model, added).some((group) => group.length > 1 && !restorable(payload, joinedUnits(group)))) continue;
      for (const unit of added) {
        missing.add(unit);
        shown.push(unitText(unit));
      }
      break;
    }
  }
  return missing;
}

function itemKind(unit: Unit): TailoredResumeItemKind {
  switch (unit.kind) {
    case "skill": return "skill";
    case "achievement": return "achievement";
    case "bullet": return "bullet";
    case "owner_attested_fact": return "owner_attested_fact";
    case "profile_skill": return "profile_skill";
    default: return "line";
  }
}
function recordContext(record: SourceRecord | null) {
  return record?.headers[0]?.lines[0]?.text ?? null;
}
// Restored lines keep the master résumé's own formatting: bulleted there, bulleted here.
function sourceBulleted(model: SourceModel, unit: Unit) {
  const key = unit.lines[0]?.key ?? "";
  return model.sourceLineKeys.has(key) ? model.bulletedSourceLines.has(key) : unit.kind === "bullet";
}
function unitText(unit: Unit) {
  return unit.lines.map((line) => line.text).join(" ");
}
function recordText(model: SourceModel, record: SourceRecord, bullets = record.bullets) {
  return [
    ...record.headers.map(unitText),
    ...bullets.map((unit) => `${sourceBulleted(model, unit) ? "• " : ""}${unitText(unit)}`)
  ].join("\n");
}
function unitItem(unit: Unit): TailoredResumeItem {
  return { ref: unit.ref, kind: itemKind(unit), context: unit.record ? recordContext(unit.record) : null, text: unitText(unit) };
}

// Where a unit may be rendered: a skill in SKILLS, an achievement in ACHIEVEMENTS, the summary in
// SUMMARY, contact lines above the first heading, and record content outside those sections.
function inHome(unit: Unit, section: Placement) {
  switch (unit.kind) {
    case "header": return section === "HEADER";
    case "summary": return section === "SUMMARY";
    case "skill": return section === "SKILLS";
    case "achievement": return section === "ACHIEVEMENTS";
    case "record_header":
    case "bullet": return section !== "SUMMARY" && section !== "SKILLS" && section !== "ACHIEVEMENTS";
    default: return true;
  }
}

type RenderedLine = { text: string; facts: readonly ApplicationDocumentFact[]; claim?: ApplicationDocumentClaimEvidence };

// Mutable rendering of the tailored résumé text plus the claim evidence that backs each line.
class ResumeDraft {
  lines: string[];
  readonly evidence: ApplicationDocumentClaimEvidence[];
  readonly added: ApplicationDocumentClaimEvidence[] = [];
  private readonly claimFacts = new Map<string, Set<string>>();
  private readonly evidenceKeys = new Set<string>();
  private cache: { keys: string[]; ids: Array<Set<string>>; sections: Placement[] } | null = null;

  constructor(private readonly model: SourceModel, output: ResumeOutput) {
    this.lines = output.resumeText.split(/\r?\n/u);
    this.evidence = [...output.claimEvidence];
    for (const entry of output.claimEvidence) this.note(entry);
  }

  private note(entry: ApplicationDocumentClaimEvidence) {
    const key = lineKey(entry.claim);
    const ids = this.claimFacts.get(key) ?? new Set<string>();
    for (const citation of entry.citations) {
      this.evidenceKeys.add(`${comparable(entry.claim)}\u0000${citation.ref}\u0000${citation.excerpt}`);
      const fact = this.model.factByCitation.get(`${citation.ref}\u0000${comparable(citation.excerpt)}`);
      if (fact) ids.add(fact.factId);
    }
    this.claimFacts.set(key, ids);
  }

  private view() {
    if (!this.cache) {
      let section: Placement = "HEADER";
      const keys = this.lines.map(lineKey);
      this.cache = {
        keys,
        ids: keys.map((key) => {
          const ids = new Set(this.claimFacts.get(key) ?? []);
          const direct = this.model.factByKey.get(key);
          if (direct) ids.add(direct.factId);
          for (const fact of this.model.ownerLineFacts.get(key) ?? []) ids.add(fact.factId);
          return ids;
        }),
        sections: this.lines.map((line) => {
          section = sectionOf(line) ?? section;
          return section;
        })
      };
    }
    return this.cache;
  }

  factIds(index: number) {
    return this.view().ids[index] ?? new Set<string>();
  }

  sectionAt(index: number): Placement {
    return this.view().sections[index] ?? "HEADER";
  }

  // Any line naming this unit (anchor search for records).
  matches(index: number, unit: Unit) {
    const key = this.view().keys[index];
    if (!key) return false;
    if (unit.lines.some((line) => line.key === key)) return true;
    const ids = this.factIds(index);
    return unit.facts.some((fact) => ids.has(fact.factId));
  }

  // A unit's home section; when the document has no heading for that home, anywhere counts.
  private inHomeAt(unit: Unit, index: number) {
    const home = unit.kind === "summary" ? "SUMMARY" : unit.kind === "skill" ? "SKILLS"
      : unit.kind === "achievement" ? "ACHIEVEMENTS" : null;
    if (home && this.headingIndex(home) < 0) return true;
    return inHome(unit, this.sectionAt(index));
  }

  // A line that renders this unit in its home section (verbatim, reworded or as a list item).
  renders(index: number, unit: Unit) {
    const line = this.lines[index] ?? "";
    const key = this.view().keys[index];
    if (!key || sectionOf(line) || !this.inHomeAt(unit, index)) return false;
    if (unit.lines.some((source) => source.key === key)) return true;
    const listed = unit.kind === "skill" && unit.lines.length === 1 && listParts(line).items.includes(unit.lines[0]!.key);
    // A source line owned by another item renders only that item, except that a skills line mixing
    // parsed skills with other entries ("Sales tools: Salesforce, Tinman (in-house CRM)") still lists
    // each of its skills.
    if (this.model.ownerKeys.get(key)?.some((owner) => owner !== unit)) return listed;
    const ids = this.factIds(index);
    if (unit.facts.some((fact) => ids.has(fact.factId))) return true;
    return listed;
  }

  // The line is a source line owned by an item that is not a skill (such as a mixed skills line).
  ownedByNonSkill(index: number) {
    const key = this.view().keys[index];
    return Boolean(key && this.model.ownerKeys.get(key)?.some((owner) => owner.kind !== "skill"));
  }

  renderedLines(unit: Unit) {
    const out: number[] = [];
    for (let index = 0; index < this.lines.length; index += 1) if (this.renders(index, unit)) out.push(index);
    return out;
  }

  // Every fact of the unit is expressed by the lines that render it there.
  wholeAt(unit: Unit, lines: readonly number[]) {
    return unit.facts.every((fact) => lines.some((index) =>
      this.factIds(index).has(fact.factId) || containsComparableText(this.lines[index] ?? "", fact.excerpt)));
  }

  find(unit: Unit, start = 0, end = this.lines.length) {
    for (let index = start; index < end; index += 1) if (this.matches(index, unit)) return index;
    return -1;
  }

  headingIndex(section: Section) {
    return this.lines.findIndex((line) => sectionOf(line) === section);
  }

  sectionRange(section: Placement) {
    if (section === "HEADER") {
      const first = this.lines.findIndex((line) => sectionOf(line) !== null);
      return { start: 0, end: first < 0 ? this.lines.length : first };
    }
    const heading = this.headingIndex(section);
    if (heading < 0) return null;
    let end = heading + 1;
    while (end < this.lines.length && !sectionOf(this.lines[end]!)) end += 1;
    return { start: heading + 1, end };
  }

  contentEnd(start: number, end: number) {
    let index = end;
    while (index > start && !this.lines[index - 1]!.trim()) index -= 1;
    return index;
  }

  marker(start: number, end: number) {
    for (const range of [[start, end], [0, this.lines.length]] as const) {
      for (let index = range[0]; index < range[1]; index += 1) {
        const match = this.lines[index]!.trim().match(markerPattern);
        if (match) return match[1]!;
      }
    }
    return "•";
  }

  private addEvidence(entry: ApplicationDocumentClaimEvidence) {
    const keys = entry.citations.map((citation) => `${comparable(entry.claim)}\u0000${citation.ref}\u0000${citation.excerpt}`);
    if (keys.every((key) => this.evidenceKeys.has(key))) return;
    this.evidence.push(entry);
    this.added.push(entry);
    this.note(entry);
  }

  insert(index: number, rendered: ReadonlyArray<RenderedLine | "">) {
    this.lines.splice(index, 0, ...rendered.map((line) => line === "" ? "" : line.text));
    for (const line of rendered) {
      if (line === "") continue;
      if (line.claim) this.addEvidence(line.claim);
      for (const fact of line.facts) {
        this.addEvidence({ claim: fact.excerpt, citations: [{ ref: fact.ref, excerpt: fact.excerpt }] });
      }
    }
    this.cache = null;
  }

  remove(indices: readonly number[]) {
    for (const index of [...indices].sort((a, b) => b - a)) this.lines.splice(index, 1);
    this.cache = null;
  }

  replaceText(index: number, text: string) {
    this.lines[index] = text;
    this.cache = null;
  }

  // Rewords one line in place (keeping its list marker); the claims that named it name the new text.
  reword(index: number, text: string, entry: ApplicationDocumentClaimEvidence) {
    const line = this.lines[index]!;
    const before = lineKey(line);
    this.lines[index] = `${line.match(/^\s*(?:[-*•▪◦–—]\s+)?/u)![0]}${text}`;
    let named = false;
    this.evidence.forEach((value, at) => {
      if (lineKey(value.claim) !== before) return;
      this.evidence[at] = { ...value, claim: text };
      this.note(this.evidence[at]!);
      named = true;
    });
    if (!named) this.addEvidence(entry);
    this.cache = null;
  }

  invalidate() {
    this.cache = null;
  }

  headingText(section: Section) {
    return this.model.sourceHeadingText.get(section) ?? section;
  }

  ensureSection(section: Placement) {
    const existing = this.sectionRange(section);
    if (existing) return existing;
    const target = section as Section;
    const rank = this.model.sectionOrder.indexOf(target);
    const next = this.lines.findIndex((line) => {
      const candidate = sectionOf(line);
      return candidate !== null && this.model.sectionOrder.indexOf(candidate) > rank;
    });
    if (next < 0) {
      const tail = this.contentEnd(0, this.lines.length);
      this.lines.splice(tail, this.lines.length - tail, ...(tail > 0 ? [""] : []), this.headingText(target));
    } else {
      this.lines.splice(next, 0, ...(next > 0 && this.lines[next - 1]!.trim() ? [""] : []), this.headingText(target), "");
    }
    this.cache = null;
    return this.sectionRange(target)!;
  }

  otherRecordHeaderAt(index: number, record: SourceRecord) {
    return this.model.records.some((candidate) => candidate !== record &&
      candidate.headers.some((unit) => this.matches(index, unit)));
  }

  recordBlock(record: SourceRecord) {
    let anchor = -1;
    for (let index = 0; index < this.lines.length && anchor < 0; index += 1) {
      if (record.headers.some((unit) => this.renders(index, unit))) anchor = index;
    }
    if (anchor < 0) return null;
    let end = anchor + 1;
    while (end < this.lines.length && !sectionOf(this.lines[end]!) && !this.otherRecordHeaderAt(end, record)) end += 1;
    let headerEnd = anchor + 1;
    while (headerEnd < end && record.headers.some((unit) => this.matches(headerEnd, unit))) headerEnd += 1;
    return { anchor, headerEnd, end };
  }

  firstRecordLine(record: SourceRecord) {
    for (let index = 0; index < this.lines.length; index += 1) {
      if ([...record.headers, ...record.bullets].some((unit) => this.renders(index, unit))) return index;
    }
    return -1;
  }
}

function renderUnit(model: SourceModel, draft: ResumeDraft, unit: Unit, range: { start: number; end: number }, bulleted = sourceBulleted(model, unit)): RenderedLine[] {
  const prefix = bulleted ? `${draft.marker(range.start, range.end)} ` : "";
  return unit.lines.map((line, index) => {
    if (unit.kind !== "owner_attested_fact") return { text: `${index === 0 ? prefix : ""}${line.text}`, facts: line.facts };
    // An owner-attested sentence is one sentence of a longer typed line, in résumé voice, so no
    // source line equals it: it carries one claim citing every fact it is made of.
    const citations = line.facts.map((fact) => ({ ref: fact.ref, excerpt: fact.excerpt }));
    const text = model.inResumeVoice(line.text, citations);
    return {
      text: `${index === 0 ? prefix : ""}${text}`,
      facts: line.facts,
      ...(line.facts.length > 1 || text !== line.text ? { claim: { claim: text, citations } } : {})
    };
  });
}

// Live case 2026-11-09: owner-added lines were pasted in the first person ("I'm a full-stack
// developer…"). In résumé voice a leading "I", "I'm a", "I am an", "I have" or "I've" before a
// past-tense verb or role is dropped, and "At X I raised…" reads "At X, raised…". Words are only
// removed (and a comma added), never added; a rewrite the unchanged truth check refuses is not used.
// Live case 2026-11-14: present-tense owner lines ("I build and debug…", "I write bug reports…",
// "I respond quickly…") kept their "I", so a plain "I" also goes before a present-tense action verb
// from the list below. A stative verb ("I speak", "I hold", "I care") or a modal ("I can") stays as
// typed, and so does a bare Yes or No a model echoed from a saved answer (the payload drops it).
const PAST_TENSE = /^(?:\p{L}+ed|led|built|ran|grew|won|made|held|taught|wrote|drove|cut|set|met|sold|kept|spent|took|gave|found|did|got|put|oversaw|began|brought|shipped)\b/iu;
const PRESENT_ACTION = /^(?:advise|analyze|answer|automate|build|coach|collaborate|configure|consult|coordinate|create|debug|deliver|design|develop|document|drive|guide|handle|help|implement|investigate|lead|maintain|manage|mentor|monitor|onboard|organize|own|partner|plan|prepare|present|reproduce|resolve|respond|review|run|schedule|sell|ship|support|teach|test|track|train|translate|troubleshoot|use|work|write)\b/iu;
function sentenceInResumeVoice(sentence: string) {
  if (/^(?:yes|no)\s*[.!]?$/iu.test(sentence)) return "";
  const capital = (value: string) => `${value.charAt(0).toLocaleUpperCase()}${value.slice(1)}`;
  const role = sentence.match(/^I(?:'m|’m|\s+am)\s+(?:(?:a|an)\s+)?(?=\S)/u);
  if (role) return capital(sentence.slice(role[0].length));
  const subject = sentence.match(/^I(?:(?:'ve|’ve|\s+have)\s+|\s+)(?=\S)/u);
  const verb = subject ? sentence.slice(subject[0].length) : "";
  if (subject && !/^been\b/iu.test(verb) && (PAST_TENSE.test(verb) || (/^I\s+$/u.test(subject[0]) && PRESENT_ACTION.test(verb)))) {
    return capital(verb);
  }
  const place = hideNameStops(sentence).match(/^((?:At|With|For|In|On)\s+[^,.;]{1,60}?),?\s+I\s+(?=\S)/u);
  const placed = place ? sentence.slice(place[0].length) : "";
  if (place && (PAST_TENSE.test(placed) || PRESENT_ACTION.test(placed))) return `${sentence.slice(0, place[1]!.length)}, ${placed}`;
  return sentence;
}
export function ownerLineInResumeVoice(text: string) {
  return [...sentenceSegmenter.segment(text)].map(({ segment }) => segment.trim()).filter(Boolean)
    .map(sentenceInResumeVoice).filter(Boolean).join(" ");
}

// Model-written owner-attested lines in the first person are put in résumé voice in place (without
// "At <employer>," under that employer's heading), with the claim that names them. Returns the
// changed claims (old comparable text to new text).
function ownerLinesInResumeVoice(model: SourceModel, draft: ResumeDraft) {
  const changes = new Map<string, string>();
  const under = readUnder(model, draft);
  draft.lines.forEach((line, index) => {
    if (!line.trim() || sectionOf(line)) return;
    if (model.units.some((unit) => unit.kind !== "owner_attested_fact" && draft.renders(index, unit))) return;
    const owned = model.units.filter((unit) => unit.kind === "owner_attested_fact" && draft.renders(index, unit));
    if (!owned.length) return;
    const text = normalizeApplicationDocumentSourceLine(line);
    const claimed = draft.evidence.filter((entry) => lineKey(entry.claim) === lineKey(text));
    const citations = claimed.length ? uniqueCitations(claimed.flatMap((entry) => entry.citations))
      : uniqueFacts(owned.flatMap((unit) => unit.facts)).map((fact) => ({ ref: fact.ref, excerpt: fact.excerpt }));
    const voiced = model.inResumeVoice(text, citations, under[index]);
    if (voiced === text) return;
    draft.reword(index, voiced, { claim: voiced, citations });
    changes.set(comparable(text), voiced);
  });
  return changes;
}

function uniqueCitations(citations: readonly ApplicationDocumentClaimEvidence["citations"][number][]) {
  return citations.filter((citation, index) => citations.findIndex((other) =>
    other.ref === citation.ref && other.excerpt === citation.excerpt) === index);
}

// Puts back the source's own section headings (LICENSES stays LICENSES) and adds a missing
// required heading above its retained content.
function normalizeHeadings(model: SourceModel, draft: ResumeDraft) {
  for (let index = 0; index < draft.lines.length; index += 1) {
    const section = sectionOf(draft.lines[index]!);
    const source = section ? model.sourceHeadingText.get(section) : undefined;
    if (source && draft.lines[index]!.trim() !== source) draft.replaceText(index, source);
  }
  for (const section of model.requiredSections) {
    if (draft.headingIndex(section) >= 0) continue;
    const owners = model.units.filter((unit) => unit.placement === section && unit.kind !== "other" && unit.kind !== "owner_attested_fact");
    let first = -1;
    for (let index = 0; index < draft.lines.length && first < 0; index += 1) {
      if (owners.some((unit) => draft.matches(index, unit))) first = index;
    }
    if (first < 0) continue;
    const text = draft.headingText(section);
    draft.insert(first, first > 0 && draft.lines[first - 1]!.trim() ? ["", { text, facts: [] }] : [{ text, facts: [] }]);
  }
}

type Action = "replace" | "insert";

function planRestoration(
  model: SourceModel,
  payload: ApplicationDocumentPayload,
  draft: ResumeDraft,
  revertedFactIds: ReadonlySet<string>
) {
  const plan = new Map<Unit, Action>();
  const wholeRecords = new Set<SourceRecord>();
  const leadingRestores = new Set<Unit>();
  const protectedSet = protectedUnits(model, payload);
  // Source items behind a reverted line return like protected items: in place, whole and verbatim.
  for (const unit of model.units) {
    if (unit.facts.some((fact) => revertedFactIds.has(fact.factId))) protectedSet.add(unit);
  }
  const rendered = new Map(model.units.map((unit) => [unit, draft.renderedLines(unit)]));
  const isRendered = (unit: Unit) => (rendered.get(unit)?.length ?? 0) > 0;
  const willHave = (unit: Unit) => isRendered(unit) || plan.has(unit);
  const restore = (unit: Unit) => {
    if (plan.has(unit)) return;
    if (!isRendered(unit)) plan.set(unit, "insert");
    else if (!draft.wholeAt(unit, rendered.get(unit)!)) plan.set(unit, "replace");
  };
  const fillFloor = (units: Unit[], floor: number) => {
    let missing = Math.min(floor, units.length) - units.filter(willHave).length;
    for (const unit of units) {
      if (missing <= 0) break;
      if (!willHave(unit)) {
        restore(unit);
        missing -= 1;
      }
    }
  };

  // Whole items only: anything kept is completed in place.
  for (const unit of model.units) if (isRendered(unit)) restore(unit);
  for (const unit of model.units) if (unit.kind === "header" || unit.kind === "summary") restore(unit);
  for (const record of model.records) {
    const all = [...record.headers, ...record.bullets];
    const required = record.field !== "projects";
    const protectedHere = all.filter((unit) => protectedSet.has(unit));
    if (!all.some(isRendered)) {
      if (!required && !protectedHere.length) continue;
      wholeRecords.add(record);
      for (const unit of all) plan.set(unit, "insert");
      continue;
    }
    if (required) record.headers.forEach(restore);
    else if (record.headers.length && !record.headers.some(isRendered)) restore(record.headers[0]!);
    protectedHere.forEach(restore);
    if (record.field === "education" || record.field === "certifications") record.bullets.forEach(restore);
    // Within-record job priority: when every leading fact was dropped, the first one returns
    // at the top of that record so the existing ordering rule can still be met.
    const leadingNeeded = record.leading.length > 0 && !record.leading.some(willHave) &&
      (record.field === "workHistory" ? record.bullets.length > 0 : record.bullets.some(willHave));
    if (leadingNeeded) {
      restore(record.leading[0]!);
      leadingRestores.add(record.leading[0]!);
    }
    if (record.field === "workHistory") fillFloor(record.bullets, TAILORED_RESUME_FLOORS.jobBullets);
  }
  for (const unit of model.units) if (protectedSet.has(unit) && !unit.record) restore(unit);
  fillFloor(model.units.filter((unit) => unit.kind === "skill"), TAILORED_RESUME_FLOORS.skills);
  fillFloor(model.units.filter((unit) => unit.kind === "achievement"), TAILORED_RESUME_FLOORS.achievements);
  const mustHave = missingMustHaveUnits(model, payload, willHave);
  mustHave.forEach(restore);
  return { plan, wholeRecords, leadingRestores, mustHave };
}

function insertWholeRecord(model: SourceModel, draft: ResumeDraft, record: SourceRecord) {
  const range = draft.ensureSection(RECORD_SECTION[record.field]);
  const siblings = model.records.filter((candidate) => candidate.field === record.field && candidate !== record);
  const anchors = siblings.map((candidate) => ({ candidate, at: draft.recordBlock(candidate)?.anchor ?? -1 }))
    .filter(({ at }) => at >= range.start && at < range.end);
  const separated = anchors.some(({ at }) => at > range.start && !draft.lines[at - 1]!.trim());
  const leading = record.leading[0];
  const bullets = leading ? [leading, ...record.bullets.filter((unit) => unit !== leading)] : record.bullets;
  const rendered = [...record.headers, ...bullets].flatMap((unit) => renderUnit(model, draft, unit, range));
  const next = anchors.filter(({ candidate }) => candidate.order > record.order).sort((a, b) => a.candidate.order - b.candidate.order)[0];
  if (next) {
    draft.insert(next.at, separated ? [...rendered, ""] : rendered);
  } else {
    const at = draft.contentEnd(range.start, range.end);
    draft.insert(at, separated && at > range.start ? ["", ...rendered] : rendered);
  }
  return bullets;
}

// Replaces a partial rendering of a unit with its complete source line, in the same place.
function replaceWhole(model: SourceModel, draft: ResumeDraft, unit: Unit) {
  const lines = draft.renderedLines(unit);
  if (!lines.length) return false;
  const owned = lines.filter((index) => {
    const ids = draft.factIds(index);
    return unit.lines.some((line) => line.key === lineKey(draft.lines[index]!)) ||
      (ids.size > 0 && [...ids].every((id) => unit.facts.some((fact) => fact.factId === id)));
  });
  const first = owned.length ? owned[0]! : lines.at(-1)! + 1;
  const bulleted = owned.length ? markerPattern.test(draft.lines[first]!.trim()) || sourceBulleted(model, unit) : sourceBulleted(model, unit);
  draft.remove(owned);
  draft.insert(first, renderUnit(model, draft, unit, { start: Math.max(0, first - 3), end: first + 3 }, bulleted));
  return true;
}

function insertRecordUnit(model: SourceModel, draft: ResumeDraft, unit: Unit, leading: boolean) {
  const record = unit.record!;
  const block = draft.recordBlock(record);
  if (unit.kind === "record_header") {
    if (!block) {
      // Bullets kept without their header: the header returns directly above them, when they are
      // in the record's own section. Otherwise (a project bullet under a job) it returns at the
      // end of that section, and placeInOwnRecords then moves the bullets under it.
      const first = draft.firstRecordLine(record);
      const own = first >= 0 && (draft.sectionAt(first) === RECORD_SECTION[record.field] ||
        draft.headingIndex(RECORD_SECTION[record.field]) < 0);
      const section = own ? null : draft.ensureSection(RECORD_SECTION[record.field]);
      const at = section ? draft.contentEnd(section.start, section.end) : first;
      draft.insert(at, renderUnit(model, draft, unit, { start: at, end: at }));
      return;
    }
    const later = record.headers.filter((candidate) => candidate.order > unit.order)
      .map((candidate) => draft.find(candidate, block.anchor, block.end)).filter((at) => at >= 0);
    const at = later.length ? Math.min(...later) : block.headerEnd;
    draft.insert(at, renderUnit(model, draft, unit, { start: block.anchor, end: block.end }));
    return;
  }
  if (!block) {
    const range = draft.ensureSection(RECORD_SECTION[record.field]);
    draft.insert(draft.contentEnd(range.start, range.end), renderUnit(model, draft, unit, range));
    return;
  }
  const range = { start: block.headerEnd, end: block.end };
  let at = draft.contentEnd(range.start, range.end);
  if (leading) {
    at = block.headerEnd;
  } else if (!record.leading.length) {
    const later = record.bullets.filter((candidate) => candidate.order > unit.order)
      .map((candidate) => draft.find(candidate, range.start, range.end)).filter((index) => index >= 0);
    if (later.length) at = Math.min(...later);
  }
  draft.insert(at, renderUnit(model, draft, unit, range));
}

function insertSectionUnit(model: SourceModel, draft: ResumeDraft, unit: Unit, last = false) {
  if (unit.attachRef) {
    const record = model.records.find((candidate) => candidate.ref === unit.attachRef);
    const block = record ? draft.recordBlock(record) : null;
    if (block) {
      const at = draft.contentEnd(block.headerEnd, block.end);
      draft.insert(at, renderUnit(model, draft, unit, { start: block.headerEnd, end: block.end }, true));
      return;
    }
  }
  const placement = unit.placement ?? "ADDITIONAL INFORMATION";
  const range = draft.ensureSection(placement);
  const later = last ? [] : model.units.filter((candidate) => candidate.kind === unit.kind && candidate.placement === placement &&
    candidate.order > unit.order).map((candidate) => draft.find(candidate, range.start, range.end)).filter((at) => at >= 0);
  const at = later.length ? Math.min(...later) : draft.contentEnd(range.start, range.end);
  const rendered = renderUnit(model, draft, unit, range);
  const needsGap = placement === "HEADER" && at === range.end && at < draft.lines.length && sectionOf(draft.lines[at]!) !== null &&
    (at === 0 || draft.lines[at - 1]!.trim() !== "");
  draft.insert(at, needsGap ? [...rendered, ""] : rendered);
}

function hasCleanSkillCategories(model: SourceModel) {
  return model.skillCategories.some((category) => !category.loose);
}

// When the source groups skills ("Sales tools: a, b, c"), the tailored SKILLS section lists the
// kept skills the same way, dropping only trimmed ones. Each line cites its category line and skills.
function regroupSkills(model: SourceModel, draft: ResumeDraft, restoredSkills: ReadonlySet<Unit>) {
  if (!hasCleanSkillCategories(model)) return;
  const skills = model.units.filter((unit) => unit.kind === "skill");
  // A mixed source skills line stays as it is; skills it lists are not listed again.
  const kept = new Set(skills.filter((unit) => restoredSkills.has(unit) ||
    draft.renderedLines(unit).some((index) => !draft.ownedByNonSkill(index))));
  if (!kept.size) return;
  const grouped = new Set(model.skillCategories.flatMap((category) => category.skills));
  const listed = new Set<Unit>();
  const lines: RenderedLine[] = [];
  for (const category of model.skillCategories) {
    const items = category.skills.filter((unit) => kept.has(unit) && !listed.has(unit));
    if (!items.length) continue;
    items.forEach((unit) => listed.add(unit));
    const label = category.label !== null && category.fact ? category.label : null;
    const text = `${label ? `${label}: ` : ""}${items.map(unitText).join(", ")}`;
    const facts = items.flatMap((unit) => unit.facts);
    const citations = [...(label ? [category.fact!] : []), ...facts].map((fact) => ({ ref: fact.ref, excerpt: fact.excerpt }));
    lines.push({ text, facts, claim: { claim: text, citations } });
  }
  for (const unit of skills) {
    if (kept.has(unit) && !grouped.has(unit)) lines.push({ text: unitText(unit), facts: unit.facts });
  }
  const range = draft.ensureSection("SKILLS");
  const current = [];
  for (let index = range.start; index < range.end; index += 1) {
    if (!draft.ownedByNonSkill(index) && skills.some((unit) => draft.renders(index, unit))) current.push(index);
  }
  if (current.map((index) => draft.lines[index]!.trim()).join("\n") === lines.map((line) => line.text).join("\n")) return;
  draft.remove(current);
  draft.insert(range.start, lines);
}

// Dated records (jobs, education, certifications) keep the master résumé's order, as the prompt asks
// ("Keep record chronology"); Gemini sometimes orders jobs by relevance instead. Each record's block
// (its header lines through the line before the next record or heading) moves whole; blank lines
// between blocks are kept. Projects may still be ordered by relevance.
function orderDatedRecords(model: SourceModel, draft: ResumeDraft) {
  for (const field of ["workHistory", "education", "certifications"] as const) {
    const placed = model.records.filter((record) => record.field === field)
      .flatMap((record) => {
        const block = draft.recordBlock(record);
        return block ? [{ record, ...block }] : [];
      })
      .sort((a, b) => a.anchor - b.anchor);
    if (placed.length < 2) continue;
    const inSourceOrder = [...placed].sort((a, b) => a.record.order - b.record.order);
    if (placed.every((entry, index) => entry === inSourceOrder[index])) continue;
    // Only reorder blocks that tile one region of one section, so nothing between them is moved.
    if (placed.some((entry, index) => index > 0 && placed[index - 1]!.end !== entry.anchor)) continue;
    if (new Set(placed.map((entry) => draft.sectionAt(entry.anchor))).size !== 1) continue;
    const start = placed[0]!.anchor;
    const end = placed.at(-1)!.end;
    const content = (entry: typeof placed[number]) => {
      const lines = draft.lines.slice(entry.anchor, entry.end);
      while (lines.length && !lines.at(-1)!.trim()) lines.pop();
      return lines;
    };
    const separated = placed.slice(0, -1).some((entry) => !draft.lines[entry.end - 1]!.trim());
    const trailing = draft.lines.slice(draft.contentEnd(start, end), end);
    const rebuilt = inSourceOrder.flatMap((entry, index) => [...(index > 0 && separated ? [""] : []), ...content(entry)]);
    draft.lines.splice(start, end - start, ...rebuilt, ...trailing);
    draft.invalidate();
  }
}

// Live case 2026-11-09: true bullets read under the wrong employer (a sales result under an
// operations job, e-commerce results under a lending job, a job bullet under a project), and an
// owner line naming one employer sat under another. Each line is attributed by where it reads:
// under the record header above it, up to the next record header or section heading.
// - A line that renders a record's bullet belongs under that record.
// - A line that renders an owner-attested sentence may read under the record it names (or the
//   record its correction cites), or outside every record. A sentence naming no employer, or
//   several, never reads under a job, because that would say where it happened.
type Misplacement = { index: number; unit: Unit; target: SourceRecord | null };

// The record each line reads under: null outside every record, undefined when a header line could
// open more than one record (identical header lines), where nothing is checked.
function readUnder(model: SourceModel, draft: ResumeDraft) {
  let current: SourceRecord | null | undefined = null;
  return draft.lines.map((line, index) => {
    if (sectionOf(line)) return (current = null);
    const opened = model.records.filter((record) => record.headers.some((unit) => draft.renders(index, unit)));
    if (opened.length === 1 || (opened.length > 1 && current && opened.includes(current))) {
      current = opened.length === 1 ? opened[0]! : current;
    } else if (opened.length > 1) {
      current = undefined;
    }
    return current;
  });
}

function misplacedLines(model: SourceModel, draft: ResumeDraft): Misplacement[] {
  const under = readUnder(model, draft);
  const out: Misplacement[] = [];
  draft.lines.forEach((line, index) => {
    const here = under[index];
    if (here === undefined || !line.trim() || sectionOf(line)) return;
    if (model.records.some((record) => record.headers.some((unit) => draft.renders(index, unit)))) return;
    const bullets = model.units.filter((unit) => unit.kind === "bullet" && unit.record?.headers.length && draft.renders(index, unit));
    if (bullets.length) {
      if (!bullets.some((unit) => unit.record === here)) out.push({ index, unit: bullets[0]!, target: bullets[0]!.record });
      return;
    }
    // Owner lines are attributed only by jobs and projects; a line in EDUCATION or CERTIFICATIONS
    // reads as an item of that list (an owner-attested certificate under a licence, say).
    if (!here || (here.field !== "workHistory" && here.field !== "projects")) return;
    const owned = model.units.filter((unit) => unit.kind === "owner_attested_fact" && draft.renders(index, unit));
    if (!owned.length) return;
    const ids = draft.factIds(index);
    const key = lineKey(line);
    const facts = owned.flatMap((unit) => unit.lines.some((source) => source.key === key) ? unit.facts
      : unit.facts.filter((fact) => ids.has(fact.factId) || containsComparableText(line, fact.excerpt)));
    const homes = ownerFactHomes(model, facts);
    if (!homes.includes(here)) out.push({ index, unit: owned[0]!, target: homes[0] ?? null });
  });
  return out;
}

// Where a line made of these owner-attested facts may read: under the employer every one of them
// names (each naming that one employer), or under the record their correction cites.
function ownerFactHomes(model: SourceModel, facts: readonly ApplicationDocumentFact[]) {
  const homes = facts.flatMap((fact) => model.ownerFactHomes.get(fact.factId) ?? []);
  if (!homes.length) return [];
  const [name] = homes[0]!.names;
  const named = homes.every((home) => home.names.length === 1 && home.names[0] === name) ? recordsNamed(model.records, [name!]) : [];
  const cited = homes.every((home) => home.cited && home.cited === homes[0]!.cited) ? [homes[0]!.cited!] : [];
  return [...new Set([...named, ...cited])];
}

// Record blocks that read in another section than their own (a job under PROJECTS or EDUCATION).
function misplacedRecords(model: SourceModel, draft: ResumeDraft) {
  return model.records.filter((record) => {
    const section = RECORD_SECTION[record.field];
    const block = draft.recordBlock(record);
    return block !== null && draft.headingIndex(section) >= 0 && draft.sectionAt(block.anchor) !== section;
  });
}

function moveRecordBlock(model: SourceModel, draft: ResumeDraft, record: SourceRecord) {
  const block = draft.recordBlock(record)!;
  const content = draft.lines.slice(block.anchor, draft.contentEnd(block.anchor, block.end));
  draft.remove(Array.from({ length: block.end - block.anchor }, (_, offset) => block.anchor + offset));
  const range = draft.ensureSection(RECORD_SECTION[record.field]);
  const siblings = model.records.filter((candidate) => candidate.field === record.field && candidate !== record)
    .map((candidate) => ({ candidate, at: draft.recordBlock(candidate)?.anchor ?? -1 }))
    .filter(({ at }) => at >= range.start && at < range.end);
  const separated = siblings.some(({ at }) => at > range.start && !draft.lines[at - 1]!.trim());
  const next = siblings.filter(({ candidate }) => candidate.order > record.order).sort((a, b) => a.at - b.at)[0];
  const lines = content.map((text) => ({ text, facts: [] }));
  if (next) {
    draft.insert(next.at, separated ? [...lines, ""] : lines);
  } else {
    const at = draft.contentEnd(range.start, range.end);
    draft.insert(at, separated && at > range.start ? ["", ...lines] : lines);
  }
}

// Moves a misplaced line, wording unchanged, under its own record (in source bullet order, as a
// restored bullet would go), or into the owner-attested section when it names no single record.
// Returns false when its record has no block to receive it (nothing is moved).
function moveLine(model: SourceModel, draft: ResumeDraft, { index, unit, target }: Misplacement) {
  const text = draft.lines[index]!.trim();
  if (target) {
    const home = draft.recordBlock(target);
    if (!home) return false;
    // A copy of a bullet its own record already shows whole is dropped, not moved.
    const shown = draft.renderedLines(unit).filter((at) => at !== index && at >= home.anchor && at < home.end);
    draft.remove([index]);
    if (shown.length && draft.wholeAt(unit, shown.map((at) => at > index ? at - 1 : at))) return true;
    const block = draft.recordBlock(target)!;
    const range = { start: block.headerEnd, end: block.end };
    let at = draft.contentEnd(range.start, range.end);
    if (unit.kind === "bullet" && target.leading.includes(unit)) {
      at = block.headerEnd;
    } else if (unit.kind === "bullet" && !target.leading.length) {
      const later = target.bullets.filter((candidate) => candidate.order > unit.order)
        .map((candidate) => draft.find(candidate, range.start, range.end)).filter((found) => found >= 0);
      if (later.length) at = Math.min(...later);
    }
    const bulleted = markerPattern.test(text) ? text : `${draft.marker(range.start, range.end)} ${text}`;
    draft.insert(at, [{ text: bulleted, facts: [] }]);
    return true;
  }
  draft.remove([index]);
  const range = draft.ensureSection(unit.placement === "HEADER" || !unit.placement ? "ADDITIONAL INFORMATION" : unit.placement);
  draft.insert(draft.contentEnd(range.start, range.end), [{ text: normalizeApplicationDocumentSourceLine(text), facts: [] }]);
  return true;
}

function placeInOwnRecords(model: SourceModel, draft: ResumeDraft) {
  const stuck = new Set<string>();
  for (let guard = 0; guard <= draft.lines.length * 2; guard += 1) {
    const record = misplacedRecords(model, draft).find((candidate) => !stuck.has(candidate.ref));
    if (record) {
      moveRecordBlock(model, draft, record);
      if (misplacedRecords(model, draft).includes(record)) stuck.add(record.ref);
      continue;
    }
    const next = misplacedLines(model, draft).find((candidate) => !stuck.has(lineKey(draft.lines[candidate.index]!)));
    if (!next) return;
    if (!moveLine(model, draft, next)) stuck.add(lineKey(draft.lines[next.index]!));
  }
}

const restorations = new WeakMap<object, readonly TailoredResumeItem[]>();

// Items the server restored verbatim into this exact output (empty when nothing was restored,
// including validated-cache replays of an already completed résumé).
export function tailoredResumeRestorations(output: object): readonly TailoredResumeItem[] {
  return restorations.get(output) ?? [];
}

// Deterministically completes the tailored résumé under the keep rule, verbatim from the master
// résumé, with exact claim evidence. Returns the same object when nothing needs changing.
// The typed fields that repeat a reworded line (summary, skills, bullet rewrites, emphasis) change
// with it, or the claims check would no longer find their evidence.
function withTypedFieldsReworded<T extends object>(output: T, changed: ReadonlyMap<string, string>): T {
  if (!changed.size) return output;
  const swap = (value: unknown) => typeof value === "string" ? changed.get(comparable(value)) ?? value : value;
  const result = { ...output } as Record<string, unknown>;
  if (typeof result.professionalSummary === "string") result.professionalSummary = swap(result.professionalSummary);
  for (const field of ["skillsSection", "rolesOrProjectsToEmphasize"] as const) {
    const values = result[field];
    if (Array.isArray(values)) result[field] = values.map(swap);
  }
  if (Array.isArray(result.bulletRewrites)) {
    result.bulletRewrites = result.bulletRewrites.map((item: unknown) =>
      isRecord(item) && typeof item.rewrite === "string" ? { ...item, rewrite: swap(item.rewrite) } : item);
  }
  return result as T;
}

function typedLines(model: SourceModel, units: readonly Unit[]) {
  return [...new Set(units.map((unit) => model.ownerLineOf.get(unit)))].map((typed) => units.filter((unit) => model.ownerLineOf.get(unit) === typed));
}

function insertOwnerLines(model: SourceModel, draft: ResumeDraft, units: readonly Unit[], last = false) {
  const lines = typedLines(model, units).map(joinedUnits).map(({ text, facts }) => ({ text, key: factKey(text), facts }));
  insertSectionUnit(model, draft, { ...units[0]!, attachRef: null, lines, facts: uniqueFacts(lines.flatMap(({ facts }) => facts)) }, last);
}

function joinedUnits(members: readonly Unit[]) {
  return { text: members.map(unitText).join(" "), facts: uniqueFacts(members.flatMap((member) => member.facts)) };
}

function restorable(payload: ApplicationDocumentPayload, { text, facts }: { text: string; facts: readonly ApplicationDocumentFact[] }) {
  try {
    validateRestoredResumeClaimEvidence(payload, [{ claim: text, citations: facts.map(({ ref, excerpt }) => ({ ref, excerpt })) }]);
    return true;
  } catch {
    return false;
  }
}

export function completeTailoredResume<T extends ResumeOutput>(
  payload: ApplicationDocumentPayload,
  output: T,
  revertedFactIds: ReadonlySet<string> = new Set()
): T {
  const model = buildSourceModel(payload);
  const draft = new ResumeDraft(model, output);
  normalizeHeadings(model, draft);
  const { plan, wholeRecords, leadingRestores, mustHave } = planRestoration(model, payload, draft, revertedFactIds);
  const voiced = new Map<string, string>();
  if (!plan.size && draft.lines.join("\n") === output.resumeText) {
    regroupSkills(model, draft, new Set());
    placeInOwnRecords(model, draft);
    for (const [before, after] of ownerLinesInResumeVoice(model, draft)) voiced.set(before, after);
    orderDatedRecords(model, draft);
    if (draft.lines.join("\n") === output.resumeText) return output;
  }

  const regrouping = hasCleanSkillCategories(model);
  const restoredSkills = new Set<Unit>();
  const items: Array<{ id: number; item: TailoredResumeItem }> = [];
  const done = new Set<Unit>();
  for (const unit of model.units) {
    const action = plan.get(unit);
    if (!action || done.has(unit) || mustHave.has(unit)) continue;
    if (unit.record && wholeRecords.has(unit.record)) {
      const bullets = insertWholeRecord(model, draft, unit.record);
      [...unit.record.headers, ...unit.record.bullets].forEach((member) => done.add(member));
      items.push({ id: unit.id, item: { ref: unit.record.ref, kind: "record", context: null, text: recordText(model, unit.record, bullets) } });
      continue;
    }
    if (unit.kind === "owner_attested_fact" && action === "insert" && !unit.attachRef) {
      // Sentences that follow each other in one typed owner line and belong to no job return
      // together, as typed.
      const first = model.ownerPartOf.get(unit)!;
      const group: Unit[] = [];
      for (const candidate of model.units) {
        if (candidate.kind === unit.kind && !candidate.attachRef && !done.has(candidate) && plan.get(candidate) === "insert" &&
          !mustHave.has(candidate) && model.ownerLineOf.get(candidate) === model.ownerLineOf.get(unit) &&
          model.ownerPartOf.get(candidate) === first + group.length) group.push(candidate);
      }
      group.forEach((member) => done.add(member));
      insertOwnerLines(model, draft, group);
      for (const member of group) items.push({ id: member.id, item: unitItem(member) });
      continue;
    }
    done.add(unit);
    if (unit.kind === "skill" && regrouping) {
      if (action === "insert") restoredSkills.add(unit);
      else if (!replaceWhole(model, draft, unit)) restoredSkills.add(unit);
    } else if (action === "replace") {
      if (!replaceWhole(model, draft, unit)) insertSectionUnit(model, draft, unit);
    } else if (unit.record) {
      insertRecordUnit(model, draft, unit, leadingRestores.has(unit));
    } else {
      insertSectionUnit(model, draft, unit);
    }
    items.push({ id: unit.id, item: unitItem(unit) });
  }
  regroupSkills(model, draft, restoredSkills);
  placeInOwnRecords(model, draft);
  // The answers Gemini left out go in last, when every other line is in its place, so nothing lands
  // between two lines of one answer. They go under no job: the app can't tell which one an answer is
  // about ("At A I was laid off, so I built …").
  for (const ref of new Set([...mustHave].map((unit) => unit.ref))) {
    const answer = model.units.filter((unit) => mustHave.has(unit) && unit.ref === ref);
    insertOwnerLines(model, draft, answer, true);
    for (const member of answer) items.push({ id: member.id, item: unitItem(member) });
  }
  for (const [before, after] of ownerLinesInResumeVoice(model, draft)) voiced.set(before, after);
  // A line in résumé voice can read as another record's own bullet ("I updated X." -> "Updated X.").
  placeInOwnRecords(model, draft);
  orderDatedRecords(model, draft);

  if (draft.added.length) validateRestoredResumeClaimEvidence(payload, draft.added);
  const completed: T = withTypedFieldsReworded(
    { ...output, resumeText: draft.lines.join("\n"), claimEvidence: draft.evidence },
    voiced
  );
  const skillsSection = (output as { skillsSection?: unknown }).skillsSection;
  if (Array.isArray(skillsSection)) {
    const restoredSkillTexts = model.units.filter((unit) => unit.kind === "skill" && plan.get(unit) === "insert" &&
      unit.lines.length === 1 && unit.facts.length === 1 && unit.lines[0]!.key === factKey(unit.facts[0]!.excerpt))
      .map((unit) => unit.facts[0]!.excerpt)
      .filter((skill) => !skillsSection.some((existing) => typeof existing === "string" && factKey(existing) === factKey(skill)));
    (completed as { skillsSection?: unknown }).skillsSection = [...skillsSection, ...restoredSkillTexts];
  }
  restorations.set(completed, Object.freeze(items.sort((a, b) => a.id - b.id).map(({ item }) => Object.freeze(item))));
  return completed;
}

// One tailored line whose wording failed the truth check and was replaced by the master résumé's
// own wording: what Gemini wrote, why it failed, and the verbatim source item(s) now in its place.
export type TailoredResumeReversion = Readonly<{
  rejectedText: string;
  reason: string;
  original: readonly TailoredResumeItem[];
}>;

const reversions = new WeakMap<object, readonly TailoredResumeReversion[]>();

// Lines reverted to source wording in this exact output (empty when nothing was reverted,
// including validated-cache replays of an already reverted résumé).
export function tailoredResumeReversions(output: object): readonly TailoredResumeReversion[] {
  return reversions.get(output) ?? [];
}

export function carryTailoredResumeReversions<T extends object>(from: object, to: T): T {
  const items = reversions.get(from);
  if (items && to !== from && !reversions.has(to)) reversions.set(to, items);
  return to;
}

// Live case 2026-11-06: an owner fact written as two clauses ("At A, …; at B, …") was split by
// Gemini into one bullet per job. Each part was a valid cited part of the fact, but the second
// began lowercase ("at B, …") and the first lost its closing period. A line that is
// exactly one inner part of a longer fact or source line now starts with a capital (unless it
// starts like "iOS") and, when the whole ends in a period, ends with one. Whole facts and source
// lines keep their own wording; the claim naming the line changes with it, and the unchanged truth
// checks still run afterwards. Applying it twice changes nothing.
export function completeSplitFactParts<T extends ResumeOutput>(payload: ApplicationDocumentPayload, output: T): T {
  const reviewed: unknown = payload.reviewedEvidence?.facts;
  const wholes = [
    ...(Array.isArray(reviewed) ? reviewed.flatMap((fact) => isRecord(fact) && typeof fact.fact === "string" ? [fact.fact] : []) : []),
    ...(typeof payload.resume?.rawText === "string" ? payload.resume.rawText.split(/\r?\n/u) : [])
  ].map((value) => normalizeApplicationDocumentSourceLine(value)).filter(Boolean);
  const wholeKeys = new Set(wholes.map(comparable));
  const completed = new Map<string, string>();
  for (const whole of wholes) {
    const parts = applicationDocumentAtomicStrings(whole);
    if (parts.length < 2) continue;
    const ending = whole.match(/[.!?]$/u)?.[0] ?? null;
    parts.forEach((part, index) => {
      let text = part;
      if (index > 0 && /^\p{Ll}(?!\p{Lu})/u.test(text)) text = `${text[0]!.toLocaleUpperCase()}${text.slice(1)}`;
      if (index < parts.length - 1 && ending && !/[.!?:]$/u.test(text)) text = `${text}${ending}`;
      const key = comparable(part);
      if (text !== part && !wholeKeys.has(key) && !completed.has(key)) completed.set(key, text);
    });
  }
  if (!completed.size) return output;
  const changed = new Map<string, string>();
  const lines = output.resumeText.split(/\r?\n/u).map((line) => {
    const marker = line.match(/^\s*(?:[-*•▪◦–—]\s*)?/u)![0];
    const text = line.slice(marker.length);
    const next = completed.get(comparable(text));
    if (!next || next === text.trim()) return line;
    changed.set(comparable(text), next);
    return `${marker}${next}`;
  });
  if (!changed.size) return output;
  // The typed fields that repeat a line (summary, skills, bullet rewrites, emphasis) change with it,
  // or the claims check would no longer find their evidence.
  const swap = (value: unknown) => typeof value === "string" ? changed.get(comparable(value)) ?? value : value;
  const result: Record<string, unknown> = {
    ...output,
    resumeText: lines.join("\n"),
    claimEvidence: output.claimEvidence.map((entry) => {
      const next = changed.get(comparable(entry.claim));
      return next ? { ...entry, claim: next } : entry;
    })
  };
  if (typeof result.professionalSummary === "string") result.professionalSummary = swap(result.professionalSummary);
  for (const field of ["skillsSection", "rolesOrProjectsToEmphasize"] as const) {
    const values = result[field];
    if (Array.isArray(values)) result[field] = values.map(swap);
  }
  if (Array.isArray(result.bulletRewrites)) {
    result.bulletRewrites = result.bulletRewrites.map((item: unknown) =>
      isRecord(item) && typeof item.rewrite === "string" ? { ...item, rewrite: swap(item.rewrite) } : item);
  }
  return carryTailoredResumeReversions(output, result as T);
}

type ProjectedResumeOutput = ResumeOutput & {
  professionalSummary?: unknown;
  skillsSection?: unknown;
  bulletRewrites?: unknown;
  rolesOrProjectsToEmphasize?: unknown;
};

// Removes every rendered line whose wording failed the truth check (a line holding a failed
// semicolon part goes whole), drops the evidence and typed fields that named it, and restores the
// cited source items verbatim through the keep rule. Citation defects are not touched here: the
// unchanged validators that run next still reject them, and still check every remaining line.
export function revertUnverifiedResumeLines<T extends ProjectedResumeOutput>(
  payload: ApplicationDocumentPayload,
  output: T
): T {
  const failures = unverifiedTailoredResumeClaims(payload, output.claimEvidence);
  // Lines Gemini rendered without citing any fact that supports the whole line are removed too.
  const uncited = new Set(tailoredResumeLinesWithoutEvidence(payload, output, new Set(failures.map(({ index }) => index))));
  if (!failures.length && !uncited.size) return output;
  const model = buildSourceModel(payload);
  const keysOf = (line: string) => {
    const normalized = normalizeApplicationDocumentSourceLine(line);
    return [normalized, ...normalized.split(/;\s+/u)].map(lineKey).filter(Boolean);
  };
  const failedKeys = new Set(failures.map(({ index }) => lineKey(output.claimEvidence[index]!.claim)));
  const lines = output.resumeText.split(/\r?\n/u);
  const droppedLines = lines.flatMap((line, index) =>
    !sectionOf(line) && (uncited.has(index) || keysOf(line).some((key) => failedKeys.has(key))) ? [index] : []);
  const onPage = new Set(droppedLines.flatMap((index) => keysOf(lines[index]!)));
  const dropped = (value: string) => failedKeys.has(lineKey(value)) || onPage.has(lineKey(value));
  const factIdsOf = (entries: readonly ApplicationDocumentClaimEvidence[]) => new Set(entries.flatMap((entry) =>
    entry.citations.flatMap((citation) => {
      const fact = model.factByCitation.get(`${citation.ref}\u0000${comparable(citation.excerpt)}`) ??
        model.factByKey.get(factKey(citation.excerpt));
      return fact ? [fact.factId] : [];
    })));
  const revertedFactIds = factIdsOf(output.claimEvidence.filter((entry) => onPage.has(lineKey(entry.claim))));
  // An uncited line may still be built from source items (a skills line with one invented item
  // added): those items are protected, so the keep rule puts their source wording back.
  // A labelled list ("Selling: a, b, c") names each of its source items too.
  const sourceFactIdsOf = (line: string) => new Set([...keysOf(line), ...applicationDocumentAtomicStrings(line), ...listParts(line).items].flatMap((value) => {
    const fact = model.factByKey.get(factKey(value));
    return fact ? [fact.factId] : [];
  }));
  for (const index of droppedLines) {
    if (uncited.has(index)) for (const id of sourceFactIdsOf(lines[index]!)) revertedFactIds.add(id);
  }

  const stripped: T = {
    ...output,
    resumeText: lines.filter((_, index) => !droppedLines.includes(index)).join("\n"),
    claimEvidence: output.claimEvidence.filter((entry) => !dropped(entry.claim))
  };
  const keep = (value: unknown) => typeof value !== "string" || !dropped(value);
  if (typeof output.professionalSummary === "string" && !keep(output.professionalSummary)) stripped.professionalSummary = "";
  if (Array.isArray(output.skillsSection)) stripped.skillsSection = output.skillsSection.filter(keep);
  if (Array.isArray(output.rolesOrProjectsToEmphasize)) stripped.rolesOrProjectsToEmphasize = output.rolesOrProjectsToEmphasize.filter(keep);
  if (Array.isArray(output.bulletRewrites)) {
    stripped.bulletRewrites = output.bulletRewrites.filter((item) => !isRecord(item) || keep(item.rewrite));
  }

  const byLine = new Map<number, { rejectedText: string; reason: string; factIds: Set<string> }>();
  for (const { index, reason } of failures) {
    const entry = output.claimEvidence[index]!;
    const at = droppedLines.find((lineIndex) => keysOf(lines[lineIndex]!).includes(lineKey(entry.claim)));
    if (at === undefined) continue;
    const current = byLine.get(at) ?? { rejectedText: normalizeApplicationDocumentSourceLine(lines[at]!), reason, factIds: new Set<string>() };
    for (const id of factIdsOf([entry])) current.factIds.add(id);
    byLine.set(at, current);
  }
  for (const at of droppedLines) {
    if (byLine.has(at) || !uncited.has(at)) continue;
    // Its original is the source item behind any part of the line; none, for a wholly invented line.
    const keys = new Set(keysOf(lines[at]!));
    byLine.set(at, {
      rejectedText: normalizeApplicationDocumentSourceLine(lines[at]!),
      reason: "no_source_cited",
      factIds: new Set([...factIdsOf(output.claimEvidence.filter((entry) => keys.has(lineKey(entry.claim)))), ...sourceFactIdsOf(lines[at]!)])
    });
  }
  const completed = completeTailoredResume(payload, stripped, revertedFactIds);
  reversions.set(completed, Object.freeze([...byLine.entries()].sort(([a], [b]) => a - b).map(([, line]) => Object.freeze({
    rejectedText: line.rejectedText,
    reason: line.reason,
    original: Object.freeze(model.units.filter((unit) => unit.facts.some((fact) => line.factIds.has(fact.factId)))
      .map((unit) => Object.freeze(unitItem(unit))))
  }))));
  return completed;
}

const storedReversionSchema = z.object({
  rejectedText: z.string().min(1).max(20_000),
  reason: z.string().min(1).max(200),
  original: z.array(z.object({
    ref: z.string().min(1).max(200),
    kind: z.enum(["skill", "achievement", "bullet", "record", "line", "owner_attested_fact", "profile_skill"]),
    context: z.string().max(2_000).nullable().default(null),
    text: z.string().min(1).max(20_000)
  })).max(50)
});

// Reads the reverted-line list stored with a ResumeVersion's metadata JSON; malformed entries are skipped.
export function readTailoredResumeReversions(metadata: unknown): TailoredResumeReversion[] {
  if (!isRecord(metadata) || !Array.isArray(metadata.reverted)) return [];
  return metadata.reverted.flatMap((value) => {
    const parsed = storedReversionSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

function incomplete(fieldPath: string, message: string): never {
  throw new PublicApiError(message, 422, {
    code: "APPLICATION_DOCUMENT_INCOMPLETE",
    fieldPath,
    retryable: false
  });
}

// The keep rule as a check. After completeTailoredResume this only fails on an internal defect.
export function assertTailoredResumeKeepRule(payload: ApplicationDocumentPayload, output: ResumeOutput) {
  const model = buildSourceModel(payload);
  const draft = new ResumeDraft(model, output);
  const protectedSet = protectedUnits(model, payload);
  const rendered = new Map(model.units.map((unit) => [unit, draft.renderedLines(unit)]));
  const kept = (unit: Unit) => (rendered.get(unit)?.length ?? 0) > 0;
  for (const unit of model.units) {
    if (kept(unit) && !draft.wholeAt(unit, rendered.get(unit)!)) {
      incomplete(unit.ref, "Tailored resume kept only part of a source item.");
    }
    if (unit.kind === "header" && !kept(unit)) {
      incomplete(`resume.rawText.header[${unit.order}]`, "Tailored resume omitted source identity or contact context.");
    }
    if (unit.kind === "summary" && !kept(unit)) incomplete("resume.summary", "Tailored resume omitted the source summary.");
    if (protectedSet.has(unit) && !kept(unit)) {
      incomplete(unit.ref, "Tailored resume omitted a protected résumé item.");
    }
  }
  for (const unit of missingMustHaveUnits(model, payload, kept)) {
    incomplete(unit.ref, "Tailored resume omitted a saved line that alone shows a must-have.");
  }
  for (const record of model.records) {
    const all = [...record.headers, ...record.bullets];
    if (record.field === "projects") {
      if (all.some(kept) && record.headers.length && !record.headers.some(kept)) {
        incomplete(record.ref, "Tailored resume kept project content without its project header.");
      }
      continue;
    }
    const required = record.field === "workHistory" ? record.headers : all;
    if (!required.every(kept)) incomplete(record.ref, "Tailored resume omitted a required source record.");
    if (record.field === "workHistory" &&
      record.bullets.filter(kept).length < Math.min(TAILORED_RESUME_FLOORS.jobBullets, record.bullets.length)) {
      incomplete(record.ref, "Tailored resume trimmed a job below its bullet floor.");
    }
  }
  for (const [kind, floor, fieldPath] of [
    ["skill", TAILORED_RESUME_FLOORS.skills, "resume.skills"],
    ["achievement", TAILORED_RESUME_FLOORS.achievements, "resume.achievements"]
  ] as const) {
    const units = model.units.filter((unit) => unit.kind === kind);
    if (units.filter(kept).length < Math.min(floor, units.length)) {
      incomplete(fieldPath, `Tailored resume trimmed ${kind === "skill" ? "skills" : "achievements"} below the floor.`);
    }
  }
  const headings = output.resumeText.split(/\r?\n/u).flatMap((line) => {
    const section = sectionOf(line);
    return section ? [{ section, text: line.trim() }] : [];
  });
  for (const section of model.requiredSections) {
    if (!headings.some((heading) => heading.section === section)) {
      incomplete("resumeText", `Tailored resume omitted the ${section} source section.`);
    }
  }
  for (const heading of headings) {
    const source = model.sourceHeadingText.get(heading.section);
    if (source && source !== heading.text) incomplete("resumeText", "Tailored resume renamed a source section heading.");
  }
}

function misattributed(fieldPath: string, message: string): never {
  throw new PublicApiError(message, 422, {
    code: "APPLICATION_DOCUMENT_MISATTRIBUTED",
    fieldPath,
    retryable: false
  });
}

// Every line reads under the record it belongs to, each record once, in its own section, and no
// section heading repeats more often than in the master résumé (a second EXPERIENCE after
// Education). After completeTailoredResume this only fails on an internal defect.
export function assertTailoredResumeRecordPlacement(payload: ApplicationDocumentPayload, output: ResumeOutput) {
  const model = buildSourceModel(payload);
  const draft = new ResumeDraft(model, output);
  const headings = output.resumeText.split(/\r?\n/u).flatMap((line) => sectionOf(line) ?? []);
  for (const section of new Set(headings)) {
    if (headings.filter((value) => value === section).length > Math.max(1, model.sourceHeadingCounts.get(section) ?? 0)) {
      misattributed("resumeText", `Tailored resume repeats the ${section} section heading.`);
    }
  }
  for (const record of model.records) {
    const first = record.headers[0];
    if (!first) continue;
    const rendered = draft.renderedLines(first);
    if (rendered.length > (model.ownerKeys.get(first.lines[0]!.key)?.length ?? 1)) {
      misattributed(record.ref, "Tailored resume renders a source record twice.");
    }
  }
  const [record] = misplacedRecords(model, draft);
  if (record) misattributed(record.ref, "Tailored resume renders a source record outside its own section.");
  const [line] = misplacedLines(model, draft);
  if (line) misattributed(line.unit.ref, "Tailored resume places a line under a record it does not belong to.");
}

// Catalog items the final tailored résumé does not include, as whole paste-ready source items.
export function tailoredResumeLeftOut(payload: ApplicationDocumentPayload, output: ResumeOutput): TailoredResumeItem[] {
  const model = buildSourceModel(payload);
  const draft = new ResumeDraft(model, output);
  const included = globallyIncluded(output);
  const kept = (unit: Unit) => draft.renderedLines(unit).length > 0;
  const mentioned = (unit: Unit) => unit.facts.every(included);
  const items: TailoredResumeItem[] = [];
  const handled = new Set<SourceRecord>();
  for (const unit of model.units) {
    const record = unit.record;
    if (record) {
      if (handled.has(record)) continue;
      handled.add(record);
      const all = [...record.headers, ...record.bullets];
      if (!all.some(kept)) {
        if (!all.every(mentioned)) items.push({ ref: record.ref, kind: "record", context: null, text: recordText(model, record) });
        continue;
      }
      for (const member of all) if (!kept(member) && !mentioned(member)) items.push(unitItem(member));
      continue;
    }
    if (!kept(unit) && !mentioned(unit)) items.push(unitItem(unit));
  }
  return items;
}

const storedItemSchema = z.object({
  ref: z.string().min(1).max(200),
  kind: z.enum(["skill", "achievement", "bullet", "record", "line", "owner_attested_fact", "profile_skill"]),
  context: z.string().max(2_000).nullable().default(null),
  text: z.string().min(1).max(20_000)
});

// Reads the left-out list stored with a ResumeVersion's metadata JSON; malformed entries are skipped.
export function readTailoredResumeLeftOut(metadata: unknown): TailoredResumeItem[] {
  if (!isRecord(metadata) || !Array.isArray(metadata.leftOut)) return [];
  return metadata.leftOut.flatMap((value) => {
    const parsed = storedItemSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}
