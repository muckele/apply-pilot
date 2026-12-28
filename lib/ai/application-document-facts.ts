import { PublicApiError } from "@/lib/api-errors";
import { comparableEvidenceText } from "@/lib/ai/evidence-text";
import { resumeSectionHeadings } from "@/lib/ai/resume-source-catalog";
import { sentenceSegmenter } from "@/lib/ai/sentences";
import type {
  ApplicationDocumentClaimEvidence,
  ApplicationDocumentPayload
} from "@/lib/ai/application-document-claims";

export const NO_APPLICATION_DOCUMENT_FACT_ID = "__NO_APPLICANT_FACT__" as const;

export type ApplicationDocumentFact = Readonly<{
  factId: string;
  ref: string;
  excerpt: string;
  provenance: Readonly<{
    kind: "resume" | "profile" | "reviewed_evidence";
    detail: string | null;
  }>;
}>;

export type ApplicationDocumentClaimOrigin = Readonly<{ factId: string; originFieldPath: string }>;

// Ephemeral sidecar: neither persisted evidence nor its JSON serialization gains provider metadata.
const claimOrigins = new WeakMap<readonly ApplicationDocumentClaimEvidence[], readonly ApplicationDocumentClaimOrigin[]>();
export function getApplicationDocumentClaimOrigins(evidence: readonly ApplicationDocumentClaimEvidence[]) {
  return claimOrigins.get(evidence) ?? [];
}

export type TailoredResumeProviderOutput = {
  professionalSummary: string;
  professionalSummaryFactId: string;
  skillsSection: Array<{ text: string; factId: string }>;
  bulletRewrites: Array<{ factId: string; rewrite: string; reason: string }>;
  rolesOrProjectsToEmphasize: Array<{ text: string; factId: string }>;
  // A résumé line cites every fact it uses (factIds); the legacy single factId is still accepted.
  resumeTextClaims: Array<{ claim: string; factIds?: string[]; factId?: string }>;
  unsupportedKeywords: string[];
  formattingWarnings: string[];
  resumeText: string;
};

export type AssembledTailoredResumeOutput = {
  professionalSummary: string;
  skillsSection: string[];
  bulletRewrites: Array<{ original: string; rewrite: string; reason: string }>;
  rolesOrProjectsToEmphasize: string[];
  unsupportedKeywords: string[];
  formattingWarnings: string[];
  resumeText: string;
  claimEvidence: ApplicationDocumentClaimEvidence[];
};

export type CoverLetterProviderOutput = {
  title: string;
  coverLetter: string;
  angle: string;
  claimsUsed: Array<{ claim: string; factId: string }>;
};

export type AssembledCoverLetterOutput = {
  title: string;
  coverLetter: string;
  angle: string;
  claimsUsed: ApplicationDocumentClaimEvidence[];
};

const actionWords = [
  "accelerated", "achieved", "architected", "automated", "built", "collaborated", "consolidated",
  "coordinated", "created", "decreased", "delivered", "designed", "developed", "engineered", "enhanced",
  "established", "executed", "expanded", "generated", "grew", "implemented", "improved", "increased",
  "launched", "led", "maintained", "managed", "mentored", "migrated", "modernized", "optimized",
  "orchestrated", "partnered", "produced", "reduced", "resolved", "scaled", "streamlined", "strengthened",
  "supported", "transformed", "used", "utilized"
] as const;
export function applicationDocumentFactStartsWithAction(value: string) {
  const first = value.trim().replace(/^i\s+(?:have\s+)?/iu, "").split(/\s+/u)[0].toLocaleLowerCase();
  return (actionWords as readonly string[]).includes(first) ||
    ["directed", "prepared", "coached", "completed", "received", "recognized", "hold"].includes(first);
}
const actionClauseBoundary = new RegExp(
  `\\s*;\\s*|\\s*,\\s*(?:but|while|then)\\s+|\\s*,\\s*and\\s+(?=(?:${actionWords.join("|")})\\b)|\\s+(?:and|but|while|then)\\s+(?=(?:${actionWords.join("|")})\\b)`,
  "i"
);

