import assert from "node:assert/strict";
import { test } from "node:test";

import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";
import { buildWrittenAnswersRequest, type WrittenAnswer, type WrittenAnswersPayload } from "@/lib/ai/written-answers";
import { createRunWrittenAnswersDrafter } from "@/lib/application-runs/written-answers";

// D041: a written question on an employer's form that names a saved skill gets that saved answer as
// a fact, even when the job never listed the skill. Everything here is synthetic; the drafter is the
// real one with Gemini's reply stubbed, so what is sent and every truth check are real.

const OWNER = "user-1";
const SALESFORCE = "I managed 3,000 Salesforce accounts for a nonprofit.";
const DASHBOARDS = "I built Salesforce dashboards for 12 regional managers.";
const JOB_LINE = "I write clear incident reviews within two days.";
const BUILT = "Built reliable TypeScript services for payment teams.";
const ASK = "Describe your experience with Salesforce.";

type Row = {
  id: string; userId: string; category: string; question: string; answer: string; skills: string[];
  sensitive: boolean; isActive: boolean; updatedAt: Date;
};
let made = 0;
function saved(answer: string, extra: Partial<Row> = {}): Row {
  made += 1;
  return {
    id: `answer-${made}`, userId: OWNER, category: "EXPERIENCE", question: "A requirement", answer, skills: ["Salesforce"],
    sensitive: false, isActive: true, updatedAt: new Date(Date.UTC(2026, 10, 1, 0, made)), ...extra
  };
}

function snapshot(questions: Array<string | { question: string; helpText?: string; maxLength?: number; fieldType?: string }>) {
  return {
    forms: [{
      sections: [{
        heading: null,
        fields: questions.map((entry, index) => {
          const field = typeof entry === "string" ? { question: entry } : entry;
          return {
            normalizedFieldKey: `field-${index}`,
            question: field.question,
            helpText: field.helpText ?? null,
            fieldType: field.fieldType ?? "TEXTAREA",
            autocomplete: null,
            constraints: { maxLength: field.maxLength ?? null }
          };
        })
      }]
    }]
  };
}

type Sentence = { text: string; from: string | null };

async function draft(input: {
  rows?: Row[];
  questions?: Parameters<typeof snapshot>[0];
  jobLines?: string[] | null;
  reply?: Sentence[];
}) {
  const evidence = buildApplicationDocumentPayload(
    { title: "Account Manager", company: "Example Co", description: "You will look after customers.", requirements: ["Customer care"], preferredQualifications: [], detectedTechStack: [] },
    { rawText: `EXPERIENCE\n${BUILT}`, summary: null, skills: ["TypeScript"], achievements: [BUILT], workHistory: [], projects: [], education: [], certifications: [] },
    null,
    input.jobLines === null ? null : {
      schema: "synthetic", snapshotId: "snapshot", snapshotHash: "hash", unresolvedGapIds: [],
      facts: (input.jobLines ?? [JOB_LINE]).map((fact, index) => ({ gapId: `gap-${index}`, provenance: "OWNER_ATTESTED", sourceRef: null, fact }))
    }
  );
  const before = structuredClone(evidence);
  const queries: Array<Record<string, unknown>> = [];
  let sent: WrittenAnswersPayload | null = null;
  const prismaClient = {
    applicationRun: {
      findFirst: async () => ({ id: "run-1", jobPostingId: "job-1", state: "READY", resumeVersionId: "resume-version-1", coverLetterVersionId: null, currentFormInspectionVersion: 1 })
    },
    applicationAnswer: {
      // Applies the where clause, so a row the query doesn't leave out would be sent.
      findMany: async (args: { where: Record<string, unknown>; orderBy: unknown; take: number }) => {
        queries.push(args);
        const { userId, category, isActive, sensitive, skills } = args.where;
        return (input.rows ?? [])
          .filter((row) =>
            (userId === undefined || row.userId === userId) && (category === undefined || row.category === category) &&
            (isActive === undefined || row.isActive === isActive) && (sensitive === undefined || row.sensitive === sensitive) &&
            (skills === undefined || row.skills.length > 0))
          .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime())
          .slice(0, args.take);
      }
    }
  };
  const drafter = createRunWrittenAnswersDrafter({
    prismaClient,
    readApplicationDocumentEvidence: async () => ({ payload: evidence, resume: { id: "resume-1", updatedAt: new Date(0) } }),
    draftWrittenAnswers: async (request: { evidence: typeof evidence; questions: never[] }) => {
      const built = buildWrittenAnswersRequest(request.evidence, request.questions);
      sent = built.payload;
      const factId = (text: string | null) =>
        built.payload.applicantFacts.find((fact) => fact.text === text)?.factId ?? "__NO_APPLICANT_FACT__";
      const answers = built.finalize({
        answers: built.payload.questions.map(({ questionId }) => ({
          questionId,
          status: "DRAFTED" as const,
          sentences: (input.reply ?? []).map(({ text, from }) => ({ text, factId: factId(from) }))
        }))
      });
      return { answers, model: null, promptVersion: "1", inputHash: null, usage: null };
    }
  } as never);
  const result = await drafter(OWNER, "run-1", {}, { snapshot: snapshot(input.questions ?? [ASK]) as never });
  assert.deepEqual(evidence, before, "the job's own evidence is not changed");
  return { sent: sent as unknown as WrittenAnswersPayload, queries, answers: result.answers as WrittenAnswer[] };
}

