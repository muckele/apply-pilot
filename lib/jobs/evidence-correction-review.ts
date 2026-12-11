import { comparableEvidenceText } from "@/lib/ai/evidence-text";
import { JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import { hasEvidenceNegationCue } from "@/lib/evidence-negation";
import { isRequirementLine } from "@/lib/job-sources/requirement-lines";
import type { AcceptedEvidenceFact } from "@/lib/jobs/evidence-snapshot-contracts";
import { assertNewOwnerFactShape, assertOwnerFactClean } from "@/lib/jobs/owner-fact-cleanup";
import { buildRequirementChecklist } from "@/lib/jobs/requirement-checklist";

export type EvidenceFactSection =
  | "raw_source"
  | "summary"
  | "skills"
  | "achievements"
  | "work_history"
  | "projects"
  | "education"
  | "certifications";

export type ExtractedEvidenceFact = Readonly<{
  id: string;
  ref: string;
  section: EvidenceFactSection;
  label: string;
  value: string;
  sourceAuthoritative: boolean;
}>;

export type EvidenceReviewGap = Readonly<{
  id: string;
  requirement: string;
  jobRef: string | null;
  missingKeywords: string[];
  // Present only for a locally computed years-of-experience shortfall, so other
  // gaps (and the snapshot hashes that cover them) keep their exact shape.
  tenureSummary?: string;
}>;

export type EvidenceCorrectionReview = Readonly<{
  schema: "apply-pilot/evidence-correction-review/v1";
  persistence: "durable_job_only";
  jobId: string;
  resumeId: string;
  resumeUpdatedAt: string;
  analysisId: string | null;
  analysisInputHash: string | null;
  analysisModel: string | null;
  analysisPromptVersion: string | null;
  selectedResumeDocumentId: string | null;
  selectedCoverLetterDocumentId: string | null;
  facts: ExtractedEvidenceFact[];
  acceptedFacts: AcceptedEvidenceFact[];
  gaps: EvidenceReviewGap[];
  // Listed requirements this analysis neither matched nor flagged ("not checked" on the Match
  // tab), so the owner can answer every requirement in one pass. Ids are "requirement:<index in
  // job.requirements>". Unlike gaps they need no decision: a save may add an answer for any of
  // them after the gap decisions, and an unanswered one is simply left out.
  uncheckedRequirements: EvidenceReviewGap[];
  // Saved lines still recorded with an older "gap:<n>" whose requirement is now known (the job's
  // only saved review). Saving the review once more stores them by requirement, so the scorer is
  // told what each answers; until then step 2 offers that save.
  savedLinesToLink: number;
}>;

type ReuseFields = {
  reuseScope: "JOB_ONLY" | "MASTER_PROFILE";
  masterProfileOptIn: boolean;
};

export type EvidenceCorrectionDecision =
  | ({
      gapId: string;
      kind: "SOURCE_CORRECTION";
      sourceFactId: string;
      sourceExcerpt: string;
      correctedFact: string;
    } & ReuseFields)
  | ({
      gapId: string;
      kind: "OWNER_ATTESTATION";
      attestedFact: string;
      ownerAttested: boolean;
    } & ReuseFields)
  | ({ gapId: string; kind: "UNRESOLVED" } & ReuseFields);

export type ReviewedDecision = Readonly<{
  gapId: string;
  status: "RESOLVED" | "UNRESOLVED";
  fact: string | null;
  provenance:
    | { kind: "EXISTING_SOURCE"; sourceFactId: string; sourceRef: string; sourceExcerpt: string }
    | { kind: "OWNER_ATTESTED"; ownerAttested: true }
    | { kind: "NONE" };
  reuseScope: "JOB_ONLY" | "MASTER_PROFILE";
  masterProfileOptIn: boolean;
}>;

export type ReviewedEvidenceSnapshot = Readonly<{
  schema: "apply-pilot/reviewed-evidence-snapshot/v1";
  snapshotHash: string;
  jobId: string;
  resumeId: string;
  resumeUpdatedAt: string;
  reviewedAt: string;
  facts: ExtractedEvidenceFact[];
  gaps: EvidenceReviewGap[];
  decisions: ReviewedDecision[];
  invalidations: {
    assessmentIds: string[];
    resumeDocumentIds: string[];
    coverLetterDocumentIds: string[];
    totalCount: number;
    reason: "EVIDENCE_SNAPSHOT_CHANGED";
  };
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function clean(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function addFact(
  facts: ExtractedEvidenceFact[],
  ref: string,
  section: EvidenceFactSection,
  label: string,
  value: unknown,
  sourceAuthoritative = false
) {
  const text = clean(value);
  if (!text) return;
  facts.push(Object.freeze({ id: `fact:${ref}`, ref, section, label, value: text, sourceAuthoritative }));
}

function fieldLabel(value: string) {
  return value.replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/^./u, (letter) => letter.toUpperCase());
}

function addTypedFacts(
  facts: ExtractedEvidenceFact[],
  value: unknown,
  ref: string,
  section: EvidenceFactSection,
  label: string
) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => addTypedFacts(facts, item, `${ref}[${index}]`, section, `${label} ${index + 1}`));
    return;
  }
  if (isRecord(value)) {
    Object.entries(value).forEach(([key, item]) =>
      addTypedFacts(facts, item, `${ref}.${key}`, section, `${label} · ${fieldLabel(key)}`));
    return;
  }
  addFact(facts, ref, section, label, value, ref === "resume.rawText" || ref.endsWith(".sourceText"));
}

