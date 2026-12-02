import { z } from "zod";

import { writtenAnswersPrompt } from "@/prompts/writtenAnswersPrompt";
import { PublicApiError } from "@/lib/api-errors";
import {
  getCoverLetterUncitedLines,
  validateCoverLetterClaims,
  type ApplicationDocumentClaimEvidence,
  type ApplicationDocumentPayload
} from "@/lib/ai/application-document-claims";
import {
  applicationDocumentFactStartsWithAction,
  buildApplicationDocumentFactCatalog,
  NO_APPLICATION_DOCUMENT_FACT_ID,
  type ApplicationDocumentFact
} from "@/lib/ai/application-document-facts";
import { validateCoverLetterWriting } from "@/lib/ai/application-document-writing-quality";
import { firstPersonCoverSentence, pastPassiveCoverSentence } from "@/lib/ai/cover-letter-first-person";
import { APPLICANT_SOURCE_OF_TRUTH_CONTRACT, boundedString, boundedStringList } from "@/lib/ai/grounded-text";
import {
  generateGuardedGeminiJson,
  type AiInvocationOptions,
  type GeneratedJsonMeta
} from "@/lib/ai/guarded-gemini";
import { sanitizeFormDisplayText, type ApplicationFormFieldType } from "@/lib/application-runs/form-inspection";
import {
  classifyApplicationQuestion,
  type ApplicationQuestionClassification
} from "@/lib/application-runs/question-classification";

// QA-3 (D039; Quick Apply spec §5 and §6, "Written answers"). Gemini drafts the free-text questions
// on an employer's form ("Why this company?", "Tell us about a time…") from the applicant's own
// facts: the master résumé and the lines they saved for this job. Every draft is checked with the
// cover letter's own truth checks before anyone sees it; a question the facts cannot answer stays
// blank for the user. Apply Pilot never submits: every answer is marked for the user to check on
// the filled form before they press the employer's Submit.
//
// What never reaches Gemini, and is never drafted: work authorization, sponsorship, citizenship,
// salary, demographic, disability, veteran, criminal-history and legal-attestation questions,
// anything the classifier excludes, and questions answered from the user's own saved details.
// Those come only from the user's own saved answers (spec §3 and §8, decision 1).
//
// Untrusted input: the posting and the form's questions are employer text. They travel only in the
// request payload, never in the system prompt; lines that read as instructions to an AI are
// dropped from the posting, and a question that reads that way is not drafted. The real guard is
// the output check: an answer holds only the applicant's own facts (each cited by fact ID and
// checked against its source) and exact server-published context lines, so instructions Gemini
// might follow cannot put anything else into an answer.
//
// Credit (D039, decision 3): written answers ride the job's existing credit. The run-bound entry
// point (lib/application-runs/written-answers.ts) requires the job's prepared run with its
// tailored résumé; this module adds no charge of its own and reserves against the hard monthly
// ledger like every Gemini call.

export const WRITTEN_ANSWERS_PROMPT_NAME = "writtenAnswersPrompt";
export const WRITTEN_ANSWERS_PROMPT_VERSION = "1";
export const MAX_WRITTEN_QUESTIONS_PER_REQUEST = 8;
export const WRITTEN_ANSWER_MAX_CHARS = 1_200;
// validateCoverLetterWriting asks for two connected paragraphs once four action facts are used; a
// form answer is one paragraph, so it holds at most three facts.
export const MAX_FACTS_PER_WRITTEN_ANSWER = 3;

export const WRITTEN_BY_APPLY_PILOT = Object.freeze({
  source: "APPLY_PILOT_AI_DRAFT",
  label: "Written by Apply Pilot — check it",
  requiresReview: true
} as const);

const MAX_APPLICANT_FACTS = 120;
const FACT_TEXT_CHARS = 300;
const QUESTION_CHARS = 500;
const HELP_TEXT_CHARS = 500;
const DESCRIPTION_CHARS = 4_000;
const CONTEXT_LINE_CHARS = 240;
const MAX_CONTEXT_LINES = 24;
const MAX_SENTENCES_READ = 12;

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

export type WrittenAnswerRemoval = Readonly<{ reason: string }>;

