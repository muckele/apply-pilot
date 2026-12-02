import { normalizeText } from "@/lib/normalize";
import { WORK_AUTH_COUNTRIES, countryInQuestion } from "@/lib/sign-up/answers";

/**
 * Sign-up answers kept as the person's own saved answers (Answer Vault rows), in the shape QA-1's
 * Fill reads: an active, unmasked row in the right category, whose question classifies to the
 * field it answers. Fill types the answer exactly as saved. These rows are never sent to AI and
 * never used for matching. Work authorization and sponsorship name their country, so one
 * country's answer is never used for another.
 */

export type VaultEntry = Readonly<{ category: string; question: string }>;

const entry = (category: string, question: string): VaultEntry => ({ category, question });

export const SIGN_UP_VAULT_ENTRIES = {
  yearsExperience: entry("EXPERIENCE", "How many years of experience do you have?"),
  proud: entry("EXPERIENCE", "Something I'm proud of that isn't on my résumé"),
  city: entry("CONTACT", "City"),
  region: entry("CONTACT", "State or region"),
  country: entry("CONTACT", "Country"),
  location: entry("CONTACT", "Location"),
  salary: entry("COMPENSATION", "Desired salary"),
  relocate: entry("AVAILABILITY", "Are you willing to relocate?"),
  startDate: entry("AVAILABILITY", "When can you start?"),
  gender: entry("EEO", "Gender"),
  race: entry("EEO", "Race/Ethnicity"),
  veteran: entry("EEO", "Veteran status"),
  disability: entry("EEO", "Disability status")
} as const;

export type SignUpVaultKey = keyof typeof SIGN_UP_VAULT_ENTRIES;

export function workAuthorizationEntry(country: string): VaultEntry {
  return entry("WORK_AUTHORIZATION", `Are you legally authorized to work in ${countryInQuestion(country)}?`);
}

export function sponsorshipEntry(country: string): VaultEntry {
  return entry("WORK_AUTHORIZATION", `Will you now or in the future require visa sponsorship to work in ${countryInQuestion(country)}?`);
}

export const SIGN_UP_VAULT_QUESTIONS = [
  ...Object.values(SIGN_UP_VAULT_ENTRIES),
  ...WORK_AUTH_COUNTRIES.flatMap((country) => [workAuthorizationEntry(country), sponsorshipEntry(country)])
].map((vaultEntry) => normalizeText(vaultEntry.question));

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
  sensitive: false;
  isActive: true;
}>;

// The row's `sensitive` flag is left as it is: a row the person masked in Settings stays out of Fill.
export type VaultUpdate = Readonly<{ id: string; category: string; answer: string; isActive: true }>;

export type VaultSavePlan = { creates: VaultCreate[]; updates: VaultUpdate[]; deactivateIds: string[] };

/** Rows to create, update or turn off. A null or blank answer turns the row off; nothing is deleted. */
export function planVaultSave(
  rows: readonly VaultRow[],
  entries: ReadonlyArray<{ entry: VaultEntry; answer: string | null }>
): VaultSavePlan {
  const plan: VaultSavePlan = { creates: [], updates: [], deactivateIds: [] };
  for (const { entry: vaultEntry, answer } of entries) {
    const normalizedQuestion = normalizeText(vaultEntry.question);
    const existing = rows.find((row) => row.normalizedQuestion === normalizedQuestion);
    const value = answer?.trim() ?? "";
    if (!value) {
      if (existing?.isActive) plan.deactivateIds.push(existing.id);
      continue;
    }
    if (!existing) {
      plan.creates.push({
        category: vaultEntry.category,
        question: vaultEntry.question,
        normalizedQuestion,
        answer: value,
        sensitive: false,
        isActive: true
      });
      continue;
    }
    if (existing.answer !== value || existing.category !== vaultEntry.category || !existing.isActive) {
      plan.updates.push({ id: existing.id, category: vaultEntry.category, answer: value, isActive: true });
    }
  }
  return plan;
}