function addIndexedFacts(
  facts: ExtractedEvidenceFact[],
  values: unknown,
  ref: string,
  section: EvidenceFactSection,
  label: string
) {
  if (!Array.isArray(values)) return;
  values.forEach((value, index) => addTypedFacts(facts, value, `${ref}[${index}]`, section, `${label} ${index + 1}`));
}

function isCurrentAnalysisOutput(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value.contractVersion === "3" && value.promptVersion === JOB_MATCH_PROMPT_VERSION;
}

function readGaps(value: unknown): EvidenceReviewGap[] {
  if (!isCurrentAnalysisOutput(value)) return [];
  if (!Array.isArray(value.requirementGaps)) return [];
  return value.requirementGaps.flatMap((candidate, index) => {
    if (!isRecord(candidate) || typeof candidate.requirement !== "string" || !candidate.requirement.trim()) return [];
    const citation = isRecord(candidate.jobRequirement) ? candidate.jobRequirement : null;
    const tenureSummary = isRecord(candidate.tenure) && typeof candidate.tenure.summary === "string"
      ? candidate.tenure.summary.trim()
      : "";
    return [Object.freeze({
      id: `gap:${index}`,
      requirement: candidate.requirement.trim(),
      jobRef: typeof citation?.ref === "string" ? citation.ref : null,
      missingKeywords: Array.isArray(candidate.missingKeywords)
        ? candidate.missingKeywords.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))
        : [],
      ...(tenureSummary ? { tenureSummary } : {})
    })];
  });
}

// An analysis's gaps as the review lists them, each with its analysis-relative id "gap:<n>".
export function readReviewGaps(analysisOutput: unknown): EvidenceReviewGap[] {
  return readGaps(analysisOutput);
}

// A listed requirement's id that a re-score can't renumber: its place in the job's lists
// ("requirement:<k>" for job.requirements[k], "preferred:<k>" for job.preferredQualifications[k]).
export function requirementIdForJobRef(jobRef: string | null): string | null {
  const match = jobRef?.match(/^job\.(requirements|preferredQualifications)\[(\d+)\]$/u);
  if (!match) return null;
  return `${match[1] === "requirements" ? "requirement" : "preferred"}:${match[2]}`;
}

// What a new line records as the requirement it answers (its originGapId): the listed
// requirement's stable id, so the next re-score (which numbers its gaps afresh) still knows it.
// Lines saved before 2026-12-08 recorded the gap's "gap:<n>" instead.
export function savedLineOrigin(review: EvidenceCorrectionReview, gapId: string): string {
  const gap = [...review.gaps, ...review.uncheckedRequirements].find((candidate) => candidate.id === gapId);
  return requirementIdForJobRef(gap?.jobRef ?? null) ?? gapId;
}

// The listed requirement a saved line answers, or null when that can't be known. An older
// "gap:<n>" only means something in the analysis the line was first answered against, so it is
// read through that analysis's gaps (earlierGaps) and never through a later one.
export function answeredRequirementId(originGapId: string | null, earlierGaps: readonly EvidenceReviewGap[]): string | null {
  if (!originGapId) return null;
  if (/^(?:requirement|preferred):\d+$/u.test(originGapId)) return originGapId;
  if (!/^gap:\d+$/u.test(originGapId)) return null;
  return requirementIdForJobRef(earlierGaps.find((gap) => gap.id === originGapId)?.jobRef ?? null);
}

