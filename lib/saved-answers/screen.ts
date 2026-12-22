import { asksEligibility, saysEligible, showsExperience, tellsOfWork, typedSentences } from "@/lib/ai/must-have-lines";
import { APPLICATION_DETAIL_FIELDS } from "@/lib/application-details";
import { isSensitiveWording } from "@/lib/application-runs/written-question-screen";
import { ownerFactSaysLacking } from "@/lib/jobs/owner-fact-cleanup";
import { normalizeText } from "@/lib/normalize";
import { SIGN_UP_VAULT_QUESTIONS } from "@/lib/sign-up/vault";

// What saved answers (D041) are never made of. Used both when a line is kept and when a saved
// answer is about to come back, because the user can also write one in Settings.

// Pay, visas and health are some people's work: "Ran payroll for hourly wages", "Processed visa
// applications for 30 clients". Said of the person's own ("I negotiated a salary", "I served in the
// military", "Ran a store as a disabled veteran") they stay out.
const OWN_MATTER = /\b(?:my|myself|me)\b|^\W*(?:I(?:['’]ve|\s+have)?\s+)?(?:serv|pass|fail|receiv|request|negotiat|obtain|earn|disclos|expect|accept|identif|hold|held|took|got|gave|sign|consent|agree|left|join)/iu;
const OWN_STATUS = /\b(?:as|being|while|despite|because)\b.*\b(?:disab\w*|veterans?|military|pregnan\w*|citizens?|gender|sex|hispanic|latin[aox]|religio\w*|age|convict\w*)\b/iu;
const OWN_CLEARANCE = /\b(?:security|secret|sci|sc)\s+clearance\b/iu;
const isPersonal = (sentence: string) => OWN_CLEARANCE.test(sentence) ||
  (isSensitiveWording(sentence) && (!tellsOfWork(sentence) || OWN_MATTER.test(sentence) || OWN_STATUS.test(sentence)));

// Every sentence tells of experience: none says the user lacks something, whether they can take the
// job (work authorization, travel, where they live), or anything personal. A sentence is enough to
// refuse the whole text, so a "no" never comes back as experience.
export function onlyTellsExperience(text: string) {
  const sentences = typedSentences(text);
  return sentences.length > 0 &&
    sentences.every((sentence) => !ownerFactSaysLacking(sentence) && showsExperience(sentence) && !isPersonal(sentence));
}

// The text says the user doesn't have what was asked, and nothing else.
export function onlySaysNo(text: string) {
  const sentences = typedSentences(text);
  return sentences.length > 0 && sentences.every((sentence) => !showsExperience(sentence) && !saysEligible(sentence));
}

// Whether an answer to this question can be about experience. A question that sounds personal often
// isn't ("Local SEO", "Salesforce administration within a B2B company"), so there the answer decides:
// "Yes" and "Any weekend" stay out, work done stays in.
export function asksExperience(question: string, answer: string) {
  const eligibility = asksEligibility(question);
  const sensitive = isSensitiveWording(question);
  return !(eligibility && sensitive) && (!(eligibility || sensitive) || typedSentences(answer).every(tellsOfWork));
}

// Questions the sign-up and "Your application details" keep their own rows under.
const OWN_QUESTIONS = new Set([
  ...SIGN_UP_VAULT_QUESTIONS,
  ...APPLICATION_DETAIL_FIELDS.map((field) => normalizeText(field.question))
]);

export function isOwnQuestion(question: string) {
  return OWN_QUESTIONS.has(normalizeText(question));
}
