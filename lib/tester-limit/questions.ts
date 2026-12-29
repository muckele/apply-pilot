import { z } from "zod";

/**
 * The tester feedback form (/feedback). Change the wording here: the page and the API both read
 * this list. Ids are what the saved answers are keyed by, so keep an id when you only reword its
 * question, and give a changed question a new id.
 */

export type TesterRatingQuestion = {
  id: string;
  kind: "rating";
  label: string;
  min: number;
  max: number;
  minLabel: string;
  maxLabel: string;
  required: true;
};

export type TesterTextQuestion = {
  id: string;
  kind: "text";
  label: string;
  required: false;
};

export type TesterFeedbackQuestion = TesterRatingQuestion | TesterTextQuestion;

export const TESTER_TEXT_ANSWER_MAX = 2000;

export const TESTER_FEEDBACK_QUESTIONS: readonly TesterFeedbackQuestion[] = [
  {
    id: "setupEase",
    kind: "rating",
    label: "How easy was it to set up your profile and résumé?",
    min: 1,
    max: 5,
    minLabel: "Very hard",
    maxLabel: "Very easy",
    required: true
  },
  {
    id: "jobMatch",
    kind: "rating",
    label: "How well did the jobs on your list match what you're looking for?",
    min: 1,
    max: 5,
    minLabel: "Not at all",
    maxLabel: "Very well",
    required: true
  },
  {
    id: "timeSaved",
    kind: "rating",
    label: "How much time did the form filling save you, compared with applying by hand?",
    min: 1,
    max: 5,
    minLabel: "None",
    maxLabel: "A lot",
    required: true
  },
  {
    id: "problems",
    kind: "text",
    label: "Did anything break, look wrong or confuse you?",
    required: false
  },
  {
    id: "dailyUse",
    kind: "text",
    label: "What one thing would make you use Apply Pilot every day?",
    required: false
  },
  {
    id: "recommend",
    kind: "rating",
    label: "How likely are you to recommend Apply Pilot to a friend who's job hunting?",
    min: 0,
    max: 10,
    minLabel: "Not likely",
    maxLabel: "Very likely",
    required: true
  }
];

export const TESTER_FINAL_NOTE_LABEL = "Anything else after your last 10 applications?";

const optionalText = z
  .string()
  .trim()
  .max(TESTER_TEXT_ANSWER_MAX)
  .optional()
  .transform((value) => value || undefined);

/** The answers object, built from the list above: every rating required, every text optional. */
export const testerFeedbackAnswersSchema = z
  .object(Object.fromEntries(TESTER_FEEDBACK_QUESTIONS.map((question) => [
    question.id,
    question.kind === "rating"
      ? z.number().int().min(question.min).max(question.max)
      : optionalText
  ])) as Record<string, z.ZodTypeAny>)
  .strict();

export type TesterFeedbackAnswers = Record<string, number | string | undefined>;

export const testerFeedbackBodySchema = z.discriminatedUnion("form", [
  z.object({ form: z.literal("feedback"), answers: testerFeedbackAnswersSchema }).strict(),
  z.object({ form: z.literal("final_note"), finalNote: z.string().trim().min(1).max(TESTER_TEXT_ANSWER_MAX) }).strict()
]);

export type TesterFeedbackBody = z.infer<typeof testerFeedbackBodySchema>;
