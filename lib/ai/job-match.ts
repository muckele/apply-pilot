import { z } from "zod";

import { jobMatchPrompt } from "@/prompts/jobMatchPrompt";
import {
  type AiInvocationOptions,
  LocalAiUnavailableError
} from "@/lib/ai/client";
import {
  findCachedAiResponse,
  hashAiInput,
  reconcileAiReservation,
  reserveAiBudget
} from "@/lib/ai/application-plan-budget";
import { getAiFinancialPolicy, getAiRuntimeMode } from "@/lib/ai/config";
import {
  callGeminiJsonProvider,
  type GeminiBillingDisposition,
  GeminiProviderError,
  type GeminiUsage
} from "@/lib/ai/gemini";
import { assertAiInputWithinLimits } from "@/lib/ai/policy";
import { estimateAiCostMicros, getModelPricing } from "@/lib/ai/pricing";
import { hasEvidenceNegationCue } from "@/lib/evidence-negation";
import { findTenureGaps, type JobMatchTenureFinding } from "@/lib/ai/job-match-tenure";
import {
  JOB_MATCH_MODEL,
  JOB_MATCH_PROMPT_VERSION,
  JOB_MATCH_PROVIDER,
  JOB_MATCH_THINKING_LEVEL
} from "@/lib/ai/job-match-version";
import { PublicApiError } from "@/lib/api-errors";
import { logger } from "@/lib/monitoring/logger";
import type { JobMatchReviewedEvidence } from "@/lib/jobs/evidence-snapshot-contracts";
import { ownerFactSaysLacking } from "@/lib/jobs/owner-fact-cleanup";

// Result contract remains v3; prompt/cache revision 3.4 adds durable reviewed
// evidence while retaining evidence-scoped gaps and illustrative-example guards.
// Years-of-experience gaps are computed locally during normalization (see
// job-match-tenure.ts) from the same submitted input, so the prompt, response
// schema, cache key and cached raw output are unchanged.
export {
  JOB_MATCH_MODEL,
  JOB_MATCH_PROMPT_VERSION,
  JOB_MATCH_PROVIDER,
  JOB_MATCH_THINKING_LEVEL
} from "@/lib/ai/job-match-version";
import { comparableEvidenceText } from "@/lib/ai/evidence-text";

export type JobMatchEvidenceCitation = {
  ref: string;
  excerpt: string;
  provenance?: "SUBMITTED_RESUME" | "OWNER_ATTESTED";
};

export type JobMatchModelFactualMatch = {
  applicantEvidence: JobMatchEvidenceCitation[];
  jobEvidence: JobMatchEvidenceCitation[];
  supportedKeywords: string[];
};

export type JobMatchFactualMatch = JobMatchModelFactualMatch & {
  claim: string;
};

export type JobMatchRequirementGap = {
  requirement: string;
  jobRequirement: JobMatchEvidenceCitation;
  missingKeywords: string[];
};

export type JobMatchModelOutput = {
  contractVersion: "3";
  overallFitScore: number;
  resumeKeywordScore: number;
  skillsMatchScore: number;
  experienceMatchScore: number;
  careerGoalScore: number;
  locationWorkStyleScore: number;
  compensationScore: number | null;
  confidenceScore: number;
  confidenceBasis: string;
  factualMatches: JobMatchModelFactualMatch[];
  requirementGaps: JobMatchRequirementGap[];
  advice: {
    keywordsToEmphasize: string[];
    resumeAngle: string;
    coverLetterAngle: string;
  };
  recommendation: "apply now" | "consider" | "skip";
};

export type CompensationAssessmentReason =
  | "assessed"
  | "model_did_not_assess"
  | "missing_applicant_salary_target"
  | "missing_job_salary"
  | "missing_both";

export type { JobMatchTenureFinding } from "@/lib/ai/job-match-tenure";

export type JobMatchNormalizedRequirementGap = JobMatchRequirementGap & {
  tenure?: JobMatchTenureFinding;
};

export type JobMatchOutput = Omit<JobMatchModelOutput, "factualMatches" | "requirementGaps"> & {
  factualMatches: JobMatchFactualMatch[];
  requirementGaps: JobMatchNormalizedRequirementGap[];
  compensationAssessment: {
    score: number | null;
    reason: CompensationAssessmentReason;
  };
  confidenceAssessment: {
    score: number;
    label: "Uncalibrated model self-assessment";
    basis: string;
  };
  whyGoodMatch: string[];
  concerns: string[];
  missingKeywords: string[];
  supportedKeywords: string[];
  keywordsToEmphasize: string[];
  suggestedResumeAngle: string;
  suggestedCoverLetterAngle: string;
};

export type MatchInput = {
  evidenceSnapshotGeneration?: number;
  job: {
    title: string;
    company: string;
    location?: string | null;
    remoteStatus?: string | null;
    salaryMin?: number | null;
    salaryMax?: number | null;
    description: string;
    requirements?: string[];
    preferredQualifications?: string[];
    detectedTechStack?: string[];
  };
  resume?: {
    summary?: string | null;
    rawText?: string | null;
    skills?: string[];
    achievements?: string[];
    workHistory?: unknown;
    projects?: unknown;
    education?: unknown;
    certifications?: unknown;
  } | null;
  profile?: {
    careerGoals?: string | null;
    preferredRoles?: string[];
    preferredLocations?: string[];
    remotePreference?: string;
    salaryTargetMin?: number | null;
    salaryTargetMax?: number | null;
    skillsToEmphasize?: string[];
    skillsNotToExaggerate?: string[];
  } | null;
  reviewedEvidence?: JobMatchReviewedEvidence | null;
};

export type JobMatchSemanticValidationCode =
  | "FREE_TEXT_CLAIM"
  | "EMPTY_SUPPORTED_KEYWORDS"
  | "UNKNOWN_APPLICANT_REF"
  | "UNKNOWN_JOB_REF"
  | "UNSUPPORTED_APPLICANT_EXCERPT"
  | "UNSUPPORTED_JOB_EXCERPT"
  | "REVIEWED_EVIDENCE_EXCERPT_NOT_FULL"
  | "APPLICANT_EVIDENCE_NEGATION_REVERSAL"
  | "UNSUPPORTED_MATCHED_KEYWORD"
  | "GAP_REFERENCE_NOT_STRUCTURED"
  | "GAP_REQUIREMENT_NOT_FULL"
  | "GAP_REQUIREMENT_NOT_EXACT"
  | "GAP_KEYWORD_NOT_IN_REQUIREMENT"
  | "GAP_KEYWORD_PRESENT_IN_APPLICANT_EVIDENCE"
  | "GAP_KEYWORD_ILLUSTRATIVE_ONLY";

export class JobMatchOutputValidationError extends Error {
  readonly validationStage: "schema" | "semantic";
  readonly validationCode: JobMatchSemanticValidationCode | null;
  readonly fieldPath: string | null;

