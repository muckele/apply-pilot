"use client";

import { useEffect, useRef, useState } from "react";

import { recordApplicationOpened } from "@/components/apply-kit/apply-return-card";
import { APPLY_SENDS_TO_GEMINI } from "@/lib/apply-page/ai-data-copy";
import {
  APPLY_NOW_EXPLAINER,
  recordApplyNowExplainerShown,
  shouldShowApplyNowExplainer
} from "@/lib/apply-page/apply-now-explainer";
import { comingSoonPlatform } from "@/lib/browser-extension/coming-soon-platforms";

// A second press opens a second tab, which can only say the form is already being filled.
const PRESS_AGAIN_AFTER_MS = 5_000;

function browserStorage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Step 5's Apply Now: opens the employer's form for this prepared run in a new tab, through the
 * ticketed /apply-go link. With the Apply Pilot extension the form fills itself there, on the sites
 * it supports; otherwise the copy-and-paste answers open below. Nothing is ever submitted for you.
 * The first few presses show a short note on what happens first; its OK opens the form.
 * On a site Apply Pilot can't fill, there's no Apply Now: a plain link opens the employer's form.
 */
export function ApplyButton({ href, jobId, siteSupported = true, applyHost = "", onOpened }: { href: string; jobId: string; siteSupported?: boolean; applyHost?: string; onOpened: () => void }) {
  const comingSoon = siteSupported ? null : comingSoonPlatform(applyHost);
  const [opening, setOpening] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const okRef = useRef<HTMLAnchorElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  const wasExplaining = useRef(false);
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setOpening(false), PRESS_AGAIN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [opening]);
  // Focus moves to OK when the note opens, and back to Apply Now when it closes.
  useEffect(() => {
    if (explaining) okRef.current?.focus();
    else if (wasExplaining.current) linkRef.current?.focus();
    wasExplaining.current = explaining;
  }, [explaining]);

  const opened = () => {
    setOpening(true);
    onOpened();
    void recordApplicationOpened(jobId);
  };

  const onLinkClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (opening || explaining) {
      event.preventDefault();
      if (explaining) okRef.current?.focus();
      return;
    }
    if (siteSupported && shouldShowApplyNowExplainer(browserStorage())) {
      event.preventDefault();
      setExplaining(true);
      return;
    }
    opened();
  };

  // OK is itself a link to the form, so the browser opens the new tab as for any link press.
  const onOk = () => {
    recordApplyNowExplainerShown(browserStorage());
    setExplaining(false);
    opened();
  };

  return (
    <div className="space-y-3" data-apply-button>
      {siteSupported ? (
        <a
          ref={linkRef}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={opening || undefined}
          className="product-primary-action inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-sm font-semibold transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          onClick={onLinkClick}
          data-apply-link
        >
          {opening ? "Opening…" : "Apply Now"}
        </a>
      ) : null}
      {explaining ? (
        <div
          role="dialog"
          aria-labelledby="apply-now-explainer-title"
          aria-describedby="apply-now-explainer-body"
          className="job-card space-y-3 rounded-lg border p-4"
          onKeyDown={(event) => {
            if (event.key === "Escape") setExplaining(false);
          }}
          data-apply-now-explainer
        >
          <h3 id="apply-now-explainer-title" className="text-sm font-semibold">{APPLY_NOW_EXPLAINER.title}</h3>
          <p id="apply-now-explainer-body" className="job-card-copy">{APPLY_NOW_EXPLAINER.body}</p>
          <a
            ref={okRef}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="product-primary-action inline-flex min-h-11 items-center justify-center rounded-lg border px-4 py-2 text-sm font-semibold"
            onClick={onOk}
            data-apply-now-ok
          >
            {APPLY_NOW_EXPLAINER.ok}
          </a>
        </div>
      ) : null}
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
            With the extension, Apply Now also sends {APPLY_SENDS_TO_GEMINI} to Google Gemini to draft the written answers,
            at no extra charge. The side panel marks each one &ldquo;Written by Apply Pilot — check it&rdquo;. Your
            other saved answers aren&apos;t sent.
          </p>
        </>
      ) : (
        <>
          <p className="job-card-copy" data-site-not-supported>
            {comingSoon
              ? <>Apply Pilot can&apos;t fill {comingSoon} forms yet. {comingSoon} is coming soon, so apply directly for now.</>
              : <>Apply Pilot can&apos;t fill this site yet.</>}{" "}
            Your answers are ready to copy below, under &ldquo;Apply on my own&rdquo;. Press the employer&apos;s Submit
            yourself.
          </p>
          <p>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={opening || undefined}
              className="job-inline-link"
              onClick={onLinkClick}
              data-apply-link
            >
              {opening ? "Opening…" : "Open the employer's form"}
            </a>
          </p>
        </>
      )}
    </div>
  );
}