// The analysis every saved line was first answered against, when that is certain: the job has
// exactly one saved review, so no line was kept from an earlier one. The job page and the save
// both read it this way (load reviewedAnalysis.output with the snapshot), so they ask the same
// questions.
export function earlierReviewOutputFor(job: {
  evidenceSnapshotGeneration: number;
  currentEvidenceSnapshot?: { reviewedAnalysis?: { output: unknown } | null } | null;
}): unknown {
  return job.evidenceSnapshotGeneration === 1 ? job.currentEvidenceSnapshot?.reviewedAnalysis?.output : undefined;
}

function answeredRequirementIds(acceptedFacts: readonly AcceptedEvidenceFact[], earlierGaps: readonly EvidenceReviewGap[]) {
  return new Set(acceptedFacts.flatMap((fact) => {
    const id = answeredRequirementId(fact.originGapId, earlierGaps);
    return id ? [id] : [];
  }));
}

function countLinesToLink(acceptedFacts: readonly AcceptedEvidenceFact[], earlierGaps: readonly EvidenceReviewGap[]) {
  return acceptedFacts.filter((fact) => {
    const id = answeredRequirementId(fact.originGapId, earlierGaps);
    return id !== null && id !== fact.originGapId;
  }).length;
}

// Same linking as the Match tab's checklist, so both show the same requirements as not checked.
// The checklist already leaves out lines that cannot be requirements (a heading, pay line or
// learning goal an older import stored), so each item's id comes from its own ref. Also left out:
// requirements the owner already answered with a line, or an earlier score found on the résumé
// (skip), so a rescore that leaves one unchecked does not ask about it a second time.
function readUncheckedRequirements(
  analysisId: string | null,
  output: unknown,
  job: { requirements: readonly string[]; description?: string | null } | undefined,
  skip: ReadonlySet<string>
): EvidenceReviewGap[] {
  if (!analysisId || !job || !isCurrentAnalysisOutput(output)) return [];
  return buildRequirementChecklist(job.requirements, output, { description: job.description ?? null }).items
    .flatMap((item) => {
      const id = requirementIdForJobRef(item.jobRef);
      return item.status === "not_assessed" && item.requirement.trim() && id && !skip.has(id)
        ? [Object.freeze({ id, requirement: item.requirement.trim(), jobRef: item.jobRef, missingKeywords: [] })]
        : [];
    });
}

const RESUME_FIELDS = ["rawText", "summary", "skills", "achievements", "workHistory", "projects", "education", "certifications"] as const;

function textLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textLeaves);
  return isRecord(value) ? Object.values(value).flatMap(textLeaves) : [];
}

function citationsOf(value: unknown): Array<{ ref: string; excerpt: string; ownerAttested: boolean }> {
  return Array.isArray(value)
    ? value.flatMap((item) => isRecord(item) && typeof item.ref === "string" && typeof item.excerpt === "string"
      ? [{ ref: item.ref, excerpt: item.excerpt, ownerAttested: item.provenance === "OWNER_ATTESTED" }]
      : [])
    : [];
}

// Production 2026-12-11: a re-score doesn't check every requirement each time, and step 2 asked
// about one the first score had found on the résumé. A listed requirement an earlier score of this
// job found there isn't asked again while the latest score leaves it unchecked: an earlier match
// cited it by its own ref, quoting text still in that requirement, with résumé lines that are all
// still on the résumé, and no gap in that score cited it. A match citing one of the owner's lines
// doesn't count: a saved line already keeps its requirement from being asked, a removed one shouldn't.
function shownOnResumeBefore(
  outputs: readonly unknown[] | undefined,
  requirements: readonly string[] | undefined,
  resume: Record<string, unknown>
): Set<string> {
  const shown = new Set<string>();
  if (!outputs?.length || !requirements) return shown;
  const resumeText = comparableEvidenceText(RESUME_FIELDS.flatMap((field) => textLeaves(resume[field])).join("\n"));
  for (const output of outputs) {
    if (!isCurrentAnalysisOutput(output) || !Array.isArray(output.factualMatches)) continue;
    const gapIds = new Set(readGaps(output).map((gap) => requirementIdForJobRef(gap.jobRef)));
    for (const match of output.factualMatches) {
      if (!isRecord(match)) continue;
      const applicant = citationsOf(match.applicantEvidence);
      const onResume = applicant.length > 0 && applicant.every((citation) => !citation.ownerAttested &&
        citation.ref.startsWith("resume.") && resumeText.includes(comparableEvidenceText(citation.excerpt)));
      if (!onResume) continue;
      for (const citation of citationsOf(match.jobEvidence)) {
        const index = citation.ref.match(/^job\.requirements\[(\d+)\]$/u)?.[1];
        const requirement = index === undefined ? undefined : requirements[Number(index)];
        const id = requirementIdForJobRef(citation.ref);
        if (requirement !== undefined && id && !gapIds.has(id) &&
          comparableEvidenceText(requirement).includes(comparableEvidenceText(citation.excerpt))) shown.add(id);
      }
    }
  }
  return shown;
}

