import assert from "node:assert/strict";
import test from "node:test";

import { PublicApiError } from "@/lib/api-errors";

// Decision 3 of D039: written answers come out of the job's existing credit. Under D037 that credit
// is the tailored résumé and cover letter for one job, used on the user's yes; a prepared run binds
// them. So drafting needs the user's own prepared run with its tailored résumé bound, and starts no
// new charge of its own. Everything here is synthetic; the drafter is stubbed.

type Call = { method: string; args: unknown };

function snapshot() {
  const field = (key: string, question: string, fieldType: string, maxLength: number | null = null) => ({
    normalizedFieldKey: key.repeat(64).slice(0, 64),
    semanticFieldKey: null,
    question,
    normalizedQuestion: question.toLocaleLowerCase(),
    helpText: null,
    fieldType,
    classification: "UNKNOWN",
    permittedDisposition: "UNSUPPORTED",
    dispositionReason: "UNKNOWN_QUESTION",
    unsupportedReason: null,
    required: false,
    autocomplete: null,
    constraints: { minLength: null, maxLength, min: null, max: null, step: null, acceptedFileTypes: [], multiple: false },
    choices: [],
    fieldFingerprint: "f".repeat(64)
  });
  return {
    schemaVersion: 2,
    normalizerVersion: 2,
    classifierVersion: 2,
    fingerprintVersion: 2,
    forms: [{
      formKey: "a".repeat(64),
      title: null,
      sections: [{
        sectionKey: "b".repeat(64),
        heading: "Questions",
        fields: [
          field("1", "Why do you want to work at Example Co?", "TEXTAREA", 500),
          field("2", "Email", "EMAIL")
        ]
      }]
    }]
  };
}

const MASTER_RESUME = { id: "resume-master-1", updatedAt: new Date("2026-11-20T09:00:00.000Z") };

function harness(run: Record<string, unknown> | null, resume: Record<string, unknown> | null = MASTER_RESUME) {
  const calls: Call[] = [];
  const prismaClient = {
    applicationRun: {
      findFirst: async (args: unknown) => {
        calls.push({ method: "applicationRun.findFirst", args });
        return run;
      }
    },
    applicationRunFormInspection: {
      findFirst: async (args: unknown) => {
        calls.push({ method: "applicationRunFormInspection.findFirst", args });
        return { normalizedSnapshot: snapshot() };
      }
    },
    applicationAnswer: {
      findMany: async (args: unknown) => {
        calls.push({ method: "applicationAnswer.findMany", args });
        return [];
      }
    }
  };
  const evidencePayload = { job: { title: "Platform Engineer", company: "Example Co" }, resume: { summary: "Synthetic." } };
  const readApplicationDocumentEvidence = async (_client: unknown, userId: string, jobPostingId: string) => {
    calls.push({ method: "readApplicationDocumentEvidence", args: { userId, jobPostingId } });
    return { payload: evidencePayload, resume };
  };
  const draftWrittenAnswers = async (input: unknown, userId: string, options: unknown) => {
    calls.push({ method: "draftWrittenAnswers", args: { input, userId, options } });
    return { answers: [], model: null, promptVersion: "1", inputHash: null, usage: null };
  };
  return { calls, prismaClient, readApplicationDocumentEvidence, draftWrittenAnswers, evidencePayload };
}

const preparedRun = {
  id: "run-1",
  jobPostingId: "job-1",
  state: "READY",
  resumeVersionId: "resume-version-1",
  coverLetterVersionId: "cover-letter-1",
  currentFormInspectionVersion: 2
};

