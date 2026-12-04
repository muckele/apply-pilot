import { z } from "zod";

import { SIGN_UP_SCREEN_KEYS } from "@/lib/sign-up/screens";

/**
 * The sign-up's answers, the options each screen offers, and the lines it says back. Client-safe:
 * no server or classifier imports, so the flow's bundle stays small.
 */

const option = <V extends string>(value: V, label: string) => ({ value, label }) as const;

export const WORK_STATUS_OPTIONS = [
  option("EMPLOYED", "Employed"),
  option("NOT_WORKING", "Not working"),
  option("SELF_EMPLOYED", "Self-employed / freelancing"),
  option("STUDENT", "Student / first job")
] as const;

export const SEARCH_STATUS_OPTIONS = [
  option("ACTIVE", "Actively looking"),
  option("OPEN", "Open to the right role"),
  option("EXPLORING", "Just exploring")
] as const;

export const PRIORITY_OPTIONS = [
  option("FIRST_JOB", "First full-time job"),
  option("MOVE_UP", "Move up"),
  option("SWITCH_CAREERS", "Switch careers"),
  option("WORK_LIFE_BALANCE", "Better work-life balance"),
  option("HIGHER_PAY", "Higher pay"),
  option("STABILITY", "Stability"),
  option("REMOTE", "Remote work")
] as const;

export const MAX_PRIORITIES = 3;

export const WORK_STYLE_OPTIONS = [
  option("REMOTE", "Remote"),
  option("HYBRID", "Hybrid"),
  option("ONSITE", "On-site"),
  option("FLEXIBLE", "Any of these")
] as const;

export const LEVEL_OPTIONS = [
  option("ENTRY", "Entry level / new grad"),
  option("JUNIOR", "Junior"),
  option("MID", "Mid-level"),
  option("SENIOR", "Senior"),
  option("LEAD", "Lead / expert")
] as const;

export const PAIN_POINT_OPTIONS = [
  option("SLOW_FORMS", "Forms take forever"),
  option("TOO_MANY", "Too many to track"),
  option("NO_REPLIES", "Not hearing back"),
  option("UNSURE_FIT", "Not sure what fits")
] as const;

export const WORK_AUTH_COUNTRIES = [
  "United States",
  "Canada",
  "United Kingdom",
  "Ireland",
  "Germany",
  "India",
  "Australia"
] as const;

// Only "are you authorized to work there?" is saved, per country. Immigration status and
// citizenship are never asked or stored (QA-1's Fill contract).
export const WORK_AUTH_OPTIONS = ["Yes", "No"] as const;

// Yes, then No, as WORK_AUTH_OPTIONS: the two questions sit together on the application details
// page, and with opposite orders a click on the first option of each meant different answers
// (2026-12-04). Validation is z.enum, so the order changes no saved answer.
export const SPONSORSHIP_OPTIONS = ["Yes", "No"] as const;
export const RELOCATE_OPTIONS = ["Yes", "No", "For the right role"] as const;
export const START_OPTIONS = ["Immediately", "In 2 weeks", "In a month", "In 2 months or more"] as const;
export const PREFER_NOT_TO_SAY = "Prefer not to say";
export const GENDER_OPTIONS = ["Female", "Male", "Non-binary", PREFER_NOT_TO_SAY] as const;
export const RACE_OPTIONS = [
  "Hispanic or Latino",
  "White",
  "Black or African American",
  "Asian",
  "American Indian or Alaska Native",
  "Native Hawaiian or Other Pacific Islander",
  "Two or more races",
  PREFER_NOT_TO_SAY
] as const;
export const VETERAN_OPTIONS = ["I am not a protected veteran", "I am a protected veteran", PREFER_NOT_TO_SAY] as const;
export const DISABILITY_OPTIONS = [
  "No, I don't have a disability",
  "Yes, I have a disability (or had one)",
  PREFER_NOT_TO_SAY
] as const;

// A short starting set of role chips. The person can type any title; several role families are fine.
export const SUGGESTED_ROLES = [
  "Software Engineer",
  "Data Analyst",
  "Product Manager",
  "Customer Success",
  "Sales Development Representative",
  "Marketing Coordinator",
  "Operations Associate",
  "UX Designer"
] as const;

