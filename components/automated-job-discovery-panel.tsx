"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bot, CheckCircle2, ExternalLink, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";

import { PrimaryButton, SecondaryButton, StatusBadge, type UiTone } from "@/components/ui";
import type { DiscoveryScoringSummary } from "@/lib/job-sources/discovery";
import type { JobDiscoveryPreferences } from "@/lib/job-sources/discovery-preferences";
import { formatDiscoveryScoringSummary } from "@/lib/job-sources/scoring-presentation";

type DiscoveryResult = {
  imported: number;
  queries: string[];
  location: string;
  jobs: Array<{
    id: string;
    title: string;
    company: string;
    location?: string | null;
    sourceType: string;
    fitScore?: number | null;
  }>;
  scoredJobs: Array<{ jobId: string; score?: number; error?: string }>;
  scoring: DiscoveryScoringSummary;
  reports: Array<{
    name: string;
    type: string;
    status: "imported" | "skipped" | "blocked" | "error";
    imported: number;
    skipped?: number;
    bestRelevanceScore?: number;
    details: string;
  }>;
  restrictedBoards: Array<{
    name: string;
    reason: string;
    allowedPath: string;
    policyUrl: string;
  }>;
  /** True when the daily search was started (the live site only). It searches only if the list changed. */
  paidSearchStarted?: boolean;
  error?: string;
};

/** Long enough for the background search of TheirStack and Google Jobs to save its jobs. */
const paidSearchWaitMs = 60_000;

