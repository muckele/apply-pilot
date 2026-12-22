import {
  asksEligibility,
  COUNTS_YEARS_OF_IT,
  saysEligible,
  showsExperience,
  standsAlone,
  STATES_ABILITY,
  tellsOfWork,
  typedSentences,
  worthShowing
} from "@/lib/ai/must-have-lines";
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
// Health, identity, family, service, pay and contact details in words that check doesn't know, said of
// oneself: "I use a hearing aid", not "Fitted hearing aids for 30 patients".
const CONDITION = "(?:epilep\\w*|bipolar|autis\\w*|adhd|dyslexi\\w*|deaf|blind|hearing\\s+aids?|wheelchair|hiv|diabet\\w*|asthma|cancer|ptsd|depress\\w*|anxiety|alcoholic|addict\\w*|sober|homeless|vaccinated|immuni[sz]ed|gay|lesbian|bisexual|trans(?:gender)?|queer|black|white|asian|hispanic|latin[aox]|african[- ]american|muslim|christian|jewish|hindu|catholic|buddhist|atheist)";
const FORCES = "(?:army|navy|air\\s+force|marines?(?:\\s+corps)?|coast\\s+guard|national\\s+guard|(?:army\\s+|navy\\s+)?reserves?|military|armed\\s+forces)";
const OWN_LIFE = new RegExp([
  `\\bI(?:['’](?:m|ve)|\\s+(?:am|was|have|had|use|wear|got|became))\\s+(?:been\\s+)?(?:(?!to\\b)\\p{L}+\\s+){0,2}?${CONDITION}\\b(?!\\s+(?:belt|\\p{L}+s\\b))`,
  `^\\W*(?:fully\\s+|currently\\s+|recovering\\s+)?${CONDITION}(?=\\W*(?:$|and\\b|but\\b|since\\b))`,
  "\\bfully\\s+vaccinated\\b|\\bsobriety\\b|\\bhiv[\\s-]+positive\\b(?!\\s+\\p{L}+s\\b)|\\b\\d\\d\\s+years\\s+old\\b",
  "\\bmy\\s+(?:\\p{L}+\\s+){0,2}(?:mother|father|mom|mum|dad|parents?|grand\\p{L}+|wife|husband|spouse|son|daughter|kids?|child(?:ren)?|brother|sister|aunt|uncle|cousin|nieces?|nephews?)\\b(?!['’]s)",
  `\\bserved\\b[^;\\n]{0,30}\\bin\\s+(?:the\\s+)?(?:(?:U\\.?S\\.?|United\\s+States)\\s+)?${FORCES}\\b|\\b${FORCES}\\s+(?:vet(?:eran)?|reservist)\\b(?!s)`,
  "\\bI\\s+(?:make|made|earn|earned)\\s+(?:about\\s+|around\\s+)?[$£€]\\d[\\d,.]*k?\\s*(?:$|now\\b|today\\b|currently\\b|base\\b|salary\\b|an?\\b|per\\b)",
  "\\S@\\S{1,100}\\.\\p{L}|\\b\\d{3}\\)?[-.\\s]\\s?\\d{3}[-.\\s]\\d{4}\\b"
].join("|"), "iu");
const isPersonal = (sentence: string) => OWN_CLEARANCE.test(sentence) || OWN_LIFE.test(sentence) ||
  (isSensitiveWording(sentence) && (!tellsOfWork(sentence) || OWN_MATTER.test(sentence) || OWN_STATUS.test(sentence)));

