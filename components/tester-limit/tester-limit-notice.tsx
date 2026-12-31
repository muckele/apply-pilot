import Link from "next/link";

import {
  TESTER_DEADLINE_PASSED,
  TESTER_FEEDBACK_NEEDED,
  testerProgressSentence,
  testerStartBlockMessage,
  type TesterLimitState
} from "@/lib/tester-limit/state";

/**
 * Where applying starts (the Jobs page and the Apply page): how many test applications are done
 * and the days left (lib/tester-limit/messages.ts), and, at the feedback step, what unlocks the
 * rest. Nothing shows when the limit doesn't apply.
 */
export function TesterLimitNotice({ state }: { state: TesterLimitState }) {
  const progress = testerProgressSentence(state);
  if (!progress) return null;

  if (state.status === "feedback_needed") {
    return (
      <div className="job-message job-message-info mb-4" role="status" data-tester-limit="feedback_needed">
        {/* With a deadline, the progress line already says the form unlocks the rest. */}
        <p className="font-semibold">{state.deadline ? progress : testerStartBlockMessage(state, TESTER_FEEDBACK_NEEDED)}</p>
        <p className="mt-1">
          <Link href="/feedback" className="job-inline-link">Answer the questions</Link>
          {/* With a deadline, the progress line already says the form takes two minutes. */}
          {state.deadline ? "." : <>{" "}(about two minutes). {progress}</>}
        </p>
      </div>
    );
  }

  if (state.status === "finished") {
    return (
      <div className="job-message job-message-info mb-4" role="status" data-tester-limit="finished">
        <p>
          You&apos;ve finished your {state.limit} test applications, so new applications have stopped.{" "}
          <Link href="/applications" className="job-inline-link">See your applications</Link> or{" "}
          <Link href="/feedback" className="job-inline-link">leave feedback</Link>.
        </p>
      </div>
    );
  }

  if (state.status === "deadline_passed") {
    return (
      <div className="job-message job-message-info mb-4" role="status" data-tester-limit="deadline_passed">
        <p>
          {testerStartBlockMessage(state, TESTER_DEADLINE_PASSED)}{" "}
          <Link href="/applications" className="job-inline-link">See your applications</Link> or{" "}
          <Link href="/feedback" className="job-inline-link">leave feedback</Link>.
        </p>
      </div>
    );
  }

  return <p className="job-card-copy mb-4" data-tester-limit="progress">{progress}</p>;
}
