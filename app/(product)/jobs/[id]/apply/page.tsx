import { headers } from "next/headers";
import { notFound } from "next/navigation";

import { ApplyPage } from "@/components/apply-page/apply-page";
import { TesterLimitNotice } from "@/components/tester-limit/tester-limit-notice";
import { ButtonLink, PageHeader } from "@/components/ui";
import { loadApplyKitView } from "@/lib/apply-kit/apply-kit-view";
import { isDocumentGenerationAvailable } from "@/lib/apply-kit/generation-availability";
import { isApplicationAutomationEnabled } from "@/lib/application-runs/policy";
import { resolveAppOrigin } from "@/lib/apply-page/app-origin";
import { loadApplyPageState } from "@/lib/apply-page/load-apply-progress";
import { buildDocumentCreationQuote } from "@/lib/jobs/document-creation-quote";
import { applyGoHref } from "@/lib/browser-extension/apply-ticket";
import { loadJobDetail } from "@/lib/jobs/job-detail";
import { requirePageUserId } from "@/lib/page-context";
import { prisma } from "@/lib/prisma";
import { loadTesterLimitState } from "@/lib/tester-limit/service";

async function companionAppOrigin(): Promise<string | null> {
  return resolveAppOrigin({ env: process.env, headers: await headers() });
}

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

// One Apply page per job (D036): the match, tailoring, documents and, under "Apply on my own", the
// Apply Kit. The page is owner-scoped; another user's job is a 404.
export default async function ApplyJobPage({ params, searchParams }: Props) {
  const userId = await requirePageUserId();
  const { id } = await params;
  // "Choose what I sent" on the job page's "Did you apply?" window (after a refused one-click Yes)
  // lands here with the full confirmation open.
  const answeredYes = (await searchParams).didYouApply === "yes";
  const [detail, kit, testerLimit] = await Promise.all([
    loadJobDetail(userId, id),
    loadApplyKitView(prisma, { userId, jobId: id, aiGenerationAvailable: isDocumentGenerationAvailable() }),
    loadTesterLimitState(userId)
  ]);

  if (!detail || !kit) {
    notFound();
  }

  const { progress, progressInput, coverLetterRequired, prepare, writtenLimits } = await loadApplyPageState(userId, detail, kit.applyLink?.href ?? null);

  return (
    <>
      <PageHeader
        tone="branded"
        title={`Apply: ${kit.job.title}`}
        description={`${kit.job.company}${kit.job.location ? ` · ${kit.job.location}` : ""} · Check your match, write your documents, then apply.`}
        action={<ButtonLink href={`/jobs/${kit.job.id}`} variant="secondary" tone="branded">Back to job</ButtonLink>}
      />
      {/* New applications start here (Prepare), so the tester limit shows here too (lib/tester-limit). */}
      <TesterLimitNotice state={testerLimit} />
      <ApplyPage
        detail={detail}
        kit={kit}
        automationAvailable={isApplicationAutomationEnabled()}
        progress={progress}
        progressInput={progressInput}
        prepare={prepare}
        coverLetterRequired={coverLetterRequired}
        tailorServer={{ quote: buildDocumentCreationQuote(), generationAvailable: isDocumentGenerationAvailable() }}
        appOrigin={await companionAppOrigin()}
        applyHref={prepare.run ? applyGoHref({ secret: process.env.AUTH_SECRET, userId, runId: prepare.run.id, now: new Date() }) : null}
        runsLocally={process.env.NODE_ENV !== "production"}
        answeredYes={answeredYes}
        writtenLimits={writtenLimits}
      />
    </>
  );
}
