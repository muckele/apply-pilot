"use client";

import { useEffect, useState } from "react";

import { recordApplicationOpened } from "@/components/apply-kit/apply-return-card";
import { APPLY_SENDS_TO_GEMINI } from "@/lib/apply-page/ai-data-copy";
import { comingSoonPlatform } from "@/lib/browser-extension/coming-soon-platforms";

// A second press opens a second tab, which can only say the form is already being filled.
const PRESS_AGAIN_AFTER_MS = 5_000;

/**
 * Step 5's Apply: opens the employer's form for this prepared run in a new tab, through the
 * ticketed /apply-go link. With the Apply Pilot extension the form fills itself there, on the sites
 * it supports; otherwise the copy-and-paste answers open below. Nothing is ever submitted for you.
 */
export function ApplyButton({ href, jobId, siteSupported = true, applyHost = "", onOpened }: { href: string; jobId: string; siteSupported?: boolean; applyHost?: string; onOpened: () => void }) {
  const comingSoon = siteSupported ? null : comingSoonPlatform(applyHost);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setOpening(false), PRESS_AGAIN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [opening]);

  return (
    <div className="space-y-3" data-apply-button>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-disabled={opening || undefined}
        className="product-primary-action inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-sm font-semibold transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        onClick={(event) => {
          if (opening) {
            event.preventDefault();
            return;
          }
          setOpening(true);
          onOpened();
          void recordApplicationOpened(jobId);
        }}
        data-apply-link
      >
        {opening ? "Opening…" : "Apply"}
      </a>
      {siteSupported ? (
        <>
          <p className="job-card-copy">
            The employer&apos;s form opens in a new tab. With the Apply Pilot extension it fills itself, and the
            extension&apos;s side panel shows every answer and where it came from. Check the form, then press the
            employer&apos;s Submit yourself. No extension? Your answers are under &ldquo;Apply on my own&rdquo; below.
          </p>
          <p>
            <a className="job-inline-link" href="/extension" target="_blank" rel="noopener noreferrer">Get the extension</a>
          </p>
          <p className="job-card-copy">
            With the extension, Apply also sends {APPLY_SENDS_TO_GEMINI} to Google Gemini to draft the written answers,
            at no extra charge. The side panel marks each one &ldquo;Written by Apply Pilot — check it&rdquo;. Your
            other saved answers aren&apos;t sent.
          </p>
        </>
      ) : (
        <p className="job-card-copy" data-site-not-supported>
          {comingSoon
            ? <>Apply Pilot can&apos;t fill {comingSoon} forms yet. {comingSoon} is coming soon, so apply directly for now.</>
            : <>Apply Pilot can&apos;t fill this site yet.</>}{" "}
          The employer&apos;s form opens in a new tab, and your answers are ready to copy below, under &ldquo;Apply on
          my own&rdquo;. Press the employer&apos;s Submit yourself.
        </p>
      )}
    </div>
  );
}
