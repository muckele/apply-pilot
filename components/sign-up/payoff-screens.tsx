"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { MultiChoice, ScreenFrame, type FrameControls } from "@/components/sign-up/screen-parts";
import {
  PAIN_POINT_OPTIONS,
  WORK_STYLE_OPTIONS,
  planLine,
  profileReadiness,
  type PainPoint,
  type SignUpAnswers
} from "@/lib/sign-up/answers";
import { recommendedJobCount } from "@/lib/sign-up/matches";

export function PainPointsScreen({
  values,
  onChange,
  onContinue,
  controls
}: {
  values: PainPoint[];
  onChange: (values: PainPoint[]) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  return (
    <ScreenFrame {...controls} question="What slows your applications down?" hint="Optional. Pick any." primary={{ label: "Continue", onClick: onContinue }}>
      <MultiChoice options={PAIN_POINT_OPTIONS} values={values} onChange={onChange} />
      {values.length ? (
        <p className="signup-progress-line">
          That&apos;s what Apply Pilot is for: it tailors your résumé to each job and keeps your answers ready for every form. You always press Submit.
        </p>
      ) : null}
    </ScreenFrame>
  );
}

// Optional: Continue works without it, and the link opens in a new tab so the sign-up stays put.
export function ChromeScreen({ onContinue, controls }: { onContinue: () => void; controls: FrameControls }) {
  return (
    <ScreenFrame
      {...controls}
      question="Add Apply Pilot to Chrome"
      hint="When you press Apply Now on a job, the extension fills the employer's form with your answers, on the job sites it supports. You check it and press Submit. It works in Chrome on a computer. You can add it now or later."
      primary={{ label: "Continue", onClick: onContinue }}
    >
      <a className="public-button public-button-secondary" href="/extension" target="_blank" rel="noopener noreferrer">
        Get the extension
      </a>
    </ScreenFrame>
  );
}

type Batch = { checked: number; total: number; matchCount: number };

// The first count looks at a dozen boards (tag-matched ones first); "Finding your matches" checks the rest.
const FIRST_PASS_BOARDS = 12;

async function postBatch(offset: number): Promise<Batch | null> {
  try {
    const response = await fetch("/api/sign-up/matches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ offset })
    });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<Batch>;
    return typeof body.checked === "number" && typeof body.total === "number" && typeof body.matchCount === "number"
      ? (body as Batch)
      : null;
  } catch {
    return null;
  }
}

/** Runs real board batches from `from` until `enough` says stop or a batch makes no progress. */
function useBoardBatches(from: number, enough: (batch: Batch, from: number) => boolean, onChecked: (checked: number) => void) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const [state, setState] = useState<"running" | "done" | "failed">("running");
  const started = useRef(false);
  useEffect(() => {
    // Once per mount, so React's development double-effect never runs the batches twice.
    if (started.current) return;
    started.current = true;
    void (async () => {
      let offset = from;
      for (;;) {
        const result = await postBatch(offset);
        if (!result) {
          setState("failed");
          return;
        }
        setBatch(result);
        onChecked(result.checked);
        const advanced = result.checked > offset;
        offset = result.checked;
        if (!advanced || enough(result, from)) break;
      }
      setState("done");
    })();
  }, [from, enough, onChecked]);
  return { batch, state };
}

const money = (value: number) => `$${value.toLocaleString("en-US")}`;

/** "Data Analyst · Remote · $70,000+": the person's own answers, repeated back. */
export function matchEcho(answers: SignUpAnswers) {
  const style = WORK_STYLE_OPTIONS.find((option) => option.value === answers.workStyle);
  const where = [style && style.value !== "FLEXIBLE" ? style.label : null, ...(answers.places ?? [])].filter(Boolean).join(", ");
  const pay =
    answers.salaryMin && answers.salaryMax
      ? `${money(answers.salaryMin)}–${money(answers.salaryMax)}`
      : answers.salaryMin
        ? `${money(answers.salaryMin)}+`
        : answers.salaryMax
          ? `up to ${money(answers.salaryMax)}`
          : "";
  return [(answers.roles ?? []).join(", "), where, pay].filter(Boolean).join(" · ");
}

const firstPassDone = (batch: Batch, from: number) => batch.checked >= Math.min(batch.total, from + FIRST_PASS_BOARDS);
const allDone = (batch: Batch) => batch.checked >= batch.total;