  constructor(
    validationStage: "schema" | "semantic",
    fieldPath: string | null,
    message?: string,
    validationCode: JobMatchSemanticValidationCode | null = null
  ) {
    super(message ?? "JOB_MATCH output failed " + validationStage + " validation.");
    this.name = "JobMatchOutputValidationError";
    this.validationStage = validationStage;
    this.validationCode = validationCode;
    this.fieldPath = fieldPath;
  }
}

class JobMatchSemanticValidationError extends Error {
  readonly validationCode: JobMatchSemanticValidationCode;
  readonly fieldPath: string;

  constructor(validationCode: JobMatchSemanticValidationCode, fieldPath: string, message: string) {
    super(message);
    this.name = "JobMatchSemanticValidationError";
    this.validationCode = validationCode;
    this.fieldPath = fieldPath;
  }
}

function semanticFailure(
  validationCode: JobMatchSemanticValidationCode,
  fieldPath: string,
  message: string
): never {
  throw new JobMatchSemanticValidationError(validationCode, fieldPath, message);
}

const scoreSchema = z.number().min(0).max(100).transform((value) => Math.round(value));
const recommendationSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.toLowerCase() : value),
  z.enum(["apply now", "consider", "skip"])
);
const citationSchema = z.object({
  ref: z.string().min(1),
  excerpt: z.string().min(1)
}).strict();

export const jobMatchModelOutputSchema: z.ZodType<JobMatchModelOutput, z.ZodTypeDef, unknown> = z.object({
  contractVersion: z.literal("3"),
  overallFitScore: scoreSchema,
  resumeKeywordScore: scoreSchema,
  skillsMatchScore: scoreSchema,
  experienceMatchScore: scoreSchema,
  careerGoalScore: scoreSchema,
  locationWorkStyleScore: scoreSchema,
  compensationScore: z.union([scoreSchema, z.null()]),
  confidenceScore: scoreSchema,
  confidenceBasis: z.string().min(1),
  factualMatches: z.array(z.object({
    applicantEvidence: z.array(citationSchema).min(1),
    jobEvidence: z.array(citationSchema).min(1),
    supportedKeywords: z.array(z.string().min(1)).min(1)
  }).strict()),
  requirementGaps: z.array(z.object({
    requirement: z.string().min(1),
    jobRequirement: citationSchema,
    missingKeywords: z.array(z.string().min(1)).min(1)
  }).strict()),
  advice: z.object({
    keywordsToEmphasize: z.array(z.string().min(1)),
    resumeAngle: z.string().min(1),
    coverLetterAngle: z.string().min(1)
  }).strict(),
  recommendation: recommendationSchema
}).strict();

const jsonScore = { type: "number", minimum: 0, maximum: 100 } as const;
const jsonString = { type: "string" } as const;

function referenceValueIsPresent(value: unknown) {
  if (typeof value === "string") return value.trim().length > 0;
  return value !== null && value !== undefined;
}

function exactReferences(entries: Array<[string, unknown]>) {
  return entries.filter(([, value]) => referenceValueIsPresent(value)).map(([ref]) => ref);
}

function indexedReferences(prefix: string, values: unknown) {
  return Array.isArray(values)
    ? values.flatMap((value, index) => referenceValueIsPresent(value) ? [`${prefix}[${index}]`] : [])
    : [];
}

export function getJobMatchEvidenceReferences(input: MatchInput) {
  const workHistoryReferences = indexedReferences("resume.workHistory", input.resume?.workHistory);
  const applicant = [
    ...exactReferences([
      ["resume.summary", input.resume?.summary],
      ["resume.rawText", input.resume?.rawText]
    ]),
    ...indexedReferences("resume.skills", input.resume?.skills),
    ...indexedReferences("resume.achievements", input.resume?.achievements),
    ...workHistoryReferences,
    ...indexedReferences("resume.projects", input.resume?.projects),
    ...indexedReferences("resume.education", input.resume?.education),
    ...indexedReferences("resume.certifications", input.resume?.certifications),
    ...indexedReferences("reviewedEvidence.facts", input.reviewedEvidence?.facts)
  ];
  const preference = [
    ...exactReferences([["profile.careerGoals", input.profile?.careerGoals]]),
    ...indexedReferences("profile.preferredRoles", input.profile?.preferredRoles),
    ...indexedReferences("profile.preferredLocations", input.profile?.preferredLocations),
    ...exactReferences([
      ["profile.remotePreference", input.profile?.remotePreference],
      ["profile.salaryTargetMin", input.profile?.salaryTargetMin],
      ["profile.salaryTargetMax", input.profile?.salaryTargetMax]
    ]),
    ...indexedReferences("profile.skillsToEmphasize", input.profile?.skillsToEmphasize)
  ];
  const job = [
    ...exactReferences([
      ["job.title", input.job.title],
      ["job.company", input.job.company],
      ["job.location", input.job.location],
      ["job.remoteStatus", input.job.remoteStatus],
      ["job.salaryMin", input.job.salaryMin],
      ["job.salaryMax", input.job.salaryMax],
      ["job.description", input.job.description]
    ]),
    ...indexedReferences("job.requirements", input.job.requirements),
    ...indexedReferences("job.preferredQualifications", input.job.preferredQualifications),
    ...indexedReferences("job.detectedTechStack", input.job.detectedTechStack)
  ];
  const gap = [
    ...indexedReferences("job.requirements", input.job.requirements),
    ...indexedReferences("job.preferredQualifications", input.job.preferredQualifications)
  ];
  return { applicant, preference, job, gap };
}

function jsonCitation(refs: string[], emptySentinel: string) {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      ref: { type: "string", enum: refs.length ? refs : [emptySentinel] },
      excerpt: jsonString
    },
    required: ["ref", "excerpt"]
  };
}

