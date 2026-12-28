import { normalizeText } from "@/lib/normalize";

const exactRemoteLocations = new Set(["remote", "anywhere", "united states", "us", "usa"]);

const remoteNegativePhrases = [
  "not remote",
  "not a remote",
  "no remote",
  "non remote",
  "cannot be remote",
  "remote work is not",
  "remote is not",
  "must be onsite",
  "must be on site",
  "onsite only",
  "on site only",
  "in office only"
];

const refusedRemote =
  /\b(?:not|no|non|never)[\s–—-]+(?:(?:a|any|fully)[\s–—-]+)?(?:remote|work(?:ing)?[\s–—-]+from[\s–—-]+home|wfh)\b(?:\s+(?:work|jobs?|roles?)\b)?/i;

/** A place someone typed for themselves, without any "not remote" or "no WFH": "Dallas, TX (not remote)" is Dallas, TX. */
export function withoutRefusedRemote(place: string) {
  const parts = place.split(refusedRemote);
  if (parts.length === 1) return place;
  return parts
    .map((part) => part.replace(/^[\s,;:.|/()[\]–—-]+|[\s,;:|/([\]–—-]+$/g, ""))
    .filter(Boolean)
    .join(", ");
}

/** Whether a place someone typed for themselves asks for remote work: "Remote", "Work from home", "WFH". */
export function placeSaysRemote(place: string) {
  return /remote|work(ing)? from home|\bwfh\b/.test(normalizeText(withoutRefusedRemote(place)));
}

export function isRemoteLikeText(value: string | null | undefined) {
  const text = normalizeText(value);

  if (!text) {
    return false;
  }

  if (remoteNegativePhrases.some((phrase) => text.includes(phrase))) {
    return false;
  }

  if (exactRemoteLocations.has(text)) {
    return true;
  }

  return (
    text.startsWith("remote ") ||
    text.includes(" remote ") ||
    text.includes("work from home") ||
    text.includes("fully remote") ||
    text.includes("100 remote") ||
    text.includes("remote first") ||
    text.includes("remote eligible") ||
    text.includes("remote within") ||
    text.includes("remote in ") ||
    text.includes("remote us") ||
    text.includes("remote united states")
  );
}