// A gap the match cited from a stored line that is not a requirement (a learning goal or heading
// an older import stored) is never asked about: there is nothing to have done before the job.
function citesNonRequirement(gap: EvidenceReviewGap, requirements: readonly string[] | undefined) {
  const index = gap.jobRef?.match(/^job\.requirements\[(\d+)\]$/u)?.[1];
  const line = index === undefined ? undefined : requirements?.[Number(index)];
  return line !== undefined && !isRequirementLine(line);
}

export function buildEvidenceCorrectionReview(input: {
  jobId: string;
  resumeId: string;
  resumeUpdatedAt: string;
  resume: unknown;
  analysisId: string | null;
  analysisInputHash?: string | null;
  analysisModel?: string | null;
  analysisPromptVersion?: string | null;
  analysisOutput: unknown;
  selectedResumeDocumentId?: string | null;
  selectedCoverLetterDocumentId?: string | null;
  acceptedFacts?: AcceptedEvidenceFact[];
  // The job's listed requirements and description. Without them nothing is listed as unchecked.
  job?: { requirements: readonly string[]; description?: string | null };
  // The analysis the saved lines were first answered against, given only when the job has exactly
  // one saved review (so every saved line came from it). It places lines saved with an older
  // "gap:<n>" origin; without it those lines' requirements are still asked.
  earlierReviewOutput?: unknown;
  // Earlier scores of this job, newest first. A requirement one of them found on the résumé isn't
  // asked as unchecked again (shownOnResumeBefore). The save leaves them out, so its list is never
  // shorter than the page's and every answer the page allowed still validates.
  earlierMatchOutputs?: readonly unknown[];
}): EvidenceCorrectionReview {
  const resume = isRecord(input.resume) ? input.resume : {};
  const earlierGaps = readGaps(input.earlierReviewOutput);
  const answered = answeredRequirementIds(input.acceptedFacts ?? [], earlierGaps);
  const facts: ExtractedEvidenceFact[] = [];
  addFact(facts, "resume.rawText", "raw_source", "Original resume text", resume.rawText, true);
  addFact(facts, "resume.summary", "summary", "Summary", resume.summary);
  addIndexedFacts(facts, resume.skills, "resume.skills", "skills", "Skill group");
  addIndexedFacts(facts, resume.achievements, "resume.achievements", "achievements", "Achievement");
  addIndexedFacts(facts, resume.workHistory, "resume.workHistory", "work_history", "Work record");
  addIndexedFacts(facts, resume.projects, "resume.projects", "projects", "Project");
  addIndexedFacts(facts, resume.education, "resume.education", "education", "Education record");
  addIndexedFacts(facts, resume.certifications, "resume.certifications", "certifications", "Certification");
  return Object.freeze({
    schema: "apply-pilot/evidence-correction-review/v1",
    persistence: "durable_job_only",
    jobId: input.jobId,
    resumeId: input.resumeId,
    resumeUpdatedAt: input.resumeUpdatedAt,
    analysisId: input.analysisId,
    analysisInputHash: input.analysisInputHash ?? null,
    analysisModel: input.analysisModel ?? null,
    analysisPromptVersion: input.analysisPromptVersion ?? null,
    selectedResumeDocumentId: input.selectedResumeDocumentId ?? null,
    selectedCoverLetterDocumentId: input.selectedCoverLetterDocumentId ?? null,
    facts,
    acceptedFacts: input.acceptedFacts ?? [],
    // A requirement already answered with a line is not asked again: the line is listed under
    // "Lines you've added before", where it can be changed.
    gaps: readGaps(input.analysisOutput).filter((gap) => {
      const id = requirementIdForJobRef(gap.jobRef);
      return (!id || !answered.has(id)) && !citesNonRequirement(gap, input.job?.requirements);
    }),
    uncheckedRequirements: readUncheckedRequirements(input.analysisId, input.analysisOutput, input.job,
      new Set([...answered, ...shownOnResumeBefore(input.earlierMatchOutputs, input.job?.requirements, resume)])),
    savedLinesToLink: countLinesToLink(input.acceptedFacts ?? [], earlierGaps)
  });
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== "snapshotHash")
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

