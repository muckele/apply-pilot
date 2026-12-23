// Pure, so the server and the Apply page share one rule.

// Application sites Apply Pilot can't fill yet but plans to, in roadmap order
// (docs/NEXT_PLATFORMS_WORKDAY_ICIMS_TALEO.md). Naming them lets the Apply page say which site it
// is and that support is coming; every other unsupported site gets the general note. Recognising a
// host here never makes it fillable: only SUPPORTED_APPLICATION_HOSTS (targets.ts) does.
const COMING_SOON: ReadonlyArray<{ name: string; domains: readonly string[] }> = [
  { name: "Workday", domains: ["myworkdayjobs.com", "myworkdaysite.com"] },
  { name: "iCIMS", domains: ["icims.com"] },
  { name: "Taleo", domains: ["taleo.net"] }
];

function onDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** The roadmap platform this host belongs to, or null for any other host (company sites included). */
export function comingSoonPlatform(host: string | null | undefined): string | null {
  const normalized = (host ?? "").trim().toLowerCase().replace(/\.$/u, "");
  if (!normalized) return null;
  return COMING_SOON.find(({ domains }) => domains.some((domain) => onDomain(normalized, domain)))?.name ?? null;
}
