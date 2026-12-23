import { PublicApiError } from "@/lib/api-errors";
import {
  applicationDocumentAtomicStrings,
  applicationDocumentClauses,
  applicationDocumentFactStartsWithAction,
  buildApplicationDocumentFactCatalog,
  isApplicationDocumentSectionHeading,
  normalizeApplicationDocumentSourceLine
} from "@/lib/ai/application-document-facts";
import { applicationDocumentPriorityScorer } from "@/lib/ai/application-document-priorities";
import { faithfulRewordingFailure, type RewordingSourceKind } from "@/lib/ai/application-document-rewording";
import {
  firstPersonCoverSentence,
  firstPersonPlaced,
  isActiveCoverVerb,
  isPassiveParticiple,
  needsOnlyAnI,
  pastPassiveCoverSentence
} from "@/lib/ai/cover-letter-first-person";
import { COVER_LETTER_MUST_HAVE_LINES, mustHaveLines, saysNothingNew, showsExperience, typedSentences } from "@/lib/ai/must-have-lines";
import { getCoverLetterLeadLines, isCurrentWorkRecord, withoutPlacedLeadLines } from "@/lib/ai/cover-letter-lead-lines";
import { sentenceSegmenter } from "@/lib/ai/sentences";

export type ApplicationDocumentCitation = {
  ref: string;
  excerpt: string;
};

export type ApplicationDocumentClaimEvidence = {
  claim: string;
  citations: ApplicationDocumentCitation[];
};

export type ApplicationDocumentPayload = {
  job?: Record<string, unknown> | null;
  resume?: Record<string, unknown> | null;
  profile?: Record<string, unknown> | null;
  reviewedEvidence?: Record<string, unknown> | null;
  // From the job's current match analysis: citations are the résumé items it cited, which tailoring
  // must not trim; mustHaveLines are the must-haves only the owner's saved lines show.
  protectedEvidence?: Record<string, unknown> | null;
};

export type TailoredResumeClaimsOutput = {
  professionalSummary: string;
  skillsSection: string[];
  bulletRewrites: Array<{ original: string; rewrite: string; reason: string }>;
  rolesOrProjectsToEmphasize: string[];
  resumeText: string;
  claimEvidence: ApplicationDocumentClaimEvidence[];
};

type CoverLetterClaimsOutput = {
  coverLetter: string;
  claimsUsed: ApplicationDocumentClaimEvidence[];
};

const exactReferenceFields = {
  job: [
    "title", "company", "location", "remoteStatus", "salaryMin", "salaryMax", "description"
  ],
  resume: ["rawText", "summary"],
  profile: ["careerGoals", "remotePreference", "salaryTargetMin", "salaryTargetMax"]
} as const;

const indexedReferenceFields = {
  job: ["requirements", "preferredQualifications", "detectedTechStack"],
  resume: ["skills", "achievements", "workHistory", "projects", "education", "certifications"],
  profile: ["preferredRoles", "preferredLocations", "skillsToEmphasize", "skillsNotToExaggerate"]
} as const;

function present(value: unknown) {
  return typeof value === "string" ? value.trim().length > 0 : value !== null && value !== undefined;
}

function exactReferences(
  root: "job" | "resume" | "profile",
  record: Record<string, unknown> | null | undefined,
  fields: readonly string[]
) {
  return fields.flatMap((field) => present(record?.[field]) ? [`${root}.${field}`] : []);
}

function indexedReferences(
  root: "job" | "resume" | "profile",
  record: Record<string, unknown> | null | undefined,
  fields: readonly string[]
) {
  return fields.flatMap((field) => {
    const values = record?.[field];
    return Array.isArray(values)
      ? values.flatMap((value, index) => present(value) ? [`${root}.${field}[${index}]`] : [])
      : [];
  });
}

export function getApplicationDocumentEvidenceReferences(payload: ApplicationDocumentPayload) {
  const reviewedFacts = Array.isArray(payload.reviewedEvidence?.facts)
    ? payload.reviewedEvidence.facts.flatMap((value, index) =>
        value && typeof value === "object" && !Array.isArray(value) && present(value.fact)
          ? [`reviewedEvidence.facts[${index}].fact`]
          : [])
    : [];
  const applicant = [
    ...exactReferences("resume", payload.resume, exactReferenceFields.resume),
    ...indexedReferences("resume", payload.resume, indexedReferenceFields.resume),
    ...indexedReferences("profile", payload.profile, ["skillsToEmphasize"]),
    ...reviewedFacts
  ];
  const job = [
    ...exactReferences("job", payload.job, exactReferenceFields.job),
    ...indexedReferences("job", payload.job, indexedReferenceFields.job)
  ];
  return Object.freeze({
    applicant: Object.freeze(applicant),
    job: Object.freeze(job),
    all: Object.freeze([...applicant, ...job])
  });
}

export function buildApplicationDocumentSystemPrompt(
  basePrompt: string,
  payload: ApplicationDocumentPayload
) {
  const references = getApplicationDocumentEvidenceReferences(payload);
  const facts = buildApplicationDocumentFactCatalog(payload).map(({ factId, excerpt, provenance }) => ({
    factId,
    text: excerpt,
    provenance
  }));
  return `${basePrompt.trim()}\n\n` +
    `Allowed applicant atomic facts (select factId only): ${JSON.stringify(facts)}\n` +
    `Contextual job references (never applicant evidence): ${JSON.stringify(references.job)}\n` +
    "For each generated applicant claim, return exactly one listed factId. " +
    "Never return source references, excerpts, citations, or evidence objects; the server resolves them. " +
    "A contextual job value cannot support an applicant claim. " +
    "If the applicant fact catalog is empty, return no generated applicant claims.";
}

export function buildApplicationDocumentCitationJsonSchema(payload: ApplicationDocumentPayload) {
  const references = getApplicationDocumentEvidenceReferences(payload);
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      ref: {
        type: "string",
        enum: references.all.length
          ? [...references.all]
          : ["__NO_SUBMITTED_APPLICATION_DOCUMENT_REFERENCE__"]
      },
      excerpt: { type: "string" }
    },
    required: ["ref", "excerpt"]
  } as const;
}

export function resolveReference(payload: ApplicationDocumentPayload, ref: string) {
  const reviewedFact = ref.match(/^reviewedEvidence\.facts\[(\d+)\]\.fact$/u);
  if (reviewedFact && Array.isArray(payload.reviewedEvidence?.facts)) {
    const value = payload.reviewedEvidence.facts[Number(reviewedFact[1])];
    if (value && typeof value === "object" && !Array.isArray(value) && present(value.fact)) {
      return value.fact;
    }
  }
  for (const [root, fields] of Object.entries(exactReferenceFields)) {
    const record = payload[root as keyof ApplicationDocumentPayload];
    for (const field of fields) {
      if (ref === `${root}.${field}` && record && present(record[field])) return record[field];
    }
  }
  for (const [root, fields] of Object.entries(indexedReferenceFields)) {
    const record = payload[root as keyof ApplicationDocumentPayload];
    for (const field of fields) {
      const match = ref.match(new RegExp(`^${root}\\.${field}\\[(\\d+)\\]$`));
      const values = record?.[field];
      if (!match || !Array.isArray(values)) continue;
      const index = Number(match[1]);
      if (Number.isSafeInteger(index) && index >= 0 && index < values.length && present(values[index])) {
        return values[index];
      }
    }
  }
  return undefined;
}

function primitiveEvidenceTexts(value: unknown): string[] {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return [String(value)];
  }
  if (Array.isArray(value)) return value.flatMap(primitiveEvidenceTexts);
  if (value && typeof value === "object") return Object.values(value).flatMap(primitiveEvidenceTexts);
  return [];
}

