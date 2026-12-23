import { createHash } from "node:crypto";

import type { Prisma } from "@prisma/client";

import type { ApplicationDetailsView } from "@/lib/application-details";
import { loadApplicationDetails } from "@/lib/application-details-store";
import type { ApplicationRunDto, AutomationPolicyDto } from "@/lib/application-runs/contracts";
import { isHostBlocked } from "@/lib/application-runs/host-policy";
import { isApplicationAutomationEnabled } from "@/lib/application-runs/policy";
import { getCurrentApplicationRun, readAutomationPolicy } from "@/lib/application-runs/service";
import { checkApplyPage, type ApplyPageStatus } from "@/lib/apply-page/apply-page-check";
import { deriveApplyProgress, type ApplyProgress, type ApplyProgressInput } from "@/lib/apply-page/apply-progress";
import { attachedDocumentState, type AttachedDocument } from "@/lib/apply-page/attached-documents";
import { loadWrittenLimits, type WrittenLimits } from "@/lib/apply-page/load-written-limits";
import { isPreparedAndUnfilled, preparedRunOutOfDate } from "@/lib/apply-page/prepared-run-currentness";
import { buildReadyList, type ReadyLine } from "@/lib/apply-page/ready-list";
import { isSupportedApplicationHost } from "@/lib/browser-extension/targets";
import type { FitEstimateBasis } from "@/lib/jobs/fit-estimate";
import type { JobDetail } from "@/lib/jobs/job-detail";
import { prisma } from "@/lib/prisma";

// Statuses from APPLIED on mean the user has applied; SAVED, INTERESTED (and ARCHIVED) do not.
const NOT_APPLIED_STATUSES = new Set(["SAVED", "INTERESTED", "ARCHIVED"]);

export type ApplyProgressFacts = {
  hasMasterResume: boolean;
  estimateBasis: FitEstimateBasis | null;
  /** Saved lines that one more step-2 save would store by requirement (EvidenceCorrectionReview.savedLinesToLink). */
  linesToLink?: boolean;
  application: { status: string; resumeVersionId: string | null; coverLetterVersionId: string | null } | null;
  /** The attached documents against Prepare's readiness rule: only "ready" counts as attached. */
  documents: AttachedDocuments;
  coverRequired: boolean;
  automationAvailable: boolean;
  run: { state: string } | null;
  /** The prepared run's documents or the job's link changed after Prepare (preparedRunOutOfDate). */
  runOutOfDate: boolean;
  /** The host Apply opens: the run's once one exists, else the job's apply link. */
  applyHost: string | null;
};

export type AttachedDocuments = { resume: AttachedDocument; cover: AttachedDocument };

/** Pure mapping from loaded facts to progress, so tests need no database. */
export function applyProgressFromFacts(facts: ApplyProgressFacts): ApplyProgress {
  return deriveApplyProgress(applyProgressInputFromFacts(facts));
}

/** The inputs behind a job's progress; the Apply page re-derives with a fresher run from them. */
export function applyProgressInputFromFacts(facts: ApplyProgressFacts): ApplyProgressInput {
  return {
    hasMasterResume: facts.hasMasterResume,
    // An out-of-date score is shown, but step 1 stays current to update it.
    hasCurrentMatch: facts.estimateBasis !== null && facts.estimateBasis !== "OUT_OF_DATE",
    matchOutOfDate: facts.estimateBasis === "OUT_OF_DATE",
    reviewSaved: facts.estimateBasis === "REVIEWED_EVIDENCE" && !facts.linesToLink,
    resumeAttached: facts.documents.resume === "ready",
    coverAttached: facts.documents.cover === "ready",
    coverRequired: facts.coverRequired,
    automationAvailable: facts.automationAvailable,
    run: facts.run ? { state: facts.run.state, companionState: null } : null,
    runOutOfDate: facts.runOutOfDate,
    siteSupported: isSupportedApplicationHost(facts.applyHost ?? ""),
    applyHost: facts.applyHost ?? "",
    applied: facts.application ? !NOT_APPLIED_STATUSES.has(facts.application.status) : false
  };
}