// Kept explicit so the exact provider request is reviewable and does not rely on
// a provider-specific Zod converter at runtime. Reference enums are derived from
// the submitted input; local semantic validation remains authoritative.
export function buildJobMatchResponseJsonSchema(input: MatchInput) {
  const refs = getJobMatchEvidenceReferences(input);
  const applicantCitation = jsonCitation(refs.applicant, "__NO_SUBMITTED_APPLICANT_REFERENCE__");
  const jobCitation = jsonCitation(refs.job, "__NO_SUBMITTED_JOB_REFERENCE__");
  const gapCitation = jsonCitation(refs.gap, "__NO_SUBMITTED_GAP_REFERENCE__");
  const factualMatches: Record<string, unknown> = {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        applicantEvidence: { type: "array", minItems: 1, items: applicantCitation },
        jobEvidence: { type: "array", minItems: 1, items: jobCitation },
        supportedKeywords: { type: "array", minItems: 1, items: jsonString }
      },
      required: ["applicantEvidence", "jobEvidence", "supportedKeywords"]
    }
  };
  if (!refs.applicant.length || !refs.job.length) factualMatches.maxItems = 0;
  const requirementGaps: Record<string, unknown> = {
    type: "array",
    items: {
      type: "object",
      additionalProperties: false,
      properties: {
        requirement: jsonString,
        jobRequirement: gapCitation,
        missingKeywords: { type: "array", minItems: 1, items: jsonString }
      },
      required: ["requirement", "jobRequirement", "missingKeywords"]
    }
  };
  if (!refs.gap.length) requirementGaps.maxItems = 0;

  return {
    type: "object",
    additionalProperties: false,
    properties: {
      contractVersion: { type: "string", enum: ["3"] },
      overallFitScore: jsonScore,
      resumeKeywordScore: jsonScore,
      skillsMatchScore: jsonScore,
      experienceMatchScore: jsonScore,
      careerGoalScore: jsonScore,
      locationWorkStyleScore: jsonScore,
      compensationScore: { type: ["number", "null"], minimum: 0, maximum: 100 },
      confidenceScore: jsonScore,
      confidenceBasis: jsonString,
      factualMatches,
      requirementGaps,
      advice: {
        type: "object",
        additionalProperties: false,
        properties: {
          keywordsToEmphasize: { type: "array", items: jsonString },
          resumeAngle: jsonString,
          coverLetterAngle: jsonString
        },
        required: ["keywordsToEmphasize", "resumeAngle", "coverLetterAngle"]
      },
      recommendation: { type: "string", enum: ["apply now", "consider", "skip"] }
    },
    required: [
      "contractVersion", "overallFitScore", "resumeKeywordScore", "skillsMatchScore",
      "experienceMatchScore", "careerGoalScore", "locationWorkStyleScore",
      "compensationScore", "confidenceScore", "confidenceBasis", "factualMatches",
      "requirementGaps", "advice", "recommendation"
    ]
  };
}

export function buildJobMatchSystemPrompt(input: MatchInput) {
  const refs = getJobMatchEvidenceReferences(input);
  return `${jobMatchPrompt.trim()}\n\n` +
    `Allowed applicant evidence references (exact strings only): ${JSON.stringify(refs.applicant)}\n` +
    `Allowed job evidence references (exact strings only): ${JSON.stringify(refs.job)}\n` +
    `Allowed requirement-gap references (exact strings only): ${JSON.stringify(refs.gap)}\n` +
    "Never append child paths to any listed reference. If an allowlist is empty, return no item that requires it.";
}

type ResolvedEvidence = { found: true; value: unknown } | { found: false };

function indexedValue(ref: string, prefix: string, values: unknown[] | undefined): ResolvedEvidence {
  const match = ref.match(new RegExp(`^${prefix.replace(".", "\\.")}\\[(\\d+)\\]$`));
  if (!match || !values) return { found: false };
  const index = Number(match[1]);
  if (!Number.isSafeInteger(index) || index < 0 || index >= values.length) return { found: false };
  const value = values[index];
  return referenceValueIsPresent(value) ? { found: true, value } : { found: false };
}

function exactValue(ref: string, values: Record<string, unknown>): ResolvedEvidence {
  return Object.prototype.hasOwnProperty.call(values, ref) && referenceValueIsPresent(values[ref])
    ? { found: true, value: values[ref] }
    : { found: false };
}

function resolveApplicantEvidence(input: MatchInput, ref: string): ResolvedEvidence {
  const exact = exactValue(ref, {
    "resume.summary": input.resume?.summary,
    "resume.rawText": input.resume?.rawText
  });
  if (exact.found) return exact;

  const indexed = [
    indexedValue(ref, "resume.skills", input.resume?.skills),
    indexedValue(ref, "resume.achievements", input.resume?.achievements),
    indexedValue(
      ref,
      "resume.workHistory",
      Array.isArray(input.resume?.workHistory) ? input.resume.workHistory : undefined
    ),
    indexedValue(ref, "resume.projects", Array.isArray(input.resume?.projects) ? input.resume.projects : undefined),
    indexedValue(ref, "resume.education", Array.isArray(input.resume?.education) ? input.resume.education : undefined),
    indexedValue(
      ref,
      "resume.certifications",
      Array.isArray(input.resume?.certifications) ? input.resume.certifications : undefined
    )
  ].find((candidate) => candidate.found);
  if (indexed) return indexed;
  const reviewed = indexedValue(
    ref,
    "reviewedEvidence.facts",
    input.reviewedEvidence?.facts ? [...input.reviewedEvidence.facts] : undefined
  );
  if (!reviewed.found || !isReviewedEvidenceFact(reviewed.value)) return { found: false };
  return { found: true, value: reviewed.value.fact };
}

function isReviewedEvidenceFact(value: unknown): value is JobMatchReviewedEvidence["facts"][number] {
  return typeof value === "object" && value !== null && typeof Reflect.get(value, "fact") === "string";
}

function applicantEvidenceProvenance(input: MatchInput, ref: string) {
  const resolved = indexedValue(
    ref,
    "reviewedEvidence.facts",
    input.reviewedEvidence?.facts ? [...input.reviewedEvidence.facts] : undefined
  );
  return resolved.found && isReviewedEvidenceFact(resolved.value)
    ? resolved.value.provenance
    : "SUBMITTED_RESUME" as const;
}

function resolveJobEvidence(input: MatchInput, ref: string): ResolvedEvidence {
  const exact = exactValue(ref, {
    "job.title": input.job.title,
    "job.company": input.job.company,
    "job.location": input.job.location,
    "job.remoteStatus": input.job.remoteStatus,
    "job.salaryMin": input.job.salaryMin,
    "job.salaryMax": input.job.salaryMax,
    "job.description": input.job.description
  });
  if (exact.found) return exact;

  const indexed = [
    indexedValue(ref, "job.requirements", input.job.requirements),
    indexedValue(ref, "job.preferredQualifications", input.job.preferredQualifications),
    indexedValue(ref, "job.detectedTechStack", input.job.detectedTechStack)
  ].find((candidate) => candidate.found);
  return indexed ?? { found: false };
}

