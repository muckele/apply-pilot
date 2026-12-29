import { ButtonLink } from "@/components/ui";
import type { TesterLimitState } from "@/lib/tester-limit/state";

/** The Jobs page for a tester who finished: no job list, no searches, nothing new to apply to. */
export function TesterThankYou({ state }: { state: TesterLimitState }) {
  return (
    <div className="product-page product-page-themed" data-tester-thank-you>
      <div className="job-card mx-auto max-w-2xl p-6">
        <h1 className="job-title">Thank you for your assistance</h1>
        <p className="job-card-copy mt-3">
          You finished your {state.limit} test applications, so Apply Pilot has stopped finding new jobs and starting new
          applications for you.
        </p>
        <p className="job-card-copy mt-3">
          You can still see everything you applied to on Applications, and you can still leave feedback on the feedback
          form.
        </p>
        <p className="job-card-copy mt-3">
          Testers who finish get a free month when Apply Pilot launches.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <ButtonLink href="/applications" tone="branded">See your applications</ButtonLink>
          <ButtonLink href="/feedback" variant="secondary" tone="branded">Leave feedback</ButtonLink>
        </div>
      </div>
    </div>
  );
}