function comparable(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function containsWhole(haystack: string, needle: string) {
  const escaped = needle.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return Boolean(escaped) && new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(haystack);
}

const nonFactualWords = new Set([
  "a", "am", "an", "are", "have", "i", "is", "the"
]);

const negationWords = new Set([
  "no", "not", "never", "without", "lack", "lacks", "lacking", "avoid", "avoids", "zero"
]);

const actionWords = [
  "accelerated", "achieved", "architected", "automated", "built", "collaborated", "consolidated",
  "coordinated", "created", "decreased", "delivered", "designed", "developed", "engineered", "enhanced",
  "established", "executed", "expanded", "generated", "grew", "implemented", "improved", "increased",
  "launched", "led", "maintained", "managed", "mentored", "migrated", "modernized", "optimized",
  "orchestrated", "partnered", "produced", "reduced", "resolved", "scaled", "streamlined", "strengthened",
  "supported", "transformed", "used", "utilized"
] as const;
const actionWordSet = new Set<string>(actionWords);
const creationActionWords = new Set(["built", "created", "developed", "engineered"]);
const improvementActionWords = new Set(["improved", "enhanced"]);
const reductionActionWords = new Set(["reduced", "decreased"]);
const actionClauseBoundary = new RegExp(
  `\\s*;\\s*|\\s*,\\s*(?:but|while|then)\\s+|\\s*,\\s*and\\s+(?=(?:${actionWords.join("|")})\\b)|\\s+(?:and|but|while|then)\\s+(?=(?:${actionWords.join("|")})\\b)`,
  "i"
);

function distinctiveTokens(value: string) {
  return [...new Set(value.toLocaleLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g) ?? [])]
    .filter((token) => token.length >= 4 || /\d/.test(token))
    .filter((token) => !nonFactualWords.has(token));
}

function negatesTerm(claim: string, term: string) {
  const termLower = term.toLocaleLowerCase();
  return semanticClauses(claim).some((clause) => {
    const normalized = clause.toLocaleLowerCase().replaceAll("’", "'");
    if (!containsWhole(normalized, termLower)) return false;
    const withoutNotOnly = normalized.replace(/\bnot\s+only\b/g, "");
    return /\b(?:no|none|not|never|without|lack|lacks|lacking|avoid|avoids|cannot|can't|don't|doesn't|didn't|haven't|hasn't|hadn't|zero|0)\b/.test(withoutNotOnly);
  });
}

function evidenceContexts(source: string, excerpt: string) {
  const contexts: string[] = [];
  let index = source.indexOf(excerpt);
  while (index >= 0) {
    contexts.push(source.slice(Math.max(0, index - 64), Math.min(source.length, index + excerpt.length + 32)));
    index = source.indexOf(excerpt, index + Math.max(1, excerpt.length));
  }
  return contexts;
}

type SourceYearRange = readonly [string, string];

function yearRangePattern([start, end]: SourceYearRange) {
  // Only the final pipe-delimited header component qualifies; bare names/IDs never gain date semantics.
  return new RegExp(`(\\|)\\s*${start}\\s*[-–—]\\s*${end}\\s*$`, "gi");
}

function sourceYearRanges(ref: string, resolved: unknown, excerpt: string): SourceYearRange[] {
  if (!/^resume\.(?:workHistory|education|projects)\[\d+\]$/u.test(ref) ||
    !resolved || typeof resolved !== "object" || Array.isArray(resolved)) return [];
  const record = resolved as Record<string, unknown>;
  const isYear = (value: unknown): value is string => typeof value === "string" && /^(?:19|20)\d{2}$/u.test(value);
  const ranges: SourceYearRange[] = [];
  if (isYear(record.startDate) && (isYear(record.endDate) ||
    typeof record.endDate === "string" && /^present$/iu.test(record.endDate))) {
    ranges.push([record.startDate, record.endDate]);
  }
  if (typeof record.date === "string") {
    const date = record.date.match(/^((?:19|20)\d{2})\s*[-–—]\s*((?:19|20)\d{2}|present)$/iu);
    if (date) ranges.push([date[1], date[2]]);
  }
  return ranges.filter(range => yearRangePattern(range).test(excerpt));
}

// Owner decision 2026-11-06 (D033): in cover letters only, a past-tense was or were is optional as
// well, and coverInsertionFailure decides where an added I, am, is, are, was or were may stand.
const coverLetterOptionalWords = new Set([...nonFactualWords, "was", "were"]);

function claimTokens(value: string, yearRanges: readonly SourceYearRange[] = []) {
  let dateComparable = value;
  for (const range of yearRanges) {
    dateComparable = dateComparable.replace(yearRangePattern(range), (_, boundary: string) =>
      `${boundary}${range[0]} ${range[1]}`);
  }
  const normalized = dateComparable.toLocaleLowerCase()
    .replaceAll("’", "'")
    // A source fragment such as "No Kubernetes experience" and the explicit
    // first-person rendering "I do not have Kubernetes experience" express the
    // same negative fact. Keep this equivalence narrow so tense/status changes
    // (was/am, had/have) remain material everywhere else.
    .replace(/\b(?:do|does)\s+not\s+have\b/g, " not ");
  return (normalized.match(/[a-z0-9][a-z0-9+#.'-]*%?/g) ?? [])
    .map((token) => token.replace(/^[.'-]+|[.'-]+$/g, ""));
}

function factualTokens(
  value: string,
  yearRanges: readonly SourceYearRange[] = [],
  optionalWords: ReadonlySet<string> = nonFactualWords
) {
  const tokens = claimTokens(value, yearRanges);
  const actionIndex = tokens[0] === "i" ? 1 : 0;
  return tokens
    .map((token, index) => {
      if (negationWords.has(token) || /^(?:cannot|can't|don't|doesn't|didn't|haven't|hasn't|hadn't)$/.test(token)) {
        return "__negated__";
      }
      if (index !== actionIndex) return token;
      if (creationActionWords.has(token)) return "__creation_action__";
      if (improvementActionWords.has(token)) return "__improvement_action__";
      if (reductionActionWords.has(token)) return "__reduction_action__";
      return token;
    })
    .filter((token) =>
      token === "__negated__" ||
      token === "__creation_action__" ||
      token === "__improvement_action__" ||
      token === "__reduction_action__" ||
      actionWordSet.has(token) ||
      !optionalWords.has(token));
}

// Owner decisions 2026-11-06 (D033). Once a cover-letter claim has the same factual words as its
// fact, the optional words it adds must stand where they keep the fact's meaning and tense:
//   - am, is and are only when the fact is present tense (presentSource);
//   - was or were only before a passive participle ("I was promoted to …"), and never "I were";
//   - an added I only where the verb rule puts it (lib/ai/cover-letter-first-person.ts).
// Words the fact already has in the same place are not additions. Null when every addition fits.
function coverInsertionFailure(
  claim: string,
  excerpt: string,
  yearRanges: readonly SourceYearRange[],
  presentSource: boolean
): string | null {
  const claimWords = claimTokens(claim, yearRanges);
  const sourceWords = claimTokens(excerpt, yearRanges);
  const parts = applicationDocumentAtomicStrings(excerpt);
  const whole = parts.length > 1;
  const optional = (token: string) => coverLetterOptionalWords.has(token);
  // Optional words between consecutive factual words (gap k precedes the k-th factual word).
  const sourceGaps: string[][] = [[]];
  for (const token of sourceWords) {
    if (optional(token)) sourceGaps.at(-1)!.push(token);
    else sourceGaps.push([]);
  }
  let gap = 0;
  let addedI = 0;
  for (const [index, token] of claimWords.entries()) {
    if (!optional(token)) {
      gap += 1;
      continue;
    }
    const existing = sourceGaps[gap]?.indexOf(token) ?? -1;
    if (existing >= 0) {
      sourceGaps[gap]!.splice(existing, 1);
      continue;
    }
    if (token === "i") addedI += 1;
    // A whole source sentence of several facts (2026-12-16) takes nothing but an I.
    if (whole && token !== "i") return "whole_sentence_reworded";
    const next = claimWords[index + 1] ?? "";
    const after = claimWords[index + 2] ?? "";
    if ((token === "am" || token === "is" || token === "are") && !presentSource) return "present_tense_unsupported";
    if (token === "was" || token === "were") {
      if (!isPassiveParticiple(next, after)) return "past_be_not_passive";
      if (token === "were" && claimWords[index - 1] === "i") return "past_be_not_passive";
    }
  }
  const added = claimWords.filter((token) => token === "i").length - sourceWords.filter((token) => token === "i").length;
  if (added > 1 || (added === 1 && !firstPersonPlaced(claim, { present: presentSource }))) return "first_person_position";
  // That I reads before every later part with no I of its own, so none may be done to the applicant:
  // in "Trained new hires; promoted to shift lead" it would make the promotion the applicant's doing.
  if (whole && added === 1 && parts.slice(1).some((part) => {
    const words = wordsOf(part);
    return !/\bI\b/u.test(part) && !firstPersonPlaced(`I ${part}`, { present: presentSource }) &&
      (words.some((word, index) => isPassiveParticiple(word, words[index + 1] ?? "")) || /\b(?:laid off|let go)\b/iu.test(part));
  })) return "first_person_position";
  // An I of the fact's own stays where it is: "…sales reps, who I trained" is not "…, who trained".
  const leftI = sourceGaps.map((gap) => gap.filter((token) => token === "i").length);
  if (leftI.slice(1).some(Boolean) || (leftI[0]! > 0 && addedI > 0)) return "first_person_position";
  return null;
}

// A fact stated in the present tense: the summary, a skill, or a fact from the applicant's current
// role (lib/ai/cover-letter-lead-lines.ts), or a fact whose own words use am, is or are.
function presentTenseSource(ref: string, resolved: unknown, excerpt: string) {
  if (/^(?:resume\.summary|resume\.skills\[\d+\]|profile\.skillsToEmphasize\[\d+\])$/u.test(ref)) return true;
  if (/^resume\.workHistory\[\d+\]$/u.test(ref) && isCurrentWorkRecord(resolved)) return true;
  return applicationDocumentAtomicStrings(excerpt).length === 1 && /\b(?:am|is|are)\b/iu.test(excerpt);
}

function semanticClauses(value: string) {
  return [...sentenceSegmenter.segment(value)]
    .flatMap(({ segment }) => segment.split(actionClauseBoundary))
    .map((clause) => clause.trim())
    .filter(Boolean);
}

function standaloneKey(value: string) {
  return comparable(value).replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, "");
}

// A letter states a cited part as a sentence of its own, so for a letter a part that leans on the
// one before it ("I never handled refunds and managed cash drawers") is no evidence by itself. A
// résumé keeps whole bullets and saved lines (the keep rule puts the whole one back), so it keeps
// the catalog's plain cut.
function containsStandaloneEvidence(value: unknown, excerpt: string, letter = false): boolean {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    const target = standaloneKey(normalizeApplicationDocumentSourceLine(excerpt));
    const clauses = letter
      ? (line: string) => [...sentenceSegmenter.segment(line)].flatMap(({ segment }) => applicationDocumentClauses(segment))
      : semanticClauses;
    return String(value).split(/\r?\n/)
      .flatMap((line) => clauses(normalizeApplicationDocumentSourceLine(line)))
      .some((clause) => standaloneKey(clause) === target);
  }
  if (Array.isArray(value)) return value.some((item) => containsStandaloneEvidence(item, excerpt, letter));
  if (value && typeof value === "object") {
    return Object.values(value).some((item) => containsStandaloneEvidence(item, excerpt, letter));
  }
  return false;
}

// Each sentence of a source as the applicant typed it. The fact catalog cuts one at ";" and before a
// verb ("handled refunds and managed cash drawers"), which can change what it says.
function sourceSentences(value: unknown) {
  return primitiveEvidenceTexts(value).flatMap((text) => text.split(/\r?\n/u))
    .flatMap((line) => [...sentenceSegmenter.segment(normalizeApplicationDocumentSourceLine(line))].map(({ segment }) => segment.trim()))
    .filter(Boolean);
}

function containsExactEvidenceLine(value: unknown, line: string): boolean {
  const target = comparable(normalizeApplicationDocumentSourceLine(line));
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value).split(/\r?\n/).some((sourceLine) =>
      comparable(normalizeApplicationDocumentSourceLine(sourceLine)) === target);
  }
  if (Array.isArray(value)) return value.some((item) => containsExactEvidenceLine(item, line));
  if (value && typeof value === "object") {
    return Object.values(value).some((item) => containsExactEvidenceLine(item, line));
  }
  return false;
}

function sameTokens(left: string[], right: string[]) {
  return left.length === right.length && left.every((token, index) => token === right[index]);
}

function referenceCanSupportApplicantClaim(ref: string) {
  return ref.startsWith("resume.") ||
    /^reviewedEvidence\.facts\[\d+\]\.fact$/.test(ref) ||
    /^profile\.skillsToEmphasize\[\d+\]$/.test(ref);
}

function evidenceContainsWhole(value: unknown, term: string): boolean {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return containsWhole(comparable(String(value)), comparable(term));
  }
  if (Array.isArray(value)) return value.some((item) => evidenceContainsWhole(item, term));
  if (value && typeof value === "object") {
    return Object.values(value).some((item) => evidenceContainsWhole(item, term));
  }
  return false;
}

