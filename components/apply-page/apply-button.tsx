"use client";

import { recordApplicationOpened } from "@/components/apply-kit/apply-return-card";
import { APPLY_SENDS_TO_GEMINI } from "@/lib/apply-page/ai-data-copy";

/**
 * Step 5's Apply: opens the employer's form for this prepared run in a new tab, through the
 * ticketed /apply-go link. With the Apply Pilot extension the form fills itself there; without
 * it, the copy-and-paste answers open below. Nothing is ever submitted for you.
 */
export function ApplyButton({ href, jobId, onOpened }: { href: string; jobId: string; onOpened: () => void }) {
  return (
    <div className="space-y-3" data-apply-button>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="product-primary-action inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-sm font-semibold transition-colors"
        onClick={() => {
          onOpened();
          void recordApplicationOpened(jobId);
        }}
        data-apply-link
      >
        Apply
      </a>
      <p className="job-card-copy">
        The employer&apos;s form opens in a new tab. With the Apply Pilot extension it fills itself, and the
        extension&apos;s side panel shows every answer and where it came from. Check the form, then press the
        employer&apos;s Submit yourself. No extension? Your answers are under &ldquo;Apply on my own&rdquo; below.
      </p>
      <p className="job-card-copy">
        With the extension, Apply also sends {APPLY_SENDS_TO_GEMINI} to Google Gemini to draft the written answers,
        at no extra charge. The side panel marks each one &ldquo;Written by Apply Pilot — check it&rdquo;. Your
        other saved answers aren&apos;t sent.
      </p>
    </div>
  );
}