type ValueOf<T extends readonly { value: string }[]> = T[number]["value"];
export type WorkStatus = ValueOf<typeof WORK_STATUS_OPTIONS>;
export type SearchStatus = ValueOf<typeof SEARCH_STATUS_OPTIONS>;
export type Priority = ValueOf<typeof PRIORITY_OPTIONS>;
export type WorkStyle = ValueOf<typeof WORK_STYLE_OPTIONS>;
export type ExperienceLevel = ValueOf<typeof LEVEL_OPTIONS>;
export type PainPoint = ValueOf<typeof PAIN_POINT_OPTIONS>;
export type WorkAuthCountry = (typeof WORK_AUTH_COUNTRIES)[number];

export type SignUpAnswers = {
  workStatus?: WorkStatus;
  searchStatus?: SearchStatus;
  priorities?: Priority[];
  roles?: string[];
  workStyle?: WorkStyle;
  places?: string[];
  salaryMin?: number | null;
  salaryMax?: number | null;
  location?: string;
  city?: string;
  region?: string;
  country?: string;
  yearsExperience?: number | null;
  level?: ExperienceLevel;
  proud?: string;
  workAuthCountry?: WorkAuthCountry;
  workAuthorized?: string;
  sponsorship?: string;
  relocate?: string;
  startDate?: string;
  gender?: string;
  race?: string;
  veteran?: string;
  disability?: string;
  painPoints?: PainPoint[];
};

const values = <T extends readonly { value: string }[]>(options: T) =>
  options.map((entry) => entry.value) as [T[number]["value"], ...T[number]["value"][]];

const listText = (max: number) => z.array(z.string().trim().min(2).max(120)).max(max);
const salary = z.number().int().min(1).max(10_000_000).nullable();
const offered = <T extends readonly string[]>(choices: T) => z.enum(choices as unknown as [string, ...string[]]).nullable();

// One entry per kind of save. "where-you-are" takes any of the first three answers, so one call
// can also carry the answers given before sign-in.
export const signUpSaveSchema = z.discriminatedUnion("screen", [
  z.object({
    screen: z.literal("where-you-are"),
    workStatus: z.enum(values(WORK_STATUS_OPTIONS)).optional(),
    searchStatus: z.enum(values(SEARCH_STATUS_OPTIONS)).optional(),
    priorities: z.array(z.enum(values(PRIORITY_OPTIONS))).max(MAX_PRIORITIES).optional()
  }),
  z.object({ screen: z.literal("pain-points"), painPoints: z.array(z.enum(values(PAIN_POINT_OPTIONS))).max(PAIN_POINT_OPTIONS.length) }),
  z.object({ screen: z.literal("step"), step: z.enum(SIGN_UP_SCREEN_KEYS) }),
  z.object({ screen: z.literal("complete") }),
  z.object({ screen: z.literal("save"), termsAccepted: z.literal(true) }),
  z.object({ screen: z.literal("roles"), roles: listText(16) }),
  z.object({ screen: z.literal("where"), workStyle: z.enum(values(WORK_STYLE_OPTIONS)), places: listText(12) }),
  z.object({ screen: z.literal("salary"), salaryMin: salary, salaryMax: salary }),
  // Checked against applicationDetailsInputSchema on the server.
  z.object({
    screen: z.literal("details"),
    details: z.record(z.string()),
    city: z.string().trim().max(80),
    region: z.string().trim().max(80),
    country: z.string().trim().max(80)
  }),
  z.object({
    screen: z.literal("experience"),
    yearsExperience: z.number().int().min(0).max(60).nullable(),
    experienceLevel: z.enum(values(LEVEL_OPTIONS)).optional()
  }),
  z.object({ screen: z.literal("proud"), proud: z.string().trim().max(1000) }),
  z.object({ screen: z.literal("work-auth"), country: z.enum(WORK_AUTH_COUNTRIES), answer: z.enum(WORK_AUTH_OPTIONS) }),
  z.object({ screen: z.literal("sponsorship"), country: z.enum(WORK_AUTH_COUNTRIES), answer: offered(SPONSORSHIP_OPTIONS) }),
  z.object({ screen: z.literal("start"), relocate: offered(RELOCATE_OPTIONS), startDate: offered(START_OPTIONS) }),
  z.object({ screen: z.literal("gender"), answer: offered(GENDER_OPTIONS) }),
  z.object({ screen: z.literal("race"), answer: offered(RACE_OPTIONS) }),
  z.object({ screen: z.literal("veteran"), answer: offered(VETERAN_OPTIONS) }),
  z.object({ screen: z.literal("disability"), answer: offered(DISABILITY_OPTIONS) })
]);

export type SignUpSave = z.infer<typeof signUpSaveSchema>;

