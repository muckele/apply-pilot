"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ApplyKit } from "@/components/apply-kit/apply-kit";
import { JobDocumentWorkspace } from "@/components/job-document-workspace";
import { MatchCard } from "@/components/job-workspace/match-card";
import { ScoreJobButton } from "@/components/job-workspace/score-job-button";
import { useInPageConfirm } from "@/components/ui/in-page-confirm";
import { ApplyButton } from "@/components/apply-page/apply-button";
import { BrowserStep } from "@/components/apply-page/browser-step";
import { DocumentsStep } from "@/components/apply-page/documents-step";
import { ExperienceStep } from "@/components/apply-page/experience-step";
import { NowCard } from "@/components/apply-page/now-card";
import { PrepareStep } from "@/components/apply-page/prepare-step";
import { WrittenLimitsList } from "@/components/apply-page/written-limits";
import type { ApplyKitView } from "@/lib/apply-kit/apply-kit-view";
import { useRunProgress } from "@/components/apply-page/use-run-progress";
import { deriveApplyProgress, type ApplyProgress, type ApplyProgressInput } from "@/lib/apply-page/apply-progress";
import type { PrepareStepState } from "@/lib/apply-page/load-apply-progress";
import { APPLY_PAGE_GONE, APPLY_PAGE_GONE_WHY } from "@/lib/apply-page/apply-page-check";
import type { WrittenLimits } from "@/lib/apply-page/load-written-limits";
import { isPreparedAndUnfilled } from "@/lib/apply-page/prepared-run-currentness";
import type { buildDocumentCreationQuote } from "@/lib/jobs/document-creation-quote";
import { experienceDraftKey } from "@/lib/jobs/experience-drafts";
import { B_GRADE_NOTE, gradeLetter, NOT_A_GOOD_FIT } from "@/lib/jobs/grade";
import type { JobDetail } from "@/lib/jobs/job-detail";

export type ApplyPageProps = {
  detail: JobDetail;
  kit: ApplyKitView;
  automationAvailable: boolean;
  progress: ApplyProgress;
  /** The inputs behind `progress`; with them the page re-derives progress as the run moves on. */
  progressInput?: ApplyProgressInput;
  /** The account's policy needs a cover letter (Prepare blocks without one): step 3 ticks it by default. */
  coverLetterRequired: boolean;
  /** Step 4's ready list, host, Fill mode and current run, from the server. */
  prepare: PrepareStepState;
  /** Server-computed values for steps 2 and 3 (they read server env). */
  tailorServer: { quote: ReturnType<typeof buildDocumentCreationQuote>; generationAvailable: boolean };
  /** The canonical origin for the companion's --app-origin (null when the server can't determine one). */
  appOrigin: string | null;
  /** The ticketed /apply-go link for the prepared run (null when the server can't sign one). */
  applyHref?: string | null;
  /** The app runs on this computer. Only then does step 5 offer the terminal companion. */
  runsLocally?: boolean;
  answeredYes?: boolean;
  /** The filled form's length limits (null until the run is filled). */
  writtenLimits?: WrittenLimits | null;
};

// A run the Apply Pilot browser works on: prepared and not finished. Step 5 keeps its start command
// and sign-in code through all of these, so a closed window can always be reopened.
const BROWSER_RUN_STATES: ReadonlySet<string> = new Set(["READY", "REVIEW_REQUIRED", "FILLING", "READY_FOR_USER_SUBMISSION"]);

// D040: Fill works on A and B matches. Confidence is shown, never a gate; a C or D keeps D037's message.
export function matchResultLine(fit: number, confidence: number | null): string | null {
  const letter = gradeLetter(fit);
  if (!letter) return null;
  const head = `${letter} · fit ${fit}${confidence === null ? "" : `, confidence ${confidence}`}.`;
  if (letter === "A") return head;
  return `${head} ${letter === "B" ? B_GRADE_NOTE : NOT_A_GOOD_FIT}`;
}

