import type { Prisma } from "@prisma/client";

import type { MatchInput } from "@/lib/ai/job-match";
import { hashAiInput } from "@/lib/ai/input-hash";
import { JOB_MATCH_MODEL, JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import type { JobMatchReviewedEvidence } from "@/lib/jobs/evidence-snapshot-contracts";
import {
  isEvidenceBindingCurrent,
  resolveCurrentReviewedEvidence
} from "@/lib/jobs/evidence-snapshot-contracts";
import { prisma } from "@/lib/prisma";

export const JOB_MATCH_RESUME_SELECT = Object.freeze({
  id: true,
  updatedAt: true,
  summary: true,
  rawText: true,
  skills: true,
  achievements: true,
  workHistory: true,
  projects: true,
  education: true,
  certifications: true
}) satisfies Prisma.ResumeSelect;

export const JOB_MATCH_PROFILE_SELECT = Object.freeze({
  careerGoals: true,
  preferredRoles: true,
  preferredLocations: true,
  remotePreference: true,
  salaryTargetMin: true,
  salaryTargetMax: true,
  skillsToEmphasize: true,
  skillsNotToExaggerate: true
}) satisfies Prisma.UserProfileSelect;

export const CURRENT_JOB_MATCH_ANALYSIS_WHERE = Object.freeze({
  type: "JOB_MATCH" as const,
  model: JOB_MATCH_MODEL,
  promptVersion: JOB_MATCH_PROMPT_VERSION
}) satisfies Prisma.AIAnalysisWhereInput;

export const CURRENT_JOB_MATCH_ANALYSES = Object.freeze({
  where: CURRENT_JOB_MATCH_ANALYSIS_WHERE,
  orderBy: { createdAt: "desc" as const },
  take: 1,
  select: { id: true, inputHash: true, evidenceSnapshotId: true }
});

export const JOB_MATCH_LIST_CANDIDATE_LIMIT = 500;

// Production 2026-12-08: the scorer got each line with only an id it couldn't read and cited none
// of them. A line whose id names a listed requirement ("requirement:<k>", "preferred:<k>") now
// carries that requirement's ref and text. Lines with nothing to link are left exactly as they
// were, so their scoring input (and its hash) is unchanged.
function linkAnsweredRequirements(
  evidence: JobMatchReviewedEvidence | null,
  job: Pick<MatchInput["job"], "requirements" | "preferredQualifications">
): JobMatchReviewedEvidence | null {
  if (!evidence) return null;
  let linked = false;
  const facts = evidence.facts.map((fact) => {
    const match = fact.gapId.match(/^(requirement|preferred):(\d+)$/u);
    if (!match) return fact;
    const list = match[1] === "requirement" ? "requirements" : "preferredQualifications";
    const text = job[list]?.[Number(match[2])];
    if (typeof text !== "string" || !text.trim()) return fact;
    linked = true;
    return { ...fact, answersRequirement: { ref: `job.${list}[${match[2]}]`, text } };
  });
  return linked ? { ...evidence, facts } : evidence;
}

export function buildCurrentJobMatchInput(input: {
  job: MatchInput["job"];
  resume: MatchInput["resume"];
  profile: MatchInput["profile"];
  reviewedEvidence?: JobMatchReviewedEvidence | null;
  evidenceSnapshotGeneration?: number;
}): MatchInput {
  const { job, resume, profile } = input;
  const jobGeneration = (job as MatchInput["job"] & { evidenceSnapshotGeneration?: number })
    .evidenceSnapshotGeneration;
  return {
    evidenceSnapshotGeneration: input.evidenceSnapshotGeneration ?? jobGeneration ?? 0,
    job: {
      title: job.title,
      company: job.company,
      location: job.location,
      remoteStatus: job.remoteStatus,
      salaryMin: job.salaryMin,
      salaryMax: job.salaryMax,
      description: job.description,
      requirements: job.requirements,
      preferredQualifications: job.preferredQualifications,
      detectedTechStack: job.detectedTechStack
    },
    resume: resume ? {
      summary: resume.summary,
      rawText: resume.rawText,
      skills: resume.skills,
      achievements: resume.achievements,
      workHistory: resume.workHistory,
      projects: resume.projects,
      education: resume.education,
      certifications: resume.certifications
    } : null,
    profile: profile ? {
      careerGoals: profile.careerGoals,
      preferredRoles: profile.preferredRoles,
      preferredLocations: profile.preferredLocations,
      remotePreference: profile.remotePreference,
      salaryTargetMin: profile.salaryTargetMin,
      salaryTargetMax: profile.salaryTargetMax,
      skillsToEmphasize: profile.skillsToEmphasize,
      skillsNotToExaggerate: profile.skillsNotToExaggerate
    } : null,
    reviewedEvidence: linkAnsweredRequirements(input.reviewedEvidence ?? null, job)
  };
}

export function currentJobMatchInputHash(input: MatchInput) {
  return hashAiInput("jobMatchPrompt", JOB_MATCH_PROMPT_VERSION, input);
}

// A score on the saved review in force, from before its lines carried the requirement they answer
// (2026-12-08): its input is today's except for those links. It is not current, but its gaps are
// still this review's gaps, so the review may be saved against it (to store older lines by
// requirement) and the page shows it as an estimate. One rule for the fit estimate, the job page
// and the save.
export function scoredOnUnlinkedLines(
  analysis: { inputHash: string | null; evidenceSnapshotId: string | null },
  context: {
    effectiveEvidenceSnapshotId: string | null;
    reviewedEvidence: JobMatchReviewedEvidence | null;
    matchInput: MatchInput;
  }
): boolean {
  return context.effectiveEvidenceSnapshotId !== null &&
    analysis.evidenceSnapshotId === context.effectiveEvidenceSnapshotId &&
    context.matchInput.reviewedEvidence !== context.reviewedEvidence &&
    analysis.inputHash === currentJobMatchInputHash({ ...context.matchInput, reviewedEvidence: context.reviewedEvidence });
}

export function buildCurrentJobMatchContext(input: {
  job: MatchInput["job"] & {
    currentEvidenceSnapshotId: string | null;
    evidenceSnapshotGeneration: number;
    currentEvidenceSnapshot?: {
      id: string;
      resumeId: string;
      sourceResumeUpdatedAt: Date;
      snapshotHash: string;
      reviewPayload: unknown;
    } | null;
  };
  resume: (NonNullable<MatchInput["resume"]> & { id: string; updatedAt: Date }) | null;
  profile: MatchInput["profile"];
}) {
  const evidence = resolveCurrentReviewedEvidence(input.job, input.resume);
  return {
    ...evidence,
    matchInput: buildCurrentJobMatchInput({
      job: input.job,
      resume: input.resume,
      profile: input.profile,
      reviewedEvidence: evidence.reviewedEvidence,
      evidenceSnapshotGeneration: input.job.evidenceSnapshotGeneration
    })
  };
}

export async function readCurrentJobMatchSources(userId: string) {
  const [resume, profile] = await Promise.all([
    prisma.resume.findFirst({
      where: { userId, isMaster: true },
      orderBy: { updatedAt: "desc" },
      select: JOB_MATCH_RESUME_SELECT
    }),
    prisma.userProfile.findUnique({ where: { userId }, select: JOB_MATCH_PROFILE_SELECT })
  ]);
  return { resume, profile };
}

export function hasCurrentJobMatchAnalysis(
  value: {
    currentEvidenceSnapshotId?: string | null;
    currentEvidenceSourceValid?: boolean;
    aiAnalyses?: readonly {
      inputHash?: string | null;
      evidenceSnapshotId?: string | null;
    }[] | null;
  },
  input: MatchInput
) {
  const expectedHash = currentJobMatchInputHash(input);
  const currentSnapshotId = value.currentEvidenceSnapshotId ?? null;
  const currentEvidenceSourceValid = value.currentEvidenceSourceValid ?? true;
  return Array.isArray(value.aiAnalyses) && value.aiAnalyses.some((analysis) =>
    analysis.inputHash === expectedHash && isEvidenceBindingCurrent({
      currentEvidenceSnapshotId: currentSnapshotId,
      currentEvidenceSourceValid,
      artifactEvidenceSnapshotId: analysis.evidenceSnapshotId ?? null,
    }));
}

export type CurrentJobMatchBasis = "REVIEWED_EVIDENCE" | "NOTHING_TO_ADD";

type CurrentJobMatchContextInput = Parameters<typeof buildCurrentJobMatchContext>[0];
type CurrentJobMatchSnapshot = NonNullable<CurrentJobMatchContextInput["job"]["currentEvidenceSnapshot"]>;

// The one rule for whether a saved JOB_MATCH answer is current for the evidence in force. The job
// page, Prepare (its gate and the recheck after capture), the applications export and résumé
// tailoring's protected citations all use it.
//
// REVIEWED_EVIDENCE  bound to the current reviewed snapshot, on exactly the input we'd send now.
// NOTHING_TO_ADD     the current snapshot reviewed exactly this unbound answer and added no lines,
//                    and the answer's input equals the unreviewed input one generation earlier.
//                    Gemini saw exactly what the review left in force (the gaps it left open were
//                    gaps in that answer too), so a second paid score would be asked the same
//                    question. Saving a new review against such an answer is still refused.
// A score on lines from before they were linked (scoredOnUnlinkedLines) is neither: it asks for an update.
export function currentJobMatchBasis(input: {
  job: CurrentJobMatchContextInput["job"] & {
    currentEvidenceSnapshot?: (CurrentJobMatchSnapshot & { reviewedAnalysisId?: string | null }) | null;
  };
  resume: CurrentJobMatchContextInput["resume"];
  profile: MatchInput["profile"];
  analysis: { id?: string; inputHash?: string | null; evidenceSnapshotId?: string | null } | null | undefined;
  // Pass the context when the caller already built it for this job, résumé and profile.
  context?: ReturnType<typeof buildCurrentJobMatchContext>;
}): CurrentJobMatchBasis | null {
  const { job, resume, profile, analysis } = input;
  if (!analysis?.inputHash) return null;
  const context = input.context ?? buildCurrentJobMatchContext({ job, resume, profile });
  if (hasCurrentJobMatchAnalysis({
    currentEvidenceSnapshotId: job.currentEvidenceSnapshotId,
    currentEvidenceSourceValid: context.currentEvidenceSourceValid,
    aiAnalyses: [analysis]
  }, context.matchInput)) {
    return "REVIEWED_EVIDENCE";
  }
  if (
    context.effectiveEvidenceSnapshotId !== null &&
    context.reviewedEvidence?.facts.length === 0 &&
    analysis.id !== undefined &&
    job.currentEvidenceSnapshot?.reviewedAnalysisId === analysis.id &&
    (analysis.evidenceSnapshotId ?? null) === null &&
    job.evidenceSnapshotGeneration > 0 &&
    analysis.inputHash === currentJobMatchInputHash(buildCurrentJobMatchInput({
      job,
      resume,
      profile,
      reviewedEvidence: null,
      evidenceSnapshotGeneration: job.evidenceSnapshotGeneration - 1
    }))
  ) {
    return "NOTHING_TO_ADD";
  }
  return null;
}

type DenormalizedJobMatchFields = {
  overallFitScore: number | null;
  confidenceScore: number | null;
  matchRecommendation: string | null;
  keyMatchReason: string | null;
  missingKeywords: string[];
  supportedKeywords: string[];
  concerns: string[];
  suggestedResumeAngle: string | null;
  suggestedCoverLetterAngle: string | null;
};

export function currentJobMatchFields<T extends DenormalizedJobMatchFields>(job: T, isCurrent: boolean): T {
  if (isCurrent) return job;
  return {
    ...job,
    overallFitScore: null,
    confidenceScore: null,
    matchRecommendation: null,
    keyMatchReason: null,
    missingKeywords: [],
    supportedKeywords: [],
    concerns: [],
    suggestedResumeAngle: null,
    suggestedCoverLetterAngle: null
  };
}
