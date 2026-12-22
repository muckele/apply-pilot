import type { PrismaClient } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import type { AiInvocationOptions } from "@/lib/ai/guarded-gemini";
import { typedSentences } from "@/lib/ai/must-have-lines";
import { ownerFactForDocuments } from "@/lib/ai/resume-tailoring-payload";
import type { draftWrittenAnswers } from "@/lib/ai/written-answers";
import type { NormalizedApplicationFormSnapshot } from "@/lib/application-runs/form-inspection";
import {
  MAX_WRITTEN_QUESTIONS_PER_REQUEST,
  isSensitiveWording,
  screenWrittenQuestion,
  writtenQuestionsFromSnapshot,
  type WrittenQuestion
} from "@/lib/application-runs/written-question-screen";
import type { readApplicationDocumentEvidence } from "@/lib/jobs/application-document-evidence";
import { ownerFactProblems } from "@/lib/jobs/owner-fact-cleanup";
import { namesSkill, showsSkill } from "@/lib/saved-answers/matching";
import { asksExperience, onlyTellsExperience } from "@/lib/saved-answers/screen";

export { writtenQuestionsFromSnapshot } from "@/lib/application-runs/written-question-screen";

// Written answers for one application run (QA-3, D039). Decision 3: they come out of the job's
// existing credit, at no extra charge. Under D037 a credit is the tailored résumé and cover letter
// for one job, used on the user's yes; a prepared run binds that job's tailored résumé (and its
// cover letter when the policy asks for one). So drafting needs the user's own prepared run with
// its tailored résumé bound, and adds no charge of its own: the Gemini call reserves against the
// hard monthly ledger like every Gemini call, and the caller passes the confirmation the user gave
// for the job (lib/ai/browser-request.ts#fetchWithApprovedAiCost).
//
// Nothing is saved here. The answer packet (answer-packet-service.ts) drafts while it publishes a
// fresh form read from the extension, passing that read's snapshot, and turns the drafts into
// marked proposals (written-answer-packet.ts).

type Dependencies = Readonly<{
  prismaClient: PrismaClient;
  readApplicationDocumentEvidence: typeof readApplicationDocumentEvidence;
  draftWrittenAnswers: typeof draftWrittenAnswers;
}>;

const SAVED_ANSWERS_READ = 200;
const SAVED_ANSWERS_ADDED = 10;
// A vault answer can be 4,000 characters. An answer on the form uses at most three facts, so its
// first sentences are enough, and the résumé's own facts keep their place in the request.
const SAVED_ANSWER_SENTENCES = 5;

// The first sentences of a saved answer, to use as facts, one per line, without an opening
// "Yes"; null when any sentence says the user lacks the experience, or is about something else
// (eligibility, place, pay, health), or the text needs cleaning up first. Stricter than step 2: a
// form answer with wording about pay, visas or health is refused later whatever it says.
function savedAnswerFact({ question, answer }: { question: string; answer: string }) {
  const fact = ownerFactForDocuments(answer);
  if (
    ownerFactProblems(answer).length || isSensitiveWording(answer) ||
    !asksExperience(question, answer) || !onlyTellsExperience(answer) || !onlyTellsExperience(fact)
  ) {
    return null;
  }
  return typedSentences(fact).slice(0, SAVED_ANSWER_SENTENCES).join("\n");
}

// Saved answers (D041): a question that names a skill the user saved an experience under gets that
// answer as an owner-attested fact, after the job's own lines, even when the job never listed the
// skill. Only the user's own active, unmasked EXPERIENCE answers are read, and only for questions
// that will be sent. The answer must name the skill itself: here nobody confirms it for this form
// first, as they do in step 2. From there each is an ordinary fact: same citations, same truth checks.
async function withSavedAnswers(
  prismaClient: PrismaClient,
  userId: string,
  evidence: ApplicationDocumentPayload,
  questions: readonly WrittenQuestion[]
): Promise<ApplicationDocumentPayload> {
  const asked = questions.map(screenWrittenQuestion)
    .flatMap((question) => question.kind === "draftable" ? [`${question.question}\n${question.helpText ?? ""}`] : [])
    .slice(0, MAX_WRITTEN_QUESTIONS_PER_REQUEST);
  if (!asked.length) return evidence;
  const saved = await prismaClient.applicationAnswer.findMany({
    where: { userId, category: "EXPERIENCE", isActive: true, sensitive: false, skills: { isEmpty: false } },
    orderBy: { updatedAt: "desc" },
    take: SAVED_ANSWERS_READ,
    select: { question: true, answer: true, skills: true }
  });
  const facts = Array.isArray(evidence.reviewedEvidence?.facts) ? evidence.reviewedEvidence.facts as Array<{ fact?: unknown }> : [];
  const key = (fact: string) => fact.replace(/\s+/gu, " ").trim().toLocaleLowerCase();
  const seen = new Set(facts.map(({ fact }) => key(String(fact))));
  // Each question's newest answer first, then each one's next, so one skill can't take every place.
  const added = asked
    .flatMap((text) => saved
      .flatMap((row) => {
        const wanted = row.skills.filter((skill) => namesSkill(text, skill));
        const fact = wanted.length ? savedAnswerFact(row) : null;
        return fact && wanted.some((skill) => showsSkill(fact, skill)) ? [fact] : [];
      })
      .map((fact, turn) => ({ fact, turn })))
    .sort((left, right) => left.turn - right.turn)
    .filter(({ fact }) => !seen.has(key(fact)) && seen.add(key(fact)))
    .slice(0, SAVED_ANSWERS_ADDED)
    .map(({ fact }, index) => ({ gapId: `saved-answer-${index}`, fact, provenance: "OWNER_ATTESTED", sourceRef: null }));
  return added.length
    ? { ...evidence, reviewedEvidence: { ...evidence.reviewedEvidence, facts: [...facts, ...added] } }
    : evidence;
}

