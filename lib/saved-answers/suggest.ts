import type { EvidenceCorrectionReview } from "@/lib/jobs/evidence-correction-review";
import { OWNER_FACT_MAX_CHARACTERS, ownerFactProblems } from "@/lib/jobs/owner-fact-cleanup";
import { askedInStepTwo } from "@/lib/jobs/tailor-decisions";
import { fitWholeSentences, holdsText, matchSavedAnswers, type SavedExperienceAnswer } from "@/lib/saved-answers/matching";
import { isOwnQuestion, onlyTellsExperience } from "@/lib/saved-answers/screen";
import { isSensitiveWording } from "@/lib/application-runs/written-question-screen";

// D041: the saved answer step 2 of a job shows for each requirement it asks about, and no more than
// it shows. "shortened": only the first whole sentences fit step 2's box. "none": not even one does,
// so `text` is the whole answer, for the user to write a shorter line from.
export type SavedAnswerSuggestion = Readonly<{ key: string; text: string; fit: "whole" | "shortened" | "none" }>;

function fitted(answer: string): Pick<SavedAnswerSuggestion, "text" | "fit"> {
  const fit = fitWholeSentences(answer, OWNER_FACT_MAX_CHARACTERS);
  // Cutting can leave a quotation mark without its match, which step 2 would ask the user to fix.
  if (!fit || ownerFactProblems(fit.text).length) return { text: answer.trim(), fit: "none" };
  return { text: fit.text, fit: fit.shortened ? "shortened" : "whole" };
}

export function suggestSavedAnswers(
  review: Pick<EvidenceCorrectionReview, "gaps" | "uncheckedRequirements" | "acceptedFacts">,
  saved: readonly SavedExperienceAnswer[]
): SavedAnswerSuggestion[] {
  const asked = askedInStepTwo(review);
  const usable = saved.filter(({ question, answer, skills }) =>
    onlyTellsExperience(answer) && !ownerFactProblems(answer).length && !isSensitiveWording(question) &&
    // The sign-up's own answers belong to other questions, unless the user tagged one with a skill.
    (!isOwnQuestion(question) || skills.length > 0) &&
    !review.acceptedFacts.some(({ fact }) => holdsText(fact, fitted(answer).text)));
  return matchSavedAnswers(asked.map(({ gap }) => gap), usable)
    .flatMap((answer, index) => answer ? [{ key: asked[index]!.key, ...fitted(answer.answer) }] : []);
}
