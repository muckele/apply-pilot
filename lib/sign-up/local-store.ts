import type { SignUpAnswers } from "@/lib/sign-up/answers";
import type { ResumeBuilderAnswers } from "@/lib/sign-up/resume-builder";
import { isSignUpScreenKey, type NavContext, type SignUpScreenKey } from "@/lib/sign-up/screens";

/**
 * What the sign-up keeps in this browser: the answers given before sign-in, the screen the
 * person is on, and the résumé-builder draft. Sensitive answers and contact details are never
 * kept here: they go straight to the account. Every storage call is wrapped, because storage
 * can be missing, blocked or full.
 */

const KEY = "apply-pilot:sign-up:v1";

// Answers kept in the browser until the owner-approved profile fields exist (plan Task 9).
const LOCAL_ANSWER_KEYS = ["workStatus", "searchStatus", "priorities", "level", "painPoints"] as const;

export type SignUpLocal = {
  answers: Pick<SignUpAnswers, (typeof LOCAL_ANSWER_KEYS)[number]>;
  step?: SignUpScreenKey;
  termsAcceptedAt?: string;
  nav?: Pick<NavContext, "resumeChoice" | "employerChoice" | "skipDemographics">;
  builder?: ResumeBuilderAnswers;
  boardsChecked?: number;
};

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function localAnswers(answers: SignUpAnswers): SignUpLocal["answers"] {
  return Object.fromEntries(
    LOCAL_ANSWER_KEYS.flatMap((key) => (answers[key] === undefined ? [] : [[key, answers[key]]]))
  ) as SignUpLocal["answers"];
}

export function readSignUpLocal(): SignUpLocal {
  const store = storage();
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return { answers: {} };
    const parsed = JSON.parse(raw) as Partial<SignUpLocal> & { v?: unknown };
    if (parsed.v !== 1) return { answers: {} };
    return {
      answers: localAnswers((parsed.answers ?? {}) as SignUpAnswers),
      step: isSignUpScreenKey(parsed.step) ? parsed.step : undefined,
      termsAcceptedAt: typeof parsed.termsAcceptedAt === "string" ? parsed.termsAcceptedAt : undefined,
      nav: parsed.nav && typeof parsed.nav === "object" ? parsed.nav : undefined,
      builder: parsed.builder && Array.isArray(parsed.builder.jobs) ? parsed.builder : undefined,
      boardsChecked: typeof parsed.boardsChecked === "number" ? parsed.boardsChecked : undefined
    };
  } catch {
    return { answers: {} };
  }
}

export function writeSignUpLocal(value: SignUpLocal): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(KEY, JSON.stringify({ v: 1, ...value, answers: localAnswers(value.answers) }));
    return true;
  } catch {
    return false;
  }
}