export function ApplyPage({ detail, kit, automationAvailable, progress: serverProgress, progressInput, prepare, coverLetterRequired, tailorServer, appOrigin, applyHref = null, runsLocally = false, answeredYes = false, writtenLimits = null }: ApplyPageProps) {
  // Saved answers aren't filled in once the application is recorded: a line nobody asked for would
  // hold back the documents that were sent.
  const savedAnswers = kit.canRecordApplied ? detail.savedAnswers : [];
  // Saved answers step 2 fills in (D041) are unsaved lines from the first render on.
  const [pendingFactChanges, setPendingFactChanges] = useState(
    () => !detail.hasValidCurrentSnapshot && savedAnswers.some((answer) => answer.fit !== "none")
  );
  // Pressing Apply also opens "Apply on my own", so the copy-and-paste answers are there without the extension.
  const [applyPressed, setApplyPressed] = useState(false);
  // "Did you apply?" waiting when the page loads (after step 5's Apply, on the next visit or another
  // device): its window lives in the Apply Kit, and a closed section would hide it. Read once, so the
  // section stays open with "Recorded as applied" after the answer.
  const [returnQuestionOnLoad] = useState(() => kit.canRecordApplied && kit.applyReturn.pending !== null);
  const liveRun =useRunProgress(prepare.run?.id ?? null, progressInput?.run ?? null);
  const progress = progressInput && prepare.run ? deriveApplyProgress({ ...progressInput, run: liveRun }) : serverProgress;
  // The run's state as last read (the tab may have been away while the run moved on).
  const runState = liveRun?.state ?? prepare.run?.state ?? null;
  // The length-limit list comes with the page: once the run is filled, or filled again, in the other
  // tab, ask the server for it.
  const router = useRouter();
  const filled = runState === "READY_FOR_USER_SUBMISSION";
  const filledVersion = filled ? liveRun?.stateVersion : undefined;
  const shownVersion = writtenLimits?.stateVersion;
  useEffect(() => {
    if (filledVersion !== undefined && filledVersion !== shownVersion) router.refresh();
  }, [filledVersion, shownVersion, router]);
  const scoreConfirm = useInPageConfirm();
  const hasDocuments = detail.resumeVersions.length > 0 || detail.coverLetters.length > 0;
  const jobId = detail.view.id;
  const result = detail.estimate ? matchResultLine(detail.estimate.score, detail.currentConfidenceScore) : null;
  const matchBoundToReview = detail.estimate?.basis === "REVIEWED_EVIDENCE";
  // Step 3 writes documents only from a finished step 2: the saved review in force and the shown
  // match scored on it, with no unsaved lines. So step 3 never saves a review itself.
  const documentsBlockedReason = !detail.evidenceReview
    ? "Add your master résumé first, so Apply Pilot has facts to work from."
    : pendingFactChanges
      ? "Update my score in step 2 first, so your documents include your new lines."
      : !matchBoundToReview || !detail.hasValidCurrentSnapshot || detail.evidenceReview.savedLinesToLink > 0
        ? "Update my score in step 2 first, so your documents use your reviewed lines."
        : null;

  return (
    <div className="product-page product-page-themed job-workspace apply-page" data-apply-page>
      <NowCard progress={progress} />

      <section id="step-1" className="job-section" aria-label="Your match">
        <MatchCard
          jobId={jobId}
          estimate={detail.estimate}
          checklist={detail.checklist}
          scoreButton={
            <>
              <ScoreJobButton
                jobId={jobId}
                label={detail.estimate?.basis === "OUT_OF_DATE" ? "Update my score" : "Check my match"}
                confirm={scoreConfirm.confirmFn}
                maximumMicros={tailorServer.quote?.jobMatchMicros}
              />
              {scoreConfirm.dialog}
            </>
          }
        />
        {result ? <p className="job-card-copy" data-match-result>{result}</p> : null}
      </section>

      <section id="step-2" className="job-card job-section" aria-labelledby="experience-heading">
        <h2 id="experience-heading" tabIndex={-1} className="job-section-title">Your experience</h2>
        {detail.evidenceReview ? (
          <ExperienceStep
            jobId={jobId}
            review={detail.evidenceReview}
            hasValidCurrentSnapshot={detail.hasValidCurrentSnapshot}
            matchBoundToReview={matchBoundToReview}
            quote={tailorServer.quote}
            draftKey={experienceDraftKey(detail.draftUserKey, jobId)}
            generationAvailable={tailorServer.generationAvailable}
            savedAnswers={savedAnswers}
            onPendingChanges={setPendingFactChanges}
          />
        ) : (
          <p className="job-note">
            Apply Pilot needs your master résumé before it can compare it with this job.{" "}
            <Link className="job-inline-link" href="/resumes">Add your résumé</Link>
          </p>
        )}
      </section>

      <section id="step-3" aria-labelledby="documents-step-heading">
        <div className="job-card job-section">
          <h2 id="documents-step-heading" tabIndex={-1} className="job-section-title">Your documents</h2>
          <DocumentsStep
            jobId={jobId}
            applicationId={detail.application?.id ?? null}
            quote={tailorServer.quote}
            generationAvailable={tailorServer.generationAvailable}
            coverByDefault={coverLetterRequired}
            resumes={kit.resumes}
            coverLetters={kit.coverLetters}
            attached={{ resumeId: detail.application?.resumeVersionId ?? null, coverId: detail.application?.coverLetterVersionId ?? null }}
            letter={gradeLetter(detail.estimate?.score)}
            blockedReason={documentsBlockedReason}
            // Once applied (or archived), what's attached is the record and stays as it is.
            attachable={kit.canRecordApplied}
          />
        </div>
        {hasDocuments ? (
          <div id="apply-documents" className="job-card job-section">
            <h2 id="documents-heading" tabIndex={-1} className="job-section-title">Review and edit</h2>
            <p className="job-card-copy">Read each document, edit anything you like, and download it. Your own edits are marked as yours; changed facts are flagged for you to confirm before export.</p>
            {pendingFactChanges ? (
              <p role="status" className="job-message job-message-info">Step 2 has lines these documents don&apos;t include yet. Update your score, then write new versions to use them; export waits until then.</p>
            ) : null}
            <div className="application-review-workspace job-documents">
              <JobDocumentWorkspace resumeVersions={detail.resumeVersions} coverLetters={detail.coverLetters} evidenceInvalidated={pendingFactChanges} />
            </div>
          </div>
        ) : null}
      </section>

      <section id="step-4" className="job-card job-section" aria-labelledby="prepare-heading">
        <h2 id="prepare-heading" tabIndex={-1} className="job-section-title">Prepare</h2>
        {!automationAvailable ? (
          <p className="job-note">Assisted apply isn&apos;t switched on for this server, so there&apos;s nothing to prepare here. You can still apply on your own below.</p>
        ) : !kit.canRecordApplied ? (
          <p className="job-note">This application is already recorded, so there&apos;s nothing to prepare.</p>
        ) : (
          <PrepareStep
            applicationId={detail.application?.id ?? null}
            applyHost={prepare.applyHost}
            readyList={prepare.readyList}
            fillMode={prepare.fillMode}
            run={prepare.run}
            runOutOfDate={prepare.runOutOfDate}
          />
        )}
      </section>

      <section id="step-5" className="job-card job-section" aria-labelledby="browser-heading">
        <h2 id="browser-heading" tabIndex={-1} className="job-section-title">Apply</h2>
        {prepare.applyPageGone ? (
          <p className="job-note">{APPLY_PAGE_GONE} {APPLY_PAGE_GONE_WHY}</p>
        ) : prepare.runOutOfDate && isPreparedAndUnfilled(runState) ? (
          <p className="job-note">Your résumé, cover letter or this job&apos;s link changed after Prepare. Press Prepare again in step 4, then come back here.</p>
        ) : prepare.run && runState !== null && BROWSER_RUN_STATES.has(runState) ? (
          <>
            {applyHref ? (
              <ApplyButton href={applyHref} jobId={jobId} siteSupported={prepare.siteSupported} applyHost={prepare.applyHost} onOpened={() => setApplyPressed(true)} />
            ) : runsLocally ? (
              <BrowserStep appOrigin={appOrigin} runId={prepare.run.id} />
            ) : (
              <p className="job-note">Apply Pilot can&apos;t open this form right now. Use Apply on my own below.</p>
            )}
            {applyHref && runsLocally ? (
              <details className="job-disclosure">
                <summary>Or use the Apply Pilot browser from a terminal</summary>
                <BrowserStep appOrigin={appOrigin} runId={prepare.run.id} />
              </details>
            ) : null}
          </>
        ) : (
          <p className="job-note">After Prepare, you can apply from here.</p>
        )}
        {filled && writtenLimits ? <WrittenLimitsList lines={writtenLimits.lines} /> : null}
      </section>

      {/* Open when it's the way to apply (from "Choose what I sent", without application automation, or
          after Apply), or when "Did you apply?" is waiting. */}
      <details className="job-card job-disclosure" open={answeredYes || progress.applyOnYourOwn || applyPressed || returnQuestionOnLoad || undefined}>
        <summary>Apply on my own</summary>
        <ApplyKit view={kit} answeredYes={answeredYes} />
      </details>
    </div>
  );
}
