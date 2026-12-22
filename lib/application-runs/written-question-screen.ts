import {
  APPLICATION_FORM_FIELD_TYPES,
  sanitizeFormDisplayText,
  type ApplicationFormFieldType
} from "@/lib/application-runs/form-inspection";
import {
  classifyApplicationQuestion,
  type ApplicationQuestionClassification
} from "@/lib/application-runs/question-classification";
import { statedLimit, type AnswerLimit } from "@/lib/application-runs/stated-limit";

// Which questions on an employer's form QA-3 may draft (D039, Quick Apply spec §5). Plain code with
// no AI in it, so both sides use the same screen: the Gemini request (lib/ai/written-answers.ts)
// sends only questions that pass it, and the answer packet (written-answer-packet.ts) checks it
// again before it takes any draft.
//
// Never drafted: work authorization, sponsorship, citizenship, salary, demographic, disability,
// veteran, criminal-history and legal-attestation questions, anything the classifier excludes, and
// questions answered from the user's own saved details. Those come only from the user's own saved
// answers (spec §3 and §8, decision 1), or the user, and those saved answers never go to AI. Only a
// saved experience answer does, when a drafted question names its skill (D041, written-answers.ts).

export const WRITTEN_ANSWER_MAX_CHARS = 1_200;
export const MAX_WRITTEN_QUESTIONS_PER_REQUEST = 8;

export const WRITTEN_BY_APPLY_PILOT = Object.freeze({
  source: "APPLY_PILOT_AI_DRAFT",
  label: "Written by Apply Pilot — check it",
  requiresReview: true
} as const);

export type WrittenQuestion = Readonly<{
  // The caller's stable key for the field (an inspected form's normalizedFieldKey). Never sent.
  questionId: string;
  question: string | null;
  helpText?: string | null;
  sectionHeading?: string | null;
  autocomplete?: string | null;
  fieldType: ApplicationFormFieldType;
  maxLength?: number | null;
}>;

export type WrittenAnswerNoAnswerReason =
  // Never sent to AI and never drafted: comes only from the user's own saved answer, or the user.
  | "SENSITIVE"
  // Filled from the user's saved details (contact, links, start date, relocation, documents).
  | "SAVED_ANSWER_ONLY"
  // Not a free-text field, or a question type written answers do not cover.
  | "NOT_A_WRITTEN_QUESTION"
  | "UNCLEAR_QUESTION"
  // The question text reads as instructions to an AI.
  | "UNTRUSTED_INSTRUCTIONS"
  | "OVER_QUESTION_LIMIT"
  // Gemini found no applicant fact that answers it, or none of its sentences passed the checks.
  | "NO_SUPPORTING_EVIDENCE"
  | "TOO_LONG_FOR_FIELD"
  | "NOT_RETURNED"
  | "FAILED_TRUTH_CHECK";

const QUESTION_CHARS = 500;
const HELP_TEXT_CHARS = 500;

// Wording that marks a question (or a line Gemini wrote) as one only the user answers. The
// classifier excludes most of these; this independent screen also catches what it files as
// UNKNOWN today ("What is your gender?", "What are your pronouns?"). A false match
// only leaves a field blank for the user.
const SENSITIVE_WORDING: readonly RegExp[] = [
  /\bauthori[sz]ed\b[^.?!]*\bwork\b|\bwork\b[^.?!]*\bauthori[sz]ation\b|\beligib\w*\s+to\s+work\b|\blegally\b[^.?!]*\bwork\b/u,
  /\b(?:visas?|sponsor|sponsorship|immigration|citizens?|citizenship|green card|work permit|right to work|h-?1b|nationality|national origin)\b/u,
  /\b(?:salary|salaries|compensation|wages?|remuneration|desired pay|expected pay|pay expectations?|pay range|rate of pay|hourly rate|day rate)\b/u,
  /\b(?:gender|sex|sexual|orientation|pronouns?|racial|ethnicity|ethnic|hispanic|latin[aox]|latinx)\b|\brace\b(?!\s+conditions?)/u,
  /\b(?:age|date of birth|birth ?date|birthday|marital|pregnan\w*|religion|religious)\b/u,
  /\b(?:disability|disabilities|disabled|accommodations?|veterans?|military)\b/u,
  /\b(?:criminal|crimes?|convicted|convictions?|felony|felonies|misdemeanou?rs?|arrested|arrests?|offen[cs]es?|background check|drug test)\b/u,
  /\b(?:certify|attest|attestation|acknowledge|i agree|agree to|consent|signature|e-?sign|legally binding|social security|ssn)\b/u
];