// Follow-up to PR #154, 2026-12-18: a cover letter's truth check counted every part cut off above as
// evidence on its own, so a letter could say "I managed cash drawers." from the saved line "I never
// handled refunds and managed cash drawers.", and "I managed vendor orders." from "The store manager
// set weekly targets and managed vendor orders.". A part that opens with something done has no
// subject of its own and borrows the one before it, so it stays joined to the part before when that
// part, after a frame such as "At Northwind Market" or "Previously,", has someone else doing things
// ("The store manager set…", "Sam set…", "We…"), a "who", "which" or "that" plus a deed the next part
// could belong to, a clause of someone else's ("while the manager…"), or, before an "and", never or
// not. ";" always cuts, and a part with a subject of its own ("…, but I managed…") keeps it. The
// catalog keeps listing the parts, and a résumé keeps the plain cut: its keep rule puts the whole
// bullet or saved line back when Gemini keeps only part of one.
const actionClauseCut = new RegExp(`(${actionClauseBoundary.source})`, "i");
const actionWordSet = new Set<string>(actionWords);
const DONE_IRREGULAR = new Set(("began bought brought built caught chose cut dealt did drew drove fed flew fought found gave got grew " +
  "had held hired kept knew led left lent lost made meant met oversaw paid put ran read rode rose sang saw sent set shot sold " +
  "spent spoke stood struck swept taught told thought took understood went won wore wrote").split(" "));
const DONE_NOW = new Set(("advise analyze answer assist audit build close coach conduct configure consult create deliver design develop " +
  "drive ensure forecast guide handle help hire hold identify lead maintain manage monitor negotiate onboard oversee own perform plan " +
  "prepare present process provide recruit report research review run schedule sell serve ship spearhead support teach test track " +
  "train translate use work write").split(" "));
// Being or having is no deed of the applicant's, but after a noun it tells who: "The manager was…".
const STATE = new Set("was were is are has".split(" "));
// Listed: "Kelly set…" and "kelly set…" open with a name, not an adverb. After the cut, where no
// name stands, any word in -ly is an adverb: "and quickly reduced costs".
const ADVERB_WORDS = ("also then later personally directly successfully previously once never always often recently initially " +
  "originally eventually frequently regularly consistently routinely currently primarily independently additionally ultimately " +
  "notably finally subsequently meanwhile quickly effectively actively proactively rapidly swiftly closely jointly solely partly " +
  "largely mostly mainly fully nearly significantly dramatically reliably continuously voluntarily informally formally newly " +
  "briefly temporarily permanently annually weekly daily monthly").split(" ");
const ADVERB_SET = new Set(ADVERB_WORDS);
function stripAdverbs(text: string, anyLy = false) {
  for (let match = /^(\S+)\s+/u.exec(text); match; match = /^(\S+)\s+/u.exec(text)) {
    const word = match[1]!.toLocaleLowerCase();
    if (!ADVERB_SET.has(word) && !(anyLy && /^\p{L}+ly$/u.test(word))) break;
    text = text.slice(match[0].length);
  }
  return text;
}
// "At Northwind Market, ", "When I started, ", "Previously, ": a frame up to its comma. Only a
// "when", "after" or "because" frame holds an I: "At Tailspin I repaired pumps, and…" is no frame.
const FRAME_COMMA = new RegExp("^(?:(?:when|once|while|after|before|since|as|until|because|although|though|if)\\b[^,]{0,60}|" +
  "(?:at|in|for|during|with|without|from|on|over|across|by|throughout|under|this|last|each|every|early|later|today|then)\\b(?:(?!\\bI\\b)[^,]){0,60}|" +
  `(?:${ADVERB_WORDS.join("|")})),\\s*`, "iu");
// "Operations: ", "(Contract) ": a label in front, but not "(My manager) set…".
const LABEL = /^(?:[^:()]{1,30}:\s+|\((?![^)]*\b(?:my|our|his|her|their|the|we|he|she|they|manager|lead|boss|supervisor|team|owner|director)\b)[^)]{1,30}\)\s*)/iu;
// "At Northwind Market I ", "This year the manager ": a frame without a comma, up to its subject.
const FRAME_WORDS = new Set("at in for during as while with since from after before on over across by throughout under this last each every early later".split(" "));
const FRAME_BEFORE_SUBJECT = /^(\p{L}+)\s[^,]{1,40}?\s(?=(?:I|[Tt]he|[Aa]n?|[Mm]y|[Oo]ur|[Hh]is|[Hh]er|[Tt]heir|[Ww]e|[Hh]e|[Ss]he|[Tt]hey)\b)/u;
// "Together with Sam, I…", "With my manager I…", "Sam & I…": done together, so not the applicant's
// alone; "With my team of 5, I launched…" and "With the manager out, I…" are frames.
const SHARED = /^(?:together\s+with|along\s+with|alongside|jointly\s+with|with\s+(?:my|our|his|her|their)\s+(?:\p{L}+\s+)?(?:manager|lead|boss|supervisor|colleague|co-?worker|partner|peer|director|owner|team|teammate|staff|buyer|founder|ceo|cto|vp)s?\s+I\b)/iu;
const SHARED_I = /^(?:[^,]{1,40}\s)?(?:and|&)\s+I\b|^I\s+(?:and|&)\s/u;
const SOMEONE = new Set("we he she they it you everyone everybody someone somebody nobody".split(" "));
// "Marketing set…": a department, not a deed, when something done follows it.
const DEPARTMENTS = new Set(("marketing purchasing engineering accounting shipping receiving billing recruiting training planning " +
  "merchandising manufacturing consulting staffing nursing housekeeping catering banking lending underwriting").split(" "));