export function MatchCountScreen({
  answers,
  from,
  onChecked,
  onContinue,
  controls
}: {
  answers: SignUpAnswers;
  from: number;
  onChecked: (checked: number) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  if (!answers.roles?.length) {
    return (
      <ScreenFrame
        {...controls}
        question="Add a role to see your matches"
        hint="Apply Pilot looks for jobs by the roles you name. Go back and add one, or add roles later in Settings."
        primary={{ label: "Continue", onClick: onContinue }}
      />
    );
  }
  return <MatchCount answers={answers} from={from} onChecked={onChecked} onContinue={onContinue} controls={controls} />;
}

function MatchCount({ answers, from, onChecked, onContinue, controls }: Parameters<typeof MatchCountScreen>[0]) {
  const { batch, state } = useBoardBatches(from, firstPassDone, onChecked);
  const echo = matchEcho(answers);
  const progress = batch ? `Checked ${batch.checked} of ${batch.total} company job boards.` : "Checking company job boards…";
  if (state === "running") {
    return (
      <ScreenFrame {...controls} onSkip={undefined} question="Looking for your jobs…" lead={echo} busy>
        <p className="signup-progress-line" role="status">{progress}</p>
      </ScreenFrame>
    );
  }
  if (state === "failed" && !batch) {
    return (
      <ScreenFrame
        {...controls}
        onSkip={undefined}
        question="Couldn't check the job boards just now"
        hint="Your answers are saved. Apply Pilot checks company job boards for your roles every day."
        primary={{ label: "Continue", onClick: onContinue }}
      />
    );
  }
  const count = batch?.matchCount ?? 0;
  return (
    <ScreenFrame
      {...controls}
      onSkip={undefined}
      lead={echo}
      question={count ? `We found ${count} ${count === 1 ? "job" : "jobs"} that match` : "No matching jobs yet"}
      hint={
        count
          ? "From Apply Pilot's own job list. More company boards are checked every day."
          : "Nothing on the boards checked so far matches yet. Apply Pilot checks more every day, and more roles widen the search."
      }
      primary={{ label: "Continue", onClick: onContinue }}
    >
      <p className="signup-progress-line">{progress}</p>
    </ScreenFrame>
  );
}

export function FindingScreen({
  answers,
  from,
  onChecked,
  onContinue,
  controls
}: {
  answers: SignUpAnswers;
  from: number;
  onChecked: (checked: number) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  const hasRoles = Boolean(answers.roles?.length);
  return hasRoles ? (
    <Finding answers={answers} from={from} onChecked={onChecked} onContinue={onContinue} controls={controls} />
  ) : (
    <ScreenFrame {...controls} onSkip={undefined} question="Your plan" primary={{ label: "See my jobs", onClick: onContinue }}>
      <p>{planLine(answers.searchStatus)}</p>
    </ScreenFrame>
  );
}

function Finding({ answers, from, onChecked, onContinue, controls }: Parameters<typeof FindingScreen>[0]) {
  const { batch, state } = useBoardBatches(from, allDone, onChecked);
  const progress = batch
    ? `Checked ${batch.checked} of ${batch.total} company job boards · ${batch.matchCount} ${batch.matchCount === 1 ? "match" : "matches"} so far`
    : "Checking company job boards…";
  if (state === "running") {
    return (
      <ScreenFrame {...controls} onSkip={undefined} question="Finding your matches…" busy>
        <p className="signup-progress-line" role="status">{progress}</p>
      </ScreenFrame>
    );
  }
  return (
    <ScreenFrame {...controls} onSkip={undefined} question="Your plan" primary={{ label: "See my jobs", onClick: onContinue }}>
      {batch ? <p className="signup-progress-line">{progress}</p> : null}
      <p>{planLine(answers.searchStatus)}</p>
    </ScreenFrame>
  );
}

type JobRow = { id: string; title: string; company: string; location: string | null };

export function JobsScreen({
  answers,
  hasMasterResume,
  missingRequiredDetails,
  controls
}: {
  answers: SignUpAnswers;
  hasMasterResume: boolean;
  missingRequiredDetails: number;
  controls: FrameControls;
}) {
  const [jobs, setJobs] = useState<JobRow[] | null>(null);
  useEffect(() => {
    let live = true;
    const limit = recommendedJobCount(answers.searchStatus);
    fetch(`/api/sign-up/matches?limit=${limit}`)
      .then((response) => (response.ok ? response.json() : { jobs: [] }))
      .then((body: { jobs?: JobRow[] }) => { if (live) setJobs(Array.isArray(body.jobs) ? body.jobs : []); })
      .catch(() => { if (live) setJobs([]); });
    return () => { live = false; };
  }, [answers.searchStatus]);
  const readiness = profileReadiness({ answers, hasMasterResume, missingRequiredDetails });
  return (
    <ScreenFrame {...controls} onSkip={undefined} question="Your recommended jobs">
      <div className="signup-ready">
        <p>
          <strong>Profile ready: {readiness.done} of {readiness.total}</strong>
        </p>
        <div className="signup-ready-bar" aria-hidden="true">
          <span style={{ width: `${Math.round((readiness.done / readiness.total) * 100)}%` }} />
        </div>
        {readiness.missing.length ? (
          <p className="signup-note">Still to add: {readiness.missing.join(", ")}. You can add them in Settings.</p>
        ) : null}
      </div>
      {jobs === null ? (
        <p className="signup-progress-line" role="status">Loading your matches…</p>
      ) : jobs.length ? (
        <ul className="signup-jobs">
          {jobs.map((job) => (
            <li key={job.id}>
              <Link href={`/jobs/${job.id}`}>
                <strong>{job.title}</strong>
                <span>{[job.company, job.location].filter(Boolean).join(" · ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No matches yet. Apply Pilot checks company job boards for your roles every day and adds new matches to Jobs.</p>
      )}
      <Link className="public-button public-button-primary signup-finish" href="/jobs">Go to my jobs</Link>
    </ScreenFrame>
  );
}
