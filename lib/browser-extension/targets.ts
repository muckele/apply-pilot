import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";

// Pure, so the server and the extension bundle share one rule.

// The only employer hosts the extension may read or fill (spec §8 decision 5). Each must also
// be in the manifest's host_permissions; a test keeps the two lists equal.
export const SUPPORTED_APPLICATION_HOSTS = [
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "jobs.lever.co",
  "jobs.eu.lever.co",
  "jobs.ashbyhq.com"
] as const;

export function isSupportedApplicationHost(host: string): boolean {
  return (SUPPORTED_APPLICATION_HOSTS as readonly string[]).includes(host);
}

/** A safe HTTPS link (parseExecutionTargetUrl) on one of the hosts above. */
export function isSupportedApplicationUrl(url: string | null | undefined): boolean {
  const target = url ? parseExecutionTargetUrl(url) : null;
  return Boolean(target && isSupportedApplicationHost(target.host));
}

function withoutFragment(url: URL): string {
  const copy = new URL(url.toString());
  copy.hash = "";
  return copy.toString();
}

// The same rule the server applies when a form inspection is published
// (answer-packet-service.ts assertAuthoritativeTarget): same canonical host, and the same URL
// apart from its #fragment. Anything else, including an employer redirect, is not the run's form.
export function isExactRunTarget(observedUrl: string, runApplyUrl: string): boolean {
  const observed = parseExecutionTargetUrl(observedUrl);
  const authoritative = parseExecutionTargetUrl(runApplyUrl);
  if (!observed || !authoritative) return false;
  return observed.host === authoritative.host &&
    withoutFragment(observed.url) === withoutFragment(authoritative.url);
}

const RUN_ID_PATTERN = /^[a-z0-9]{20,40}$/;
const TICKET_PATTERN = /^\d{1,12}\.[A-Za-z0-9_-]{43}$/;

export const APPLY_GO_PATH_PREFIX = "/apply-go/";

// The Apply link: <appOrigin>/apply-go/<runId>?t=<ticket>. Read only on the configured Apply
// Pilot origin.
export function parseApplyGoUrl(value: string, appOrigin: string): { runId: string; ticket: string } | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.origin !== appOrigin || !url.pathname.startsWith(APPLY_GO_PATH_PREFIX)) return null;
  const runId = url.pathname.slice(APPLY_GO_PATH_PREFIX.length);
  const ticket = url.searchParams.get("t") ?? "";
  if (!RUN_ID_PATTERN.test(runId) || !TICKET_PATTERN.test(ticket)) return null;
  return { runId, ticket };
}
