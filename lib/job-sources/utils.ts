import { uniqueStrings } from "@/lib/normalize";

export const prohibitedJobBoardHosts = [
  "linkedin.com",
  "www.linkedin.com",
  "indeed.com",
  "www.indeed.com",
  "ziprecruiter.com",
  "www.ziprecruiter.com",
  "careerbuilder.com",
  "www.careerbuilder.com",
  "glassdoor.com",
  "www.glassdoor.com"
];

export function assertNotProhibitedHost(url: string) {
  const host = new URL(url).hostname.toLowerCase();

  if (prohibitedJobBoardHosts.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
    throw new Error(
      "This source is intentionally blocked. Use manual paste/bookmarklet import for job boards that prohibit automated access."
    );
  }
}

const namedEntities: Record<string, string> = {
  nbsp: " ",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  bull: "•"
};

function decodeCodePoint(value: number) {
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : "";
}

/** Decodes common named and numeric HTML entities; `&amp;` is decoded last so it is not double-decoded. */
export function decodeHtmlEntities(text: string) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => decodeCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => decodeCodePoint(Number.parseInt(decimal, 10)))
    .replace(/&([a-z]+);/gi, (entity, name: string) => namedEntities[name.toLowerCase()] ?? entity)
    .replace(/&amp;/g, "&");
}

export function htmlToText(html: string) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
}

/** Plain-text items of an HTML list fragment such as `<li>One</li><li>Two</li>`. */
export function htmlListItems(html: string) {
  return html
    .split(/<\/li>/i)
    .map((item) => htmlToText(item))
    .filter(Boolean);
}

/** Maps ATS workplace values (remote, hybrid, onsite/OnSite/on-site) to a display work style. */
export function workStyleLabel(value: unknown) {
  const normalized = typeof value === "string" ? value.toLowerCase().replace(/[\s_-]/g, "") : "";

  if (normalized === "remote") {
    return "Remote";
  }
  if (normalized === "hybrid") {
    return "Hybrid";
  }
  if (normalized === "onsite" || normalized === "inoffice") {
    return "On-site";
  }

  return undefined;
}

export function detectTechStack(text: string) {
  const terms = [
    "JavaScript",
    "TypeScript",
    "React",
    "Node.js",
    "Express",
    "Python",
    "Django",
    "SQL",
    "PostgreSQL",
    "MongoDB",
    "AWS",
    "REST",
    "GraphQL",
    "Salesforce",
    "HubSpot",
    "Zendesk",
    "APIs"
  ];
  const lower = text.toLowerCase();

  return uniqueStrings(terms.filter((term) => lower.includes(term.toLowerCase().replace(".", ""))));
}

// A posting sometimes ends a bullet at a comma and carries it on in the next one ("…product
// demos," then "account-specific use cases…"). A line ending with a comma, followed by one that
// starts in lower case, is one line.
export function continuesLine(previous: string, next: string) {
  return previous.endsWith(",") && /^\p{Ll}/u.test(next);
}

export function joinContinuedLines(lines: readonly string[]) {
  const joined: string[] = [];
  for (const line of lines) {
    const last = joined.length - 1;
    if (last >= 0 && continuesLine(joined[last]!, line)) joined[last] = `${joined[last]} ${line}`;
    else joined.push(line);
  }
  return joined;
}

// Free text splits on lines and bullet marks; one long line is usually prose, not a
// requirement. A real list item can be a long must-have, so callers splitting known
// bullets may allow more. A dash or star is a bullet only at the start of a line or after a
// space, so "A self- starter attitude" stays one line.
export function splitRequirementText(text: string, maxLength = 220) {
  const lines = text
    .split(/\n|•|\s[-*]\s/u)
    .map((item) => item.replace(/^\s*(?:[-*]\s+)+/u, "").trim())
    .filter(Boolean);
  return uniqueStrings(
    joinContinuedLines(lines).filter((item) => item.length > 12 && item.length < maxLength)
  ).slice(0, 24);
}

export function parseSalaryRange(text?: string | null) {
  if (!text) {
    return {};
  }

  const normalized = text.replace(/,/g, "").toLowerCase();
  const matches = [...normalized.matchAll(/\$?\s*(\d{2,3})(k|000)?/g)]
    .map((match) => {
      const value = Number(match[1]);
      return match[2] === "k" || value < 1000 ? value * 1000 : value;
    })
    .filter((value) => value >= 20000 && value <= 500000);

  if (!matches.length) {
    return {};
  }

  return {
    salaryMin: Math.min(...matches),
    salaryMax: Math.max(...matches)
  };
}

export function pickFirstText(...values: Array<unknown>) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

const hourSeconds = 60 * 60;

/**
 * Asks a paid provider, and gives up after 30 seconds. Fresh always asks. Otherwise the same search
 * again within the same clock hour gets its saved answer, so a second press isn't paid for twice.
 *
 * Next saves answers by address, and hands back an expired one, even days old, while it fetches the
 * next. So the hour goes in the address, after the #, which is never sent to the provider.
 */
export function fetchPaidProvider(url: string, init: RequestInit, fresh = false) {
  const signal = AbortSignal.timeout(30_000);
  if (fresh) {
    return fetch(url, { ...init, signal, cache: "no-store" });
  }

  const hour = Math.floor(Date.now() / (hourSeconds * 1000));
  return fetch(`${url}#${hour}`, { ...init, signal, next: { revalidate: hourSeconds } });
}