const SUBORDINATE = /\b(?:while|when|whereas|because|although|though|until|after|before|since|as|if|where)\s+([^,;]+)/iu;
const DETERMINERS = new Set("the a an my our his her their its this these those".split(" "));
const PREPOSITIONS = new Set("of for to in on at by with from into over under across about".split(" "));
const NEGATION = /\b(?:never|not|neither|nor|hardly|rarely|seldom|barely|cannot)\b|\bno\s+longer\b|n['’]t\b|\b(?:did|was|were|is|are|do|does|could|would|should|has|have|had|ca|wo)nt\b/iu;
// "Never missed a quota" and "didn't miss a shift" tell of work, as lib/ai/must-have-lines.ts reads them too.
const NEVER_FAILED = /(?:\bnever|\bnot|n['’]?t)\s+(?:once\s+|yet\s+|ever\s+)?(?:miss|missed|lose|lost|fail|failed|fell\s+short|drop(?:ped)?\s+below)\b/giu;
// The words of a part, in order; a number keeps its place as "#".
function wordsOf(text: string) {
  return text.split(/\s+/u).filter(Boolean)
    .map((word) => word.toLocaleLowerCase().replace(/^[^\p{L}]+|[^\p{L}'’-]+$/gu, "") || (/\p{N}/u.test(word) ? "#" : ""))
    .filter(Boolean);
}
function isPast(word: string) {
  return DONE_IRREGULAR.has(word) || /^\p{L}{3,}ed$/u.test(word);
}
function isListedDeed(word: string) {
  return actionWordSet.has(word) || DONE_IRREGULAR.has(word) || DONE_NOW.has(word) || actionWordSet.has(`${word}d`) || actionWordSet.has(`${word}ed`);
}
function isDeed(word: string) {
  return isListedDeed(word) || /^\p{L}{3,}(?:ed|ing)$/u.test(word);
}
// "Managed cash drawers", "then reduced shrink": a part that opens with something done, not with I.
function opensWithDeed(part: string) {
  return isDeed(wordsOf(stripAdverbs(part.trim(), true))[0] ?? "");
}
// "The store manager set…", "Leadership set…", "Marketing set…", "We…": someone else does what the
// part before says, or does it with the applicant.
function opensWithSomeoneElse(part: string) {
  let text = part.trim(), before;
  do {
    before = text;
    if (SHARED.test(text)) return true;
    text = stripAdverbs(text.replace(LABEL, "").replace(FRAME_COMMA, "")).trim();
    const frame = FRAME_BEFORE_SUBJECT.exec(text);
    if (frame && FRAME_WORDS.has(frame[1]!.toLocaleLowerCase())) text = text.slice(frame[0].length);
  } while (text !== before);
  if (SHARED_I.test(text)) return true;
  const words = wordsOf(text);
  const first = words[0] ?? "";
  if (/^i(?:['’](?:ve|m|d|ll))?$/u.test(first)) return false;
  // "Marketing set…", "Alfred was…": a name, not a deed; "Recovered lost revenue" is a deed.
  const next = words[1] ?? "";
  const named = !isListedDeed(first) && (STATE.has(next) || (DEPARTMENTS.has(first) && isPast(next)));
  if (isDeed(first) && !named) return false;
  return SOMEONE.has(first) || doneBeforeI(words, 1);
}
// Something done in these words before any I: "manager set", "manager was", but "cashier I
// handled", not an -ed word after "the" or "for" ("the redesigned checkout"), and not inside a
// "that" clause ("a store that has 40 staff"), which hasRelative reads.
function doneBeforeI(words: readonly string[], from: number) {
  for (let index = from; index < Math.min(words.length, from + 8); index++) {
    const word = words[index]!, previous = words[index - 1] ?? "";
    if (word === "i" || word === "that" || word === "which" || word === "who") return false;
    if (STATE.has(word) || (isPast(word) && !DETERMINERS.has(previous) && !PREPOSITIONS.has(previous))) return true;
  }
  return false;
}
// "…while the manager approved budgets": a clause of someone else's that the next part could continue.
function hasSomeoneElseClause(text: string) {
  return text.split(/(?=\b(?:while|when|whereas|because|although|though|until|after|before|since|as|if|where)\b)/iu).some((piece) => {
    const words = wordsOf(SUBORDINATE.exec(piece)?.[1] ?? "");
    return SOMEONE.has(words[0] ?? "") || (DETERMINERS.has(words[0] ?? "") && doneBeforeI(words, 1));
  });
}
// "who", "which", "whose", and "that" before a deed ("dashboards that tracked sales"), not "that account".
function hasRelative(text: string) {
  return /\b(?:who|whom|whose|which)\b/iu.test(text) ||
    [...text.matchAll(/\bthat\s+(\S+)/giu)].some((match) => isDeed(wordsOf(match[1]!)[0] ?? ""));
}
function cutsApart(before: string, separator: string, after: string) {
  if (separator.includes(";") || !opensWithDeed(after)) return true;
  if (opensWithSomeoneElse(before) || hasRelative(before) || hasSomeoneElseClause(before)) return false;
  return !(/\band\b/iu.test(separator) && NEGATION.test(before.replace(NEVER_FAILED, " ")));
}
// One sentence of a source, cut into the parts the truth check accepts as evidence on their own.
export function applicationDocumentClauses(sentence: string) {
  const pieces = sentence.split(actionClauseCut);
  const clauses = [pieces[0] ?? ""];
  for (let index = 1; index < pieces.length; index += 2) {
    const separator = pieces[index]!, next = pieces[index + 1] ?? "";
    if (cutsApart(clauses[clauses.length - 1]!, separator, next)) clauses.push(next);
    else clauses[clauses.length - 1] += separator + next;
  }
  return clauses;
}

function comparable(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function normalizeApplicationDocumentSourceLine(value: string) {
  return value.trim().replace(/^[-*•▪◦–—]\s+/u, "");
}

export type ApplicationDocumentSection =
  | "SUMMARY" | "SKILLS" | "EXPERIENCE" | "PROJECTS" | "EDUCATION" | "CERTIFICATIONS" | "ACHIEVEMENTS"
  | "ADDITIONAL INFORMATION";

const standardHeading =
  /^(?:summary|profile|skills|experience|work experience|projects|education|certifications|achievements|additional(?: information)?)$/iu;
const typedSection: Record<keyof typeof resumeSectionHeadings, ApplicationDocumentSection> = {
  summary: "SUMMARY",
  skills: "SKILLS",
  workHistory: "EXPERIENCE",
  projects: "PROJECTS",
  education: "EDUCATION",
  certifications: "CERTIFICATIONS",
  achievements: "ACHIEVEMENTS"
};

// One heading vocabulary for application documents: the parser's typed headings (LICENSES,
// PROFESSIONAL EXPERIENCE, CORE COMPETENCIES...), in any case and with an optional closing colon,
// exactly as the parser recognizes them when it cuts the master résumé into sections. A tailored
// résumé can then keep the source's own heading instead of renaming it.
// Live case 2026-11-09: these headings counted here only in capitals, so a master résumé headed
// "Professional Experience" and "Selected Technical Projects" left every job looking like part of
// the skills section. The keep rule then restored the jobs a second time after Education under a
// new EXPERIENCE heading, or under the projects heading.
export function applicationDocumentSectionOf(value: string): ApplicationDocumentSection | null {
  const line = value.trim().replace(/:$/u, "").trim();
  if (!line) return null;
  if (standardHeading.test(line)) {
    const upper = line.toLocaleUpperCase();
    if (upper === "PROFILE") return "SUMMARY";
    if (upper === "WORK EXPERIENCE") return "EXPERIENCE";
    if (upper === "ADDITIONAL") return "ADDITIONAL INFORMATION";
    return upper as ApplicationDocumentSection;
  }
  if (/^ADDITIONAL\s+INFORMATION$/iu.test(line)) return "ADDITIONAL INFORMATION";
  for (const [section, pattern] of Object.entries(resumeSectionHeadings) as Array<[keyof typeof resumeSectionHeadings, RegExp]>) {
    if (pattern.test(line)) return typedSection[section];
  }
  return null;
}

export function isApplicationDocumentSectionHeading(value: string) {
  return applicationDocumentSectionOf(value) !== null;
}

function isResumeSectionHeading(value: string) {
  return isApplicationDocumentSectionHeading(value);
}

// The same atomic split the catalog uses, so a source line maps to exactly its catalog facts.
export function applicationDocumentAtomicStrings(value: unknown): string[] {
  return atomicStrings(value);
}

function atomicStrings(value: unknown): string[] {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value).split(/\r?\n/)
      .flatMap((line) => [...sentenceSegmenter.segment(line)]
        .flatMap(({ segment }) => segment.split(actionClauseBoundary)))
      .map(normalizeApplicationDocumentSourceLine)
      .filter(Boolean);
  }
  if (Array.isArray(value)) return value.flatMap(atomicStrings);
  if (value && typeof value === "object") return Object.values(value).flatMap(atomicStrings);
  return [];
}

type CatalogCandidate = Omit<ApplicationDocumentFact, "factId">;

function candidatesForIndexedField(
  root: "resume" | "profile",
  record: Record<string, unknown> | null | undefined,
  field: string,
  provenance: ApplicationDocumentFact["provenance"]
) {
  const values = record?.[field];
  if (!Array.isArray(values)) return [];
  return values.flatMap((value, index): CatalogCandidate[] => atomicStrings(value).map((excerpt) => ({
    ref: `${root}.${field}[${index}]`,
    excerpt,
    provenance
  })));
}

export function buildApplicationDocumentFactCatalog(
  payload: ApplicationDocumentPayload
): readonly ApplicationDocumentFact[] {
  const resumeProvenance = { kind: "resume", detail: null } as const;
  const profileProvenance = { kind: "profile", detail: null } as const;
  const candidates: CatalogCandidate[] = [];

  if (typeof payload.resume?.summary === "string") {
    candidates.push(...atomicStrings(payload.resume.summary).map((excerpt) => ({
      ref: "resume.summary",
      excerpt,
      provenance: resumeProvenance
    })));
  }
  for (const field of [
    "skills", "achievements", "workHistory", "projects", "education", "certifications"
  ]) {
    candidates.push(...candidatesForIndexedField("resume", payload.resume, field, resumeProvenance));
  }
  candidates.push(...candidatesForIndexedField(
    "profile",
    payload.profile,
    "skillsToEmphasize",
    profileProvenance
  ));
  const reviewedFacts = payload.reviewedEvidence?.facts;
  if (Array.isArray(reviewedFacts)) {
    reviewedFacts.forEach((value, index) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const record = value as Record<string, unknown>;
      if (typeof record.fact !== "string") return;
      const detail = typeof record.provenance === "string" && record.provenance.trim()
        ? record.provenance.trim()
        : null;
      candidates.push(...atomicStrings(record.fact).map((excerpt) => ({
        ref: `reviewedEvidence.facts[${index}].fact`,
        excerpt,
        provenance: { kind: "reviewed_evidence" as const, detail }
      })));
    });
  }
  if (typeof payload.resume?.rawText === "string") {
    candidates.push(...atomicStrings(payload.resume.rawText).filter((excerpt) => !isResumeSectionHeading(excerpt)).map((excerpt) => ({
      ref: "resume.rawText",
      excerpt,
      provenance: resumeProvenance
    })));
  }

  const seen = new Set<string>();
  const unique = candidates.filter(({ excerpt }) => {
    const key = comparable(excerpt);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return Object.freeze(unique.map((candidate, index) => Object.freeze({
    factId: `fact:${String(index).padStart(4, "0")}`,
    ...candidate,
    provenance: Object.freeze({ ...candidate.provenance })
  })));
}

// Saved drafts don't expire. One written before 2026-12-22 cites a name such as "St. Example's Clinic" in
// two facts, "At St." and "Example's Clinic, trained 14 aides.", which are one fact now (lib/ai/sentences.ts).
// It is read as citing that fact, or its true lines would drop out of the résumé.
export function citeWholeNames<T extends {
  claimEvidence: Array<{ claim: string; citations: Array<{ ref: string; excerpt: string }> }>;
  bulletRewrites: Array<{ original: string; rewrite: string; reason: string }>;
}>(payload: ApplicationDocumentPayload, output: T): T {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const known = new Set(facts.map(({ excerpt }) => comparable(excerpt)));
  if (output.claimEvidence.every(({ citations }) => citations.every(({ excerpt }) => known.has(comparable(excerpt))))) return output;
  const splitter = new Intl.Segmenter("en", { granularity: "sentence" });
  const halved = facts.map(({ ref, excerpt }) => ({ ref, excerpt, pieces: [...splitter.segment(excerpt)].map(({ segment }) => comparable(segment)) }))
    .filter(({ pieces }) => pieces.length > 1);
  const originals = new Map<string, string>();
  const claimEvidence = output.claimEvidence.map((entry) => {
    const cited = new Set(entry.citations.map(({ excerpt }) => comparable(excerpt)));
    const whole = halved.filter(({ pieces }) => pieces.every((piece) => cited.has(piece)));
    const citations = entry.citations.flatMap((citation) => {
      const piece = comparable(citation.excerpt);
      if (known.has(piece)) return [citation];
      const all = whole.filter(({ pieces }) => pieces.includes(piece));
      // A reworded line may cite only the piece that says what was done.
      const from = all.length ? all : halved.filter(({ ref, pieces }) => ref === citation.ref && pieces.includes(piece));
      if (!all.length && from.length !== 1) return [citation];
      originals.set(`${comparable(entry.claim)}\n${piece}`, from[0]!.excerpt);
      return from.map(({ ref, excerpt }) => ({ ref, excerpt }));
    });
    return { ...entry, citations: citations.filter((one, index) => citations.findIndex(({ ref, excerpt }) => ref === one.ref && excerpt === one.excerpt) === index) };
  });
  const bulletRewrites = output.bulletRewrites.map((item) => ({ ...item, original: originals.get(`${comparable(item.rewrite)}\n${comparable(item.original)}`) ?? item.original }));
  return { ...output, claimEvidence, bulletRewrites };
}

export function buildApplicationDocumentFactIdJsonSchema(payload: ApplicationDocumentPayload) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      factId: {
        type: "string",
        enum: facts.length ? facts.map((fact) => fact.factId) : [NO_APPLICATION_DOCUMENT_FACT_ID]
      }
    },
    required: ["factId"]
  } as const;
}

function factResolver(payload: ApplicationDocumentPayload) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const byId = new Map(facts.map((fact) => [fact.factId, fact]));
  return (factId: string, fieldPath: string) => {
    const fact = byId.get(factId);
    if (!fact) {
      throw new PublicApiError("Application document returned an unknown applicant fact ID.", 422, {
        code: "APPLICATION_DOCUMENT_UNKNOWN_FACT_ID",
        fieldPath,
        retryable: false
      });
    }
    return fact;
  };
}

function assembleEvidence(
  entries: Array<{ claim: string; facts: readonly ApplicationDocumentFact[]; originFieldPath: string }>
): ApplicationDocumentClaimEvidence[] {
  const claims = new Map<string, ApplicationDocumentClaimEvidence & { origin: ApplicationDocumentClaimOrigin; multi: boolean }>();
  for (const { claim, facts, originFieldPath } of entries) {
    if (!facts.length) continue;
    const key = `${comparable(claim)}\u0000${[...new Set(facts.map((fact) => fact.factId))].sort().join(",")}`;
    const citations = facts.map((fact) => ({ ref: fact.ref, excerpt: fact.excerpt }));
    const existing = claims.get(key);
    if (!existing) {
      claims.set(key, {
        claim,
        citations: citations.filter((citation, index) => citations.findIndex((value) =>
          value.ref === citation.ref && value.excerpt === citation.excerpt) === index),
        origin: Object.freeze({ factId: facts[0]!.factId, originFieldPath }),
        multi: new Set(facts.map((fact) => fact.factId)).size > 1
      });
    }
  }
  // A line citing several facts absorbs single-fact selections of the same text, so the line is
  // validated once against every fact it claims (each must be expressed). Single-fact entries of
  // other text stay separate, so a correct duplicate cannot mask a wrong per-item fact selection.
  const merged: Array<ApplicationDocumentClaimEvidence & { origin: ApplicationDocumentClaimOrigin }> = [];
  const multiByClaim = new Map<string, ApplicationDocumentClaimEvidence & { origin: ApplicationDocumentClaimOrigin }>();
  for (const entry of claims.values()) {
    if (!entry.multi) continue;
    const claimKey = comparable(entry.claim);
    const target = multiByClaim.get(claimKey);
    if (target) {
      for (const citation of entry.citations) {
        if (!target.citations.some((value) => value.ref === citation.ref && value.excerpt === citation.excerpt)) target.citations.push(citation);
      }
      continue;
    }
    const copy = { claim: entry.claim, citations: [...entry.citations], origin: entry.origin };
    multiByClaim.set(claimKey, copy);
  }
  for (const entry of claims.values()) {
    const target = multiByClaim.get(comparable(entry.claim));
    if (!target) {
      merged.push({ claim: entry.claim, citations: entry.citations, origin: entry.origin });
      continue;
    }
    if (!merged.includes(target)) merged.push(target);
    for (const citation of entry.citations) {
      if (!target.citations.some((value) => value.ref === citation.ref && value.excerpt === citation.excerpt)) target.citations.push(citation);
    }
  }
  const evidence = merged.map(({ claim, citations }) => ({ claim, citations }));
  claimOrigins.set(evidence, Object.freeze(merged.map((entry) => entry.origin)));
  return evidence;
}

function formattingFreeKey(value: string) {
  return comparableEvidenceText(normalizeApplicationDocumentSourceLine(value).replace(/^[•▪◦*·-]\s*/u, ""))
    .replace(/[\s.;:,!]+$/u, "");
}

function verbatimSourceLines(payload: ApplicationDocumentPayload) {
  const lines = new Set<string>();
  const visit = (value: unknown) => {
    if (typeof value === "string") {
      for (const line of value.split(/\r?\n/)) {
        const normalized = comparable(normalizeApplicationDocumentSourceLine(line));
        if (normalized) lines.add(normalized);
      }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit(payload.resume ?? {});
  return lines;
}

export function assembleTailoredResumeProviderOutput(
  payload: ApplicationDocumentPayload,
  wire: TailoredResumeProviderOutput
): AssembledTailoredResumeOutput {
  const resolve = factResolver(payload);
  const evidence: Array<{ claim: string; facts: readonly ApplicationDocumentFact[]; originFieldPath: string }> = [];
  // Typed projections and evidence use the same single-marker convention as
  // resumeText line association. The rendered resume itself is preserved.
  const summary = normalizeApplicationDocumentSourceLine(wire.professionalSummary);
  if (summary) {
    if (wire.professionalSummaryFactId === NO_APPLICATION_DOCUMENT_FACT_ID) {
      throw new PublicApiError("Application document summary is missing an applicant fact ID.", 422, {
        code: "APPLICATION_DOCUMENT_EVIDENCE_REQUIRED",
        fieldPath: "professionalSummaryFactId",
        retryable: false
      });
    }
    evidence.push({
      claim: summary,
      originFieldPath: "professionalSummary",
      facts: [resolve(wire.professionalSummaryFactId, "professionalSummaryFactId")]
    });
  } else if (wire.professionalSummaryFactId !== NO_APPLICATION_DOCUMENT_FACT_ID) {
    throw new PublicApiError("Empty application document summary must not select an applicant fact.", 422, {
      code: "APPLICATION_DOCUMENT_UNUSED_FACT_ID",
      fieldPath: "professionalSummaryFactId",
      retryable: false
    });
  }

  const skillsSection = wire.skillsSection.map((item, index) => {
    const text = normalizeApplicationDocumentSourceLine(item.text);
    evidence.push({ claim: text, facts: [resolve(item.factId, `skillsSection[${index}].factId`)], originFieldPath: `skillsSection[${index}].text` });
    return text;
  });
  const bulletRewrites = wire.bulletRewrites.map((item, index) => {
    const fact = resolve(item.factId, `bulletRewrites[${index}].factId`);
    const rewrite = normalizeApplicationDocumentSourceLine(item.rewrite);
    evidence.push({ claim: rewrite, facts: [fact], originFieldPath: `bulletRewrites[${index}].rewrite` });
    return { original: fact.excerpt, rewrite, reason: item.reason };
  });
  const rolesOrProjectsToEmphasize = wire.rolesOrProjectsToEmphasize.map((item, index) => {
    const text = normalizeApplicationDocumentSourceLine(item.text);
    evidence.push({
      claim: text,
      originFieldPath: `rolesOrProjectsToEmphasize[${index}].text`,
      facts: [resolve(item.factId, `rolesOrProjectsToEmphasize[${index}].factId`)]
    });
    return text;
  });
  // A claim names a whole rendered line, or one semicolon part of it: the fact catalog
  // splits source lines at semicolons, so a model citing one such fact names that part.
  // validateTailoredResumeClaims still requires every whole line to be verbatim source or
  // fully supported, so a part claim cannot carry an unsupported remainder.
  const renderedParts = wire.resumeText.split(/\r?\n/)
    .flatMap((line) => {
      const normalized = normalizeApplicationDocumentSourceLine(line);
      return [normalized, ...normalized.split(/;\s+/u)];
    })
    .filter((part) => comparable(part));
  const resumeLines = new Set(renderedParts.map((part) => comparable(part)));
  // A claim may differ from its rendered line only in formatting (dash or quote style,
  // end punctuation, bullet glyph, spacing). Such a claim binds to the rendered text, so
  // the evidence and every later truth check describe what is actually on the page.
  const renderedByFormattingFreeKey = new Map<string, string[]>();
  for (const part of renderedParts) {
    const key = formattingFreeKey(part);
    renderedByFormattingFreeKey.set(key, [...(renderedByFormattingFreeKey.get(key) ?? []), part]);
  }
  wire.resumeTextClaims.forEach((item, index) => {
    const ids = item.factIds?.length ? item.factIds : item.factId ? [item.factId] : [];
    const facts = ids.map((id, idIndex) => resolve(id, item.factIds?.length
      ? `resumeTextClaims[${index}].factIds[${idIndex}]`
      : `resumeTextClaims[${index}].factId`));
    if (!facts.length) resolve("", `resumeTextClaims[${index}].factIds`);
    // The prompt permits the exact rendered bullet line. Both sides use the same
    // existing single-marker normalization; factual words and resumeText stay intact.
    let claim = normalizeApplicationDocumentSourceLine(item.claim);
    const formattingMatches = new Set(renderedByFormattingFreeKey.get(formattingFreeKey(claim)) ?? []);
    if (!resumeLines.has(comparable(claim)) && formattingMatches.size === 1) claim = [...formattingMatches][0]!;
    // Live case 2026-11-14: a citation naming text that is on no rendered line (changed words, a
    // fragment, a joined pair) rejected the whole paid résumé, twice in a row. It is evidence for
    // nothing on the page, so it is set aside, as the cover letter drops a claim absent from its
    // letter. It binds to no line; every rendered line still needs its own evidence, and one left
    // without any is removed and its source wording restored (revertUnverifiedResumeLines).
    if (!resumeLines.has(comparable(claim))) return;
    evidence.push({
      claim,
      originFieldPath: `resumeTextClaims[${index}].claim`,
      facts
    });
  });

  const associatedClaims = new Set(evidence.map(({ claim }) => comparable(claim)));
  const sourceLines = verbatimSourceLines(payload);
  const resumeFacts = buildApplicationDocumentFactCatalog(payload).filter((fact) => fact.ref.startsWith("resume."));
  for (const [lineIndex, rawLine] of wire.resumeText.split(/\r?\n/).entries()) {
    const line = normalizeApplicationDocumentSourceLine(rawLine);
    if (!line || isResumeSectionHeading(line)) continue;
    if (!associatedClaims.has(comparable(line)) && sourceLines.has(comparable(line))) {
      // A line copied verbatim from the master résumé is the applicant's own text. Cited in part
      // (e.g. the first semicolon part of a skills line), it is bound to the catalog facts it
      // contains. Not cited at all, it is bound to the facts it is made of, exactly as the prompt
      // asks Gemini to cite it; a line with no such fact stays unbound, accepted as source text.
      const partlyCited = line.split(/;\s+/u).some((part) => associatedClaims.has(comparable(part)));
      const contained = partlyCited
        ? resumeFacts.filter((fact) => comparable(fact.excerpt) && comparable(line).includes(comparable(fact.excerpt)))
        : [...new Set(applicationDocumentAtomicStrings(line).flatMap((atom) => {
          const fact = resumeFacts.find((candidate) => comparable(candidate.excerpt) === comparable(atom));
          return fact ? [fact] : [];
        }))];
      if (contained.length) {
        evidence.push({ claim: line, originFieldPath: `resumeText.line[${lineIndex}]`, facts: contained });
        associatedClaims.add(comparable(line));
      }
    }
    // Any other line without evidence is left in place: validateTailoredResumeClaims rejects it,
    // and finalizeTailoredResume removes it first (tailoredResumeLinesWithoutEvidence), so a
    // paid answer is not lost to one uncited line.
  }

  return {
    professionalSummary: summary,
    skillsSection,
    bulletRewrites,
    rolesOrProjectsToEmphasize,
    unsupportedKeywords: wire.unsupportedKeywords,
    formattingWarnings: wire.formattingWarnings,
    resumeText: wire.resumeText,
    claimEvidence: assembleEvidence(evidence)
  };
}

export function assembleCoverLetterProviderOutput(
  payload: ApplicationDocumentPayload,
  wire: CoverLetterProviderOutput
): AssembledCoverLetterOutput {
  const resolve = factResolver(payload);
  return {
    title: wire.title,
    coverLetter: wire.coverLetter,
    angle: wire.angle,
    claimsUsed: assembleEvidence(wire.claimsUsed.map((entry, index) => ({
      claim: entry.claim,
      originFieldPath: `claimsUsed[${index}].claim`,
      facts: [resolve(entry.factId, `claimsUsed[${index}].factId`)]
    })))
  };
}