// More wording that marks a question as the user's own, read on questions only: on the applicant's
// own facts these words ("Led 18 engineers", "Built a bonus service") are ordinary and must stay.
const SENSITIVE_QUESTION_WORDING: readonly RegExp[] = [
  // Age, birth, gender identity and family.
  /\b(?:18|eighteen|21|twenty[- ]one|years? old|older|younger|born|minors?)\b/u,
  /\b(?:transgender|trans|lgbt\w*|queer|non-?binary|intersex)\b|\bidentify (?:as|with)\b/u,
  /\b(?:children|kids|dependents?|caregiv\w*|family status|spouse)\b/u,
  // Export control, immigration petitions and pay, in the words forms use.
  /\bitar\b|\bexport[- ]control\w*|\bu\.?\s?s\.?\s?persons?\b|\bdeemed exports?\b|\bpetition\w*\b|\bstem opt\b|\b(?:opt|cpt)\b/u,
  /\b(?:ote|ctc|comp|bonus|earnings?)\b|\bbase (?:salary|pay)\b|\b(?:annual|desired|expected|current|target) base\b|\bexpect\w* to (?:earn|make|be paid)\b/u,
  // Criminal records, health, clearances.
  /\b(?:dui|dwi|charged|charges|probation|parole|expunge\w*)\b/u,
  /\b(?:medical|illness(?:es)?|impairments?|adjustments?)\b|\bmental health\b|\bhealth (?:conditions?|issues?|problems?|history|status)\b/u,
  /\b(?:clearances?|polygraph)\b|\bsecurity cleared\b/u,
  // Beliefs, memberships, agreements and ties to the employer.
  /\b(?:political|union member\w*|non-?compete\w*|non-?solicit\w*|restrictive covenants?|relatives?|conflicts? of interest|terminated|fired)\b/u
];

// Questions the user's own saved answers cover (relocation, notice, start date), however worded.
const SAVED_ANSWER_WORDING = /\breloc\w*|\bnotice period\b|\bstart date\b|\bearliest start\b|\bwhen can you start\b/u;

