import { normalizeText } from "@/lib/normalize";

/**
 * Sign-up answers kept as the person's own saved answers (Answer Vault rows). Each question was
 * checked against the form classifier, so Fill can map it without classifier changes. Sensitive
 * rows are saved exactly as given, never sent to AI and never used for matching.
 */
export const SIGN_UP_VAULT_ENTRIES = {
  yearsExperience: { category: "EXPERIENCE", question: "How many years of experience do you have?", sensitive: false },
  proud: { category: "EXPERIENCE", question: "Something I'm proud of that isn't on my résumé", sensitive: false },
  workAuthCountry: { category: "WORK_AUTHORIZATION", question: "Work authorization country", sensitive: true },
  workAuthStatus: { category: "WORK_AUTHORIZATION", question: "Work authorization status", sensitive: true },
  sponsorship: {
    category: "WORK_AUTHORIZATION",
    question: "Will you now or in the future require visa sponsorship?",
    sensitive: true
  },
  relocate: { category: "AVAILABILITY", question: "Are you willing to relocate?", sensitive: false },
  startDate: { category: "AVAILABILITY", question: "When can you start?", sensitive: false },
  gender: { category: "EEO", question: "Gender", sensitive: true },
  race: { category: "EEO", question: "Race/ethnicity", sensitive: true },
  veteran: { category: "EEO", question: "Veteran status", sensitive: true },
  disability: { category: "EEO", question: "Disability status", sensitive: true }
} as const;

export type SignUpVaultKey = keyof typeof SIGN_UP_VAULT_ENTRIES;

export type VaultRow = Readonly<{
  id: string;
  category: string;
  question: string;
  normalizedQuestion: string;
  answer: string;
  sensitive: boolean;
  isActive: boolean;
}>;

export type VaultCreate = Readonly<{
  category: string;
  question: string;
  normalizedQuestion: string;
  answer: string;
  sensitive: boolean;
  isActive: true;
}>;

export type VaultUpdate = Readonly<{ id: string; category: string; answer: string; sensitive: boolean; isActive: true }>;

export type VaultSavePlan = { creates: VaultCreate[]; updates: VaultUpdate[]; deactivateIds: string[] };

export const SIGN_UP_VAULT_QUESTIONS = Object.values(SIGN_UP_VAULT_ENTRIES).map((entry) => normalizeText(entry.question));

/** Rows to create, update or turn off. A null or blank answer turns the row off; nothing is deleted. */
export function planVaultSave(
  rows: readonly VaultRow[],
  entries: ReadonlyArray<{ key: SignUpVaultKey; answer: string | null }>
): VaultSavePlan {
  const plan: VaultSavePlan = { creates: [], updates: [], deactivateIds: [] };
  for (const { key, answer } of entries) {
    const entry = SIGN_UP_VAULT_ENTRIES[key];
    const normalizedQuestion = normalizeText(entry.question);
    const existing = rows.find((row) => row.normalizedQuestion === normalizedQuestion);
    const value = answer?.trim() ?? "";
    if (!value) {
      if (existing?.isActive) plan.deactivateIds.push(existing.id);
      continue;
    }
    if (!existing) {
      plan.creates.push({
        category: entry.category,
        question: entry.question,
        normalizedQuestion,
        answer: value,
        sensitive: entry.sensitive,
        isActive: true
      });
      continue;
    }
    const unchanged =
      existing.answer === value &&
      existing.category === entry.category &&
      existing.sensitive === entry.sensitive &&
      existing.isActive;
    if (!unchanged) {
      plan.updates.push({ id: existing.id, category: entry.category, answer: value, sensitive: entry.sensitive, isActive: true });
    }
  }
  return plan;
}