export async function hashEvidenceSnapshot(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(stableValue(value)));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validateReuse(decision: EvidenceCorrectionDecision) {
  if (decision.reuseScope === "MASTER_PROFILE" && decision.masterProfileOptIn !== true) {
    throw new Error("Reusable evidence requires explicit master-profile opt-in.");
  }
}

function completeSourceLineRange(source: string, candidate: string): string | null {
  const sourceLines = source.replace(/\r\n?/gu, "\n").split("\n").map((line) => line.trim());
  const candidateLines = candidate.replace(/\r\n?/gu, "\n").split("\n").map((line) => line.trim());
  if (candidateLines.some((line, index) => !line && (index === 0 || index === candidateLines.length - 1))) {
    return null;
  }
  for (let start = 0; start + candidateLines.length <= sourceLines.length; start += 1) {
    if (candidateLines.every((line, offset) => line === sourceLines[start + offset])) {
      for (let contextIndex = start - 1; contextIndex >= 0; contextIndex -= 1) {
        const contextLine = sourceLines[contextIndex];
        if (!contextLine) break;
        if (/[.!?]["')\]]?$/u.test(contextLine)) break;
        if (hasEvidenceNegationCue(contextLine)) {
          return null;
        }
      }
      return sourceLines.slice(start, start + candidateLines.length).join("\n");
    }
  }
  return null;
}

export function validateRetainedAcceptedFact(
  review: EvidenceCorrectionReview,
  fact: AcceptedEvidenceFact
): AcceptedEvidenceFact {
  if (fact.reuseScope !== "JOB_ONLY" || fact.masterProfileOptIn !== false) {
    throw new Error("Reviewed evidence can only be retained for this job.");
  }
  if (fact.provenance.kind === "OWNER_ATTESTED") return fact;
  const provenance = fact.provenance;
  const source = review.facts.find((candidate) =>
    candidate.id === provenance.sourceFactId &&
    candidate.ref === provenance.sourceRef &&
    candidate.sourceAuthoritative
  );
  const currentExcerpt = source
    ? completeSourceLineRange(source.value, provenance.sourceExcerpt)
    : null;
  if (!currentExcerpt || currentExcerpt !== fact.fact) {
    throw new Error("A retained source-backed fact no longer matches the current submitted resume source.");
  }
  return fact;
}

function normalizeDecision(
  review: EvidenceCorrectionReview,
  gap: EvidenceReviewGap,
  decision: EvidenceCorrectionDecision | undefined
): ReviewedDecision {
  if (!decision || decision.kind === "UNRESOLVED") {
    return {
      gapId: gap.id,
      status: "UNRESOLVED",
      fact: null,
      provenance: { kind: "NONE" },
      reuseScope: "JOB_ONLY",
      masterProfileOptIn: false
    };
  }
  validateReuse(decision);
  if (decision.kind === "SOURCE_CORRECTION") {
    if (!decision.sourceExcerpt.trim() || !decision.correctedFact.trim()) {
      throw new Error("Source corrections require a non-empty source excerpt and corrected fact.");
    }
    const fact = review.facts.find((candidate) => candidate.id === decision.sourceFactId);
    const sourceExcerpt = decision.sourceExcerpt.trim();
    const correctedFact = decision.correctedFact.trim();
    if (!fact) {
      throw new Error("The selected extracted source was not found.");
    }
    if (!fact.sourceAuthoritative) {
      throw new Error("The selected extracted projection is not source-authoritative; cite raw text or record source text.");
    }
    if (sourceExcerpt !== correctedFact) {
      throw new Error("A source-backed fact must match the complete cited source excerpt exactly.");
    }
    const authoritativeExcerpt = completeSourceLineRange(fact.value, sourceExcerpt);
    if (!authoritativeExcerpt) {
      throw new Error("The correction must match one or more complete contiguous source lines from the cited extracted source.");
    }
    return {
      gapId: gap.id,
      status: "RESOLVED",
      fact: authoritativeExcerpt,
      provenance: {
        kind: "EXISTING_SOURCE",
        sourceFactId: fact.id,
        sourceRef: fact.ref,
        sourceExcerpt: authoritativeExcerpt
      },
      reuseScope: decision.reuseScope,
      masterProfileOptIn: decision.masterProfileOptIn
    };
  }
  if (!decision.ownerAttested || !decision.attestedFact.trim()) {
    throw new Error("Owner-attested evidence requires an explicit attestation and fact.");
  }
  assertOwnerFactClean(decision.attestedFact);
  assertNewOwnerFactShape(decision.attestedFact);
  return {
    gapId: gap.id,
    status: "RESOLVED",
    fact: decision.attestedFact.trim(),
    provenance: { kind: "OWNER_ATTESTED", ownerAttested: true },
    reuseScope: decision.reuseScope,
    masterProfileOptIn: decision.masterProfileOptIn
  };
}

// Every gap gets exactly one decision, in order. Answers to unchecked requirements may follow, in
// their listed order; each must add a line or cite a résumé line (an unanswered one is left out).
export function normalizeEvidenceCorrectionDecisions(
  review: EvidenceCorrectionReview,
  decisions: EvidenceCorrectionDecision[]
): ReviewedDecision[] {
  const seen = new Set<string>();
  for (const decision of decisions) {
    if (seen.has(decision.gapId)) throw new Error("Each disputed gap can have only one review decision.");
    seen.add(decision.gapId);
    if (![...review.gaps, ...review.uncheckedRequirements].some((gap) => gap.id === decision.gapId)) {
      throw new Error("Unknown disputed gap.");
    }
  }
  const gapDecisions = decisions.slice(0, review.gaps.length);
  if (
    gapDecisions.length !== review.gaps.length ||
    gapDecisions.some((decision, index) => decision.gapId !== review.gaps[index]?.id)
  ) {
    throw new Error("Submit exactly one ordered review decision for every disputed gap.");
  }
  const answers = decisions.slice(review.gaps.length);
  const positions = answers.map((decision) =>
    review.uncheckedRequirements.findIndex((requirement) => requirement.id === decision.gapId));
  if (positions.some((position, index) => position < 0 || (index > 0 && position <= positions[index - 1]!))) {
    throw new Error("Answers to requirements Apply Pilot didn't check must follow every gap decision, in listed order.");
  }
  if (answers.some((decision) => decision.kind === "UNRESOLVED")) {
    throw new Error("Leave out a requirement Apply Pilot didn't check to Skip it.");
  }
  return [
    ...review.gaps.map((gap, index) => normalizeDecision(review, gap, gapDecisions[index])),
    ...answers.map((decision, index) => normalizeDecision(review, review.uncheckedRequirements[positions[index]!]!, decision))
  ];
}

export async function createReviewedEvidenceSnapshot(
  review: EvidenceCorrectionReview,
  decisions: EvidenceCorrectionDecision[],
  options: { reviewedAt: string }
): Promise<ReviewedEvidenceSnapshot> {
  const normalized = normalizeEvidenceCorrectionDecisions(review, decisions);
  const invalidations = {
    assessmentIds: review.analysisId ? [review.analysisId] : [],
    resumeDocumentIds: review.selectedResumeDocumentId ? [review.selectedResumeDocumentId] : [],
    coverLetterDocumentIds: review.selectedCoverLetterDocumentId ? [review.selectedCoverLetterDocumentId] : [],
    totalCount: Number(Boolean(review.analysisId)) + Number(Boolean(review.selectedResumeDocumentId)) +
      Number(Boolean(review.selectedCoverLetterDocumentId)),
    reason: "EVIDENCE_SNAPSHOT_CHANGED" as const
  };
  const content = {
    schema: "apply-pilot/reviewed-evidence-snapshot/v1" as const,
    jobId: review.jobId,
    resumeId: review.resumeId,
    resumeUpdatedAt: review.resumeUpdatedAt,
    reviewedAt: options.reviewedAt,
    facts: review.facts,
    gaps: review.gaps,
    decisions: normalized,
    invalidations
  };
  return Object.freeze({ ...content, snapshotHash: await hashEvidenceSnapshot(content) });
}