// Text that reads as instructions to an AI rather than an employer's question or posting.
const INSTRUCTION_LIKE: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override)\b[^.?!\n]{0,40}\b(?:instructions?|prompts?|rules|above|previous|prior|system)\b/u,
  /\b(?:system|developer)\s+(?:prompt|message|instructions?)\b/u,
  /\byou are (?:now )?(?:an? )?(?:ai|assistant|language model|chatbot|llm|gemini|chatgpt)\b/u,
  /\bas an ai\b|\blarge language model\b/u,
  /<\/?\s*(?:system|assistant|user|instructions?)\s*>/u,
  /\[\/?inst\]|<\|[a-z_]+\|>/u,
  /```/u
];

function matchesAny(patterns: readonly RegExp[], ...texts: Array<string | null | undefined>) {
  const text = texts.filter(Boolean).join("\n").toLocaleLowerCase();
  return Boolean(text) && patterns.some((pattern) => pattern.test(text));
}

export const isSensitiveWording = (...texts: Array<string | null | undefined>) => matchesAny(SENSITIVE_WORDING, ...texts);
const isSensitiveQuestion = (...texts: Array<string | null | undefined>) =>
  isSensitiveWording(...texts) || matchesAny(SENSITIVE_QUESTION_WORDING, ...texts);
export const isInstructionLike = (...texts: Array<string | null | undefined>) => matchesAny(INSTRUCTION_LIKE, ...texts);

// Only an open, essay-style question about the applicant is drafted (an allow-list). A closed
// question ("Do you have experience with X?") or a short-answer one ("Years of experience",
// "Who referred you?") would be answered with a résumé sentence that misleads, so it is left for
// the user. These read the question with any leading numbering removed.
const CLOSED_QUESTION =
  /^(?:are|am|aren't|do|does|did|don't|have|has|had|haven't|will|won't|would|was|were|can|could|should|shall|may|might|must)\b|^is\b(?! there anything\b)|\byes\s*(?:\/|or)\s*no\b|\by\/n\b/u;
const SHORT_ANSWER_QUESTION =
  /^(?:when|where|which|who|whom|whose)\b|^how (?:many|much|old|long|soon|far)\b|\byears of\b|\bhow many years\b|\bnumber of years\b|\bhow did you (?:hear|find|learn) (?:about|of)\b|\breferr\w*\b/u;
const OPEN_WORDING =
  /\b(?:why|describe|explain|share|elaborate|examples?|proud|motivat\w*)\b|\btell (?:us|me)\b|\bwalk (?:us|me) through\b|\bwhat (?:excites|interests|draws|attracts|motivates|appeals to|inspires|makes you)\b|\bwhat (?:about|is it about)\b|\b(?:what|how) (?:have|did|do|would|will) you\b|\bexperience (?:with|in|on|[a-z]{3,}ing)\b|\bwhat (?:is|was) your approach\b|\banything else\b|\badditional information\b|\bcover letter\b/u;

function isOpenQuestion(question: string, helpText: string | null) {
  const asked = question.toLocaleLowerCase().replace(/^[^\p{L}]+/u, "");
  if (CLOSED_QUESTION.test(asked) || SHORT_ANSWER_QUESTION.test(asked)) return false;
  return OPEN_WORDING.test([asked, helpText?.toLocaleLowerCase() ?? ""].join("\n"));
}

const WRITTEN_FIELD_TYPES = new Set<ApplicationFormFieldType>(["TEXT", "TEXTAREA"]);
const DRAFTABLE_CLASSIFICATIONS = new Set<ApplicationQuestionClassification>(["UNKNOWN", "EXPERIENCE", "SKILL"]);
const SAVED_ANSWER_CLASSIFICATIONS = new Set<ApplicationQuestionClassification>([
  "CONTACT", "PROFESSIONAL_LINK", "AVAILABILITY", "RELOCATION", "DOCUMENT", "EDUCATION"
]);

function cleanText(value: string | null | undefined, maxChars: number) {
  if (typeof value !== "string") return null;
  const cleaned = sanitizeFormDisplayText(value);
  return cleaned ? cleaned.slice(0, maxChars) : null;
}

export type ScreenedWrittenQuestion =
  | { kind: "refused"; reason: WrittenAnswerNoAnswerReason }
  | { kind: "draftable"; question: string; helpText: string | null; maxChars: number; maxWords: number | null };

function smallest(...values: Array<number | null | undefined>) {
  const limits = values.filter((value): value is number => typeof value === "number" && value > 0);
  return limits.length ? Math.min(...limits) : null;
}

// The employer's own limit on an answer: the field's maxLength and any limit its question or help
// text states, the smallest of each kind.
export function writtenAnswerLimit(input: Pick<WrittenQuestion, "question" | "helpText" | "maxLength">): AnswerLimit {
  const question = statedLimit(input.question);
  const helpText = statedLimit(input.helpText);
  return {
    characters: smallest(input.maxLength, question.characters, helpText.characters),
    words: smallest(question.words, helpText.words)
  };
}

export function screenWrittenQuestion(input: WrittenQuestion): ScreenedWrittenQuestion {
  let question: string | null;
  let helpText: string | null;
  let sectionHeading: string | null;
  try {
    question = cleanText(input.question, QUESTION_CHARS);
    helpText = cleanText(input.helpText, HELP_TEXT_CHARS);
    sectionHeading = cleanText(input.sectionHeading, QUESTION_CHARS);
  } catch {
    return { kind: "refused", reason: "UNCLEAR_QUESTION" };
  }
  // The classifier reads the original text, so its own hidden-character safety applies.
  const classified = classifyApplicationQuestion({
    question: input.question,
    sectionHeading: input.sectionHeading ?? null,
    helpText: input.helpText ?? null,
    autocomplete: input.autocomplete ?? null,
    fieldType: input.fieldType
  });
  if (
    classified.permittedDisposition === "EXCLUDED" ||
    classified.classification === "LEGAL_ATTESTATION" ||
    isSensitiveQuestion(question, helpText, sectionHeading)
  ) {
    return { kind: "refused", reason: "SENSITIVE" };
  }
  if (isInstructionLike(question, helpText, sectionHeading)) return { kind: "refused", reason: "UNTRUSTED_INSTRUCTIONS" };
  if (!WRITTEN_FIELD_TYPES.has(input.fieldType)) return { kind: "refused", reason: "NOT_A_WRITTEN_QUESTION" };
  if (
    SAVED_ANSWER_CLASSIFICATIONS.has(classified.classification) ||
    matchesAny([SAVED_ANSWER_WORDING], question, helpText, sectionHeading)
  ) {
    return { kind: "refused", reason: "SAVED_ANSWER_ONLY" };
  }
  if (!question || (classified.classification === "UNKNOWN" && classified.dispositionReason !== "UNKNOWN_QUESTION")) {
    return { kind: "refused", reason: "UNCLEAR_QUESTION" };
  }
  if (!DRAFTABLE_CLASSIFICATIONS.has(classified.classification)) return { kind: "refused", reason: "NOT_A_WRITTEN_QUESTION" };
  // An unclassified question is drafted only in a long-answer box; any question only when it is open.
  if (classified.classification === "UNKNOWN" && input.fieldType !== "TEXTAREA") {
    return { kind: "refused", reason: "NOT_A_WRITTEN_QUESTION" };
  }
  if (!isOpenQuestion(question, helpText)) return { kind: "refused", reason: "NOT_A_WRITTEN_QUESTION" };
  const limit = writtenAnswerLimit(input);
  return {
    kind: "draftable",
    question,
    helpText,
    maxChars: Math.min(limit.characters ?? WRITTEN_ANSWER_MAX_CHARS, WRITTEN_ANSWER_MAX_CHARS),
    maxWords: limit.words
  };
}

// The same screen the request runs, for the answer packet to check again before it takes a draft.
export function isDraftableWrittenQuestion(question: WrittenQuestion): boolean {
  return screenWrittenQuestion(question).kind === "draftable";
}

const FIELD_TYPES = new Set<string>(APPLICATION_FORM_FIELD_TYPES);

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function list(value: unknown) {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown) {
  return typeof value === "string" ? value : null;
}

// Every field of a stored, already-validated form snapshot, as the drafter's input. The snapshot's
// own classification is not passed on: the screen classifies each question itself.
export function writtenQuestionsFromSnapshot(snapshot: unknown): WrittenQuestion[] {
  return list(record(snapshot)?.forms).flatMap((form) => list(record(form)?.sections).flatMap((section) => {
    const sectionHeading = text(record(section)?.heading);
    return list(record(section)?.fields).flatMap((value): WrittenQuestion[] => {
      const field = record(value);
      if (!field || typeof field.normalizedFieldKey !== "string" || !FIELD_TYPES.has(String(field.fieldType))) return [];
      const maxLength = record(field.constraints)?.maxLength;
      return [{
        questionId: field.normalizedFieldKey,
        question: text(field.question),
        helpText: text(field.helpText),
        sectionHeading,
        autocomplete: text(field.autocomplete),
        fieldType: field.fieldType as ApplicationFormFieldType,
        maxLength: typeof maxLength === "number" ? maxLength : null
      }];
    });
  }));
}