/** What step 4 (Prepare) shows: the ready list, the host it asks about, the Fill mode and the run. */
export type PrepareStepState = {
  /** The run's host once a current run exists, else the host the job's apply link gives ("" when none is usable). */
  applyHost: string;
  /** The extension can fill forms on that host. */
  siteSupported: boolean;
  readyList: ReadyLine[];
  fillMode: AutomationPolicyDto["mode"];
  run: { id: string; state: string; blockingReason: string | null; errorCategory: string | null } | null;
  /** The run is prepared, but its documents or the job's link changed since: step 4 offers Prepare again. */
  runOutOfDate: boolean;
  /** The employer's form page answered 404 or 410: step 4 can't prepare and step 5 has no Apply. */
  applyPageGone: boolean;
};

export type PrepareStepFacts = {
  jobApplyHost: string | null;
  estimate: { score: number; basis: string } | null;
  documents: AttachedDocuments;
  policy: Pick<AutomationPolicyDto, "mode" | "coverLetterRequired" | "blockedHosts">;
  run: Pick<ApplicationRunDto, "id" | "state" | "applyHost" | "blockingReason" | "errorCategory"> | null;
  runOutOfDate: boolean;
  applyPageGone?: boolean;
  details: Pick<ApplicationDetailsView, "fields" | "confirmedCount" | "missingRequired">;
};

/**
 * Pure mapping from loaded facts to step 4's state. The ready list mirrors Prepare's own gates: the
 * fit of the match bound to the saved review (the only match Prepare accepts) against D040's fixed
 * A-or-B rule, the attached documents, the policy's cover-letter rule and block list, and the Fill
 * mode. The policy's stored minimums aren't read, and confidence isn't a gate.
 */
export function prepareStateFromFacts(facts: PrepareStepFacts): PrepareStepState {
  // Prepare again makes a new run, for where the job's link leads now.
  const applyHost = (facts.runOutOfDate ? facts.jobApplyHost ?? facts.run?.applyHost : facts.run?.applyHost ?? facts.jobApplyHost) ?? "";
  return {
    applyHost,
    siteSupported: isSupportedApplicationHost(applyHost),
    fillMode: facts.policy.mode,
    run: facts.run
      ? { id: facts.run.id, state: facts.run.state, blockingReason: facts.run.blockingReason, errorCategory: facts.run.errorCategory }
      : null,
    runOutOfDate: facts.runOutOfDate,
    applyPageGone: facts.applyPageGone ?? false,
    readyList: buildReadyList({
      fitScore: facts.estimate?.score ?? null,
      hasCurrentMatch: facts.estimate?.basis === "REVIEWED_EVIDENCE",
      resume: facts.documents.resume,
      cover: facts.documents.cover,
      coverRequired: facts.policy.coverLetterRequired,
      fillMode: facts.policy.mode,
      hostBlocked: applyHost !== "" && isHostBlocked(applyHost, facts.policy),
      applyPageGone: facts.applyPageGone ?? false,
      details: { confirmed: facts.details.confirmedCount, total: facts.details.fields.length, missing: facts.details.missingRequired }
    })
  };
}

// What Prepare captured on the run, to compare with what is attached now.
const CAPTURED_DOCUMENTS_SELECT = {
  resumeVersionId: true,
  resumeContentHash: true,
  coverLetterVersionId: true,
  coverLetterContentHash: true,
  resumeVersion: { select: { fullText: true } },
  coverLetterVersion: { select: { content: true } }
} as const satisfies Prisma.ApplicationRunSelect;

// The same SHA-256 of the text that Prepare records and Fill checks.
function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

// Whether the user's prepared (and not yet filled) run still matches the job and its documents now.
async function loadRunOutOfDate(
  userId: string,
  run: { id: string; state: string; applyHost: string | null } | null,
  jobApplyHost: string | null,
  application: { resumeVersionId: string | null; coverLetterVersionId: string | null } | null,
  documents: AttachedDocuments
): Promise<boolean> {
  if (!run || !application || !isPreparedAndUnfilled(run.state)) return false;
  const captured = await prisma.applicationRun.findFirst({ where: { id: run.id, userId }, select: CAPTURED_DOCUMENTS_SELECT });
  if (!captured) return false;
  return preparedRunOutOfDate({
    state: run.state,
    resumeVersionId: captured.resumeVersionId,
    resumeContentHash: captured.resumeContentHash,
    coverLetterVersionId: captured.coverLetterVersionId,
    coverLetterContentHash: captured.coverLetterContentHash,
    currentResumeHash: captured.resumeVersion ? hashText(captured.resumeVersion.fullText) : null,
    currentCoverLetterHash: captured.coverLetterVersion ? hashText(captured.coverLetterVersion.content) : null,
    applyHost: run.applyHost,
    jobApplyHost
  }, application, documents);
}