// Having, using or knowing something, after a no.
const HAVING = "(?:\\p{L}+\\s+)?(?:used?|have|had|touch(?:ed)?|work(?:ed)?|kn[oe]w|learn(?:ed)?|tr(?:y|ied)|got|get|done|handled?|managed?|run|seen|something|familiar|experienced|certified|licensed|trained|comfortable)\\b";
// A no in any place: "At Contoso I never used Salesforce", "My team used it, I did not", "Couldn't use it".
const LACKS = new RegExp([
  `(?:\\bnever|\\b(?:have|had|has|did|do|does|was|were|is|am|ai)(?:n['’]t|\\s+not)|\\bcannot|\\bcan['’]t)\\s+${HAVING}`,
  "\\b(?:I|we)\\s+(?:have|had|did|do|was|were|am|could)(?:n['’]t|\\s+not)\\b(?!\\s+(?:just|only)\\b)",
  "^\\W*could(?:n['’]t|\\s+not)\\b|\\bnever\\s+did\\b",
  "\\b(?:0|zero|no)\\s+(?:years?|yrs?|months?|experience)\\b"
].join("|"), "iu");
// Someone else's work, unless the user is in the sentence too: "My coworker handled Salesforce."
const SOMEONE = "(?:(?:my|our)\\s+(?:\\p{L}+\\s+)?(?:manager|boss|supervisor|partner|assistant)|(?:my|our|an?|the|one\\s+of\\s+(?:my|our))\\s+(?:\\p{L}+\\s+)?(?:co-?workers?|colleagues?|teammates?|friends?|predecessor)|(?:our|the|another)\\s+(?:\\p{L}+\\s+)?admin(?:istrator)?(?!\\s+team)|(?:the|another)\\s+(?:\\p{L}+\\s+)?(?:company|vendor|agency)|another\\s+(?:\\p{L}+\\s+)?team)\\b";
const OTHERS_WORK = new RegExp(`^\\W*(?:${SOMEONE}(?!.*\\b(?:I|me|we|us)\\b)|(?:I\\s+)?(?:watched|saw|shadowed)\\s+${SOMEONE})`, "iu");
const PLAN = /^\W*(?:I(?:['’]m|\s+am)\s+)?(?:(?:currently|now|still|also)\s+)?(?:planning|studying|hoping|preparing|aiming|intending|looking|going|trying|about)\s+(?:to|for)\b|^\W*I(?:['’]ll|\s+(?:will|plan|hope|want|intend|aim))\b|^\W*(?:will|starting\s+(?:an?|my|the))\b|^\W*(?:I(?:['’]m|\s+am)\s+)?(?:currently\s+)?enrolled\s+in\b/iu;
const isExperience = (sentence: string) => !ownerFactSaysLacking(sentence) && showsExperience(sentence) &&
  !LACKS.test(sentence) && !OTHERS_WORK.test(sentence) && !PLAN.test(sentence) && !isPersonal(sentence);

// The text tells of experience and still means the same on another job, where nobody sees the
// question it was typed for: "Ran Salesforce for 40 reps", not "Yes", "5 years" or "I did this daily".
// No sentence says the user lacks something, whether they can take the job (work authorization,
// travel, where they live), or anything personal. One such sentence refuses the whole text, so a
// "no" never comes back as experience.
export function onlyTellsExperience(text: string) {
  const sentences = typedSentences(text);
  const [first] = sentences;
  // The whole text too: "U.S. Army" and "name@example.test" are split at their dots.
  return first !== undefined && !OWN_LIFE.test(text) && sentences.every(isExperience) &&
    (worthShowing(sentences, "") || (standsAlone(first) && (STATES_ABILITY.test(first) || COUNTS_YEARS_OF_IT.test(first))));
}

// A plain no to what was asked, and nothing else. A line with a number, a "but" or work in it ("Not
// certified, trained 12 reps on it", "Moved a team that had never used it") says more than no.
const OWN_NO = new RegExp(`\\b(?:I|we)(?:['’]ve)?\\s+(?:never|(?:have|had|did|do|am|was)(?:n['’]t|\\s+not|\\s+never))\\s+${HAVING}`, "iu");
const SAYS_MORE = /[1-9]|\bbut\b|(?:\bnot|n['’]t)\s+(?:just|only)\b/iu;
export function onlySaysNo(text: string) {
  const sentences = typedSentences(text);
  return sentences.length > 0 && sentences.every((sentence) =>
    (!showsExperience(sentence) || (OWN_NO.test(sentence) && !tellsOfWork(sentence))) && !saysEligible(sentence) &&
    !SAYS_MORE.test(sentence) && !sentence.split(/[,;:–—]/u).slice(1).some(tellsOfWork));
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