export type WrittenAnswer = Readonly<{
  questionId: string;
  status: "DRAFTED" | "NO_ANSWER";
  answer: string | null;
  reason: WrittenAnswerNoAnswerReason | null;
  // Each applicant claim in the answer with its source evidence, resolved by the server.
  claims: readonly ApplicationDocumentClaimEvidence[];
  // Sentences Gemini wrote that the checks took out (reasons only; generated text is not echoed).
  removed: readonly WrittenAnswerRemoval[];
  marker: typeof WRITTEN_BY_APPLY_PILOT | null;
}>;

export type WrittenAnswersPayload = {
  applicantFacts: Array<{ factId: string; text: string; source: "resume" | "saved_line" | "profile_skill" }>;
  job: {
    title: string | null;
    company: string | null;
    location: string | null;
    description: string | null;
    requirements: string[];
    preferredQualifications: string[];
    detectedTechStack: string[];
  };
  contextLines: string[];
  questions: Array<{ questionId: string; question: string; helpText: string | null; maxChars: number }>;
};

const providerOutputSchema = z.object({
  answers: z.array(z.object({
    questionId: z.string(),
    status: z.enum(["DRAFTED", "NO_ANSWER"]),
    sentences: z.array(z.object({ text: z.string(), factId: z.string() }).strict())
  }).strict())
}).strict();

type ProviderOutput = z.infer<typeof providerOutputSchema>;

export const writtenAnswersSystemPrompt = `${writtenAnswersPrompt.trim()}\n\n${APPLICANT_SOURCE_OF_TRUTH_CONTRACT}`;

// Wording that marks a question (or a line Gemini wrote) as one only the user answers. The
// classifier excludes most of these; this independent screen also catches what it files as
// UNKNOWN today ("What is your gender?", "What are your pronouns?"). A false match only leaves a
// field blank for the user.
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

const isSensitiveWording = (...texts: Array<string | null | undefined>) => matchesAny(SENSITIVE_WORDING, ...texts);
const isInstructionLike = (...texts: Array<string | null | undefined>) => matchesAny(INSTRUCTION_LIKE, ...texts);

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

type Screened =
  | { kind: "refused"; reason: WrittenAnswerNoAnswerReason }
  | { kind: "draftable"; question: string; helpText: string | null; maxChars: number };

function screenQuestion(input: WrittenQuestion): Screened {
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
    isSensitiveWording(question, helpText, sectionHeading)
  ) {
    return { kind: "refused", reason: "SENSITIVE" };
  }
  if (isInstructionLike(question, helpText, sectionHeading)) return { kind: "refused", reason: "UNTRUSTED_INSTRUCTIONS" };
  if (!WRITTEN_FIELD_TYPES.has(input.fieldType)) return { kind: "refused", reason: "NOT_A_WRITTEN_QUESTION" };
  if (SAVED_ANSWER_CLASSIFICATIONS.has(classified.classification)) return { kind: "refused", reason: "SAVED_ANSWER_ONLY" };
  if (!question || (classified.classification === "UNKNOWN" && classified.dispositionReason !== "UNKNOWN_QUESTION")) {
    return { kind: "refused", reason: "UNCLEAR_QUESTION" };
  }
  if (!DRAFTABLE_CLASSIFICATIONS.has(classified.classification)) return { kind: "refused", reason: "NOT_A_WRITTEN_QUESTION" };
  const fieldLimit = typeof input.maxLength === "number" && input.maxLength > 0 ? input.maxLength : WRITTEN_ANSWER_MAX_CHARS;
  return { kind: "draftable", question, helpText, maxChars: Math.min(fieldLimit, WRITTEN_ANSWER_MAX_CHARS) };
}