const facts = (payload: WrittenAnswersPayload) => payload.applicantFacts.map((fact) => fact.text);
const sentLines = (payload: WrittenAnswersPayload) =>
  payload.applicantFacts.filter((fact) => fact.source === "saved_line").map((fact) => fact.text);

test("a question naming a saved skill gets the saved answer, although the job never listed the skill", async () => {
  const { sent, answers, queries } = await draft({
    rows: [saved(SALESFORCE)],
    reply: [{ text: SALESFORCE, from: SALESFORCE }]
  });
  assert.deepEqual(sentLines(sent), [JOB_LINE, SALESFORCE], "after the job's own lines");
  assert.equal(answers[0].answer, SALESFORCE);
  assert.equal(answers[0].marker?.label, "Written by Apply Pilot — check it");
  assert.deepEqual(answers[0].claims[0].citations, [{ ref: "reviewedEvidence.facts[1].fact", excerpt: SALESFORCE }]);
  assert.equal(queries.length, 1);
  assert.equal((queries[0].where as { userId: string }).userId, OWNER);
  assert.equal(queries[0].take, 200);
});

test("an answer tagged with the skill but not naming it isn't used: nobody confirms it for this form", async () => {
  const { sent } = await draft({ rows: [saved("I volunteered at a food bank for 3 years."), saved("Would need training on Salesforce."), saved(SALESFORCE)] });
  assert.deepEqual(sentLines(sent), [JOB_LINE, SALESFORCE]);
});

test("the help text can name the skill too, and a job without a saved review still gets the answer", async () => {
  const { sent } = await draft({
    rows: [saved(SALESFORCE)],
    jobLines: null,
    questions: [{ question: "Describe a project you're proud of.", helpText: "Salesforce work is a plus." }]
  });
  assert.deepEqual(sentLines(sent), [SALESFORCE]);
});

test("only the user's own active, unmasked experience answers to a skill the form asks for are sent", async () => {
  const refused = [
    saved("I ran HubSpot campaigns for 4 brands.", { skills: ["HubSpot"] }),
    saved("I shipped Salesforce packages while paused.", { isActive: false }),
    saved("I shipped Salesforce packages while masked.", { sensitive: true }),
    saved("I shipped Salesforce packages in another category.", { category: "GENERAL" }),
    saved("I shipped Salesforce packages as somebody else.", { userId: "user-2" }),
    saved("I shipped Salesforce packages without a tag.", { skills: [] })
  ];
  const { sent } = await draft({ rows: [...refused, saved(SALESFORCE)] });
  assert.deepEqual(sentLines(sent), [JOB_LINE, SALESFORCE]);
  const wire = JSON.stringify(sent);
  for (const row of refused) assert.equal(wire.includes(row.answer), false, row.answer);
});

test("a saved answer that says the user lacks it, needs cleaning up, or touches a personal matter is never sent", async () => {
  const refused = [
    "I have never used Salesforce.",
    "I haven't used Salesforce.",
    "No Salesforce experience.",
    "I trained 5 teams on it. I have never used Salesforce Marketing Cloud.",
    "I built Salesforce flows for [company].",
    "You should mention the Salesforce certification here.",
    "I built Salesforce flows. I am authorized to work in the US.",
    "I built Salesforce flows. I can travel up to 25%.",
    "I built Salesforce flows.\nMy salary was $90,000.",
    "I built Salesforce flows as a disabled veteran.",
    // Work, not a personal matter, but a form answer never carries this wording (written-answer-packet.ts).
    "Ran payroll for hourly wages in Salesforce."
  ];
  const { sent } = await draft({ rows: [...refused.map((answer) => saved(answer)), saved(SALESFORCE)] });
  assert.deepEqual(sentLines(sent), [JOB_LINE, SALESFORCE]);
});

