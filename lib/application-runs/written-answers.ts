import type { PrismaClient } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import type { AiInvocationOptions } from "@/lib/ai/guarded-gemini";
import type { draftWrittenAnswers, WrittenQuestion } from "@/lib/ai/written-answers";
import {
  APPLICATION_FORM_FIELD_TYPES,
  type ApplicationFormFieldType,
  type NormalizedApplicationFormSnapshot
} from "@/lib/application-runs/form-inspection";
import type { readApplicationDocumentEvidence } from "@/lib/jobs/application-document-evidence";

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

const PREPARED_STATES = new Set(["READY", "FILLING", "REVIEW_REQUIRED", "READY_FOR_USER_SUBMISSION"]);
const ENDED_STATES = new Set(["COMPLETED_BY_USER", "CANCELLED", "FAILED", "BLOCKED"]);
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

// Every field of the stored, already-validated form snapshot, as the drafter's input. The
// snapshot's own classification is not passed on: the drafter classifies each question itself.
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
    const drafted = await dependencies.draftWrittenAnswers({
      evidence: sources.payload,
      questions: writtenQuestionsFromSnapshot(inspection.normalizedSnapshot)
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
