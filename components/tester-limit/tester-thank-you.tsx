import { ButtonLink } from "@/components/ui";
import { testerFreeMonthLine } from "@/lib/tester-limit/messages";
import type { TesterLimitState } from "@/lib/tester-limit/state";

/** The Jobs page for a tester who finished: no job list, no searches, nothing new to apply to. */
export function TesterThankYou({ state }: { state: TesterLimitState }) {
  // Only with TESTER_FREE_MONTH_OFFER="true": the offer isn't confirmed yet.
  const freeMonth = testerFreeMonthLine({ limit: state.limit, freeMonth: state.freeMonthOffer });
  return (
    <div className="product-page product-page-themed" data-tester-thank-you>
      <div className="job-card mx-auto max-w-2xl p-6">
        <h1 className="job-title">Thank you for your assistance</h1>
        <p className="job-card-copy mt-3">
          You finished your {state.limit} test applications, so Apply Pilot has stopped finding new jobs and filling in new
          applications.
        </p>
        <p className="job-card-copy mt-3">
          You can still see everything you applied to on Applications, and you can still leave feedback on the feedback
          form.
        </p>
        {freeMonth ? <p className="job-card-copy mt-3" data-tester-free-month>{freeMonth}</p> : null}
        <div className="mt-5 flex flex-wrap gap-3">
          <ButtonLink href="/applications" tone="branded">See your applications</ButtonLink>
          <ButtonLink href="/feedback" variant="secondary" tone="branded">Leave feedback</ButtonLink>
        </div>
      </div>
    </div>
  );
}
