import { TesterFeedbackForm } from "@/components/tester-limit/tester-feedback-form";
import { ButtonLink, PageHeader, Panel } from "@/components/ui";
import { requirePageUserId } from "@/lib/page-context";
import type { TesterFeedbackAnswers } from "@/lib/tester-limit/questions";
import { isTesterTestingOver, loadTesterLimitState, readTesterFeedback } from "@/lib/tester-limit/service";
import { testerProgressLine, testerProgressSentence } from "@/lib/tester-limit/state";

function savedAnswers(value: unknown): TesterFeedbackAnswers | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as TesterFeedbackAnswers : null;
}

// The tester feedback form (lib/tester-limit/questions.ts). Sending it the first time unlocks the
// rest of a tester's applications; a tester who finished, or whose testing time is over, can send
// it whatever their count and can also leave a final note.
export default async function TesterFeedbackPage() {
  const userId = await requirePageUserId();
  const [state, saved] = await Promise.all([loadTesterLimitState(userId), readTesterFeedback(userId)]);
  const over = isTesterTestingOver(state);
  const finished = state.status === "finished";
  // The days left no longer apply once testing is over: a finished tester sees the plain count,
  // one whose time is over sees no count.
  const progress = finished ? `${testerProgressLine(state)}.` : over ? null : testerProgressSentence(state);
  const opensAt = state.feedbackAfter ?? state.limit;
  const notOpenYet = state.limited && !over && !state.feedbackSubmitted && state.used < opensAt;
  // Past the mark (a started one finished), the form unlocks what is left, not the full share.
  const unlocks = state.limit - Math.max(state.used, opensAt);

  const description = finished
    ? "Thank you for finishing your test applications. Your answers help decide what Apply Pilot fixes first."
    : state.status === "deadline_passed"
      ? "Thank you for testing Apply Pilot. Your answers help decide what Apply Pilot fixes first."
      : state.status === "feedback_needed"
        ? `About two minutes. Sending it unlocks ${unlocks === 1 ? "your last test application" : `your next ${unlocks} test applications`}.`
        : "About two minutes. Your answers help decide what Apply Pilot fixes first.";

  return (
    <div className="product-page product-page-themed">
      <PageHeader
        tone="branded"
        title="Tell us how testing went"
        description={description}
        action={<ButtonLink href="/applications" variant="secondary" tone="branded">Your applications</ButtonLink>}
      />
      {progress ? <p className="job-card-copy mb-4" data-tester-limit="progress">{progress}</p> : null}
      <Panel tone="branded" className="p-5">
        {notOpenYet ? (
          <div data-tester-feedback-not-open>
            <p className="job-card-copy">
              These questions open after your {state.feedbackAfter === null ? "" : "first "}{opensAt} test applications, so you
              can answer them with some applications behind you.
            </p>
            <div className="mt-4">
              <ButtonLink href="/jobs" tone="branded">Back to Jobs</ButtonLink>
            </div>
          </div>
        ) : (
          <TesterFeedbackForm
            initialAnswers={savedAnswers(saved?.feedbackAnswers)}
            submitted={Boolean(saved?.feedbackSubmittedAt)}
            showFinalNote={over || !state.limited}
            initialFinalNote={saved?.finalNote ?? null}
          />
        )}
      </Panel>
    </div>
  );
}