/**
 * The job searches after a roles change: the new roles first, then the person's other saved
 * searches (free queries) with the old role entries taken out. Unchanged roles leave the list as
 * it was, so confirming a prefilled answer writes nothing.
 */
export function mergeTargetSearches(existing: readonly string[], oldRoles: readonly string[], newRoles: readonly string[]): string[] {
  const key = (value: string) => value.trim().toLowerCase();
  if (oldRoles.length === newRoles.length && oldRoles.every((role, index) => role === newRoles[index])) {
    return [...existing];
  }
  const replaced = new Set([...oldRoles, ...newRoles].map(key));
  const seen = new Set<string>();
  return [...newRoles, ...existing.filter((search) => !replaced.has(key(search)))].filter((search) => {
    const k = key(search);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const PRIORITY_PHRASES: Record<Priority, string> = {
  FIRST_JOB: "a first full-time job",
  MOVE_UP: "a move up",
  SWITCH_CAREERS: "a career switch",
  WORK_LIFE_BALANCE: "better work-life balance",
  HIGHER_PAY: "higher pay",
  STABILITY: "stability",
  REMOTE: "remote work"
};

function joinList(parts: string[]) {
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** Repeats the person's priorities back. It promises nothing Apply Pilot doesn't do. */
export function echoLine(priorities: readonly Priority[] | undefined): string | null {
  const phrases = (priorities ?? []).map((priority) => PRIORITY_PHRASES[priority]).filter(Boolean);
  return phrases.length ? `Got it: ${joinList(phrases)}.` : null;
}

// The daily cron runs board discovery for everyone with saved job searches, so "every day" is true.
const PLAN_ADVICE: Record<SearchStatus, string> = {
  ACTIVE: "You're actively looking, so open Jobs each day and apply to the best few.",
  OPEN: "You're open to the right role, so look in Jobs once or twice a week and save the ones worth a move.",
  EXPLORING: "You're exploring, so look in Jobs whenever you like. Your list stays fresh."
};

export function planLine(searchStatus: SearchStatus | string | undefined): string {
  const advice = PLAN_ADVICE[searchStatus as SearchStatus] ?? PLAN_ADVICE.OPEN;
  return `Apply Pilot checks company job boards for your roles every day and adds new matches to Jobs. ${advice}`;
}

export type ReadinessInput = {
  answers: SignUpAnswers;
  hasMasterResume: boolean;
  missingRequiredDetails: number;
};

/** The "Profile ready" meter: real parts of the profile, each done or not. */
export function profileReadiness({ answers, hasMasterResume, missingRequiredDetails }: ReadinessInput) {
  const parts: Array<[string, boolean]> = [
    ["Roles", Boolean(answers.roles?.length)],
    ["Where you want to work", Boolean(answers.workStyle)],
    ["Résumé", hasMasterResume],
    ["Contact details", missingRequiredDetails === 0],
    ["Experience", answers.yearsExperience !== undefined && answers.yearsExperience !== null],
    ["Work authorization", Boolean(answers.workAuthorized && answers.sponsorship)]
  ];
  return {
    done: parts.filter(([, done]) => done).length,
    total: parts.length,
    missing: parts.filter(([, done]) => !done).map(([label]) => label)
  };
}

/** "the United States" in a question, "Canada" as is. */
export function countryInQuestion(country: string) {
  return country === "United States" || country === "United Kingdom" ? `the ${country}` : country;
}

/** One line for "Location" and the profile: "Austin, TX", or the country when no city or region is given. */
export function locationLine(city: string, region: string, country: string) {
  const local = [city.trim(), region.trim()].filter(Boolean).join(", ");
  return local || country.trim();
}

/** The salary as the person's own "Desired salary" answer: plain digits, so number fields accept it. */
export function desiredSalaryAnswer(salaryMin: number | null, salaryMax: number | null): string | null {
  if (salaryMin && salaryMax) return `${salaryMin}-${salaryMax}`;
  return salaryMin ? String(salaryMin) : salaryMax ? String(salaryMax) : null;
}

/** A stored option value, kept only if it is still one of the offered options. */
export function offeredValue<T extends readonly { value: string }[]>(options: T, value: string | null | undefined) {
  return options.find((option) => option.value === value)?.value as T[number]["value"] | undefined;
}

export function offeredValues<T extends readonly { value: string }[]>(options: T, values: readonly string[] | null | undefined) {
  return (values ?? []).flatMap((value) => {
    const kept = offeredValue(options, value);
    return kept ? [kept] : [];
  });
}