function evidenceText(value: unknown) {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

const sourceContentKeys = ["text", "value", "content", "excerpt", "sourceText"] as const;
const sourceMetadataKeys = new Set([
  "$schema", "schema", "start", "end", "localstart", "localend",
  "startindex", "endindex", "startoffset", "endoffset"
]);

function sourceKey(value: string) {
  return value.toLocaleLowerCase().replace(/[^a-z$]/g, "");
}

function stripLocalSourceEnvelope(value: string) {
  const match = value.match(
    /^\s*(?:(?:<<<|\[\[|---)\s*)?LOCAL[\s_-]+START(?:\s*(?:>>>|\]\]|---))?\s*([\s\S]*?)\s*(?:(?:<<<|\[\[|---)\s*)?LOCAL[\s_-]+END(?:\s*(?:>>>|\]\]|---))?\s*$/iu
  );
  return match?.[1]?.trim() || value.trim();
}

function readableSourceLeaves(value: unknown, depth = 0): string[] {
  if (depth > 5 || value === null || value === undefined) return [];
  if (typeof value === "number" || typeof value === "boolean") return [String(value)];
  if (typeof value === "string") {
    const text = stripLocalSourceEnvelope(value);
    if (!text) return [];
    if (text.startsWith("{") || text.startsWith("[") || text.startsWith('"')) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed !== text) {
          const parsedLeaves = readableSourceLeaves(parsed, depth + 1);
          if (parsedLeaves.length) return parsedLeaves;
        }
      } catch {
        // This is ordinary source text, not a complete JSON envelope.
      }
    }
    return [text];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => readableSourceLeaves(entry, depth + 1));
  }
  if (typeof value !== "object") return [];

  const record = value as Record<string, unknown>;
  for (const key of sourceContentKeys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const preferred = readableSourceLeaves(record[key], depth + 1);
    if (preferred.length) return preferred;
  }

  return Object.entries(record).flatMap(([key, entry]) => {
    const normalizedKey = sourceKey(key);
    if (sourceMetadataKeys.has(normalizedKey)) return [];
    return readableSourceLeaves(entry, depth + 1);
  });
}

function readableEvidenceExcerpt(value: unknown) {
  const leaves = uniqueStrings(readableSourceLeaves(value));
  return leaves.join(" · ");
}

export function jobMatchSourceDisplayText(value: unknown) {
  return readableEvidenceExcerpt(value);
}

function hasSourceMetadataSyntax(value: string) {
  return /["'](?:\$?schema|local|local[_-]?(?:start|end)|(?:start|end)(?:index|offset)?)["']\s*:/iu.test(value)
    || /["'](?:text|value|content|excerpt|sourceText)["']\s*:/iu.test(value)
    || /LOCAL[\s_-]+(?:START|END)/iu.test(value);
}

function citationForDisplay(
  citation: JobMatchEvidenceCitation,
  resolver: (ref: string) => ResolvedEvidence
): JobMatchEvidenceCitation {
  const excerpt = jobMatchSourceDisplayText(citation.excerpt);
  if (excerpt && !hasSourceMetadataSyntax(excerpt)) return { ...citation, excerpt };
  const resolved = resolver(citation.ref);
  const fallback = resolved.found ? jobMatchSourceDisplayText(resolved.value) : "";
  if (fallback && !hasSourceMetadataSyntax(fallback)) return { ...citation, excerpt: fallback };
  return excerpt ? { ...citation, excerpt } : citation;
}

function comparable(value: string) {
  return comparableEvidenceText(value);
}

const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });
const contrastClauseBoundary = /\b(?:but|however|although|though|yet)\b/giu;

function semanticEvidenceClauses(value: unknown) {
  return readableEvidenceExcerpt(value).split(/(?:\r?\n){2,}/gu)
    .map((paragraph) => paragraph.replace(/\r?\n/gu, " "))
    .flatMap((paragraph) => [...sentenceSegmenter.segment(paragraph)].map(({ segment }) => segment))
    .flatMap((segment) => segment.split(contrastClauseBoundary))
    .map((clause) => clause.trim())
    .filter(Boolean);
}

function positiveCitationReversesNegation(
  value: unknown,
  citation: JobMatchEvidenceCitation,
  supportedKeywords: string[]
) {
  const excerpt = comparable(citation.excerpt);
  return supportedKeywords.some((keyword) => {
    if (!containsWholeKeyword(citation.excerpt, keyword)) return false;
    // A quote inside one clause is read in that clause. A quote that covers whole clauses (such as
    // a full reviewed fact of several sentences) is read in every clause it covers.
    const matchingClauses = semanticEvidenceClauses(value).filter((clause) => {
      const text = comparable(clause);
      return (text.includes(excerpt) || excerpt.includes(text)) && containsWholeKeyword(clause, keyword);
    });
    return matchingClauses.length > 0 && matchingClauses.every((clause) =>
      hasEvidenceNegationCue(comparable(clause)));
  });
}

// A record's JSON form escapes line breaks ("\\n"), so also match against its plain
// text: a quote may span lines of a record's sourceText as the model saw them.
function excerptFound(resolved: ResolvedEvidence, excerpt: string) {
  if (!resolved.found) return false;
  const needle = comparable(excerpt);
  if (!needle) return false;
  return [evidenceText(resolved.value), ...readableSourceLeaves(resolved.value)]
    .map(comparable)
    .some((haystack) => haystack.includes(needle));
}

// The model sometimes miscounts a list position: it quotes "Salesforce" (resume.skills[35])
// but cites resume.skills[34]. When the quote is not in the cited item but is in another
// item of the same list, cite that item (the nearest one if several). The quote must
// still be verbatim source text, so only the position is corrected.
function repairCitationPosition<T extends { ref: string; excerpt: string }>(
  citation: T,
  refs: string[],
  resolve: (ref: string) => ResolvedEvidence
): T {
  const position = citation.ref.match(/^(.+)\[(\d+)\]$/);
  const cited = resolve(citation.ref);
  // A position that does not exist is not a miscount; leave it to fail validation.
  if (!position || !cited.found || excerptFound(cited, citation.excerpt)) return citation;
  const [, list, citedIndex] = position;
  const indexOf = (ref: string) => Number(ref.slice(list!.length + 1, -1));
  const candidates = refs
    .filter((ref) => ref.startsWith(`${list}[`) && /^\[\d+\]$/.test(ref.slice(list!.length)))
    .filter((ref) => excerptFound(resolve(ref), citation.excerpt))
    .sort((a, b) => Math.abs(indexOf(a) - Number(citedIndex)) - Math.abs(indexOf(b) - Number(citedIndex)));
  return candidates[0] ? { ...citation, ref: candidates[0] } : citation;
}

function repairCitationPositions(input: MatchInput, output: JobMatchModelOutput): JobMatchModelOutput {
  const refs = getJobMatchEvidenceReferences(input);
  const applicant = (ref: string) => resolveApplicantEvidence(input, ref);
  const job = (ref: string) => resolveJobEvidence(input, ref);
  return {
    ...output,
    factualMatches: output.factualMatches.map((match) => ({
      ...match,
      applicantEvidence: match.applicantEvidence.map((citation) => repairCitationPosition(citation, refs.applicant, applicant)),
      jobEvidence: match.jobEvidence.map((citation) => repairCitationPosition(citation, refs.job, job))
    })),
    requirementGaps: output.requirementGaps.map((gap) => ({
      ...gap,
      jobRequirement: repairCitationPosition(gap.jobRequirement, refs.gap, job)
    }))
  };
}

