import type { MatchInput } from "@/lib/ai/job-match";
import { JOB_MATCH_PROMPT_VERSION } from "@/lib/ai/job-match-version";
import {
  buildCurrentJobMatchContext,
  buildCurrentJobMatchInput,
  currentJobMatchInputHash,
  hasCurrentJobMatchAnalysis,
  scoredOnUnlinkedLines
} from "@/lib/jobs/current-job-match";
import { validFitScore } from "@/lib/jobs/fit-presentation";

// Display-only: which saved JOB_MATCH analysis the job page and feed may show as Apply Pilot's
// estimate, and on what basis. It never makes an analysis "current" for saving a review,
// generating, exporting or recording documents; those keep using hasCurrentJobMatchAnalysis and
// the evidence-snapshot bindings unchanged.
//
// REVIEWED_EVIDENCE           current under the existing rule (bound to the current reviewed snapshot).
// MASTER_RESUME               no usable snapshot yet, and the analysis input hash equals the input we
//                             would send now (same job, résumé, profile, generation, no reviewed facts).
// MASTER_RESUME_NO_NEW_FACTS  the current snapshot reviewed exactly this unreviewed analysis and added
//                             no facts, and the analysis input still equals the unreviewed input one
//                             generation earlier. The estimate stays honest, but it cannot back a new
//                             review save (the server would reject it as stale), so it is not reviewable.
// REVIEWED_EVIDENCE_LINES_UNLINKED  bound to the current snapshot, and its input equals today's except
//                             that the saved lines now name the requirement each answers (2026-12-08).
//                             The score predates that, so it is shown, but it isn't current and asks
//                             for an update. A review may still be saved against it
//                             (scoredOnUnlinkedLines), so it is reviewable.
// OUT_OF_DATE                 any other score on the current prompt: the lines, résumé, profile or
//                             job changed since. It is shown labelled out of date with Update my
//                             score, instead of "Not scored" (production 2026-12-11: saving one
//                             more line hid an 84 on every page). Never current, never reviewable.
export type FitEstimateBasis =
  | "REVIEWED_EVIDENCE"
  | "MASTER_RESUME"
  | "MASTER_RESUME_NO_NEW_FACTS"
  | "REVIEWED_EVIDENCE_LINES_UNLINKED"
  | "OUT_OF_DATE";

type EstimateJob = Parameters<typeof buildCurrentJobMatchContext>[0]["job"];
type EstimateResume = Parameters<typeof buildCurrentJobMatchContext>[0]["resume"];

export type FitEstimateAnalysis = {
  id: string;
  inputHash: string | null;
  evidenceSnapshotId: string | null;
  output: unknown;
  createdAt: Date;
};

export type FitEstimate<T extends FitEstimateAnalysis = FitEstimateAnalysis> = {
  analysis: T;
  score: number;
  basis: FitEstimateBasis;
  isCurrent: boolean;
  reviewable: boolean;
};

function currentOutputScore(output: unknown): number | null {
  if (typeof output !== "object" || output === null || Array.isArray(output)) return null;
  const record = output as Record<string, unknown>;
  if (record.contractVersion !== "3" || record.promptVersion !== JOB_MATCH_PROMPT_VERSION) return null;
  return validFitScore(record.overallFitScore);
}

export function resolveFitEstimate<T extends FitEstimateAnalysis>(input: {
  job: EstimateJob;
  resume: EstimateResume;
  profile: MatchInput["profile"];
  latestAnalysis: T | null;
  currentSnapshotReviewedAnalysisId: string | null;
}): FitEstimate<T> | null {
  const analysis = input.latestAnalysis;
  if (!analysis?.inputHash) return null;
  const score = currentOutputScore(analysis.output);
  if (score === null) return null;

  const context = buildCurrentJobMatchContext({ job: input.job, resume: input.resume, profile: input.profile });
  if (hasCurrentJobMatchAnalysis({
    currentEvidenceSnapshotId: input.job.currentEvidenceSnapshotId,
    currentEvidenceSourceValid: context.currentEvidenceSourceValid,
    aiAnalyses: [analysis]
  }, context.matchInput)) {
    return { analysis, score, basis: "REVIEWED_EVIDENCE", isCurrent: true, reviewable: true };
  }

  if (scoredOnUnlinkedLines(analysis, context)) {
    return { analysis, score, basis: "REVIEWED_EVIDENCE_LINES_UNLINKED", isCurrent: false, reviewable: true };
  }

  if (
    context.effectiveEvidenceSnapshotId === null &&
    analysis.evidenceSnapshotId === null &&
    analysis.inputHash === currentJobMatchInputHash(context.matchInput)
  ) {
    return { analysis, score, basis: "MASTER_RESUME", isCurrent: false, reviewable: true };
  }

  if (
    context.effectiveEvidenceSnapshotId !== null &&
    context.reviewedEvidence?.facts.length === 0 &&
    input.currentSnapshotReviewedAnalysisId === analysis.id &&
    analysis.evidenceSnapshotId === null &&
    input.job.evidenceSnapshotGeneration > 0 &&
    analysis.inputHash === currentJobMatchInputHash(buildCurrentJobMatchInput({
      job: input.job,
      resume: input.resume,
      profile: input.profile,
      reviewedEvidence: null,
      evidenceSnapshotGeneration: input.job.evidenceSnapshotGeneration - 1
    }))
  ) {
    return { analysis, score, basis: "MASTER_RESUME_NO_NEW_FACTS", isCurrent: false, reviewable: false };
  }

  return { analysis, score, basis: "OUT_OF_DATE", isCurrent: false, reviewable: false };
}