const PREPARED_STATES = new Set(["READY", "FILLING", "REVIEW_REQUIRED", "READY_FOR_USER_SUBMISSION"]);
const ENDED_STATES = new Set(["COMPLETED_BY_USER", "CANCELLED", "FAILED", "BLOCKED"]);

export function createRunWrittenAnswersDrafter(dependencies: Dependencies) {
  // `input.snapshot`: a form read that is being published now, drafted instead of the stored one.
  return async function draftWrittenAnswersForRun(
    userId: string,
    runId: string,
    options: AiInvocationOptions,
    input: { snapshot?: NormalizedApplicationFormSnapshot } = {}
  ) {
    const run = await dependencies.prismaClient.applicationRun.findFirst({
      where: { id: runId, userId },
      select: {
        id: true,
        jobPostingId: true,
        state: true,
        resumeVersionId: true,
        coverLetterVersionId: true,
        currentFormInspectionVersion: true
      }
    });
    if (!run) {
      throw new PublicApiError("Application run not found.", 404, { code: "APPLICATION_RUN_NOT_FOUND" });
    }
    if (ENDED_STATES.has(run.state)) {
      throw new PublicApiError("This application run has ended, so its answers are not drafted.", 409, {
        code: "APPLICATION_RUN_NOT_ACTIVE"
      });
    }
    if (!PREPARED_STATES.has(run.state) || !run.resumeVersionId) {
      throw new PublicApiError(
        "Make this job's tailored résumé and cover letter first. Written answers come with them, at no extra charge.",
        409,
        { code: "WRITTEN_ANSWERS_JOB_CREDIT_REQUIRED" }
      );
    }
    const inspection = input.snapshot
      ? { normalizedSnapshot: input.snapshot }
      : run.currentFormInspectionVersion > 0
        ? await dependencies.prismaClient.applicationRunFormInspection.findFirst({
            where: { runId: run.id, userId, version: run.currentFormInspectionVersion },
            select: { normalizedSnapshot: true }
          })
        : null;
    if (!inspection) {
      throw new PublicApiError("Read the application form before drafting its written answers.", 409, {
        code: "FORM_INSPECTION_REQUIRED"
      });
    }
    const sources = await dependencies.readApplicationDocumentEvidence(dependencies.prismaClient, userId, run.jobPostingId);
    // A draft's facts come from the master résumé; without one there is nothing to draft from.
    if (!sources.resume) {
      throw new PublicApiError("Add your résumé before Apply Pilot drafts written answers.", 409, {
        code: "WRITTEN_ANSWERS_RESUME_REQUIRED"
      });
    }
    const questions = writtenQuestionsFromSnapshot(inspection.normalizedSnapshot);
    const drafted = await dependencies.draftWrittenAnswers({
      evidence: await withSavedAnswers(dependencies.prismaClient, userId, sources.payload, questions),
      questions
    }, userId, options);
    return {
      ...drafted,
      source: { sourceId: sources.resume.id, sourceRevision: sources.resume.updatedAt.toISOString() }
    };
  };
}

async function defaultDrafter() {
  const [{ prisma }, { readApplicationDocumentEvidence }, { draftWrittenAnswers }] = await Promise.all([
    import("@/lib/prisma"),
    import("@/lib/jobs/application-document-evidence"),
    import("@/lib/ai/written-answers")
  ]);
  return createRunWrittenAnswersDrafter({ prismaClient: prisma, readApplicationDocumentEvidence, draftWrittenAnswers });
}

export const draftWrittenAnswersForRun: ReturnType<typeof createRunWrittenAnswersDrafter> = async (...args) =>
  (await defaultDrafter())(...args);