// The same screen the request runs, for the answer packet to check again before it takes a draft:
// a sensitive, saved-answer, unclear or instruction-like question never takes one.
export function isDraftableWrittenQuestion(question: WrittenQuestion): boolean {
  return screenQuestion(question).kind === "draftable";
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function pick(value: unknown, keys: readonly string[]) {
  const source = record(value);
  if (!source) return null;
  return Object.fromEntries(keys.flatMap((key) => Object.hasOwn(source, key) ? [[key, source[key]]] : []));
}

// The evidence the checks run on: the cover letter's payload without the résumé's raw text (its
// header holds contact details) or any profile field other than the skills to stress or not
// overstate. The job keeps every requirement, so a job term the applicant lacks still fails a claim.
function projectEvidence(evidence: ApplicationDocumentPayload): ApplicationDocumentPayload {
  const reviewed = record(evidence.reviewedEvidence);
  return {
    job: pick(evidence.job, ["title", "company", "location", "description", "requirements", "preferredQualifications", "detectedTechStack"]),
    resume: pick(evidence.resume, ["summary", "skills", "achievements", "workHistory", "projects", "education", "certifications"]),
    profile: pick(evidence.profile, ["skillsToEmphasize", "skillsNotToExaggerate"]),
    reviewedEvidence: reviewed && Array.isArray(reviewed.facts) ? { facts: reviewed.facts } : null
  };
}

// The applicant's saved lines first, then the résumé's narrative facts; the long skills list last.
const FACT_PRIORITY = [
  "reviewedEvidence", "resume.achievements", "resume.workHistory", "resume.projects", "resume.summary",
  "resume.education", "resume.certifications", "resume.skills", "profile"
];

function factPriority(fact: ApplicationDocumentFact) {
  const index = FACT_PRIORITY.findIndex((prefix) => fact.ref.startsWith(prefix));
  return index === -1 ? FACT_PRIORITY.length : index;
}

const FACT_SOURCE = { resume: "resume", reviewed_evidence: "saved_line", profile: "profile_skill" } as const;

function withoutInstructionLines(text: string | null) {
  if (!text) return null;
  const kept = text.split(/\r?\n/u).filter((line) => !isInstructionLike(line)).join("\n").trim();
  return kept || null;
}

const CONTEXT_LINE_START =
  /^(?:I am interested in the |I am applying for the |I am interested in learning more about the role|I would welcome the opportunity to discuss|Your posting highlights |The role calls for )/u;
const LEAD_IN = /^(?:your posting highlights|the role calls for)\b/iu;

function sentenceKey(value: string) {
  return value.trim().replace(/\s+/gu, " ").toLocaleLowerCase().replace(/[.!?]+$/u, "");
}

function oneLine(value: string) {
  return value.replace(/\s+/gu, " ").trim();
}

function noAnswer(questionId: string, reason: WrittenAnswerNoAnswerReason, removed: WrittenAnswerRemoval[] = []): WrittenAnswer {
  return Object.freeze({ questionId, status: "NO_ANSWER", answer: null, reason, claims: [], removed, marker: null });
}

type DraftableQuestion = { questionId: string; wireId: string; maxChars: number };

export type WrittenAnswersRequest = Readonly<{
  systemPrompt: string;
  payload: WrittenAnswersPayload;
  responseJsonSchema: Record<string, unknown>;
  // One answer per input question, in input order, from Gemini's output (null: nothing was sent).
  finalize: (output: ProviderOutput | null) => WrittenAnswer[];
}>;

export function buildWrittenAnswersRequest(
  evidence: ApplicationDocumentPayload,
  questions: readonly WrittenQuestion[]
): WrittenAnswersRequest {
  const checked = projectEvidence(evidence);
  const catalog = buildApplicationDocumentFactCatalog(checked);
  const listed = [...catalog].sort((left, right) => factPriority(left) - factPriority(right)).slice(0, MAX_APPLICANT_FACTS);
  const factsById = new Map(listed.map((fact) => [fact.factId, fact]));
  const job = evidence.job ?? null;
  const contextLines = [...new Set(getCoverLetterUncitedLines(checked))]
    .filter((line) => CONTEXT_LINE_START.test(line) && line.length <= CONTEXT_LINE_CHARS &&
      !isInstructionLike(line) && !isSensitiveWording(line))
    .slice(0, MAX_CONTEXT_LINES);
  // An uncited sentence stands only as the exact published line, whatever case or end
  // punctuation Gemini typed it in.
  const contextByKey = new Map(contextLines.map((line) => [sentenceKey(line), line]));

  const screened = questions.map((question) => ({ question, screened: screenQuestion(question) }));
  const refused = new Map<string, WrittenAnswerNoAnswerReason>();
  const draftable: DraftableQuestion[] = [];
  const wireQuestions: WrittenAnswersPayload["questions"] = [];
  for (const { question, screened: result } of screened) {
    if (result.kind === "refused") {
      refused.set(question.questionId, result.reason);
      continue;
    }
    if (draftable.length >= MAX_WRITTEN_QUESTIONS_PER_REQUEST) {
      refused.set(question.questionId, "OVER_QUESTION_LIMIT");
      continue;
    }
    const wireId = `q${draftable.length + 1}`;
    draftable.push({ questionId: question.questionId, wireId, maxChars: result.maxChars });
    wireQuestions.push({ questionId: wireId, question: result.question, helpText: result.helpText, maxChars: result.maxChars });
  }

  const payload: WrittenAnswersPayload = {
    applicantFacts: listed.map((fact) => ({
      factId: fact.factId,
      text: fact.excerpt.slice(0, FACT_TEXT_CHARS),
      source: FACT_SOURCE[fact.provenance.kind]
    })),
    job: {
      title: boundedString(job?.title, 200),
      company: boundedString(job?.company, 200),
      location: boundedString(job?.location, 200),
      description: withoutInstructionLines(boundedString(job?.description, DESCRIPTION_CHARS)),
      requirements: boundedStringList(job?.requirements, 12, 300).filter((line) => !isInstructionLike(line)),
      preferredQualifications: boundedStringList(job?.preferredQualifications, 6, 300).filter((line) => !isInstructionLike(line)),
      detectedTechStack: boundedStringList(job?.detectedTechStack, 20, 60).filter((line) => !isInstructionLike(line))
    },
    contextLines,
    questions: wireQuestions
  };

  const strictObject = (properties: Record<string, unknown>) => ({
    type: "object",
    additionalProperties: false,
    properties,
    required: Object.keys(properties)
  });
  const responseJsonSchema = strictObject({
    answers: {
      type: "array",
      items: strictObject({
        questionId: { type: "string", enum: wireQuestions.length ? wireQuestions.map((entry) => entry.questionId) : ["q0"] },
        status: { type: "string", enum: ["DRAFTED", "NO_ANSWER"] },
        sentences: {
          type: "array",
          items: strictObject({
            text: { type: "string" },
            factId: { type: "string", enum: [...listed.map((fact) => fact.factId), NO_APPLICATION_DOCUMENT_FACT_ID] }
          })
        }
      })
    }
  });

  // The cover letter's own claim check, on one sentence or on the finished answer.
  const claimPasses = (entry: ApplicationDocumentClaimEvidence) => {
    try {
      validateCoverLetterClaims(checked, { coverLetter: entry.claim, claimsUsed: [entry] });
      return true;
    } catch (error) {
      if (error instanceof PublicApiError) return false;
      throw error;
    }
  };

  // As the cover letter writes an action fact: in the first person, when the truth check accepts it.
  const firstPerson = (entry: ApplicationDocumentClaimEvidence) => {
    if (/^i\s/iu.test(entry.claim)) return null;
    const lower = `${entry.claim[0]!.toLocaleLowerCase()}${entry.claim.slice(1)}`;
    const wordings = [
      firstPersonCoverSentence(entry.claim),
      entry.citations.some((citation) => applicationDocumentFactStartsWithAction(citation.excerpt)) ? `I ${lower}` : null,
      pastPassiveCoverSentence(entry.claim)
    ];
    for (const wording of wordings) {
      if (wording && claimPasses({ ...entry, claim: wording })) return { ...entry, claim: wording };
    }
    return null;
  };

  const draftOne = (question: DraftableQuestion, provided: ProviderOutput["answers"][number] | undefined): WrittenAnswer => {
    if (!provided) return noAnswer(question.questionId, "NOT_RETURNED");
    const removed: WrittenAnswerRemoval[] = [];
    const kept: Array<{ text: string; claim: ApplicationDocumentClaimEvidence | null }> = [];
    const usedFacts = new Set<string>();
    let leadIns = 0;
    const sentences = provided.status === "DRAFTED" ? provided.sentences.slice(0, MAX_SENTENCES_READ) : [];
    for (const sentence of sentences) {
      const text = oneLine(sentence.text);
      if (!text) continue;
      if (isSensitiveWording(text) || isInstructionLike(text)) {
        removed.push({ reason: "sensitive_or_instruction" });
        continue;
      }
      if (sentence.factId === NO_APPLICATION_DOCUMENT_FACT_ID) {
        const line = contextByKey.get(sentenceKey(text));
        if (!line) {
          removed.push({ reason: "no_source_cited" });
        } else if (LEAD_IN.test(line) && leadIns > 0) {
          removed.push({ reason: "repeated_lead_in" });
        } else {
          if (LEAD_IN.test(line)) leadIns += 1;
          kept.push({ text: line, claim: null });
        }
        continue;
      }
      const fact = factsById.get(sentence.factId);
      if (!fact) {
        removed.push({ reason: "unknown_fact_id" });
        continue;
      }
      if (usedFacts.has(fact.factId)) {
        removed.push({ reason: "repeated_fact" });
        continue;
      }
      if (kept.filter((entry) => entry.claim).length >= MAX_FACTS_PER_WRITTEN_ANSWER) {
        removed.push({ reason: "over_fact_limit" });
        continue;
      }
      const entry = { claim: text, citations: [{ ref: fact.ref, excerpt: fact.excerpt }] };
      const accepted = firstPerson(entry) ?? (claimPasses(entry) ? entry : null);
      if (!accepted) {
        removed.push({ reason: "unsupported_claim" });
        continue;
      }
      usedFacts.add(fact.factId);
      kept.push({ text: accepted.claim, claim: accepted });
    }
    if (!kept.some((entry) => entry.claim)) return noAnswer(question.questionId, "NO_SUPPORTING_EVIDENCE", removed);
    // A field's length limit is met by dropping whole trailing sentences, never by cutting one.
    while (kept.length && kept.map((entry) => entry.text).join(" ").length > question.maxChars) {
      kept.pop();
      removed.push({ reason: "over_length" });
    }
    if (!kept.some((entry) => entry.claim)) return noAnswer(question.questionId, "TOO_LONG_FOR_FIELD", removed);
    const answer = kept.map((entry) => entry.text).join(" ");
    const claims = kept.flatMap((entry) => entry.claim ? [entry.claim] : []);
    try {
      // The unchanged cover-letter checks on the finished answer: every sentence is a supported
      // claim or a published line, no fact or lead-in repeats, and action facts read in the first person.
      validateCoverLetterClaims(checked, { coverLetter: answer, claimsUsed: claims });
      validateCoverLetterWriting([answer], claims);
    } catch (error) {
      if (!(error instanceof PublicApiError)) throw error;
      return noAnswer(question.questionId, "FAILED_TRUTH_CHECK", removed);
    }
    return Object.freeze({
      questionId: question.questionId,
      status: "DRAFTED",
      answer,
      reason: null,
      claims,
      removed,
      marker: WRITTEN_BY_APPLY_PILOT
    });
  };

  const finalize = (output: ProviderOutput | null) => {
    const byWireId = new Map<string, ProviderOutput["answers"][number]>();
    for (const entry of output?.answers ?? []) if (!byWireId.has(entry.questionId)) byWireId.set(entry.questionId, entry);
    const drafted = new Map(draftable.map((question) => [question.questionId, draftOne(question, byWireId.get(question.wireId))]));
    return questions.map((question) => drafted.get(question.questionId) ??
      noAnswer(question.questionId, refused.get(question.questionId) ?? "NOT_A_WRITTEN_QUESTION"));
  };

  return Object.freeze({ systemPrompt: writtenAnswersSystemPrompt, payload, responseJsonSchema, finalize });
}

export type DraftWrittenAnswersInput = Readonly<{
  // The job's application-document evidence (lib/jobs/application-document-evidence.ts).
  evidence: ApplicationDocumentPayload;
  questions: readonly WrittenQuestion[];
}>;

export type DraftWrittenAnswersResult = Readonly<{
  answers: WrittenAnswer[];
  model: string | null;
  promptVersion: string;
  inputHash: string | null;
  // Null when no question could be sent, so no provider call, reservation or cost happened.
  usage: GeneratedJsonMeta | null;
}>;

export async function draftWrittenAnswers(
  input: DraftWrittenAnswersInput,
  userId: string,
  options: AiInvocationOptions = {}
): Promise<DraftWrittenAnswersResult> {
  const request = buildWrittenAnswersRequest(input.evidence, input.questions);
  if (!request.payload.questions.length) {
    return { answers: request.finalize(null), model: null, promptVersion: WRITTEN_ANSWERS_PROMPT_VERSION, inputHash: null, usage: null };
  }
  const generated = await generateGuardedGeminiJson<ProviderOutput>({
    feature: "WRITTEN_ANSWERS",
    userId,
    promptName: WRITTEN_ANSWERS_PROMPT_NAME,
    promptVersion: WRITTEN_ANSWERS_PROMPT_VERSION,
    systemPrompt: request.systemPrompt,
    payload: request.payload,
    responseJsonSchema: request.responseJsonSchema,
    schema: providerOutputSchema,
    options
  });
  return {
    answers: request.finalize(generated.data),
    model: generated.meta.model,
    promptVersion: generated.meta.promptVersion,
    inputHash: generated.meta.requestHash,
    usage: generated.meta
  };
}