test("a prepared run drafts its form's questions from its own job's evidence, passing the caller's confirmations through", async () => {
  const { createRunWrittenAnswersDrafter } = await import("@/lib/application-runs/written-answers");
  const h = harness(preparedRun);
  const draft = createRunWrittenAnswersDrafter(h as never);
  const options = { highCostConfirmed: true, dataSharingConfirmed: true };

  await draft("user-1", "run-1", options);

  const runQuery = h.calls.find((call) => call.method === "applicationRun.findFirst")?.args as { where: Record<string, unknown> };
  assert.deepEqual(runQuery.where, { id: "run-1", userId: "user-1" });
  const inspectionQuery = h.calls.find((call) => call.method === "applicationRunFormInspection.findFirst")?.args as { where: Record<string, unknown> };
  assert.deepEqual(inspectionQuery.where, { runId: "run-1", userId: "user-1", version: 2 });
  assert.deepEqual(h.calls.find((call) => call.method === "readApplicationDocumentEvidence")?.args, { userId: "user-1", jobPostingId: "job-1" });
  const drafted = h.calls.find((call) => call.method === "draftWrittenAnswers")?.args as {
    input: { evidence: unknown; questions: Array<Record<string, unknown>> };
    userId: string;
    options: unknown;
  };
  assert.equal(drafted.userId, "user-1");
  assert.deepEqual(drafted.options, options);
  assert.equal(drafted.input.evidence, h.evidencePayload);
  assert.deepEqual(drafted.input.questions, [
    {
      questionId: "1".repeat(64),
      question: "Why do you want to work at Example Co?",
      helpText: null,
      sectionHeading: "Questions",
      autocomplete: null,
      fieldType: "TEXTAREA",
      maxLength: 500
    },
    {
      questionId: "2".repeat(64),
      question: "Email",
      helpText: null,
      sectionHeading: "Questions",
      autocomplete: null,
      fieldType: "EMAIL",
      maxLength: null
    }
  ]);
});

test("a run without its job's tailored résumé has no credit to draft from, so nothing is read or sent", async () => {
  const { createRunWrittenAnswersDrafter } = await import("@/lib/application-runs/written-answers");
  for (const run of [
    { ...preparedRun, resumeVersionId: null },
    { ...preparedRun, state: "PREPARING" }
  ]) {
    const h = harness(run);
    await assert.rejects(
      createRunWrittenAnswersDrafter(h as never)("user-1", "run-1", {}),
      (error: unknown) => error instanceof PublicApiError && error.status === 409 &&
        error.details?.code === "WRITTEN_ANSWERS_JOB_CREDIT_REQUIRED"
    );
    assert.deepEqual(h.calls.map((call) => call.method), ["applicationRun.findFirst"]);
  }
});

test("another user's run, a finished run, or a run without a read form drafts nothing", async () => {
  const { createRunWrittenAnswersDrafter } = await import("@/lib/application-runs/written-answers");
  const cases: Array<{ run: Record<string, unknown> | null; status: number; code: string }> = [
    { run: null, status: 404, code: "APPLICATION_RUN_NOT_FOUND" },
    { run: { ...preparedRun, state: "COMPLETED_BY_USER" }, status: 409, code: "APPLICATION_RUN_NOT_ACTIVE" },
    { run: { ...preparedRun, state: "CANCELLED" }, status: 409, code: "APPLICATION_RUN_NOT_ACTIVE" },
    { run: { ...preparedRun, currentFormInspectionVersion: 0 }, status: 409, code: "FORM_INSPECTION_REQUIRED" }
  ];
  for (const { run, status, code } of cases) {
    const h = harness(run);
    await assert.rejects(
      createRunWrittenAnswersDrafter(h as never)("user-1", "run-1", {}),
      (error: unknown) => error instanceof PublicApiError && error.status === status && error.details?.code === code,
      code
    );
    assert.equal(h.calls.some((call) => call.method === "draftWrittenAnswers"), false, code);
  }
});

test("a form read being published now is drafted from that read, and the draft names its master résumé", async () => {
  const { createRunWrittenAnswersDrafter } = await import("@/lib/application-runs/written-answers");
  const h = harness(preparedRun);
  const fresh = snapshot();
  fresh.forms[0].sections[0].fields = [fresh.forms[0].sections[0].fields[0]];

  const result = await createRunWrittenAnswersDrafter(h as never)("user-1", "run-1", {}, { snapshot: fresh as never });

  assert.equal(h.calls.some((call) => call.method === "applicationRunFormInspection.findFirst"), false);
  const drafted = h.calls.find((call) => call.method === "draftWrittenAnswers")?.args as { input: { questions: unknown[] } };
  assert.equal(drafted.input.questions.length, 1);
  assert.deepEqual(result.source, { sourceId: "resume-master-1", sourceRevision: "2026-11-20T09:00:00.000Z" });
});

test("without a master résumé there are no facts to draft from, so nothing is sent", async () => {
  const { createRunWrittenAnswersDrafter } = await import("@/lib/application-runs/written-answers");
  const h = harness(preparedRun, null);
  await assert.rejects(
    createRunWrittenAnswersDrafter(h as never)("user-1", "run-1", {}),
    (error: unknown) => error instanceof PublicApiError && error.status === 409 &&
      error.details?.code === "WRITTEN_ANSWERS_RESUME_REQUIRED"
  );
  assert.equal(h.calls.some((call) => call.method === "draftWrittenAnswers"), false);
});
