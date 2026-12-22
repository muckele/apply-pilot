import { showsExperience, typedSentences } from "@/lib/ai/must-have-lines";
import { APPLICATION_DETAIL_FIELDS } from "@/lib/application-details";
import { isSensitiveWording } from "@/lib/application-runs/written-question-screen";
import { ownerFactSaysLacking } from "@/lib/jobs/owner-fact-cleanup";
import { normalizeText } from "@/lib/normalize";
import { SIGN_UP_VAULT_QUESTIONS } from "@/lib/sign-up/vault";

// What saved answers (D041) are never made of. Used both when a line is kept and when a saved
// answer is about to come back, because the user can also write one in Settings.

// Every sentence tells of experience: none says the user lacks something, whether they can take the
// job (work authorization, travel, where they live), or anything personal. A sentence is enough to
// refuse the whole text, so a "no" never comes back as experience.
export function onlyTellsExperience(text: string) {
  const sentences = typedSentences(text);
  return sentences.length > 0 && !isSensitiveWording(text) &&
    sentences.every((sentence) => !ownerFactSaysLacking(sentence) && showsExperience(sentence));
}

// Questions the sign-up and "Your application details" keep their own rows under.
const OWN_QUESTIONS = new Set([
  ...SIGN_UP_VAULT_QUESTIONS,
  ...APPLICATION_DETAIL_FIELDS.map((field) => normalizeText(field.question))
]);

export function isOwnQuestion(question: string) {
  return OWN_QUESTIONS.has(normalizeText(question));
}
