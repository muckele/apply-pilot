import { createHash } from "node:crypto";

import { type JobCoverLetterOption, type JobResumeVersionOption } from "@/components/job-document-workspace";
import { readTailoredResumeLeftOut, readTailoredResumeReversions } from "@/lib/ai/tailored-resume-keep-rule";
import { parseJobApplicationTarget } from "@/lib/application-runs/host-policy";
import { loadApplyReturnState } from "@/lib/applications/apply-return-service";
import { formatApplicationStatus } from "@/lib/applications/pipeline";
import { buildDocumentReviewView } from "@/lib/documents/document-review";
import type { ResumeFormat } from "@/lib/documents/resume-format";
import { buildEvidenceCorrectionReview, earlierReviewOutputFor } from "@/lib/jobs/evidence-correction-review";
import {
  acceptedEvidenceFactsFromSnapshot,
  CURRENT_EVIDENCE_SNAPSHOT_SELECT
} from "@/lib/jobs/evidence-snapshot-contracts";
import {
  CURRENT_JOB_MATCH_ANALYSIS_WHERE,
  JOB_MATCH_PROFILE_SELECT,
  buildCurrentJobMatchContext,
  currentJobMatchInputHash,
  hasCurrentJobMatchAnalysis,
  scoredOnUnlinkedLines
} from "@/lib/jobs/current-job-match";
import { resolveFitEstimate } from "@/lib/jobs/fit-estimate";
import { buildEstimateView, buildJobDetailView } from "@/lib/jobs/job-page-view";
import { buildRequirementChecklist } from "@/lib/jobs/requirement-checklist";
import { prisma } from "@/lib/prisma";
import { suggestSavedAnswers } from "@/lib/saved-answers/suggest";

// How many earlier scores step 2 reads to avoid re-asking a requirement one found on the résumé.
const EARLIER_SCORES_READ = 5;
// The newest saved answers step 2 looks through (D041).
const SAVED_ANSWERS_READ = 200;

function readConfidenceScore(output: unknown): number | null {
  if (typeof output !== "object" || output === null) return null;
  const value = (output as { confidenceScore?: unknown }).confidenceScore;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
}