export function AutomatedJobDiscoveryPanel({
  initialPreferences,
  tone = "default"
}: {
  initialPreferences: JobDiscoveryPreferences;
  tone?: UiTone;
}) {
  const router = useRouter();
  const [queryText, setQueryText] = useState(initialPreferences.targetSearches.join(", "));
  const [location, setLocation] = useState(initialPreferences.location);
  const [remoteOnly, setRemoteOnly] = useState(initialPreferences.remoteOnly);
  const [scoreImported, setScoreImported] = useState(initialPreferences.scoreImported);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<DiscoveryResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
  }, []);

  async function runDiscovery(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const queries = [
      ...new Set(
        queryText
          .split(",")
          .map((query) => query.trim())
          .filter(Boolean)
      )
    ];

    if (!queries.length) {
      setFormError("Add at least one job you're looking for, like Office Manager.");
      return;
    }

    setFormError(null);
    setPending(true);
    setResult(null);

    const response = await fetch("/api/jobs/discover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        queries,
        location,
        remoteOnly,
        scoreImported,
        limitPerQuery: initialPreferences.limitPerQuery,
        maxJobsToScore: 6
      })
    });
    const json = (await response.json()) as DiscoveryResult;

    setResult(response.ok ? json : { ...json, imported: 0, queries, location: "", jobs: [], scoredJobs: [], reports: [], restrictedBoards: [] });
    setPending(false);
    if (response.ok) {
      router.refresh();
      if (json.paidSearchStarted) {
        if (refreshTimer.current) clearTimeout(refreshTimer.current);
        refreshTimer.current = setTimeout(() => router.refresh(), paidSearchWaitMs);
      }
    }
  }

  return (
    <div className="space-y-5">
      <form onSubmit={runDiscovery} className={`space-y-4 ${tone === "branded" ? "product-form" : ""}`}>
        <label className="block text-sm font-medium text-slate-700">
          Jobs you&apos;re looking for
          <span className="mt-0.5 block text-xs font-normal text-slate-500">Separate them with commas. Apply Pilot finds new matching jobs each day.</span>
          <textarea
            name="queries"
            value={queryText}
            onChange={(event) => setQueryText(event.target.value)}
            rows={3}
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          Location
          <input
            name="location"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          />
        </label>
        <div className={`grid gap-2 text-sm ${tone === "branded" ? "product-themed-copy" : "text-slate-700"}`}>
          <label className="inline-flex items-center gap-2">
            <input
              name="remoteOnly"
              type="checkbox"
              checked={remoteOnly}
              onChange={(event) => setRemoteOnly(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand-600"
            />
            Remote-only where the provider supports it
          </label>
          <label className="inline-flex items-center gap-2">
            <input
              name="scoreImported"
              type="checkbox"
              checked={scoreImported}
              onChange={(event) => setScoreImported(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand-600"
            />
            Run AI fit scoring on the first matches
          </label>
        </div>
        <PrimaryButton type="submit" disabled={pending} className="w-full gap-2" tone={tone}>
          {pending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
          Save my job list
        </PrimaryButton>
      </form>

      {formError ? (
        <div className={`rounded-lg border p-3 text-sm ${tone === "branded" ? "product-callout-danger" : "border-red-200 bg-red-50 text-red-700"}`}>{formError}</div>
      ) : null}

      {result?.error ? (
        <div className={`rounded-lg border p-3 text-sm ${tone === "branded" ? "product-callout-danger" : "border-red-200 bg-red-50 text-red-700"}`}>{result.error}</div>
      ) : null}

      {result && !result.error ? (
        <div className="space-y-4">
          <div className={`rounded-lg border p-4 ${tone === "branded" ? "product-callout-success" : "border-emerald-200 bg-emerald-50"}`}>
            <div className={`flex items-center gap-2 text-sm font-semibold ${tone === "branded" ? "" : "text-emerald-900"}`}>
              <CheckCircle2 size={16} aria-hidden="true" />
              Saved. {result.imported} jobs added or updated from the free job boards.
            </div>
            <p className={`mt-1 text-xs leading-5 ${tone === "branded" ? "" : "text-emerald-800"}`}>
              {result.paidSearchStarted
                ? "If your list changed, TheirStack and Google Jobs are searched too (up to three times a day), and their jobs show up here in about a minute."
                : "TheirStack and Google Jobs are searched once a day, and again when you change this list (up to three times a day)."}
            </p>
          </div>

          <div className={`rounded-lg border p-4 text-sm ${tone === "branded" ? "product-callout-neutral" : "border-slate-200 bg-slate-50 text-slate-700"}`}>
            {formatDiscoveryScoringSummary(result.scoring)}
          </div>

          {result.jobs.length ? (
            <div className="space-y-2">
              <p className={`text-xs font-semibold uppercase tracking-[0.08em] ${tone === "branded" ? "product-themed-accent" : "text-slate-500"}`}>Recent imports</p>
              <div className="space-y-2">
                {result.jobs.slice(0, 6).map((job) => (
                  <Link
                    key={job.id}
                    href={`/jobs/${job.id}`}
                    className={tone === "branded"
                      ? "product-themed-subtle block rounded-lg border p-3 text-sm transition-colors"
                      : "block rounded-lg border border-slate-200 bg-white p-3 text-sm hover:border-brand-200 hover:bg-brand-50"}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className={`font-semibold ${tone === "branded" ? "product-themed-title" : "text-slate-950"}`}>{job.title}</p>
                        <p className={`mt-1 text-xs ${tone === "branded" ? "product-themed-muted" : "text-slate-600"}`}>
                          {job.company} · {job.location || "Location not listed"}
                        </p>
                      </div>
                      <StatusBadge status={job.sourceType} tone={tone} />
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-2">
            <p className={`text-xs font-semibold uppercase tracking-[0.08em] ${tone === "branded" ? "product-themed-accent" : "text-slate-500"}`}>Source run</p>
            <div className="space-y-2">
              {result.reports.map((report) => (
                <div key={`${report.name}-${report.type}`} className={tone === "branded" ? "product-themed-subtle rounded-lg border p-3" : "rounded-lg border border-slate-200 bg-white p-3"}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <Bot size={15} className={`shrink-0 ${tone === "branded" ? "product-themed-accent" : "text-slate-400"}`} aria-hidden="true" />
                      <p className={`truncate text-sm font-semibold ${tone === "branded" ? "product-themed-title" : "text-slate-900"}`}>{report.name}</p>
                    </div>
                    <StatusBadge status={report.status} tone={tone} />
                  </div>
                  <p className={`mt-1 text-xs leading-5 ${tone === "branded" ? "product-themed-muted" : "text-slate-600"}`}>
                    {report.imported} imported
                    {typeof report.skipped === "number" ? ` · ${report.skipped} filtered` : ""}
                    {report.bestRelevanceScore ? ` · best relevance ${report.bestRelevanceScore}%` : ""}. {report.details}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className={`rounded-lg border p-4 ${tone === "branded" ? "product-callout-warning" : "border-amber-200 bg-amber-50"}`}>
            <div className={`flex items-center gap-2 text-sm font-semibold ${tone === "branded" ? "" : "text-amber-900"}`}>
              <AlertTriangle size={16} aria-hidden="true" />
              Restricted job boards
            </div>
            <div className="mt-3 space-y-3">
              {result.restrictedBoards.map((board) => (
                <div key={board.name} className={tone === "branded" ? "rounded-lg border border-current/20 bg-black/[0.03] p-3" : "rounded-lg border border-amber-200 bg-white p-3"}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className={`text-sm font-semibold ${tone === "branded" ? "" : "text-slate-950"}`}>{board.name}</p>
                      <p className={`mt-1 text-xs leading-5 ${tone === "branded" ? "opacity-80" : "text-slate-600"}`}>{board.reason}</p>
                      <p className={`mt-1 text-xs leading-5 ${tone === "branded" ? "" : "text-slate-700"}`}>{board.allowedPath}</p>
                    </div>
                    <a
                      href={board.policyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${tone === "branded" ? "hover:opacity-75" : "text-amber-800 hover:text-amber-950"}`}
                    >
                      Policy
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <SecondaryButton type="button" onClick={() => router.refresh()} className="w-full" tone={tone}>
            Refresh jobs
          </SecondaryButton>
        </div>
      ) : null}
    </div>
  );
}