// A reviewed fact is owner-reviewed and its ref names it exactly, so a quote that is a genuine part
// of the cited fact stands for the whole fact. Production case 2026-11-10: Gemini quoted part of a
// long owner line, the whole-fact check refused the output, and the re-score had already been
// charged. Such a quote becomes the full fact here. A quote that is not in the fact is left as it
// is and fails validation. Every later check (keywords, negation) reads the full fact.
function completeReviewedFactCitations(input: MatchInput, output: JobMatchModelOutput): JobMatchModelOutput {
  return {
    ...output,
    factualMatches: output.factualMatches.map((match) => ({
      ...match,
      applicantEvidence: match.applicantEvidence.map((citation) => {
        if (!citation.ref.startsWith("reviewedEvidence.facts[")) return citation;
        const resolved = resolveApplicantEvidence(input, citation.ref);
        if (!resolved.found || !excerptFound(resolved, citation.excerpt)) return citation;
        return { ...citation, excerpt: evidenceText(resolved.value) };
      })
    }))
  };
}

function validateCitation(
  citation: JobMatchEvidenceCitation,
  resolver: (ref: string) => ResolvedEvidence,
  source: "applicant" | "job",
  fieldPath: string
) {
  const resolved = resolver(citation.ref);
  if (!resolved.found) {
    semanticFailure(
      source === "applicant" ? "UNKNOWN_APPLICANT_REF" : "UNKNOWN_JOB_REF",
      `${fieldPath}.ref`,
      `JOB_MATCH returned an unknown ${source} evidence reference.`
    );
  }

  if (!excerptFound(resolved, citation.excerpt)) {
    semanticFailure(
      source === "applicant" ? "UNSUPPORTED_APPLICANT_EXCERPT" : "UNSUPPORTED_JOB_EXCERPT",
      `${fieldPath}.excerpt`,
      `JOB_MATCH returned an unsupported ${source} evidence excerpt.`
    );
  }
}

