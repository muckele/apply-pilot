import { z } from "zod";

import { applicationDetailsInputSchema } from "@/lib/application-details";
import { jobLocationCountry, namedCountry } from "@/lib/application-runs/saved-answer-jurisdiction";
import { normalizeText } from "@/lib/normalize";
import {
  SPONSORSHIP_OPTIONS,
  WORK_AUTH_COUNTRIES,
  WORK_AUTH_OPTIONS,
  type WorkAuthCountry
} from "@/lib/sign-up/answers";
import {
  SIGN_UP_VAULT_ENTRIES,
  placeVaultEntries,
  planVaultSave,
  sponsorshipEntry,
  workAuthorizationEntry,
  type VaultEntry,
  type VaultRow,
  type VaultSavePlan
} from "@/lib/sign-up/vault";

/**
 * Where the applicant lives and their work eligibility, on "Your application details" (D039
 * amendment, 2026-12-04). Accounts made before the one-question-per-screen sign-up never gave
 * these answers, so Fill left Greenhouse's Location (City), Country, "From where do you intend to
 * work?" and work-authorization questions empty for them.
 *
 * The page saves the very Answer Vault rows the sign-up saves (lib/sign-up/vault.ts): the same
 * questions, categories and per-country wording. Saving there is the applicant's confirmation
 * (D034), so a masked or turned-off row is unmasked and turned back on. A Yes or No is only ever
 * the applicant's own choice: never prefilled from anything but their own saved answer, never
 * written by AI, never sent to AI.
 */

export type PlaceKey = "city" | "region" | "country";

const PLACE_FIELDS: ReadonlyArray<Readonly<{ key: PlaceKey; entry: VaultEntry }>> = [
  { key: "city", entry: SIGN_UP_VAULT_ENTRIES.city },
  { key: "region", entry: SIGN_UP_VAULT_ENTRIES.region },
  { key: "country", entry: SIGN_UP_VAULT_ENTRIES.country }
];

// The rows this page reads: where the person lives, and both work-eligibility questions per country.
export const APPLICATION_DETAILS_ANSWER_QUESTIONS: readonly string[] = [
  ...placeVaultEntries({ city: "", region: "", country: "" }).map(({ entry }) => entry),
  ...WORK_AUTH_COUNTRIES.flatMap((country) => [workAuthorizationEntry(country), sponsorshipEntry(country)])
].map((entry) => normalizeText(entry.question));

export type Place = Readonly<Record<PlaceKey, string>>;

export type PlaceStatus = "CONFIRMED" | "FROM_PROFILE" | "FROM_RESUME" | "NOT_USED" | "MISSING";

export type PlaceFieldView = Readonly<{ key: PlaceKey; label: string; value: string; status: PlaceStatus }>;

export type PlaceView = Readonly<{ fields: PlaceFieldView[] }>;

export type YesNo = (typeof WORK_AUTH_OPTIONS)[number];

// OTHER: a saved answer in other words than Yes or No. The page shows no choice and leaves it as is.
export type WorkAnswerStatus = "CONFIRMED" | "NOT_USED" | "OTHER" | "MISSING";

export type WorkAnswerView = Readonly<{ answer: YesNo | null; status: WorkAnswerStatus }>;

export type WorkEligibilityCountryView = Readonly<{
  country: WorkAuthCountry;
  authorized: WorkAnswerView;
  sponsorship: WorkAnswerView;
}>;

export type WorkEligibilityView = Readonly<{ countries: WorkEligibilityCountryView[] }>;

function activeRow(rows: readonly VaultRow[], entry: VaultEntry): VaultRow | undefined {
  const normalizedQuestion = normalizeText(entry.question);
  return rows.find((row) => row.normalizedQuestion === normalizedQuestion && row.isActive);
}

// What Fill reads: active, unmasked, and filed in the category Fill looks in.
function usedByFill(row: VaultRow, entry: VaultEntry): boolean {
  return row.isActive && !row.sensitive && row.category === entry.category;
}

// The sign-up's country with this country code ("US" is "United States"), or null.
function workAuthCountryByCode(code: string | null): WorkAuthCountry | null {
  return code === null ? null : WORK_AUTH_COUNTRIES.find((country) => namedCountry(country) === code) ?? null;
}

// The sign-up's country a written country names ("USA" and "United States" alike), or null.
function workAuthCountry(text: string): WorkAuthCountry | null {
  return workAuthCountryByCode(namedCountry(text));
}

// Words that make a written location something other than one place.
const NOT_ONE_PLACE = /\b(?:remote|hybrid|anywhere|worldwide|global|area|greater|metro|based|onsite)\b/iu;

/**
 * A written location ("Dallas, TX", "Leeds, England", "Canada") as City, State or region and
 * Country, or null when it isn't clearly one place. The country comes from the last part when that
 * is a country, else from a US state or Canadian province ("TX", "Nova Scotia"); a code that is
 * also a country's ("CA") names none (D039), so the country is left for the applicant.
 */
