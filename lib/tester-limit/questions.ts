import { z } from "zod";

/**
 * The tester feedback form (/feedback). Change the wording here: the page and the API both read
 * this list. Ids are what the saved answers are keyed by, so keep an id when you only reword its
 * question, and give a changed question a new id.
 */

export type TesterTextQuestion = {
  id: string;
  kind: "text";
  label: string;
  required: boolean;
};

export type TesterFeedbackQuestion = TesterTextQuestion;

export const TESTER_TEXT_ANSWER_MAX = 2000;

// Three open questions, then a free box for anything else. Mathew reads the answers himself
// (see scripts/export-tester-feedback.ts), so every question is open-ended.
export const TESTER_FEEDBACK_QUESTIONS: readonly TesterFeedbackQuestion[] = [
  { id: "wouldPay", kind: "text", label: "How much would you pay a month for this, and why?", required: true },
  { id: "inYourWay", kind: "text", label: "What got in your way?", required: true },
  { id: "tellFriend", kind: "text", label: "Would you tell a friend who's job hunting about this?", required: true },
  { id: "anythingElse", kind: "text", label: "Anything else you want to tell us? Write whatever you like.", required: false }
];

export const TESTER_FINAL_NOTE_LABEL = "Anything else you want to tell us now that you've finished?";

const optionalText = z
  .string()
  .trim()
  .max(TESTER_TEXT_ANSWER_MAX)
  .optional()
  .transform((value) => value || undefined);

const requiredText = z.string().trim().min(1, "Answer this question.").max(TESTER_TEXT_ANSWER_MAX);

/** The answers object, built from the list above: required questions need text, the free box may be empty. */
export const testerFeedbackAnswersSchema = z
  .object(Object.fromEntries(TESTER_FEEDBACK_QUESTIONS.map((question) => [
    question.id,
    question.required ? requiredText : optionalText
  ])) as Record<string, z.ZodTypeAny>)
  .strict();

export type TesterFeedbackAnswers = Record<string, string | undefined>;

export const testerFeedbackBodySchema = z.discriminatedUnion("form", [
  z.object({ form: z.literal("feedback"), answers: testerFeedbackAnswersSchema }).strict(),
  z.object({ form: z.literal("final_note"), finalNote: z.string().trim().min(1).max(TESTER_TEXT_ANSWER_MAX) }).strict()
]);

export type TesterFeedbackBody = z.infer<typeof testerFeedbackBodySchema>;