function uniqueStrings(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function includesKeyword(citations: JobMatchEvidenceCitation[], keyword: string) {
  return citations.some((citation) => containsWholeKeyword(citation.excerpt, keyword));
}

function applicantEvidenceText(input: MatchInput) {
  const values = [
    input.resume?.summary,
    input.resume?.rawText,
    input.resume?.workHistory,
    input.resume?.projects,
    input.resume?.education,
    input.resume?.certifications,
    ...(input.resume?.skills ?? []),
    ...(input.resume?.achievements ?? []),
    ...(input.reviewedEvidence?.facts.map((fact) => fact.fact) ?? [])
  ].filter((value) => value !== null && value !== undefined);
  return comparable(values.map(evidenceText).join("\n"));
}

function containsWholeKeyword(text: string, keyword: string) {
  const normalizedText = comparable(text);
  const escaped = comparable(keyword).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(normalizedText);
}

function wholeKeywordOffsets(text: string, keyword: string) {
  const normalizedText = comparable(text);
  const escaped = comparable(keyword).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return [];
  const pattern = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{N}])`, "gu");
  const offsets: number[] = [];
  for (const match of normalizedText.matchAll(pattern)) {
    offsets.push((match.index ?? 0) + match[1].length);
  }
  return offsets;
}

function illustrativeSpans(requirement: string) {
  const normalized = comparable(requirement);
  const cue = /\b(?:such\s+as|including|for\s+example|e\.?\s*g\.?)\s*[,\-:]?\s+/gu;
  const spans: Array<{ start: number; end: number }> = [];
  for (const match of normalized.matchAll(cue)) {
    const start = (match.index ?? 0) + match[0].length;
    const delimiter = normalized.slice(start).search(/[.;\n]/u);
    spans.push({ start, end: delimiter === -1 ? normalized.length : start + delimiter });
  }
  for (const match of normalized.matchAll(/\betc\.?/gu)) {
    const end = (match.index ?? 0) + match[0].length;
    const prefix = normalized.slice(0, match.index);
    const clauseStart = Math.max(prefix.lastIndexOf(";"), prefix.lastIndexOf("."), prefix.lastIndexOf("\n")) + 1;
    const colon = prefix.lastIndexOf(":");
    const start = colon >= clauseStart ? colon + 1 : clauseStart;
    spans.push({ start, end });
  }
  return spans;
}

function keywordIsIllustrativeOnly(requirement: string, keyword: string) {
  const offsets = wholeKeywordOffsets(requirement, keyword);
  if (!offsets.length) return false;
  const spans = illustrativeSpans(requirement);
  return spans.length > 0 && offsets.every((offset) =>
    spans.some((span) => offset >= span.start && offset < span.end));
}

function isPresentNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function assessCompensation(input: MatchInput, modelScore: number | null) {
  const hasApplicantTarget = isPresentNumber(input.profile?.salaryTargetMin)
    || isPresentNumber(input.profile?.salaryTargetMax);
  const hasJobSalary = isPresentNumber(input.job.salaryMin) || isPresentNumber(input.job.salaryMax);

  let reason: CompensationAssessmentReason;
  let score = modelScore;
  if (!hasApplicantTarget && !hasJobSalary) {
    reason = "missing_both";
    score = null;
  } else if (!hasApplicantTarget) {
    reason = "missing_applicant_salary_target";
    score = null;
  } else if (!hasJobSalary) {
    reason = "missing_job_salary";
    score = null;
  } else if (modelScore === null) {
    reason = "model_did_not_assess";
  } else {
    reason = "assessed";
  }

  return { score, reason };
}

export type JobMatchNormalizationOptions = {
  // Reference date for "Present" work-history end dates. Defaults to now.
  asOf?: Date;
};

function withTenureGaps(
  input: MatchInput,
  gaps: JobMatchRequirementGap[],
  asOf: Date
): JobMatchNormalizedRequirementGap[] {
  const tenureByRef = new Map(findTenureGaps(input, { asOf }).map((gap) => [gap.jobRequirement.ref, gap]));
  const merged: JobMatchNormalizedRequirementGap[] = gaps.map((gap) => {
    const tenureGap = tenureByRef.get(gap.jobRequirement.ref);
    if (!tenureGap) return gap;
    tenureByRef.delete(gap.jobRequirement.ref);
    return { ...gap, tenure: tenureGap.tenure };
  });
  // A locally computed tenure shortfall adds no missing keyword: the duration
  // is not a term to add to a résumé.
  const appended = [...tenureByRef.values()].map((gap) => ({
    requirement: gap.requirement,
    jobRequirement: gap.jobRequirement,
    missingKeywords: [],
    tenure: gap.tenure
  }));
  return [...merged, ...appended];
}

// Every check on a factual match except whether each keyword is in both of its quotes.
function validateFactualMatchEvidence(input: MatchInput, match: JobMatchModelFactualMatch, matchIndex: number) {
  if (Object.prototype.hasOwnProperty.call(match, "claim")) {
    semanticFailure(
      "FREE_TEXT_CLAIM",
      `factualMatches[${matchIndex}].claim`,
      "JOB_MATCH returned a free-text factual claim; factual claims are derived locally from validated evidence."
    );
  }
  if (!uniqueStrings(match.supportedKeywords).length) {
    semanticFailure(
      "EMPTY_SUPPORTED_KEYWORDS",
      `factualMatches[${matchIndex}].supportedKeywords`,
      "JOB_MATCH returned a factual match without a supported keyword."
    );
  }
  for (const [citationIndex, citation] of match.applicantEvidence.entries()) {
    const resolved = resolveApplicantEvidence(input, citation.ref);
    validateCitation(
      citation,
      () => resolved,
      "applicant",
      `factualMatches[${matchIndex}].applicantEvidence[${citationIndex}]`
    );
    // validateAndNormalizeJobMatchOutput has already completed a genuine part of a reviewed fact
    // (completeReviewedFactCitations), so this only catches a caller that skipped that step.
    if (
      citation.ref.startsWith("reviewedEvidence.facts[") &&
      resolved.found &&
      comparable(evidenceText(resolved.value)) !== comparable(citation.excerpt)
    ) {
      semanticFailure(
        "REVIEWED_EVIDENCE_EXCERPT_NOT_FULL",
        `factualMatches[${matchIndex}].applicantEvidence[${citationIndex}].excerpt`,
        "JOB_MATCH did not preserve the complete reviewed evidence fact."
      );
    }
    if (resolved.found && positiveCitationReversesNegation(resolved.value, citation, match.supportedKeywords)) {
      semanticFailure(
        "APPLICANT_EVIDENCE_NEGATION_REVERSAL",
        `factualMatches[${matchIndex}].applicantEvidence[${citationIndex}].excerpt`,
        "JOB_MATCH used negated applicant evidence as a positive factual match."
      );
    }
  }
  for (const [citationIndex, citation] of match.jobEvidence.entries()) {
    validateCitation(
      citation,
      (ref) => resolveJobEvidence(input, ref),
      "job",
      `factualMatches[${matchIndex}].jobEvidence[${citationIndex}]`
    );
  }
}

function keywordIsInBothQuotes(match: JobMatchModelFactualMatch, keyword: string) {
  return includesKeyword(match.applicantEvidence, keyword) && includesKeyword(match.jobEvidence, keyword);
}

// Production 2026-12-11: the owner answered 12 requirements in step 2 in their own words, and the
// 10 answers that didn't repeat a word of their requirement were dropped here. A line saved as the
// answer to a listed requirement (answersRequirement) may say it in other words, so a match that
// cites the line and that requirement needs its keyword only in the requirement. Gemini still
// judges whether the line supports it, and a line that says the owner lacks it never counts.
function keywordIsInAnsweredRequirement(input: MatchInput, match: JobMatchModelFactualMatch, keyword: string) {
  return match.applicantEvidence.some((citation) => {
    const index = citation.ref.match(/^reviewedEvidence\.facts\[(\d+)\]$/u)?.[1];
    const fact = index === undefined ? undefined : input.reviewedEvidence?.facts[Number(index)];
    if (!fact?.answersRequirement || ownerFactSaysLacking(fact.fact)) return false;
    const answered = fact.answersRequirement.ref;
    return match.jobEvidence.some((job) => job.ref === answered && containsWholeKeyword(job.excerpt, keyword));
  });
}

function keywordIsSupported(input: MatchInput, match: JobMatchModelFactualMatch, keyword: string) {
  return keywordIsInBothQuotes(match, keyword) || keywordIsInAnsweredRequirement(input, match, keyword);
}

export type JobMatchOutputRepair = {
  action: "DROPPED_KEYWORD" | "DROPPED_FACTUAL_MATCH";
  validationCode: "UNSUPPORTED_MATCHED_KEYWORD";
  fieldPath: string;
};

// Production case 2026-11-13: one keyword of one factual match was not a whole word in both of
// the match's quotes, UNSUPPORTED_MATCHED_KEYWORD refused the output, and the re-score had already
// been charged. Such a keyword is dropped here, and a factual match is dropped only when no keyword
// is left, so the answer only ever claims less. Every other check on the matches (an unknown ref, a
// quote that isn't in the source, a negation reversal read with the original keywords) runs first
// on the answer as Gemini sent it, so a fault that can't be repaired is refused with its own code
// and Gemini's field path. An answer that would have no factual match left is refused as before.
// The scores are Gemini's judgement of the whole answer, not computed from these keywords, so
// they stay.
function dropUnsupportedMatchedKeywords(
  input: MatchInput,
  output: JobMatchModelOutput
): { output: JobMatchModelOutput; repairs: JobMatchOutputRepair[] } {
  output.factualMatches.forEach((match, matchIndex) => validateFactualMatchEvidence(input, match, matchIndex));
  const unchanged = { output, repairs: [] };
  const repairs: JobMatchOutputRepair[] = [];
  const factualMatches = output.factualMatches.flatMap((match, matchIndex) => {
    const supportedKeywords = match.supportedKeywords.filter((keyword, keywordIndex) => {
      if (keywordIsSupported(input, match, keyword)) return true;
      repairs.push({
        action: "DROPPED_KEYWORD",
        validationCode: "UNSUPPORTED_MATCHED_KEYWORD",
        fieldPath: `factualMatches[${matchIndex}].supportedKeywords[${keywordIndex}]`
      });
      return false;
    });
    if (supportedKeywords.length === match.supportedKeywords.length) return [match];
    if (!uniqueStrings(supportedKeywords).length) {
      repairs.push({
        action: "DROPPED_FACTUAL_MATCH",
        validationCode: "UNSUPPORTED_MATCHED_KEYWORD",
        fieldPath: `factualMatches[${matchIndex}]`
      });
      return [];
    }
    return [{ ...match, supportedKeywords }];
  });
  if (!repairs.length || !factualMatches.length) return unchanged;
  return { output: { ...output, factualMatches }, repairs };
}

export function normalizeJobMatchOutput(
  input: MatchInput,
  output: JobMatchModelOutput,
  options: JobMatchNormalizationOptions = {}
): JobMatchOutput {
  for (const [matchIndex, match] of output.factualMatches.entries()) {
    validateFactualMatchEvidence(input, match, matchIndex);
    for (const [keywordIndex, keyword] of match.supportedKeywords.entries()) {
      if (!keywordIsSupported(input, match, keyword)) {
        semanticFailure(
          "UNSUPPORTED_MATCHED_KEYWORD",
          `factualMatches[${matchIndex}].supportedKeywords[${keywordIndex}]`,
          "JOB_MATCH returned an unsupported matched keyword."
        );
      }
    }
  }

  for (const [gapIndex, gap] of output.requirementGaps.entries()) {
    if (!/^job\.(requirements|preferredQualifications)\[\d+\]$/.test(gap.jobRequirement.ref)) {
      semanticFailure(
        "GAP_REFERENCE_NOT_STRUCTURED",
        `requirementGaps[${gapIndex}].jobRequirement.ref`,
        "JOB_MATCH gap did not cite a structured job requirement."
      );
    }
    const resolvedRequirement = resolveJobEvidence(input, gap.jobRequirement.ref);
    validateCitation(
      gap.jobRequirement,
      () => resolvedRequirement,
      "job",
      `requirementGaps[${gapIndex}].jobRequirement`
    );
    if (!resolvedRequirement.found
      || comparable(evidenceText(resolvedRequirement.value)) !== comparable(gap.jobRequirement.excerpt)) {
      semanticFailure(
        "GAP_REQUIREMENT_NOT_FULL",
        `requirementGaps[${gapIndex}].jobRequirement.excerpt`,
        "JOB_MATCH gap did not cite the full structured job requirement."
      );
    }
    if (comparable(gap.requirement) !== comparable(gap.jobRequirement.excerpt)) {
      semanticFailure(
        "GAP_REQUIREMENT_NOT_EXACT",
        `requirementGaps[${gapIndex}].requirement`,
        "JOB_MATCH gap did not preserve the exact cited job requirement."
      );
    }
    for (const [keywordIndex, keyword] of gap.missingKeywords.entries()) {
      const keywordPath = `requirementGaps[${gapIndex}].missingKeywords[${keywordIndex}]`;
      if (!includesKeyword([gap.jobRequirement], keyword)) {
        semanticFailure(
          "GAP_KEYWORD_NOT_IN_REQUIREMENT",
          keywordPath,
          "JOB_MATCH returned an unsupported missing keyword."
        );
      }
      if (containsWholeKeyword(applicantEvidenceText(input), keyword)) {
        semanticFailure(
          "GAP_KEYWORD_PRESENT_IN_APPLICANT_EVIDENCE",
          keywordPath,
          "JOB_MATCH marked a keyword missing although it is present in submitted applicant evidence."
        );
      }
      if (keywordIsIllustrativeOnly(gap.requirement, keyword)) {
        semanticFailure(
          "GAP_KEYWORD_ILLUSTRATIVE_ONLY",
          keywordPath,
          "JOB_MATCH used an illustrative example as the sole witness for a broader evidence gap."
        );
      }
    }
  }

  const compensation = assessCompensation(input, output.compensationScore);
  const factualMatches = output.factualMatches.map((match) => {
    const supportedKeywords = uniqueStrings(match.supportedKeywords);
    return {
      ...match,
      applicantEvidence: match.applicantEvidence.map((citation) => ({
        ...citationForDisplay(citation, (ref) => resolveApplicantEvidence(input, ref)),
        provenance: applicantEvidenceProvenance(input, citation.ref)
      })),
      jobEvidence: match.jobEvidence.map((citation) =>
        citationForDisplay(citation, (ref) => resolveJobEvidence(input, ref))),
      supportedKeywords,
      claim: `Submitted applicant evidence matches job evidence for ${supportedKeywords.join(", ")}.`
    };
  });
  const requirementGaps = withTenureGaps(input, output.requirementGaps.map((gap) => {
    const jobRequirement = citationForDisplay(gap.jobRequirement, (ref) => resolveJobEvidence(input, ref));
    return {
      ...gap,
      requirement: jobRequirement.excerpt,
      jobRequirement
    };
  }), options.asOf ?? new Date());
  return {
    ...output,
    factualMatches,
    requirementGaps,
    compensationScore: compensation.score,
    compensationAssessment: compensation,
    confidenceAssessment: {
      score: output.confidenceScore,
      label: "Uncalibrated model self-assessment",
      basis: output.confidenceBasis
    },
    whyGoodMatch: factualMatches.map((match) => match.claim),
    concerns: requirementGaps.map((gap) => gap.requirement),
    missingKeywords: uniqueStrings(requirementGaps.flatMap((gap) => gap.missingKeywords)),
    supportedKeywords: uniqueStrings(factualMatches.flatMap((match) => match.supportedKeywords)),
    keywordsToEmphasize: uniqueStrings(output.advice.keywordsToEmphasize),
    suggestedResumeAngle: output.advice.resumeAngle,
    suggestedCoverLetterAngle: output.advice.coverLetterAngle
  };
}

export function validateAndNormalizeJobMatchOutput(
  input: MatchInput,
  value: unknown,
  options: JobMatchNormalizationOptions = {}
) {
  const parsed = jobMatchModelOutputSchema.safeParse(value);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path
      .filter((segment): segment is string | number => typeof segment === "string" || typeof segment === "number")
      .map(String)
      .join(".") || null;
    throw new JobMatchOutputValidationError(
      "schema",
      path,
      "jobMatchPrompt returned JSON that did not match the expected schema."
    );
  }
  try {
    const { output: modelOutput, repairs } = dropUnsupportedMatchedKeywords(
      input,
      completeReviewedFactCitations(input, repairCitationPositions(input, parsed.data))
    );
    return { modelOutput, normalized: normalizeJobMatchOutput(input, modelOutput, options), repairs };
  } catch (error) {
    throw new JobMatchOutputValidationError(
      "semantic",
      error instanceof JobMatchSemanticValidationError ? error.fieldPath : null,
      error instanceof Error ? error.message : undefined,
      error instanceof JobMatchSemanticValidationError ? error.validationCode : null
    );
  }
}

// Production 2026-11-12: a refused output reached the person as "The request could not be
// completed." with no charge status, although Gemini had been paid. A refused output now says so in
// plain words and carries billingStatus and actualCostMicros, which the Apply page shows. The
// details hold only codes and structural paths, never quoted text.
function rejectedOutputError(
  error: JobMatchOutputValidationError,
  billingStatus: GeminiBillingDisposition,
  actualCostMicros: number | null
) {
  return new PublicApiError("Gemini's answer couldn't be checked against your résumé, so it wasn't used.", 502, {
    code: "JOB_MATCH_OUTPUT_INVALID",
    validationCode: error.validationCode ?? "SCHEMA",
    fieldPath: error.fieldPath,
    billingStatus,
    actualCostMicros,
    retryable: false
  });
}

// A kept paid answer that needed keywords dropped is logged with the code, the structural field
// paths and counts only, never a keyword or quoted text.
function logOutputRepairs(repairs: JobMatchOutputRepair[]) {
  if (!repairs.length) return;
  logger.info("ai.job_match.output_repaired", {
    validationCode: "UNSUPPORTED_MATCHED_KEYWORD",
    droppedKeywords: repairs.filter((repair) => repair.action === "DROPPED_KEYWORD").length,
    droppedFactualMatches: repairs.filter((repair) => repair.action === "DROPPED_FACTUAL_MATCH").length,
    fieldPaths: repairs.filter((repair) => repair.action === "DROPPED_KEYWORD").map((repair) => repair.fieldPath)
  });
}

function usageCost(usage: GeminiUsage) {
  return estimateAiCostMicros({
    model: JOB_MATCH_MODEL,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cachedInputTokens: usage.cachedInputTokens
  });
}

export async function scoreJobMatch(
  input: MatchInput,
  userId?: string,
  options: AiInvocationOptions = {}
) {
  const systemPrompt = buildJobMatchSystemPrompt(input);
  const responseJsonSchema = buildJobMatchResponseJsonSchema(input);
  // The provider may count structured-output schema tokens as request input, so
  // include the dynamic schema in the same preflight ceiling and reservation.
  const { policy } = assertAiInputWithinLimits("JOB_MATCH", systemPrompt, {
    matchInput: input,
    responseJsonSchema
  });
  const inputHash = hashAiInput("jobMatchPrompt", JOB_MATCH_PROMPT_VERSION, input);
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (getAiRuntimeMode(JOB_MATCH_PROVIDER) !== JOB_MATCH_PROVIDER || !apiKey) {
    throw new LocalAiUnavailableError();
  }
  if (!userId) {
    throw new PublicApiError("JOB_MATCH requires an authenticated budget owner.", 503, {
      code: "AI_BUDGET_OWNER_REQUIRED"
    });
  }
  if (getModelPricing(JOB_MATCH_MODEL).provider !== JOB_MATCH_PROVIDER) {
    throw new PublicApiError("JOB_MATCH requires registered Gemini pricing.", 503, {
      code: "AI_MODEL_PRICING_UNKNOWN"
    });
  }

  const financial = getAiFinancialPolicy();
  const maximumCostMicros = estimateAiCostMicros({
    model: JOB_MATCH_MODEL,
    inputTokens: policy.maxInputTokens,
    outputTokens: policy.maxOutputTokens
  });
  if (maximumCostMicros > financial.maximumRequestCents * 10_000) {
    throw new PublicApiError("This request exceeds the configured per-request AI limit.", 429, {
      code: "AI_REQUEST_COST_LIMIT",
      maximumCostMicros
    });
  }

  const cached = await findCachedAiResponse({
    userId,
    provider: JOB_MATCH_PROVIDER,
    model: JOB_MATCH_MODEL,
    promptName: "jobMatchPrompt",
    promptVersion: JOB_MATCH_PROMPT_VERSION,
    requestHash: inputHash
  });
  if (cached) {
    let normalized: JobMatchOutput;
    try {
      ({ normalized } = validateAndNormalizeJobMatchOutput(input, cached.output));
    } catch (error) {
      if (error instanceof JobMatchOutputValidationError) throw rejectedOutputError(error, "not_charged", 0);
      throw error;
    }
    return {
      ...normalized,
      model: JOB_MATCH_MODEL,
      promptVersion: JOB_MATCH_PROMPT_VERSION,
      inputHash,
      usage: {
        provider: JOB_MATCH_PROVIDER,
        model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION,
        requestHash: inputHash,
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        estimatedCostMicros: 0,
        mocked: false
      }
    };
  }

  if (
    !options.automation &&
    maximumCostMicros > financial.confirmationThresholdCents * 10_000 &&
    !options.highCostConfirmed
  ) {
    throw new PublicApiError("Confirm this AI request's maximum cost before continuing.", 428, {
      code: "AI_COST_CONFIRMATION_REQUIRED",
      maximumCostMicros
    });
  }

  const reservation = await reserveAiBudget({
    userId,
    provider: JOB_MATCH_PROVIDER,
    model: JOB_MATCH_MODEL,
    feature: "JOB_MATCH",
    promptName: "jobMatchPrompt",
    promptVersion: JOB_MATCH_PROMPT_VERSION,
    requestHash: inputHash,
    maximumCostMicros,
    automation: options.automation ?? false
  });
  let usage: GeminiUsage | null = null;
  let actualCostMicros: number | undefined;
  let requestDispatched = false;
  let reconciled = false;

  try {
    requestDispatched = true;
    const response = await callGeminiJsonProvider({
      apiKey,
      model: JOB_MATCH_MODEL,
      systemPrompt,
      payload: input,
      responseJsonSchema,
      maxOutputTokens: policy.maxOutputTokens,
      thinkingLevel: JOB_MATCH_THINKING_LEVEL
    });
    usage = response.usage;
    actualCostMicros = usageCost(usage);
    if (
      usage.inputTokens > policy.maxInputTokens ||
      usage.outputTokens > policy.maxOutputTokens ||
      actualCostMicros > reservation.maximumCostMicros
    ) {
      throw new GeminiProviderError("Gemini usage exceeded the reserved JOB_MATCH bounds.", {
        providerResponded: true,
        usage
      });
    }
    // Both structural and evidence validation complete before this paid result is
    // cached or marked successful.
    const { modelOutput, normalized, repairs } = validateAndNormalizeJobMatchOutput(input, response.value);
    logOutputRepairs(repairs);
    await reconcileAiReservation({
      reservationId: reservation.id,
      status: "SUCCEEDED",
      actualCostMicros,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedInputTokens: usage.cachedInputTokens,
      cacheOutput: modelOutput
    });
    reconciled = true;
    return {
      ...normalized,
      model: JOB_MATCH_MODEL,
      promptVersion: JOB_MATCH_PROMPT_VERSION,
      inputHash,
      usage: {
        provider: JOB_MATCH_PROVIDER,
        model: JOB_MATCH_MODEL,
        promptVersion: JOB_MATCH_PROMPT_VERSION,
        requestHash: inputHash,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cachedInputTokens: usage.cachedInputTokens,
        estimatedCostMicros: actualCostMicros,
        mocked: false
      }
    };
  } catch (error) {
    if (!reconciled) {
      const providerUsage = error instanceof GeminiProviderError ? error.usage : usage;
      const knownCost = providerUsage ? usageCost(providerUsage) : undefined;
      const billingDisposition = error instanceof GeminiProviderError
        ? error.billingDisposition
        : providerUsage ? "known" : "uncertain";
      const uncertain = requestDispatched && (
        billingDisposition === "uncertain" ||
        (knownCost !== undefined && knownCost > reservation.maximumCostMicros)
      );
      const reconciledCost = billingDisposition === "not_charged"
        ? 0
        : uncertain ? undefined : knownCost;
      await reconcileAiReservation({
        reservationId: reservation.id,
        status: uncertain ? "UNCERTAIN" : "FAILED",
        actualCostMicros: reconciledCost,
        inputTokens: providerUsage?.inputTokens,
        outputTokens: providerUsage?.outputTokens,
        cachedInputTokens: providerUsage?.cachedInputTokens,
        errorCode: error instanceof Error ? error.name : "UnknownError"
      }).catch(() => undefined);
      if (error instanceof JobMatchOutputValidationError) {
        throw rejectedOutputError(
          error,
          uncertain ? "uncertain" : billingDisposition,
          uncertain ? null : reconciledCost ?? null
        );
      }
    }
    throw error;
  }
}