// The application, policy and current run behind a job's progress, and the progress itself.
async function loadProgressFacts(userId: string, detail: JobDetail) {
  const application = detail.application
    ? await prisma.application.findFirst({
        where: { id: detail.application.id, userId },
        select: { status: true, resumeVersionId: true, coverLetterVersionId: true }
      })
    : null;
  const [policy, run] = await Promise.all([
    readAutomationPolicy(userId),
    detail.application && application ? getCurrentApplicationRun(userId, detail.application.id) : Promise.resolve(null)
  ]);
  // Readiness of what is attached now, from the job's own versions (the readiness Prepare checks).
  const documents: AttachedDocuments = {
    resume: attachedDocumentState(application?.resumeVersionId, detail.resumeVersions),
    cover: attachedDocumentState(application?.coverLetterVersionId, detail.coverLetters)
  };
  const runOutOfDate = await loadRunOutOfDate(userId, run, detail.applyHost, application, documents);
  const progressFacts: ApplyProgressFacts = {
    hasMasterResume: detail.sourceText.trim().length > 0,
    estimateBasis: detail.estimate?.basis ?? null,
    linesToLink: (detail.evidenceReview?.savedLinesToLink ?? 0) > 0,
    application,
    documents,
    coverRequired: policy.coverLetterRequired,
    automationAvailable: isApplicationAutomationEnabled(),
    run,
    runOutOfDate,
    applyHost: run?.applyHost ?? detail.applyHost
  };
  return { documents, policy, run, runOutOfDate, progress: applyProgressFromFacts(progressFacts), progressInput: applyProgressInputFromFacts(progressFacts) };
}

/** The one server-side place that works out which Apply step a job is on (job page and Apply page). */
export async function loadApplyProgress(userId: string, detail: JobDetail): Promise<ApplyProgress> {
  return (await loadProgressFacts(userId, detail)).progress;
}

// The facts, and whether the page Apply would open is gone: the prepared run's own form, else the
// job's link. Not checked once the user has applied (step 6 means done): a closed posting is expected.
async function loadFactsAndApplyPage(
  userId: string,
  detail: JobDetail,
  jobApplyUrl: string | null,
  checkPage: (url: string | null) => Promise<ApplyPageStatus>
) {
  const facts = await loadProgressFacts(userId, detail);
  if (facts.progress.current === 6) return { ...facts, applyPageGone: false };
  const applyPageGone = (await checkPage(facts.run?.applyUrlSnapshot ?? jobApplyUrl)) === "gone";
  return { ...facts, applyPageGone };
}

/**
 * The Apply page's server state: its progress, whether the account's policy requires a cover
 * letter (Prepare blocks without one), which is step 3's default for "Include a cover letter", and
 * step 4's ready list and run, and step 5's length limits once the run is filled. Only this page
 * checks that the employer's form page still answers (jobApplyUrl is the job's own link, used until
 * a run is prepared).
 */
export async function loadApplyPageState(
  userId: string,
  detail: JobDetail,
  jobApplyUrl: string | null = null,
  checkPage: (url: string | null) => Promise<ApplyPageStatus> = checkApplyPage
): Promise<{ progress: ApplyProgress; progressInput: ApplyProgressInput; coverLetterRequired: boolean; prepare: PrepareStepState; writtenLimits: WrittenLimits | null }> {
  const [facts, details] = await Promise.all([
    loadFactsAndApplyPage(userId, detail, jobApplyUrl, checkPage),
    loadApplicationDetails(userId)
  ]);
  const { documents, policy, run, runOutOfDate, applyPageGone } = facts;
  const progressInput: ApplyProgressInput = { ...facts.progressInput, applyPageGone };
  const progress = deriveApplyProgress(progressInput);
  const prepare = prepareStateFromFacts({
    jobApplyHost: detail.applyHost,
    estimate: detail.estimate,
    documents,
    policy,
    run,
    runOutOfDate,
    applyPageGone,
    details
  });
  const writtenLimits = run?.state === "READY_FOR_USER_SUBMISSION" ? await loadWrittenLimits(userId, run.id) : null;
  return { progress, progressInput, coverLetterRequired: policy.coverLetterRequired, prepare, writtenLimits };
}
