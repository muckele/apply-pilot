import { Check, Minus, X } from "lucide-react";

import { ScoreJobButton } from "@/components/job-workspace/score-job-button";
import type { ChecklistView, EstimateView } from "@/lib/jobs/job-view-types";
import { shownOnlyByYourLines, summarizeChecklist, topChecklistItems, type ChecklistItem, type ChecklistStatus } from "@/lib/jobs/requirement-checklist";

export function fitTier(score: number) {
  return score >= 75 ? "high" : score >= 55 ? "medium" : "low";
}

export function FitBadge({ score, compact = false, outOfDate = false }: { score: number | null; compact?: boolean; outOfDate?: boolean }) {
  if (score === null) {
    return <span className="job-fit job-fit-none" title="Not scored yet">Not scored</span>;
  }
  return (
    <span
      className={`job-fit job-fit-${fitTier(score)}`}
      title={outOfDate ? "Out of date: update your score on the job's page" : "Apply Pilot's fit estimate, not an employer score"}
    >
      {score}%{compact ? "" : " fit"}{outOfDate ? " · out of date" : ""}<span className="sr-only"> (Apply Pilot&apos;s estimate)</span>
    </span>
  );
}

const BASIS_TEXT: Record<EstimateView["basis"], string> = {
  REVIEWED_EVIDENCE: "Includes the lines you added for this job.",
  MASTER_RESUME: "Based on your master résumé.",
  MASTER_RESUME_NO_NEW_FACTS: "Based on your master résumé; your review didn't add any lines.",
  REVIEWED_EVIDENCE_LINES_UNLINKED: "Your lines weren't fully used in this score. Update your score to use them.",
  OUT_OF_DATE: "Out of date: your lines, your résumé or the job changed since this score. Update it to see where you stand."
};

export function CheckIcon({ status }: { status: ChecklistStatus }) {
  if (status === "shown") return <Check size={15} aria-hidden="true" />;
  if (status === "not_shown") return <X size={15} aria-hidden="true" />;
  return <Minus size={15} aria-hidden="true" />;
}

const CHECK_LABEL: Record<ChecklistStatus, string> = {
  shown: "On your résumé",
  not_shown: "Not on your résumé",
  not_assessed: "Not checked"
};

// A requirement only your lines for this job show isn't on your résumé, so it says where it came from.
export function checkLabel(item: Pick<ChecklistItem, "status" | "resumeLines" | "yourLines">) {
  return shownOnlyByYourLines(item) ? "From your lines" : CHECK_LABEL[item.status];
}

export function MatchCard({
  jobId,
  estimate,
  checklist,
  onSeeBreakdown,
  limit = 5,
  showScoreButton = true,
  scoreButton
}: {
  jobId: string;
  estimate: EstimateView | null;
  checklist: ChecklistView;
  onSeeBreakdown?: () => void;
  limit?: number;
  showScoreButton?: boolean;
  // Replaces the default score button (the Apply page passes one that asks in the page).
  scoreButton?: React.ReactNode;
}) {
  if (!estimate) {
    return (
      <section className="job-card job-match-card" data-match-card aria-labelledby={`match-${jobId}`}>
        <h2 id={`match-${jobId}`} className="job-card-title">Your match</h2>
        <p className="job-match-unscored">Not scored yet</p>
        <p className="job-card-copy">See what this job asks for, line by line, next to your résumé.</p>
        {showScoreButton ? scoreButton ?? <ScoreJobButton jobId={jobId} /> : null}
      </section>
    );
  }
  const { counts } = checklist;
  const summary = summarizeChecklist(counts, { withYourLines: checklist.items.some(shownOnlyByYourLines) });
  // List the checked requirements; unchecked ones are summarised in one line, not as rows.
  const anyChecked = counts.shown + counts.notShown > 0;
  const top = topChecklistItems(anyChecked ? checklist.items.filter((item) => item.status !== "not_assessed") : checklist.items, limit);
  const more = [
    top.more.shown ? `+${top.more.shown} more you have` : null,
    top.more.notShown ? `+${top.more.notShown} more not on your résumé` : null,
    !anyChecked && top.more.notAssessed ? `+${top.more.notAssessed} more not checked` : null
  ].filter(Boolean);
  return (
    <section className="job-card job-match-card" data-match-card aria-labelledby={`match-${jobId}`}>
      <div className="job-match-head">
        <h2 id={`match-${jobId}`} className="job-card-title">Your match</h2>
        <p className={`job-match-score job-fit-${fitTier(estimate.score)}`}>{estimate.score}%</p>
      </div>
      <p className="job-hint">Apply Pilot&apos;s estimate, not an employer score. {BASIS_TEXT[estimate.basis]}</p>
      {summary ? <p className="job-match-count">{summary.heading}</p> : null}
      {top.items.length ? (
        <ul className="job-checklist">
          {top.items.map((item, index) => (
            <li key={`${item.jobRef ?? "item"}-${index}`} data-check={item.status} className={`job-check-${item.status}`}>
              <CheckIcon status={item.status} />
              <span>{item.requirement}</span>
              <span className="sr-only"> — {checkLabel(item)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {more.length ? <p className="job-hint">{more.join(" · ")}</p> : null}
      {summary?.notChecked ? (
        <p className="job-hint" data-not-checked>{summary.notChecked}. Apply Pilot couldn&apos;t judge these either way; see the full breakdown.</p>
      ) : null}
      {estimate.basis === "OUT_OF_DATE" && showScoreButton ? scoreButton ?? <ScoreJobButton jobId={jobId} label="Update my score" /> : null}
      {onSeeBreakdown ? (
        <button type="button" className="job-link-button" onClick={onSeeBreakdown}>See full breakdown</button>
      ) : null}
    </section>
  );
}
