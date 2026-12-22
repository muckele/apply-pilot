import { countWords, type AnswerLimit } from "@/lib/application-runs/stated-limit";
import {
  isDraftableWrittenQuestion,
  writtenAnswerLimit,
  writtenQuestionsFromSnapshot
} from "@/lib/application-runs/written-question-screen";
import { prisma } from "@/lib/prisma";

const QUESTION_SHOWN = 160;

export type WrittenLimitLine = {
  key: string;
  question: string;
  limit: AnswerLimit;
  /** What the filled answer uses; KEPT: the field already held the user's own text; null: left for the user. */
  answer: { characters: number; words: number } | "KEPT" | null;
};

export type WrittenLimits = { stateVersion: number; lines: WrittenLimitLine[] };

function shortened(question: string) {
  return question.length <= QUESTION_SHOWN ? question : `${question.slice(0, QUESTION_SHOWN).replace(/\s+\S*$/u, "")}…`;
}

/**
 * The written questions of the user's own filled run that have a length limit, with what Fill did
 * with each. Null until the run is filled. Only lengths leave here, never an answer. Why a question
 * was left isn't stored, so it isn't said.
 */
export async function loadWrittenLimits(userId: string, runId: string): Promise<WrittenLimits | null> {
  const run = await prisma.applicationRun.findFirst({
    where: { id: runId, userId, state: "READY_FOR_USER_SUBMISSION" },
    select: { stateVersion: true, currentFormInspectionVersion: true, currentAnswerPacketVersion: true, fillAttemptId: true }
  });
  if (!run) return null;
  const stepKey = (fieldKey: string) => `fill:${run.fillAttemptId}:${fieldKey}`;
  const [inspection, answers, steps] = await Promise.all([
    prisma.applicationRunFormInspection.findFirst({
      where: { runId, userId, version: run.currentFormInspectionVersion },
      select: { normalizedSnapshot: true }
    }),
    prisma.applicationRunAnswer.findMany({
      where: { runId, userId, answerPacket: { version: run.currentAnswerPacketVersion } },
      select: { normalizedFieldKey: true, proposal: true }
    }),
    prisma.applicationRunStep.findMany({
      where: { runId, userId, stepKey: { startsWith: stepKey("") } },
      select: { stepKey: true, redactedValueSummary: true }
    })
  ]);
  const proposals = new Map(answers.map((answer) => [answer.normalizedFieldKey, answer.proposal as { value?: unknown } | null]));
  const results = new Map(steps.map((step) => [step.stepKey, step.redactedValueSummary]));
  const lines = writtenQuestionsFromSnapshot(inspection?.normalizedSnapshot).flatMap((question): WrittenLimitLine[] => {
    const limit = writtenAnswerLimit(question);
    const written = question.fieldType === "TEXTAREA" || isDraftableWrittenQuestion(question);
    if (!question.question || !written || (limit.characters === null && limit.words === null)) return [];
    const result = results.get(stepKey(question.questionId));
    const value = proposals.get(question.questionId)?.value;
    return [{
      key: question.questionId,
      question: shortened(question.question),
      limit,
      answer: result === "PRESERVED_EXISTING"
        ? "KEPT"
        : result === "FILLED" && typeof value === "string" ? { characters: value.length, words: countWords(value) } : null
    }];
  });
  return { stateVersion: run.stateVersion, lines };
}