test("an answer the job already holds is not repeated, and at most ten are added, newest first", async () => {
  const { sent } = await draft({ rows: [saved(SALESFORCE.toUpperCase()), saved(DASHBOARDS)], jobLines: [SALESFORCE] });
  assert.deepEqual(sentLines(sent), [SALESFORCE, DASHBOARDS]);

  const many = Array.from({ length: 12 }, (_, index) => saved(`I configured Salesforce org number ${index + 1}.`));
  const capped = await draft({ rows: many, jobLines: [] });
  assert.deepEqual(sentLines(capped.sent), many.slice(2).reverse().map((row) => row.answer));
});

test("with several questions, one skill's many answers don't crowd out another's", async () => {
  const many = Array.from({ length: 12 }, (_, index) => saved(`I configured Salesforce org number ${index + 1}.`));
  const older = saved("I ran HubSpot campaigns for 4 brands.", { skills: ["HubSpot"], updatedAt: new Date(0) });
  const { sent } = await draft({ rows: [...many, older], jobLines: [], questions: [ASK, "Describe your experience with HubSpot."] });
  assert.equal(sentLines(sent).length, 10);
  assert.ok(sentLines(sent).includes(older.answer));
});

test("long saved answers never push the résumé's own facts out of the request", async () => {
  const rows = Array.from({ length: 10 }, (_, row) =>
    saved(Array.from({ length: 80 }, (_, index) => `I built Salesforce flow ${row}-${index} for a team.`).join(" ")));
  const { sent } = await draft({ rows });
  assert.ok(sent.applicantFacts.length <= 120);
  assert.ok(facts(sent).includes(BUILT));
  assert.ok(sentLines(sent).every((line) => line === JOB_LINE || line.endsWith("for a team.")), "whole sentences only");
});

test("a saved answer typed as separate lines stays separate facts, without its Yes", async () => {
  const { sent } = await draft({ rows: [saved("Yes, I built Salesforce flows for 6 teams\nI trained 20 people on Salesforce")] });
  assert.deepEqual(sentLines(sent), [JOB_LINE, "I built Salesforce flows for 6 teams", "I trained 20 people on Salesforce"]);
});

test("nothing is read when no question would be drafted, or only one past the request's limit names the skill", async () => {
  const none = await draft({
    rows: [saved(SALESFORCE)],
    questions: ["Are you authorized to work in the United States?", "Do you have Salesforce experience?", { question: "Email", fieldType: "EMAIL" }]
  });
  assert.equal(none.queries.length, 0);
  assert.deepEqual(sentLines(none.sent), [JOB_LINE]);

  const past = await draft({
    rows: [saved(SALESFORCE)],
    questions: [...Array.from({ length: 8 }, (_, index) => `Tell us about project number ${index + 1}.`), ASK]
  });
  assert.deepEqual(sentLines(past.sent), [JOB_LINE]);
});

test("an invented number or skill around a saved fact is still removed", async () => {
  const { answers } = await draft({
    rows: [saved(SALESFORCE), saved(DASHBOARDS)],
    reply: [
      { text: "I managed 5,000 Salesforce accounts for a nonprofit.", from: SALESFORCE },
      { text: "I managed 3,000 Salesforce and HubSpot accounts for a nonprofit.", from: SALESFORCE },
      { text: "I am a certified Salesforce administrator.", from: SALESFORCE },
      { text: DASHBOARDS, from: DASHBOARDS }
    ]
  });
  assert.equal(answers[0].answer, DASHBOARDS);
  assert.equal(answers[0].removed.length, 3);
});

test("a stated 200-character limit is met by whole sentences", async () => {
  const lines = [SALESFORCE, DASHBOARDS, "I trained 40 volunteers across 6 offices to log every single Salesforce case within one working day."];
  assert.ok(lines.join(" ").length > 200);
  const { answers, sent } = await draft({
    rows: lines.map((line) => saved(line)),
    questions: [`${ASK} (200 characters or less)`],
    reply: lines.map((line) => ({ text: line, from: line }))
  });
  assert.equal(sent.questions[0].maxChars, 200);
  assert.equal(answers[0].answer, `${SALESFORCE} ${DASHBOARDS}`);
  assert.deepEqual(answers[0].removed, [{ reason: "over_length" }]);
});

test("when no whole sentence fits, or no saved answer matches, the question is left for the user", async () => {
  const tight = await draft({
    rows: [saved(SALESFORCE)],
    questions: [{ question: ASK, helpText: "Maximum 40 characters" }],
    reply: [{ text: SALESFORCE, from: SALESFORCE }]
  });
  assert.equal(tight.answers[0].status, "NO_ANSWER");
  assert.equal(tight.answers[0].answer, null);

  const nothing = await draft({ rows: [], reply: [{ text: SALESFORCE, from: SALESFORCE }] });
  assert.equal(nothing.answers[0].status, "NO_ANSWER");
  assert.equal(nothing.answers[0].answer, null);
});