export function parsePlace(text: string | null | undefined): Place | null {
  const value = (text ?? "").replace(/\s+/gu, " ").trim();
  // A postcode, several places, or "Remote" and the like.
  if (!value || /[\d;/|•·()[\]]/u.test(value) || /\s(?:or|and|&)\s/iu.test(value) || NOT_ONE_PLACE.test(value)) return null;
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length > 3 || parts.some((part) => !part)) return null;
  const last = parts[parts.length - 1];
  const code = namedCountry(last);
  const local = code === null ? parts : parts.slice(0, -1);
  if (local.length > 2) return null;
  // One part beside a country may be a city or a state ("Texas, USA"); one part alone may be either.
  if (local.length === 1 && (code === null || jobLocationCountry(local[0]) !== null)) return null;
  const country = code !== null
    ? workAuthCountryByCode(code) ?? last
    : workAuthCountryByCode(jobLocationCountry(value)) ?? "";
  return { city: local[0] ?? "", region: local[1] ?? "", country };
}

function resumeLocation(contactInfo: unknown): string | null {
  if (!contactInfo || typeof contactInfo !== "object" || Array.isArray(contactInfo)) return null;
  const location = (contactInfo as Record<string, unknown>).location;
  return typeof location === "string" ? location : null;
}

/**
 * Where the applicant lives, from the first source that has it: their saved rows (the sign-up's or
 * this page's), then their profile location, then their résumé's, each read only when it is clearly
 * one place. Sources are never mixed. A turned-off row is not shown.
 */
export function buildPlaceView(input: {
  rows: readonly VaultRow[];
  profileLocation: string | null;
  contactInfo: unknown;
}): PlaceView {
  const field = (key: PlaceKey, label: string, value: string, status: PlaceStatus): PlaceFieldView => ({ key, label, value, status });
  const saved = PLACE_FIELDS.map(({ entry }) => activeRow(input.rows, entry));
  if (saved.some(Boolean)) {
    return {
      fields: PLACE_FIELDS.map(({ key, entry }, index) => {
        const row = saved[index];
        if (!row) return field(key, entry.question, "", "MISSING");
        return field(key, entry.question, row.answer, usedByFill(row, entry) ? "CONFIRMED" : "NOT_USED");
      })
    };
  }
  const fromProfile = parsePlace(input.profileLocation);
  const place = fromProfile ?? parsePlace(resumeLocation(input.contactInfo));
  const status: PlaceStatus = fromProfile ? "FROM_PROFILE" : "FROM_RESUME";
  return {
    fields: PLACE_FIELDS.map(({ key, entry }) => {
      const value = place?.[key] ?? "";
      return field(key, entry.question, value, value ? status : "MISSING");
    })
  };
}

/**
 * Each country the applicant has answered for, in the sign-up's order, with their saved answers.
 * With none, one country to answer for: their own Country when the sign-up asks about it, else the
 * United States. Nothing is ever chosen for them.
 */
export function buildWorkEligibilityView(input: { rows: readonly VaultRow[]; country: string }): WorkEligibilityView {
  const answerView = (entry: VaultEntry): WorkAnswerView => {
    const row = activeRow(input.rows, entry);
    if (!row) return { answer: null, status: "MISSING" };
    const answer = WORK_AUTH_OPTIONS.find((option) => option === row.answer.trim()) ?? null;
    if (answer === null) return { answer: null, status: "OTHER" };
    return { answer, status: usedByFill(row, entry) ? "CONFIRMED" : "NOT_USED" };
  };
  const countries = WORK_AUTH_COUNTRIES.map((country): WorkEligibilityCountryView => ({
    country,
    authorized: answerView(workAuthorizationEntry(country)),
    sponsorship: answerView(sponsorshipEntry(country))
  }));
  const answered = countries.filter((entry) => entry.authorized.status !== "MISSING" || entry.sponsorship.status !== "MISSING");
  if (answered.length > 0) return { countries: answered };
  const first = workAuthCountry(input.country) ?? "United States";
  return { countries: countries.filter((entry) => entry.country === first) };
}

const placeText = z.string().trim().max(80);

const placeInputSchema = z.object({ city: placeText, region: placeText, country: placeText }).strict();

// A question left blank is left out: it is never written and never turned off.
const workEligibilityInputSchema = z
  .array(
    z
      .object({
        country: z.enum(WORK_AUTH_COUNTRIES),
        authorized: z.enum(WORK_AUTH_OPTIONS).optional(),
        sponsorship: z.enum(SPONSORSHIP_OPTIONS).optional()
      })
      .strict()
  )
  .max(WORK_AUTH_COUNTRIES.length)
  .refine((entries) => new Set(entries.map((entry) => entry.country)).size === entries.length, "Answer each country once.");

// The page's one save: the contact details and links, plus these two sections. A section that is
// left out is left as it is.
export const applicationDetailsPageInputSchema = applicationDetailsInputSchema
  .extend({ place: placeInputSchema.optional(), workEligibility: workEligibilityInputSchema.optional() })
  .strict();

export type ApplicationDetailsPageInput = z.infer<typeof applicationDetailsPageInputSchema>;

/** The rows to create, update or turn off: the sign-up's own entries, saved as a confirmation. */
export function planApplicationDetailsAnswersSave(
  input: Pick<ApplicationDetailsPageInput, "place" | "workEligibility">,
  rows: readonly VaultRow[]
): VaultSavePlan {
  const entries: Array<{ entry: VaultEntry; answer: string | null }> = input.place ? placeVaultEntries(input.place) : [];
  for (const { country, authorized, sponsorship } of input.workEligibility ?? []) {
    if (authorized) entries.push({ entry: workAuthorizationEntry(country), answer: authorized });
    if (sponsorship) entries.push({ entry: sponsorshipEntry(country), answer: sponsorship });
  }
  return planVaultSave(rows, entries, { unmask: true });
}