export async function loadJobDetail(userId: string, id: string) {

  const [job, masterResume, profile, resumeVersions, coverLetters, application, contacts, matchAnalyses, savedAnswers] = await Promise.all([
    prisma.jobPosting.findFirst({
      where: { id, userId },
      include: {
        currentEvidenceSnapshot: {
          select: { ...CURRENT_EVIDENCE_SNAPSHOT_SELECT, reviewedAnalysisId: true, reviewedAnalysis: { select: { output: true } } }
        }
      }
    }),
    prisma.resume.findFirst({
      where: { userId, isMaster: true },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        updatedAt: true,
        rawText: true,
        summary: true,
        skills: true,
        achievements: true,
        workHistory: true,
        projects: true,
        education: true,
        certifications: true
      }
    }),
    prisma.userProfile.findUnique({ where: { userId }, select: JOB_MATCH_PROFILE_SELECT }),
    prisma.resumeVersion.findMany({
      where: { userId, jobPostingId: id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        title: true,
        summary: true,
        fullText: true,
        template: true, pageSize: true, fontFamily: true, accentColor: true, fontSize: true, lineSpacing: true,
        atsCompatibility: true,
        jobFitScore: true,
        evidenceSnapshotId: true,
        metadata: true,
        createdAt: true
      }
    }),
    prisma.generatedDocument.findMany({
      where: { userId, jobPostingId: id, type: "COVER_LETTER" },
      orderBy: { createdAt: "desc" },
      select: { id: true, title: true, content: true, evidenceSnapshotId: true, metadata: true, createdAt: true }
    }),
    prisma.application.findUnique({
      where: { userId_jobPostingId: { userId, jobPostingId: id } },
      select: { id: true, status: true, resumeVersionId: true, coverLetterVersionId: true }
    }),
    prisma.contact.findMany({
      where: { userId, jobPostingId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, name: true, email: true, role: true, profileUrl: true, notes: true }
    }),
    // The latest score, and a few earlier ones for step 2 (earlierMatchOutputs).
    prisma.aIAnalysis.findMany({
      where: { userId, jobPostingId: id, ...CURRENT_JOB_MATCH_ANALYSIS_WHERE },
      orderBy: { createdAt: "desc" },
      take: EARLIER_SCORES_READ + 1,
      select: { id: true, inputHash: true, model: true, promptVersion: true, evidenceSnapshotId: true, output: true, createdAt: true }
    }),
    prisma.applicationAnswer.findMany({
      where: { userId, category: "EXPERIENCE", isActive: true, sensitive: false },
      orderBy: { updatedAt: "desc" },
      take: SAVED_ANSWERS_READ,
      select: { id: true, question: true, answer: true, skills: true, updatedAt: true }
    })
  ]);
  const matchAnalysis = matchAnalyses[0] ?? null;

  if (!job) return null;
  const applyReturn = await loadApplyReturnState(prisma, { userId, application });

  const context = buildCurrentJobMatchContext({ job, resume: masterResume, profile });
  const matchInput = context.matchInput;
  // Unchanged review rules: a gap review may be saved only against the current analysis, or
  // against the unreviewed baseline analysis when no reviewed evidence is in force.
  const currentAnalysis = hasCurrentJobMatchAnalysis({
    currentEvidenceSnapshotId: job.currentEvidenceSnapshotId,
    currentEvidenceSourceValid: context.currentEvidenceSourceValid,
    aiAnalyses: matchAnalysis ? [matchAnalysis] : []
  }, matchInput)
    ? matchAnalysis
    : null;
  const baselineReviewAnalysis = matchAnalysis?.evidenceSnapshotId === context.effectiveEvidenceSnapshotId &&
    matchAnalysis.inputHash === currentJobMatchInputHash(matchInput)
    ? matchAnalysis
    : null;
  // Also a score on the saved review from before its lines were linked: saving the review against
  // it is how older lines get stored by requirement (the save accepts the same rule).
  const unlinkedReviewAnalysis = matchAnalysis && scoredOnUnlinkedLines(matchAnalysis, context) ? matchAnalysis : null;
  const reviewAnalysis = currentAnalysis ?? baselineReviewAnalysis ?? unlinkedReviewAnalysis;
  // Display only (lib/jobs/fit-estimate.ts): which saved analysis the page may show, and why.
  const estimate = resolveFitEstimate({
    job,
    resume: masterResume,
    profile,
    latestAnalysis: matchAnalysis,
    currentSnapshotReviewedAnalysisId: job.currentEvidenceSnapshot?.reviewedAnalysisId ?? null
  });
  const checklist = buildRequirementChecklist(job.requirements, estimate?.analysis.output ?? null, { description: job.description });

  const evidenceReview = masterResume
    ? buildEvidenceCorrectionReview({
        jobId: job.id,
        resumeId: masterResume.id,
        resumeUpdatedAt: masterResume.updatedAt.toISOString(),
        resume: masterResume,
        analysisId: reviewAnalysis?.id ?? null,
        analysisInputHash: reviewAnalysis?.inputHash ?? null,
        analysisModel: reviewAnalysis?.model ?? null,
        analysisPromptVersion: reviewAnalysis?.promptVersion ?? null,
        analysisOutput: reviewAnalysis?.output,
        selectedResumeDocumentId: application?.resumeVersionId,
        selectedCoverLetterDocumentId: application?.coverLetterVersionId,
        acceptedFacts: context.effectiveEvidenceSnapshotId && job.currentEvidenceSnapshot
          ? acceptedEvidenceFactsFromSnapshot(job.currentEvidenceSnapshot)
          : [],
        // The same job fields the save rebuilds this review from (lib/jobs/evidence-snapshots.ts).
        job: { requirements: job.requirements, description: job.description },
        earlierReviewOutput: earlierReviewOutputFor(job),
        earlierMatchOutputs: matchAnalyses.slice(1).map((analysis) => analysis.output)
      })
    : null;

  return {
    draftUserKey: createHash("sha256").update(userId).digest("hex").slice(0, 16),
    currentConfidenceScore: readConfidenceScore(currentAnalysis?.output),
    view: buildJobDetailView(job),
    // The host a browser run for this job would target (the same parse run creation uses), or null
    // when the job has no safe HTTPS application link. Shown in the Prepare question; never a URL.
    applyHost: parseJobApplicationTarget(job.applyUrl ?? job.sourceUrl)?.host ?? null,
    estimate: estimate ? buildEstimateView(estimate) : null,
    checklist: { items: checklist.items, counts: checklist.counts },
    hasValidCurrentSnapshot: context.effectiveEvidenceSnapshotId !== null,
    sourceText: masterResume?.rawText ?? "",
    // D031: "evidenceCurrent" is export/packet readiness — exactly generated from current evidence,
    // or edited/legacy with the owner's review covering the saved bytes.
    resumeVersions: resumeVersions.map(({ metadata, ...version }): JobResumeVersionOption => {
      const review = buildDocumentReviewView({
        kind: "RESUME",
        jobBound: true,
        currentEvidenceSnapshotId: job.currentEvidenceSnapshotId,
        currentEvidenceSourceValid: context.currentEvidenceSourceValid,
        artifact: { evidenceSnapshotId: version.evidenceSnapshotId, content: version.fullText, metadata }
      });
      return {
        ...version,
        resumeFormat: { template: version.template as ResumeFormat["template"], pageSize: version.pageSize as ResumeFormat["pageSize"], fontFamily: version.fontFamily as ResumeFormat["fontFamily"], accentColor: version.accentColor, fontSize: version.fontSize, lineSpacing: version.lineSpacing },
        evidenceCurrent: review.exportReady,
        review,
        leftOut: readTailoredResumeLeftOut(metadata),
        reverted: readTailoredResumeReversions(metadata),
        createdAt: version.createdAt.toISOString()
      };
    }),
    coverLetters: coverLetters.map(({ metadata, ...document }): JobCoverLetterOption => {
      const review = buildDocumentReviewView({
        kind: "COVER_LETTER",
        jobBound: true,
        currentEvidenceSnapshotId: job.currentEvidenceSnapshotId,
        currentEvidenceSourceValid: context.currentEvidenceSourceValid,
        artifact: { evidenceSnapshotId: document.evidenceSnapshotId, content: document.content, metadata }
      });
      return {
        ...document,
        evidenceCurrent: review.exportReady,
        review,
        createdAt: document.createdAt.toISOString()
      };
    }),
    // The documents actually attached to the application (the Apply page's step 3 labels and auto-attach).
    application: application
      ? {
          id: application.id,
          statusLabel: formatApplicationStatus(application.status),
          resumeVersionId: application.resumeVersionId,
          coverLetterVersionId: application.coverLetterVersionId
        }
      : null,
    applyReturn,
    contacts,
    salaryTarget: profile ? { min: profile.salaryTargetMin, max: profile.salaryTargetMax } : null,
    evidenceReview,
    savedAnswers: evidenceReview
      ? suggestSavedAnswers(evidenceReview, savedAnswers.map((answer) => ({ ...answer, updatedAt: answer.updatedAt.toISOString() })))
      : []
  };
}

export type JobDetail = NonNullable<Awaited<ReturnType<typeof loadJobDetail>>>;