function unsupportedApplicantTerms(payload: ApplicationDocumentPayload) {
  const candidates = [
    ...(Array.isArray(payload.profile?.skillsNotToExaggerate) ? payload.profile.skillsNotToExaggerate : []),
    ...(Array.isArray(payload.job?.detectedTechStack) ? payload.job.detectedTechStack : []),
    ...(Array.isArray(payload.job?.requirements) ? payload.job.requirements : []),
    ...(Array.isArray(payload.job?.preferredQualifications) ? payload.job.preferredQualifications : [])
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  const qualificationEvidence = {
    resume: payload.resume ?? {},
    reviewedEvidence: payload.reviewedEvidence ?? {},
    skillsToEmphasize: Array.isArray(payload.profile?.skillsToEmphasize)
      ? payload.profile.skillsToEmphasize
      : []
  };
  return [...new Set(candidates.map((value) => value.trim()))]
    .filter((term) => !evidenceContainsWhole(qualificationEvidence, term));
}

// Which cited facts a tailored résumé line may reword (lib/ai/application-document-rewording.ts).
function rewordingSourceKind(payload: ApplicationDocumentPayload, ref: string, excerpt: string): RewordingSourceKind {
  if (ref === "resume.summary" || /^resume\.achievements\[\d+\]$/u.test(ref) ||
    /^reviewedEvidence\.facts\[\d+\]\.fact$/u.test(ref)) return "narrative";
  if (/^(?:resume\.skills\[\d+\]|resume\.rawText|profile\.skillsToEmphasize\[\d+\])$/u.test(ref)) return "list";
  const record = ref.match(/^resume\.(workHistory|projects|education|certifications)\[(\d+)\]$/u);
  const values = record ? payload.resume?.[record[1]!] : null;
  const value = Array.isArray(values) ? values[Number(record![2])] : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const items = (value as Record<string, unknown>)[record![1] === "education" || record![1] === "certifications" ? "details" : "bullets"];
  const atoms = Array.isArray(items)
    ? applicationDocumentAtomicStrings(items.filter((item): item is string => typeof item === "string"))
    : [];
  return atoms.some((atom) => comparable(atom) === comparable(normalizeApplicationDocumentSourceLine(excerpt))) ? "narrative" : null;
}

type ClaimEvidenceOptions = Readonly<{
  // Tailored résumé lines only: faithful rewording of the cited facts is allowed
  // (lib/ai/application-document-rewording.ts). Cover letters keep the exact-wording grammar.
  faithfulRewording?: boolean;
  // Cover letters only: the D033 grammar (optional was/were; added words checked by
  // coverInsertionFailure).
  coverLetterGrammar?: boolean;
}>;

function validateClaimEvidence(
  payload: ApplicationDocumentPayload,
  claims: ApplicationDocumentClaimEvidence[],
  fieldPrefix: "claimEvidence" | "claimsUsed",
  options: ClaimEvidenceOptions = {}
) {
  const supportedClaims = new Set<string>();
  const unsupportedTerms = unsupportedApplicantTerms(payload);
  for (const [claimIndex, entry] of claims.entries()) {
    const claim = entry.claim.trim();
    if (!claim || !entry.citations.length) {
      throw new PublicApiError("Application document claim is missing source evidence.", 422, {
        code: "APPLICATION_DOCUMENT_EVIDENCE_REQUIRED",
        fieldPath: `${fieldPrefix}[${claimIndex}]`,
        retryable: false
      });
    }
    const applicantEvidence: Array<{
      excerpt: string;
      contexts: string[];
      standalone: boolean;
      eligible: boolean;
      yearRanges: SourceYearRange[];
      presentSource: boolean;
    }> = [];
    for (const [citationIndex, citation] of entry.citations.entries()) {
      const resolved = resolveReference(payload, citation.ref);
      const source = citation.ref.startsWith("job.") ? "job" : "applicant";
      if (resolved === undefined) {
        throw new PublicApiError(`Application document returned an unknown ${source} evidence reference.`, 422, {
          code: "APPLICATION_DOCUMENT_UNKNOWN_REFERENCE",
          fieldPath: `${fieldPrefix}[${claimIndex}].citations[${citationIndex}].ref`,
          retryable: false
        });
      }
      const excerpt = comparable(citation.excerpt);
      const sourceTexts = primitiveEvidenceTexts(resolved).map(comparable);
      if (!excerpt || !sourceTexts.some((sourceText) => sourceText.includes(excerpt))) {
        throw new PublicApiError(`Application document returned an unsupported ${source} evidence excerpt.`, 422, {
          code: "APPLICATION_DOCUMENT_UNSUPPORTED_EXCERPT",
          fieldPath: `${fieldPrefix}[${claimIndex}].citations[${citationIndex}].excerpt`,
          retryable: false
        });
      }
      if (!citation.ref.startsWith("job.")) {
        applicantEvidence.push({
          excerpt,
          contexts: sourceTexts.flatMap((sourceText) => evidenceContexts(sourceText, excerpt)),
          standalone: containsStandaloneEvidence(resolved, citation.excerpt, options.coverLetterGrammar === true) ||
            (options.coverLetterGrammar === true && sourceSentences(resolved).some((sentence) => standaloneKey(sentence) === standaloneKey(citation.excerpt))),
          eligible: referenceCanSupportApplicantClaim(citation.ref),
          yearRanges: sourceYearRanges(citation.ref, resolved, citation.excerpt),
          presentSource: presentTenseSource(citation.ref, resolved, citation.excerpt)
        });
      }
    }
    if (!applicantEvidence.length) {
      throw new PublicApiError("Application document claim is missing applicant evidence.", 422, {
        code: "APPLICATION_DOCUMENT_APPLICANT_EVIDENCE_REQUIRED",
        fieldPath: `${fieldPrefix}[${claimIndex}].citations`,
        retryable: false
      });
    }
    for (const token of distinctiveTokens(claim)) {
      const evidenceNegatesToken = applicantEvidence.some(({ excerpt, contexts, standalone }) =>
        (standalone ? [excerpt] : contexts)
          .some((context) => containsWhole(context, token) && negatesTerm(context, token)));
      if (evidenceNegatesToken && !negatesTerm(claim, token)) {
        throw new PublicApiError("Application document reverses negated applicant evidence.", 422, {
          code: "APPLICATION_DOCUMENT_NEGATION_REVERSAL",
          fieldPath: `${fieldPrefix}[${claimIndex}].claim`,
          retryable: false
        });
      }
    }
    for (const term of unsupportedTerms) {
      if (containsWhole(claim, term) && !negatesTerm(claim, term)) {
        throw new PublicApiError("Application document contains an unsupported applicant claim.", 422, {
          code: "APPLICATION_DOCUMENT_UNSUPPORTED_CLAIM",
          failureClass: "unsupported_applicant_term",
          fieldPath: `${fieldPrefix}[${claimIndex}].claim`,
          retryable: false
        });
      }
    }
    const optionalWords = options.coverLetterGrammar ? coverLetterOptionalWords : nonFactualWords;
    const tokenMatches = applicantEvidence.filter(({ excerpt, standalone, eligible, yearRanges }) =>
      eligible && standalone && sameTokens(factualTokens(excerpt, yearRanges, optionalWords), factualTokens(claim, yearRanges, optionalWords)));
    const exactRelation = options.coverLetterGrammar
      ? tokenMatches.some(({ excerpt, yearRanges, presentSource }) => !coverInsertionFailure(claim, excerpt, yearRanges, presentSource))
      : tokenMatches.length > 0;
    const citedFacts = [...new Map(entry.citations
      .filter((citation) => !citation.ref.startsWith("job."))
      .map((citation) => [`${citation.ref}\u0000${citation.excerpt}`, {
        ref: citation.ref,
        excerpt: citation.excerpt,
        kind: rewordingSourceKind(payload, citation.ref, citation.excerpt)
      }])).values()];
    // A résumé line citing several facts must express each of them, so a citation can never make
    // a half-kept item look whole. A single-fact line keeps the exact grammar or a faithful rewording.
    const rewordingFailure = () => applicantEvidence.every((item) => item.eligible && item.standalone)
      ? faithfulRewordingFailure(claim, citedFacts)
      : "not_rewordable";
    const relationPreserved = options.faithfulRewording
      ? (citedFacts.length > 1 ? rewordingFailure() === null : exactRelation || rewordingFailure() === null)
      : exactRelation;
    if (!relationPreserved) {
      throw new PublicApiError("Application document contains an unsupported applicant claim.", 422, {
        code: "APPLICATION_DOCUMENT_UNSUPPORTED_CLAIM",
        failureClass: "source_relation_mismatch",
        relationReason: !applicantEvidence.some(item => item.eligible) ? "ineligible_source"
          : !applicantEvidence.some(item => item.eligible && item.standalone) ? "not_standalone"
            : tokenMatches.length ? "tense_or_subject" : "ordered_token_mismatch",
        ...(options.faithfulRewording ? { rewordingFailure: rewordingFailure() } : {}),
        fieldPath: `${fieldPrefix}[${claimIndex}].claim`,
        retryable: false
      });
    }
    supportedClaims.add(comparable(claim));
  }
  return supportedClaims;
}

// Owner decision 2026-11-06: a tailored résumé line whose own wording fails the truth check
// (an unsupported word or job term, a moved number, a dropped qualifier, a reversed negation) is
// reverted to the master résumé's wording rather than discarding the paid résumé. Only those
// wording failures qualify: a broken citation (unknown reference, excerpt not in the source,
// missing evidence) is not about the wording, so it still rejects the result.
const REVERTIBLE_CLAIM_CODES = new Set(["APPLICATION_DOCUMENT_UNSUPPORTED_CLAIM", "APPLICATION_DOCUMENT_NEGATION_REVERSAL"]);

export function unverifiedTailoredResumeClaims(
  payload: ApplicationDocumentPayload,
  claims: readonly ApplicationDocumentClaimEvidence[]
): Array<{ index: number; reason: string }> {
  return claims.flatMap((entry, index) => {
    try {
      validateClaimEvidence(payload, [entry], "claimEvidence", { faithfulRewording: true });
      return [];
    } catch (error) {
      const details = error instanceof PublicApiError ? error.details : undefined;
      if (!details || !REVERTIBLE_CLAIM_CODES.has(String(details.code))) return [];
      const reason = details.code === "APPLICATION_DOCUMENT_NEGATION_REVERSAL" ? "negation_reversal"
        : String(details.rewordingFailure ?? details.failureClass ?? "unsupported_claim");
      return [{ index, reason }];
    }
  });
}

// Server-restored résumé lines face the same unchanged excerpt, date, negation and
// fabrication checks as provider-selected claims.
export function validateRestoredResumeClaimEvidence(
  payload: ApplicationDocumentPayload,
  claims: ApplicationDocumentClaimEvidence[]
) {
  validateClaimEvidence(payload, claims, "claimEvidence", { faithfulRewording: true });
}

function requireClaims(claims: Set<string>, values: Array<{ value: string; fieldPath: string }>) {
  for (const { value, fieldPath } of values.map((item) => ({
    ...item,
    value: item.value.trim()
  })).filter((item) => item.value)) {
    if (!claims.has(comparable(value))) {
      throw new PublicApiError("Application document is missing source evidence for generated claim.", 422, {
        code: "APPLICATION_DOCUMENT_EVIDENCE_REQUIRED",
        fieldPath,
        retryable: false
      });
    }
  }
}

function isHeading(line: string) {
  return isApplicationDocumentSectionHeading(line);
}

export function validateTailoredResumeClaims<T extends TailoredResumeClaimsOutput>(
  payload: ApplicationDocumentPayload,
  output: T
) {
  const supportedClaims = validateClaimEvidence(payload, output.claimEvidence, "claimEvidence", { faithfulRewording: true });
  const requiredClaims = [
    { value: output.professionalSummary, fieldPath: "professionalSummary" },
    ...output.skillsSection.map((value, index) => ({ value, fieldPath: `skillsSection[${index}]` })),
    ...output.bulletRewrites.map((rewrite, index) => ({
      value: rewrite.rewrite,
      fieldPath: `bulletRewrites[${index}].rewrite`
    })),
    ...output.rolesOrProjectsToEmphasize.map((value, index) => ({
      value,
      fieldPath: `rolesOrProjectsToEmphasize[${index}]`
    }))
  ];
  requireClaims(supportedClaims, requiredClaims);
  for (const [rewriteIndex, rewrite] of output.bulletRewrites.entries()) {
    const originalMatchesCitation = output.claimEvidence.some((entry) =>
      comparable(entry.claim) === comparable(rewrite.rewrite) &&
      entry.citations.some((citation) =>
        referenceCanSupportApplicantClaim(citation.ref) &&
        citation.excerpt.trim() === rewrite.original.trim()));
    if (!originalMatchesCitation) {
      throw new PublicApiError("Application document bullet source does not match its cited excerpt.", 422, {
        code: "APPLICATION_DOCUMENT_BULLET_SOURCE_MISMATCH",
        fieldPath: `bulletRewrites[${rewriteIndex}].original`,
        retryable: false
      });
    }
  }

  const [lineIndex] = resumeLinesWithoutEvidence(payload, output.resumeText, supportedClaims);
  if (lineIndex !== undefined) {
    throw new PublicApiError("Application document is missing source evidence for generated claim.", 422, {
      code: "APPLICATION_DOCUMENT_EVIDENCE_REQUIRED",
      fieldPath: `resumeText.line[${lineIndex}]`,
      retryable: false
    });
  }
  return output;
}

// Indexes of rendered résumé lines that are neither source text nor a supported claim: the lines
// validateTailoredResumeClaims rejects.
function resumeLinesWithoutEvidence(payload: ApplicationDocumentPayload, resumeText: string, supportedClaims: ReadonlySet<string>) {
  // Owner-reviewed facts are applicant evidence too: a line that is exactly one of them (as the
  // keep rule restores an omitted multi-sentence fact) is source text, like a master-résumé line.
  const reviewedFacts = Array.isArray(payload.reviewedEvidence?.facts)
    ? payload.reviewedEvidence.facts.flatMap((fact) =>
      fact && typeof fact === "object" && typeof (fact as { fact?: unknown }).fact === "string" ? [(fact as { fact: string }).fact] : [])
    : [];
  return resumeText.split(/\r?\n/).flatMap((rawLine, lineIndex) => {
    const line = normalizeApplicationDocumentSourceLine(rawLine);
    if (!line || isHeading(line) ||
      containsExactEvidenceLine(payload.resume ?? {}, line) ||
      containsExactEvidenceLine(reviewedFacts, line) ||
      containsStandaloneEvidence(payload.resume ?? {}, line) ||
      supportedClaims.has(comparable(line))) return [];
    return [lineIndex];
  });
}

// The rendered lines that would fail validateTailoredResumeClaims only for lack of evidence, once
// the claims at excludedClaimIndexes (those failing their own truth check) are set aside.
export function tailoredResumeLinesWithoutEvidence(
  payload: ApplicationDocumentPayload,
  output: Pick<TailoredResumeClaimsOutput, "resumeText" | "claimEvidence">,
  excludedClaimIndexes: ReadonlySet<number> = new Set()
) {
  const supported = new Set(output.claimEvidence.flatMap((entry, index) =>
    excludedClaimIndexes.has(index) || !entry.claim.trim() || !entry.citations.length ? [] : [comparable(entry.claim.trim())]));
  return resumeLinesWithoutEvidence(payload, output.resumeText, supported);
}

// The kind of source a citation belongs to ("resume.workHistory", "reviewedEvidence.facts", …): the
// cover-letter variety check counts these, and one résumé section can be enough for it.
export function applicationDocumentReferenceFamily(ref: string) {
  return ref.replace(/\[\d+\](?:\.fact)?$/u, "");
}

function sentenceKey(value: string) {
  return comparable(value).replace(/[.!?]+$/, "");
}

export function getCoverLetterUncitedLines(payload: ApplicationDocumentPayload) {
  const title = typeof payload.job?.title === "string"
    ? payload.job.title.trim().replace(/\s+/g, " ")
    : "";
  const company = typeof payload.job?.company === "string"
    ? payload.job.company.trim().replace(/\s+/g, " ")
    : "";
  const values = [
    "My experience most relevant to this role includes the following.",
    "I am interested in learning more about the role and how I might contribute to your team.",
    "I would welcome the opportunity to discuss the role further.",
    "I would welcome the opportunity to discuss this position further.",
    "I would welcome the opportunity to discuss how I might contribute.",
    "I hope to discuss the role.",
    "I hope to speak with you.",
    "I look forward to hearing from you.",
    "I look forward to discussing the role.",
    "I look forward to speaking with you.",
    "Thank you for your time and consideration."
  ];
  if (title) {
    values.push(
      `I am writing about the ${title} position.`,
      `I am writing to apply for the ${title} position.`,
      `I am applying for the ${title} position.`,
      `I am interested in the ${title} role.`
    );
  }
  if (company) values.push(`Dear ${company} Hiring Team,`);
  if (title && company) values.push(`I am applying for the ${title} position at ${company}.`);
  if (Array.isArray(payload.job?.requirements)) {
    for (const requirement of payload.job.requirements.slice(0, 30)) {
      if (typeof requirement !== "string" || !requirement.trim()) continue;
      const clean = requirement.trim().replace(/[.!?]+$/u, "");
      values.push(`The role calls for ${clean.slice(0, 1).toLocaleLowerCase()}${clean.slice(1)}.`);
      values.push(`Your posting highlights ${clean.slice(0, 1).toLocaleLowerCase()}${clean.slice(1)}.`);
    }
  }
  values.push("Dear Hiring Team,", "Sincerely,", "Best,", "Best regards,", "Regards,", "Thank you,");
  if (typeof payload.resume?.rawText === "string") {
    for (const rawLine of payload.resume.rawText.split(/\r?\n/u)) {
      const line = rawLine.trim();
      if (isHeading(line)) break;
      if (line) values.push(line);
    }
  }
  values.push("[Your name]");
  return Object.freeze(values);
}

function coverSentencesRequiringEvidence(payload: ApplicationDocumentPayload, text: string) {
  const exempt = new Set(getCoverLetterUncitedLines(payload).map(sentenceKey));
  return text.split(/\r?\n/)
    .flatMap((line) => {
      const trimmed = line.trim();
      if (!trimmed || exempt.has(sentenceKey(trimmed))) return [];
      return [...sentenceSegmenter.segment(trimmed)].map(({ segment }) => segment.trim());
    })
    .filter((sentence) => sentence && !exempt.has(sentenceKey(sentence)));
}

// Live case 2026-11-06: the first cover letter generated live was rejected whole, after the paid
// call, because one sentence had no supporting fact. Owner decision the same day (the rule the
// tailored résumé got): before the unchanged checks run, a sentence that is exactly one source fact
// is bound to that fact, and since 2026-12-16 one that is a whole source sentence to that sentence;
// a claim whose wording fails the truth check is otherwise removed with its sentence;
// any other sentence nothing supports is removed; a claim describing text the letter does not
// contain is dropped; and an owner-attested fact the letter would miss goes back in verbatim at the
// end of the last evidence paragraph. Every removal is reported. Citation defects are not touched:
// the unchanged checks that run next still reject them, and still reject a letter left too thin.
export type CoverLetterRemoval = Readonly<{ text: string; reason: string }>;

const coverLetterRemovalsByOutput = new WeakMap<object, readonly CoverLetterRemoval[]>();

// Sentences removed from this exact output (empty when nothing was removed, including validated-
// cache replays of an already repaired letter).
export function coverLetterRemovals(output: object): readonly CoverLetterRemoval[] {
  return coverLetterRemovalsByOutput.get(output) ?? [];
}

const coverLetterAddedLinesByOutput = new WeakMap<object, ReadonlySet<ApplicationDocumentClaimEvidence>>();

// The saved lines the repair added to this exact output, which Gemini had left out.
export function coverLetterAddedLines(output: object): ReadonlySet<ApplicationDocumentClaimEvidence> {
  return coverLetterAddedLinesByOutput.get(output) ?? new Set();
}

// The output with these removals recorded as its own (when there are any).
export function withCoverLetterRemovals<T extends object>(output: T, removals: readonly CoverLetterRemoval[]): T {
  if (removals.length) coverLetterRemovalsByOutput.set(output, Object.freeze(removals.map((entry) => Object.freeze({ ...entry }))));
  return output;
}

function coverClaimPasses(payload: ApplicationDocumentPayload, entry: ApplicationDocumentClaimEvidence) {
  try {
    validateClaimEvidence(payload, [entry], "claimsUsed", { coverLetterGrammar: true });
    return true;
  } catch {
    return false;
  }
}

// Why a claim's own wording fails the truth check, or null when it passes or fails only for a
// citation defect the unchanged checks must still reject.
function coverClaimWordingFailure(payload: ApplicationDocumentPayload, entry: ApplicationDocumentClaimEvidence) {
  try {
    validateClaimEvidence(payload, [entry], "claimsUsed", { coverLetterGrammar: true });
    return null;
  } catch (error) {
    const details = error instanceof PublicApiError ? error.details : undefined;
    if (!details || !REVERTIBLE_CLAIM_CODES.has(String(details.code))) return null;
    if (details.code === "APPLICATION_DOCUMENT_NEGATION_REVERSAL") return "negation_reversal";
    if (details.relationReason === "tense_or_subject") return "tense_or_subject";
    return String(details.failureClass ?? "unsupported_claim");
  }
}

function asSentence(text: string) {
  return `${text[0]!.toLocaleUpperCase()}${text.slice(1)}${/[.!?]$/u.test(text) ? "" : "."}`;
}

function wordsOf(value: string) {
  return value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function repairCoverLetterEvidence<T extends CoverLetterClaimsOutput>(
  payload: ApplicationDocumentPayload,
  output: T,
  { addSavedLines = true, keepMore = true }: { addSavedLines?: boolean; keepMore?: boolean } = {}
): T {
  const removed: CoverLetterRemoval[] = [];
  // Without keepMore, as before 2026-12-16: no whole sentence is looked for, a cited sentence that
  // fails is removed, and so is an I added before present work ("I configure …").
  const addsPresentI = ({ claim, citations }: ApplicationDocumentClaimEvidence) => !keepMore && firstPersonPlaced(claim, { present: true }) &&
    !firstPersonPlaced(claim) && !citations.some(({ excerpt }) => /\bI\b/u.test(excerpt));
  const passes = (entry: ApplicationDocumentClaimEvidence) => !addsPresentI(entry) && coverClaimPasses(payload, entry);
  // Claims whose wording fails for the fact they cite.
  const failed = new Map<string, CoverLetterRemoval>();

  // As the prompt asks: a sentence for an action fact reads in the first person ("Built a
  // dashboard." -> "I built a dashboard."), when the truth check accepts that wording. Owner's
  // live test 2026-11-06: a fragment behind a framing phrase reads in the first person too
  // ("At <Org>, owned …" -> "At <Org>, I owned …"). Owner decision D033: a passive fact reads with
  // was or were ("Recognized for …" -> "I was recognized for …"; "<Team> playbooks adopted by …" ->
  // "… were adopted by …"). lib/ai/cover-letter-first-person.ts proposes the wording; the truth
  // check decides whether it stands.
  const firstPerson = (entry: ApplicationDocumentClaimEvidence) => {
    const text = entry.claim.trim();
    if (/^i\s+/iu.test(text)) return entry;
    const wordings = [
      firstPersonCoverSentence(text),
      entry.citations.some((citation) => applicationDocumentFactStartsWithAction(citation.excerpt))
        ? `I ${text[0]!.toLocaleLowerCase()}${text.slice(1)}` : null,
      pastPassiveCoverSentence(text)
    ];
    for (const wording of wordings) {
      if (!wording) continue;
      const candidate = { ...entry, claim: wording };
      if (passes(candidate)) return candidate;
    }
    return entry;
  };

  // Owner decision D033: letters that passed before the tense and subject rules may now fail them.
  // Such a claim is rewritten from its own cited fact (in the first person or with was/were when
  // the rules allow, or in the fact's own words when the fact is a whole sentence) instead of
  // being removed; it is removed only when no such wording passes. Pre-beta review, 2026-12-16: a
  // résumé bullet is whole whether or not it ends with a full stop.
  const bullets = new Set((Array.isArray(payload.resume?.workHistory) ? payload.resume.workHistory : []).flatMap((record: { bullets?: unknown } | null) =>
    Array.isArray(record?.bullets) ? record.bullets.map((bullet: unknown) => comparable(normalizeApplicationDocumentSourceLine(String(bullet)))) : []));
  const salvage = (entry: ApplicationDocumentClaimEvidence) => {
    for (const citation of entry.citations.filter((value) => !value.ref.startsWith("job."))) {
      const source = normalizeApplicationDocumentSourceLine(citation.excerpt);
      const wholeSentence = /[.!?]$/u.test(source);
      const own = { claim: asSentence(source), citations: [citation] };
      const reworded = firstPerson(own);
      if (reworded !== own) return reworded;
      // The letter is refused whole for a bullet like "Led by example." without an I
      // (validateCoverLetterWriting), so that one is left out instead.
      if ((wholeSentence || bullets.has(comparable(source))) && !applicationDocumentFactStartsWithAction(source) && passes(own)) return own;
    }
    return null;
  };

  const renamed = new Map<string, string>();
  let claims = output.claimsUsed.flatMap((entry) => {
    const failure = coverClaimWordingFailure(payload, entry) ?? (addsPresentI(entry) ? "tense_or_subject" : null);
    if (!failure) return [entry];
    const rewritten = failure === "tense_or_subject" ? salvage(entry) : null;
    if (rewritten) {
      renamed.set(comparable(entry.claim), rewritten.claim);
      return [rewritten];
    }
    failed.set(comparable(entry.claim), { text: entry.claim.trim(), reason: failure });
    return [];
  });
  const failedSentences = new Set([...failed.keys()].map(sentenceKey));
  claims = claims.map((entry) => {
    const next = firstPerson(entry);
    if (next === entry) return next;
    for (const [from, to] of renamed) if (comparable(to) === comparable(entry.claim)) renamed.set(from, next.claim);
    renamed.set(comparable(entry.claim), next.claim);
    return next;
  });

  const facts = buildApplicationDocumentFactCatalog(payload);
  const supported = new Set(claims.map((entry) => comparable(entry.claim)));
  // Employer lead lines (D033) are kept here; the finalizer moves or removes any out of place.
  const exempt = new Set([...getCoverLetterUncitedLines(payload), ...getCoverLetterLeadLines(payload).map((lead) => lead.line)]
    .map(sentenceKey));
  // A sentence that is exactly one source fact (within the cover-letter claim grammar) is bound to
  // it, and so is one that is a whole source sentence of several facts.
  const companies = (Array.isArray(payload.resume?.workHistory) ? payload.resume.workHistory : []).flatMap((record: { company?: unknown } | null) =>
    typeof record?.company === "string" && record.company.trim().length >= 2 ? [record.company.trim()] : []);
  const sources = [...facts, ...keepMore ? [...new Set(facts.map((fact) => fact.ref))].flatMap((ref) =>
    [...new Set(sourceSentences(resolveReference(payload, ref)))].filter((excerpt) => {
      // Second review: a later part naming an employer ("…; while at Fabrikam, …") stays cut there,
      // or the grouping by employer would put the sentences after it under that employer.
      const parts = applicationDocumentAtomicStrings(excerpt);
      return parts.length > 1 && !parts.slice(1).some((part) => /^[Aa]t\s+\p{Lu}/u.test(part) || companies.some((company) => containsWhole(part, company)));
    }).map((excerpt) => ({ ref, excerpt, whole: true }))) : []];
  const bind = (sentence: string) => {
    const sentenceWords = new Set(wordsOf(sentence));
    for (const fact of sources) {
      const factWords = wordsOf(fact.excerpt);
      if (!factWords.length || !factWords.every((word) => sentenceWords.has(word))) continue;
      const entry = { claim: sentence, citations: [{ ref: fact.ref, excerpt: fact.excerpt }] };
      if (!passes(entry)) continue;
      const bound = firstPerson(entry);
      // A whole sentence stays only with an I: as typed without one it reads as a fragment, and the
      // letter is refused for work said with no I (validateCoverLetterWriting).
      if ("whole" in fact && !/\bI\b/u.test(bound.claim)) continue;
      return bound;
    }
    return null;
  };

  // Live case 2026-11-06: an owner fact written as two clauses ("At A, …; at B, …") is two catalog
  // facts, so one sentence holding both can never cite exactly one fact. Such a sentence becomes
  // one sentence per clause, in the same words (a capital to start, a period to end), each bound
  // to its own fact; null when any clause has no fact of its own.
  // Null too when the last clause reads as one sentence with the next: "…, then at Example Inc." before "I …".
  const splitIntoFacts = (sentence: string, next: string) => {
    const parts = applicationDocumentAtomicStrings(sentence).map((part) => {
      const capitalized = /^\p{Ll}(?!\p{Lu})/u.test(part) ? `${part[0]!.toLocaleUpperCase()}${part.slice(1)}` : part;
      return /[.!?]$/u.test(capitalized) ? capitalized : `${capitalized}.`;
    });
    if (parts.length < 2 || sentenceSegmenter.segment(`${parts.at(-1)} ${next}`)[0]!.segment.trim() !== parts.at(-1)) return null;
    const entries = parts.map(bind);
    return entries.every(Boolean) ? entries as ApplicationDocumentClaimEvidence[] : null;
  };

  const repairSentence = (segment: string, next: string): string[] => {
      const sentence = segment.trim();
      const trailing = segment.slice(segment.trimEnd().length);
      const renamedTo = renamed.get(comparable(sentence));
      if (renamedTo) return [`${renamedTo}${trailing}`];
      if (!sentence || exempt.has(sentenceKey(sentence)) || supported.has(comparable(sentence))) return [segment];
      // Live case 2026-12-16: a claim cites one fact, so a sentence holding two, word for word as the
      // applicant typed it, failed and was removed. It stays when a source has it whole; it is never
      // cut, since half of it can say something else.
      if (!keepMore && failed.has(comparable(sentence))) return [];
      const cited = failedSentences.has(sentenceKey(sentence));
      const bound = bind(sentence);
      if (bound) {
        claims.push(bound);
        supported.add(comparable(bound.claim));
        return [`${bound.claim}${trailing}`];
      }
      const split = cited && keepMore ? null : splitIntoFacts(sentence, next);
      if (split) {
        claims.push(...split);
        split.forEach((entry) => supported.add(comparable(entry.claim)));
        return split.map((entry, index) => `${entry.claim}${index < split.length - 1 ? " " : trailing}`);
      }
      if (!cited) removed.push({ text: sentence, reason: "no_source_cited" });
      return [];
  };
  // The line these sentences make. Two that each have a source can read as one that has none, once what stood
  // between them is gone: "In the U.S." (of "In the U.S. Senate, …") before "I wrote 9 guides." The first only
  // opens a sentence, so it goes, or the letter would say something else, or be refused. A lead line between
  // the two may be moved away later.
  const leadLines = new Set(getCoverLetterLeadLines(payload).map((lead) => sentenceKey(lead.line)));
  const count = (text: string) => sentenceSegmenter.segment(text).length;
  const lineOf = (sentences: readonly string[]) => sentences.reduceRight<string[]>((after, text) => {
    const sentence = text.trim();
    const next = after.find((later) => !leadLines.has(sentenceKey(later)));
    if (!sentence) return after;
    if (!next || count(`${sentence} ${next}`) === count(sentence) + count(next)) return [text, ...after];
    removed.push({ text: sentence, reason: "no_source_cited" });
    return after;
  }, []).join("").replace(/\s{2,}/gu, " ").trim();
  const lines: string[] = [];
  const stayed: string[] = [];
  const dropped = new Set<string>();
  for (const line of output.coverLetter.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || exempt.has(sentenceKey(trimmed))) {
      lines.push(line);
      continue;
    }
    const kept = lineOf([...sentenceSegmenter.segment(trimmed)].flatMap(({ segment }, index, all) => {
      const result = repairSentence(segment, all[index + 1]?.segment ?? "");
      if (segment.trim()) {
        if (result.length) stayed.push(sentenceKey(segment));
        else dropped.add(sentenceKey(segment));
      }
      return result;
    }));
    if (kept) lines.push(kept);
  }
  // A claim that failed is listed once, unless its sentence stayed, as written or with an I, or it
  // is part of one that did.
  removed.unshift(...[...new Map([...failed.values()].map((removal) => [sentenceKey(removal.text), removal]))]
    .flatMap(([key, removal]) => stayed.includes(key) || (!dropped.has(key) && stayed.some((sentence) => containsWhole(sentence, key))) ? [] : [removal]));
  // Live case 2026-11-06 (second attempt): "Do not repeat an applicant fact to fill the letter".
  // Each fact is used once and one job-requirement lead-in at most (the prompt's own limit); a
  // later repeat is removed, whether Gemini wrote it or the binding above produced it. So is part of
  // a sentence the letter has whole.
  const leadIn = /^(?:your posting highlights|the role calls for)\b/iu;
  const factsOf = (entry: ApplicationDocumentClaimEvidence) => entry.citations.flatMap((citation) =>
    applicationDocumentAtomicStrings(citation.excerpt).map((fact) => `${citation.ref}\n${comparable(fact)}`));
  const claimByText = new Map<string, ApplicationDocumentClaimEvidence>();
  for (const entry of claims) if (!claimByText.has(comparable(entry.claim))) claimByText.set(comparable(entry.claim), entry);
  const usedFacts = new Set<string>();
  // A part of a whole sentence, under whichever job: two jobs can list the same words.
  const partOf = (fact: string) => standaloneKey(fact.slice(fact.indexOf("\n") + 1));
  const inWhole = new Set(claims.map(factsOf).filter((own) => own.length > 1).flat().map(partOf));
  let leadIns = 0;
  const once = lines.flatMap((line) => {
    const trimmed = line.trim();
    if (!trimmed || (exempt.has(sentenceKey(trimmed)) && !leadIn.test(trimmed))) return [line];
    const kept = lineOf([...sentenceSegmenter.segment(trimmed)].map(({ segment }) => {
      const sentence = segment.trim();
      if (!sentence) return segment;
      if (leadIn.test(sentence) && exempt.has(sentenceKey(sentence))) {
        leadIns += 1;
        if (leadIns === 1) return segment;
        removed.push({ text: sentence, reason: "repeated_lead_in" });
        return "";
      }
      const entry = claimByText.get(comparable(sentence));
      if (!entry) return segment;
      const own = factsOf(entry);
      if (own.every((fact) => usedFacts.has(fact) || (own.length === 1 && inWhole.has(partOf(fact))))) {
        removed.push({ text: sentence, reason: "repeated_fact" });
        return "";
      }
      own.forEach((fact) => usedFacts.add(fact));
      return segment;
    }));
    return kept ? [kept] : [];
  });
  const paragraphs = once.join("\n").split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);

  // Owner decision 2026-12-12: a saved line the letter leaves out stays out. Until then each one
  // went back in as its own paragraph, and with 13 saved lines the letter read as a list of them.
  // Live case 2026-12-16: nothing then stopped a letter from using none, so a letter with fewer than
  // COVER_LETTER_MUST_HAVE_LINES of the lines that alone show a must-have gets the strongest ones.
  // PR #152 review: only a line of one sentence goes in, as typed when it says I, or with an I in
  // front when it needs nothing else. Splitting one into clauses or putting the I elsewhere changed
  // what it said, and the grouping by employer pulls the sentences of a longer line apart.
  const reviewed = (payload.reviewedEvidence?.facts ?? []) as ReadonlyArray<{ fact?: unknown }>;
  const asTyped = (ref: string) => {
    const typed = reviewed[Number(/\d+/u.exec(ref)?.[0])]?.fact;
    const [sentence, ...others] = typedSentences(typeof typed === "string" ? typed : "");
    if (!sentence || others.length || !showsExperience(sentence)) return [];
    const [excerpt, ...more] = applicationDocumentAtomicStrings(sentence);
    if (!excerpt || more.length) return [];
    const text = asSentence(excerpt);
    const claim = /\bI\b/u.test(text) ? text : needsOnlyAnI(text) ? `I ${/^\p{Lu}{2}/u.test(text) ? text : `${text[0]!.toLocaleLowerCase()}${text.slice(1)}`}` : null;
    const entry = claim === null ? null : { claim, citations: [{ ref, excerpt }] };
    return entry && passes(entry) ? [{ ref, entry }] : [];
  };
  // What the applicant did, with a number or for a named employer, goes before a line that only
  // repeats the ad's own words; then the words it shares with the requirements decide.
  const workHistory: unknown = payload.resume?.workHistory;
  const employers = (Array.isArray(workHistory) ? workHistory : []).flatMap((record: { company?: unknown } | null) =>
    typeof record?.company === "string" && record.company.trim() ? [record.company.trim()] : []);
  // Second review: "I have 3+ years …" and "I work well in …" are not something done.
  const tellsWork = (text: string) =>
    !/^I\s+work\s+(?:well|best|hard)\b/iu.test(text) && isActiveCoverVerb(/^I\s+(?:(?:have|also)\s+)?(\p{L}+)/u.exec(text)?.[1]?.toLocaleLowerCase() ?? "") ? 2
      : /\p{N}/u.test(text.replace(/\p{N}[\p{N}–-]*\+?\s*years?\b/giu, "")) || employers.some((name) => text.includes(name)) ? 1 : 0;
  const strength = applicationDocumentPriorityScorer(payload);
  // A name or other allowed line Gemini listed as a claim is not evidence, so nothing goes after it.
  const shown = claims.filter((entry) => !exempt.has(sentenceKey(entry.claim)) && paragraphs.some((paragraph) => containsWhole(paragraph, entry.claim)));
  const used = new Set(shown.flatMap((entry) => entry.citations.map((citation) => citation.ref)));
  const credited = [...new Set(mustHaveLines(payload).flatMap(({ refs }) => refs))];
  const missing = COVER_LETTER_MUST_HAVE_LINES - credited.filter((ref) => used.has(ref)).length;
  const added: ApplicationDocumentClaimEvidence[] = [];
  if (addSavedLines && shown.length && missing > 0) {
    const lines = credited.filter((ref) => !used.has(ref)).flatMap(asTyped).sort((left, right) =>
      tellsWork(right.entry.claim) - tellsWork(left.entry.claim) || strength(right.entry.claim) - strength(left.entry.claim));
    for (const { ref, entry } of lines) {
      const requirement = mustHaveLines(payload).flatMap(({ refs, requirement: value }) => refs.includes(ref) ? [value] : []).join(" ");
      const said = [...shown, ...added].map(({ claim }) => claim);
      if (added.length < missing && !saysNothingNew(entry.claim, said, { requirement, names: employers.filter((name) => entry.claim.includes(name)) })) added.push(entry);
    }
  }
  if (added.length) {
    // Each line is its own paragraph after the evidence, before any closing sentences it ends with.
    const last = paragraphs.reduce((found, paragraph, at) => shown.some((entry) => containsWhole(paragraph, entry.claim)) ? at : found, 0);
    const sentences = [...sentenceSegmenter.segment(paragraphs[last]!)].map(({ segment }) => segment);
    let end = sentences.length;
    while (end > 1 && exempt.has(sentenceKey(sentences[end - 1]!.trim())) && !leadIn.test(sentences[end - 1]!.trim())) end -= 1;
    paragraphs.splice(last, 1, ...[sentences.slice(0, end).join(""), ...added.map(({ claim }) => claim), sentences.slice(end).join("")]
      .map((paragraph) => paragraph.trim()).filter(Boolean));
    claims.push(...added);
  }

  // Live case 2026-11-15: a letter whose evidence all came from the owner's saved lines was refused
  // three times as "not varied", because it cited no résumé fact. When the letter's evidence cites
  // a single kind of source other than work history, the work record whose two best facts share
  // the most words with the role's requirements (résumé order breaks ties) adds those two facts,
  // each a first-person sentence the truth check accepts, as their own paragraph after the
  // introduction. The finalizer then opens that paragraph with the record's lead line (D033).
  const evidence = claims.filter((entry) => !exempt.has(sentenceKey(entry.claim)) &&
    paragraphs.some((paragraph) => containsWhole(paragraph, entry.claim)));
  const families = new Set(evidence.flatMap((entry) => entry.citations
    .filter((citation) => !citation.ref.startsWith("job.")).map((citation) => applicationDocumentReferenceFamily(citation.ref))));
  if (families.size === 1 && !families.has("resume.workHistory")) {
    const records = (Array.isArray(workHistory) ? workHistory : []).map((record, index) => {
      const ref = `resume.workHistory[${index}]`;
      const bullets: unknown = record && typeof record === "object" ? (record as { bullets?: unknown }).bullets : null;
      const entries = (Array.isArray(bullets) ? bullets : []).flatMap((bullet) => {
        const excerpt = typeof bullet === "string" ? normalizeApplicationDocumentSourceLine(bullet) : "";
        if (!excerpt || !facts.some((fact) => fact.ref === ref && fact.excerpt === excerpt)) return [];
        // Only a fact the first-person rules can reword: a bare fragment never goes in.
        const own = { claim: asSentence(excerpt), citations: [{ ref, excerpt }] };
        const entry = firstPerson(own);
        return entry === own ? [] : [{ entry, score: strength(excerpt) }];
      }).sort((left, right) => right.score - left.score).slice(0, 2);
      return { entries, score: entries.reduce((sum, value) => sum + value.score, 0) };
    });
    const best = records.filter((record) => record.entries.length)
      .reduce<(typeof records)[number] | null>((top, record) => !top || record.score > top.score ? record : top, null);
    if (best) {
      const first = paragraphs.findIndex((paragraph) => evidence.some((entry) => containsWhole(paragraph, entry.claim)));
      const salutation = paragraphs.findIndex((paragraph) => /^dear\b/imu.test(paragraph));
      // Before the first evidence paragraph when an introduction of its own comes before it; when
      // the introduction itself holds evidence, after it.
      paragraphs.splice(salutation >= 0 && salutation < first - 1 ? first : first + 1, 0,
        best.entries.map(({ entry }) => entry.claim).join(" "));
      claims.push(...best.entries.map(({ entry }) => entry));
    }
  }

  const coverLetter = paragraphs.join("\n\n");
  // Live case 2026-11-15: one claim per fact, and a claim that is a whole sentence of the letter
  // wins over one that only appears inside a sentence (Gemini's near copy, such as the sentence
  // without its final period), which covers no sentence.
  const sentences = new Set(coverLetter.split(/\r?\n/u)
    .flatMap((line) => [...sentenceSegmenter.segment(line.trim())].map(({ segment }) => comparable(segment))));
  const sentenceFacts = new Set(claims.filter((entry) => sentences.has(comparable(entry.claim))).flatMap(factsOf));
  const listedFacts = new Set<string>();
  claims = claims.filter((entry) => {
    const own = factsOf(entry);
    if (!containsWhole(coverLetter, entry.claim) || own.every((fact) => listedFacts.has(fact))) return false;
    if (own.every((fact) => sentenceFacts.has(fact)) && !sentences.has(comparable(entry.claim))) return false;
    own.forEach((fact) => listedFacts.add(fact));
    return true;
  });
  if (coverLetter === output.coverLetter && claims.length === output.claimsUsed.length &&
    claims.every((entry, index) => entry === output.claimsUsed[index]) && !removed.length) return output;
  const repaired = { ...output, coverLetter, claimsUsed: claims };
  coverLetterAddedLinesByOutput.set(repaired, new Set(added));
  coverLetterRemovalsByOutput.set(repaired, Object.freeze(removed.map((entry) => Object.freeze(entry))));
  return repaired;
}

export function validateCoverLetterClaims<T extends CoverLetterClaimsOutput>(
  payload: ApplicationDocumentPayload,
  output: T
) {
  const supportedClaims = validateClaimEvidence(payload, output.claimsUsed, "claimsUsed", { coverLetterGrammar: true });
  for (const [claimIndex, entry] of output.claimsUsed.entries()) {
    if (!comparable(output.coverLetter).includes(comparable(entry.claim))) {
      throw new PublicApiError("Cover-letter evidence describes text absent from the generated letter.", 422, {
        code: "APPLICATION_DOCUMENT_CLAIM_NOT_IN_OUTPUT",
        fieldPath: `claimsUsed[${claimIndex}].claim`,
        retryable: false
      });
    }
  }
  // An employer lead line (D033) needs no citation only at the start of its own record's paragraph.
  const letter = withoutPlacedLeadLines(payload, output.coverLetter, output.claimsUsed);
  requireClaims(supportedClaims, coverSentencesRequiringEvidence(payload, letter).map((value) => ({
    value,
    fieldPath: "coverLetter"
  })));
  return output;
}
