/**
 * The one-question sign-up's screens (Quick Apply spec §3), in order. Navigation is derived from
 * the branch the person took, not from a history stack, so a resumed session still has a correct
 * Back.
 */

export const SIGN_UP_CHAPTERS = ["Where you are", "What you want", "Your background", "Questions employers ask"] as const;

export const SIGN_UP_SCREEN_KEYS = [
  "work-status",
  "search-status",
  "priorities",
  "save",
  "roles",
  "where",
  "salary",
  "match-count",
  "resume-fork",
  "resume-upload",
  "build-job",
  "build-did",
  "build-more",
  "build-education",
  "build-skills",
  "build-review",
  "details",
  "experience",
  "proud",
  "employer-intro",
  "work-auth",
  "sponsorship",
  "start",
  "gender",
  "race",
  "veteran",
  "disability",
  "pain-points",
  "chrome",
  "finding",
  "jobs"
] as const;

export type SignUpScreenKey = (typeof SIGN_UP_SCREEN_KEYS)[number];

// 0–3: the progress bar's chapters. 4: the payoff, shown with every chapter done. Screen 4
// ("save") belongs to chapter 1 and shows chapter 0 as done.
type ChapterIndex = 0 | 1 | 2 | 3 | 4;

export type SignUpScreen = Readonly<{ key: SignUpScreenKey; chapter: ChapterIndex; optional: boolean }>;

const CHAPTER_OF: Record<SignUpScreenKey, ChapterIndex> = {
  "work-status": 0,
  "search-status": 0,
  priorities: 0,
  save: 1,
  roles: 1,
  where: 1,
  salary: 1,
  "match-count": 1,
  "resume-fork": 2,
  "resume-upload": 2,
  "build-job": 2,
  "build-did": 2,
  "build-more": 2,
  "build-education": 2,
  "build-skills": 2,
  "build-review": 2,
  details: 2,
  experience: 2,
  proud: 2,
  "employer-intro": 3,
  "work-auth": 3,
  sponsorship: 3,
  start: 3,
  gender: 3,
  race: 3,
  veteran: 3,
  disability: 3,
  "pain-points": 4,
  chrome: 4,
  finding: 4,
  jobs: 4
};

export const SIGN_UP_SCREENS: readonly SignUpScreen[] = SIGN_UP_SCREEN_KEYS.map((key) => ({
  key,
  chapter: CHAPTER_OF[key],
  // Only the email (Google sign-in) is required; every other answer can wait.
  optional: key !== "save"
}));

export type NavContext = Readonly<{
  signedIn: boolean;
  resumeChoice?: "upload" | "build" | "keep";
  employerChoice?: "now" | "later";
  skipDemographics?: boolean;
  buildMore?: boolean;
  jobsEntered?: number;
}>;

const DEMOGRAPHIC_SCREENS = new Set<SignUpScreenKey>(["gender", "race", "veteran", "disability"]);

const STRAIGHT_NEXT: Partial<Record<SignUpScreenKey, SignUpScreenKey>> = {
  "work-status": "search-status",
  "search-status": "priorities",
  priorities: "save",
  roles: "where",
  where: "salary",
  salary: "match-count",
  "match-count": "resume-fork",
  "resume-upload": "details",
  "build-job": "build-did",
  "build-did": "build-more",
  "build-education": "build-skills",
  "build-skills": "build-review",
  "build-review": "details",
  details: "experience",
  experience: "proud",
  proud: "employer-intro",
  "work-auth": "sponsorship",
  sponsorship: "start",
  start: "gender",
  gender: "race",
  race: "veteran",
  veteran: "disability",
  disability: "pain-points",
  "pain-points": "chrome",
  chrome: "finding",
  finding: "jobs"
};

export function nextScreen(key: SignUpScreenKey, ctx: NavContext): SignUpScreenKey | null {
  switch (key) {
    case "save":
      return ctx.signedIn ? "roles" : null;
    case "resume-fork":
      if (ctx.resumeChoice === "build") return "build-job";
      if (ctx.resumeChoice === "upload" || ctx.resumeChoice === "keep") return "resume-upload";
      return "details";
    case "build-more":
      return ctx.buildMore ? "build-job" : "build-education";
    case "employer-intro":
      return ctx.employerChoice === "now" ? "work-auth" : "pain-points";
    case "jobs":
      return null;
    default:
      if (DEMOGRAPHIC_SCREENS.has(key) && ctx.skipDemographics) return "pain-points";
      return STRAIGHT_NEXT[key] ?? null;
  }
}

const STRAIGHT_PREVIOUS: Partial<Record<SignUpScreenKey, SignUpScreenKey>> = Object.fromEntries(
  Object.entries(STRAIGHT_NEXT).map(([from, to]) => [to, from])
);

export function previousScreen(key: SignUpScreenKey, ctx: NavContext): SignUpScreenKey | null {
  switch (key) {
    case "work-status":
      return null;
    case "roles":
      return "save";
    case "resume-upload":
      return "resume-fork";
    case "build-job":
      return (ctx.jobsEntered ?? 0) > 1 ? "build-more" : "resume-fork";
    case "build-education":
      return "build-more";
    case "details":
      if (ctx.resumeChoice === "build") return "build-review";
      if (ctx.resumeChoice === "upload" || ctx.resumeChoice === "keep") return "resume-upload";
      return "resume-fork";
    case "work-auth":
      return "employer-intro";
    case "pain-points":
      if (ctx.employerChoice !== "now") return "employer-intro";
      return ctx.skipDemographics ? "gender" : "disability";
    default:
      return STRAIGHT_PREVIOUS[key] ?? null;
  }
}

export function progressFor(key: SignUpScreenKey): { chapter: number; done: boolean[] } {
  const chapter = CHAPTER_OF[key];
  return { chapter, done: SIGN_UP_CHAPTERS.map((_, index) => index < chapter) };
}

export function isSignUpScreenKey(value: unknown): value is SignUpScreenKey {
  return typeof value === "string" && (SIGN_UP_SCREEN_KEYS as readonly string[]).includes(value);
}
