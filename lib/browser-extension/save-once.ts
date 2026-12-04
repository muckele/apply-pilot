import type { PublicPacketAnswer } from "@/lib/browser-extension/api-client";
import { isAllowedAppOrigin } from "@/lib/browser-extension/app-origin";

// "Save it once" (owner, "Yes, build both", 2026-12-04). After the owner's Figma run, Fill left
// Location (City), Country and "From where do you intend to work?" because no city or country was
// confirmed, and work authorization because no answer was saved. When Fill leaves a field only for
// that reason, the note on the form and the side panel add one short line, a link that opens Apply
// Pilot's application details in a new tab. The link carries no data: a fixed path and anchor on
// the Apply Pilot origin, never a query string or an id. Fields left for any other reason (EEO,
// "worked here before", an answer that didn't match) keep today's wording.
//
// Only when nothing is saved (2026-12-04, the owner's next Figma run): the server says so in
// `nothingSaved`. Answers that are saved but don't fit this job (its country is unclear, or they are
// another country's) keep the plain "left for you" wording, with no link.

export type SaveOnceKind = "LOCATION" | "WORK_ELIGIBILITY";

export const SAVE_ONCE_KINDS: readonly SaveOnceKind[] = ["LOCATION", "WORK_ELIGIBILITY"];

export const SAVE_ONCE_COPY: Readonly<Record<SaveOnceKind, string>> = {
  LOCATION: "Save your city and country once and Apply Pilot fills them on every form.",
  WORK_ELIGIBILITY: "Save whether you can work here once."
};

const APPLICATION_DETAILS_PATH = "/settings/application-details";
const ANCHORS: Readonly<Record<SaveOnceKind, string>> = {
  LOCATION: "location",
  WORK_ELIGIBILITY: "work-eligibility"
};

// The contact details a saved city and country fill: the location line, the city and the country.
const LOCATION_KEYS: readonly string[] = ["contact.location", "contact.address.city", "contact.address.country"];
const WORK_CLASSIFICATIONS: readonly string[] = ["WORK_AUTHORIZATION", "SPONSORSHIP"];
const NOTHING_CONFIRMED: readonly string[] = ["UNCONFIRMED_APPLICANT_CONTACT", "NO_ELIGIBLE_SOURCE"];

// Which line a field left for the user gets: only when Fill had nothing to fill it with because
// nothing is saved or confirmed for it.
export function saveOnceKind(answer: PublicPacketAnswer): SaveOnceKind | null {
  if (answer.disposition !== "MANUAL_ONLY" || (answer.proposal !== null && answer.proposal !== undefined)) return null;
  if (answer.nothingSaved !== true) return null;
  const classification = String(answer.classification);
  const reason = answer.dispositionReason ?? "";
  if (
    classification === "CONTACT" &&
    typeof answer.semanticFieldKey === "string" &&
    LOCATION_KEYS.includes(answer.semanticFieldKey) &&
    NOTHING_CONFIRMED.includes(reason)
  ) return "LOCATION";
  if (WORK_CLASSIFICATIONS.includes(classification) && reason === "NO_ELIGIBLE_SOURCE") return "WORK_ELIGIBILITY";
  return null;
}

// The line's link: Apply Pilot's application details at the kind's anchor, on an origin the
// extension may use. Anything else is no link.
export function saveOnceHref(kind: SaveOnceKind, appOrigin: string): string | null {
  if (!SAVE_ONCE_KINDS.includes(kind) || !isAllowedAppOrigin(appOrigin)) return null;
  return `${appOrigin}${APPLICATION_DETAILS_PATH}#${ANCHORS[kind]}`;
}

// Whether a link is exactly the one reviewed address for its kind, on an allowed origin.
export function isSaveOnceHref(kind: unknown, href: unknown): boolean {
  if (typeof kind !== "string" || !(SAVE_ONCE_KINDS as readonly string[]).includes(kind) || typeof href !== "string") return false;
  let origin: string;
  try {
    origin = new URL(href).origin;
  } catch {
    return false;
  }
  return href === saveOnceHref(kind as SaveOnceKind, origin);
}

export type SaveOnceLink = Readonly<{ kind: SaveOnceKind; href: string }>;

// One link per kind, in a fixed order (location first), for the kinds present.
export function saveOnceLinks(kinds: readonly (SaveOnceKind | null)[], appOrigin: string): SaveOnceLink[] {
  const links: SaveOnceLink[] = [];
  for (const kind of SAVE_ONCE_KINDS) {
    if (!kinds.includes(kind)) continue;
    const href = saveOnceHref(kind, appOrigin);
    if (href !== null) links.push(Object.freeze({ kind, href }));
  }
  return links;
}
