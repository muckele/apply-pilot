import { ButtonLink } from "@/components/ui";
import { testerTimeUpMessage } from "@/lib/tester-limit/messages";
import type { TesterLimitState } from "@/lib/tester-limit/state";

/**
 * The Jobs page for a tester whose testing time is over before they reached the limit: no job
 * list, no searches, nothing new to apply to. Their applications and the feedback form stay open.
 * Styled like the thank-you screen (tester-thank-you.tsx).
 */
export function TesterTimeUp({ state }: { state: TesterLimitState }) {
  const message = testerTimeUpMessage({ used: state.used, feedbackSubmitted: state.feedbackSubmitted });
  return (
    <div className="product-page product-page-themed" data-tester-time-up>
      <div className="job-card mx-auto max-w-2xl p-6">
        <h1 className="job-title">{message.heading}</h1>
        <p className="job-card-copy mt-3">{message.text}</p>
        <p className="job-card-copy mt-3">{message.feedback}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          {state.feedbackSubmitted ? (
            <>
              <ButtonLink href="/applications" tone="branded">See your applications</ButtonLink>
              <ButtonLink href="/feedback" variant="secondary" tone="branded">Update your feedback</ButtonLink>
            </>
          ) : (
            <>
              <ButtonLink href="/feedback" tone="branded">Tell us how it went</ButtonLink>
              <ButtonLink href="/applications" variant="secondary" tone="branded">See your applications</ButtonLink>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
