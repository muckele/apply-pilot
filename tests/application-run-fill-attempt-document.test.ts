import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import JSZip from "jszip";

import { PublicApiError } from "@/lib/api-errors";
import { computeApplicationAnswerProposalHash } from "@/lib/application-runs/answer-packet-domain";
import type { VerifiedCurrentAnswerPacket } from "@/lib/application-runs/answer-packet-service";
import { createFillAttemptDocumentService } from "@/lib/application-runs/fill-attempt-document";
import { parseFillSentDocumentReference } from "@/lib/application-runs/fill-document-delivery";

const USER_ID = "fill-document-user";
const RUN_ID = "clw0000000000000000000001";
const APPLICATION_ID = "clw0000000000000000000002";
const JOB_ID = "clw0000000000000000000003";
const PACKET_ID = "clw0000000000000000000004";
const INSPECTION_ID = "clw0000000000000000000005";
const RESUME_ID = "clw0000000000000000000006";
const COVER_ID = "clw0000000000000000000007";
const ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";
const RESUME_KEY = "1".repeat(64);
const COVER_KEY = "2".repeat(64);
const TEXT_KEY = "3".repeat(64);
const FORM_FINGERPRINT = "f".repeat(64);
const DB_NOW = new Date("2026-12-02T12:00:00.000Z");
const RESUME_TEXT = "Sam Synthetic\nsam@example.test\n\nEXPERIENCE\n- Built synthetic things";
const COVER_TEXT = "Dear Synthetic team,\nI would like to help.";
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const RESUME_HASH = sha(RESUME_TEXT);
const COVER_HASH = sha(COVER_TEXT);

let SAFE_DOCX: Buffer;
async function safeDocx(label: string): Promise<Buffer> {
  const archive = new JSZip();
  archive.file("[Content_Types].xml", `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  archive.file("_rels/.rels", `<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  archive.file("word/document.xml", `<w:document><w:t>${label}</w:t></w:document>`);
  return archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

type FieldSpec = {
  key: string;
  fieldType: string;
  semanticFieldKey: string;
  classification: string;
  proposal: unknown;
  sourceType: string;
  sourceIds: string[];
  status?: string;
  acceptedFileTypes?: string[];
};

function resumeSpec(overrides: Partial<FieldSpec> = {}): FieldSpec {
  return {
    key: RESUME_KEY,
    fieldType: "FILE_UPLOAD",
    semanticFieldKey: "document.resume",
    classification: "DOCUMENT",
    proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: RESUME_ID, contentHash: RESUME_HASH },
    sourceType: "TAILORED_RESUME",
    sourceIds: [RESUME_ID],
    ...overrides
  };
}

function coverSpec(): FieldSpec {
  return {
    key: COVER_KEY,
    fieldType: "FILE_UPLOAD",
    semanticFieldKey: "document.cover_letter",
    classification: "DOCUMENT",
    proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "COVER_LETTER", documentId: COVER_ID, contentHash: COVER_HASH },
    sourceType: "COVER_LETTER",
    sourceIds: [COVER_ID]
  };
}

function textSpec(): FieldSpec {
  return {
    key: TEXT_KEY,
    fieldType: "TEXT",
    semanticFieldKey: "applicant.name",
    classification: "PERSONAL_INFO",
    proposal: { kind: "SCALAR", value: "Sam Synthetic" },
    sourceType: "ANSWER_VAULT",
    sourceIds: ["vault-1"]
  };
}

function verifiedPacket(specs: FieldSpec[]): VerifiedCurrentAnswerPacket {
  const fields = specs.map((spec) => ({
    normalizedFieldKey: spec.key,
    semanticFieldKey: spec.semanticFieldKey,
    question: spec.semanticFieldKey,
    normalizedQuestion: spec.semanticFieldKey,
    helpText: null,
    fieldType: spec.fieldType,
    classification: spec.classification,
    permittedDisposition: "PROPOSABLE",
    dispositionReason: null,
    unsupportedReason: null,
    required: true,
    autocomplete: null,
    constraints: {
      minLength: null,
      maxLength: null,
      min: null,
      max: null,
      step: null,
      acceptedFileTypes: spec.acceptedFileTypes ?? [],
      multiple: false
    },
    choices: [],
    fieldFingerprint: sha(`fingerprint:${spec.key}`)
  }));
  const answers = specs.map((spec, index) => ({
    normalizedFieldKey: spec.key,
    normalizedQuestion: spec.semanticFieldKey,
    semanticFieldKey: spec.semanticFieldKey,
    fieldFingerprint: fields[index].fieldFingerprint,
    fieldType: spec.fieldType,
    classification: spec.classification,
    disposition: "PROPOSABLE",
    dispositionReason: null,
    proposal: spec.proposal,
    sourceType: spec.sourceType,
    sourceIds: spec.sourceIds,
    evidenceIds: [],
    sourceFingerprint: sha(`source:${spec.key}`),
    confidence: 100,
    required: true,
    requiresReview: true,
    sensitive: false,
    valueRedacted: false
  }));
  const rows = specs.map((spec, index) => ({
    id: `answer-${index}`,
    runId: RUN_ID,
    userId: USER_ID,
    answerPacketId: PACKET_ID,
    originalQuestion: spec.semanticFieldKey,
    proposedValue: null,
    ...answers[index],
    status: spec.status ?? "APPROVED",
    reviewedByUser: (spec.status ?? "APPROVED") === "APPROVED",
    reviewedAt: (spec.status ?? "APPROVED") === "APPROVED" ? DB_NOW : null,
    finalValueHash: (spec.status ?? "APPROVED") === "APPROVED" ? computeApplicationAnswerProposalHash(spec.proposal as never) : null,
    reviewHashVersion: "CANONICAL_PROPOSAL_V1",
    createdAt: DB_NOW,
    updatedAt: DB_NOW
  }));
  return {
    inspection: { id: INSPECTION_ID, runId: RUN_ID, userId: USER_ID, version: 2, formFingerprint: FORM_FINGERPRINT },
    snapshot: { forms: [] },
    fieldsByKey: new Map(fields.map((field) => [field.normalizedFieldKey, field])),
    packetRecord: {
      id: PACKET_ID,
      runId: RUN_ID,
      userId: USER_ID,
      version: 3,
      formInspectionId: INSPECTION_ID,
      packetHash: "9".repeat(64),
      reviewedAt: DB_NOW
    },
    answerRows: rows,
    packet: { inspectionVersion: 2, formFingerprint: FORM_FINGERPRINT, answers },
    validationContext: { fields: [] },
    summary: { readyForRunResolution: true },
    ownerSafe: {}
  } as unknown as VerifiedCurrentAnswerPacket;
}

function filledRun(overrides: Record<string, unknown> = {}) {
  return {
    id: RUN_ID,
    userId: USER_ID,
    applicationId: APPLICATION_ID,
    jobPostingId: JOB_ID,
    state: "FILLING",
    stateVersion: 8,
    currentFormInspectionVersion: 2,
    currentAnswerPacketVersion: 3,
    fillAttemptId: ATTEMPT_ID,
    fillLeaseExpiresAt: new Date(DB_NOW.getTime() + 60_000),
    errorCategory: null,
    applyUrlSnapshot: "https://jobs.ashbyhq.com/acme-synthetic/1/application",
    applyHost: "jobs.ashbyhq.com",
    resumeVersionId: RESUME_ID,
    resumeContentHash: RESUME_HASH,
    coverLetterVersionId: COVER_ID,
    coverLetterContentHash: COVER_HASH,
    application: { id: APPLICATION_ID, userId: USER_ID, jobPostingId: JOB_ID },
    jobPosting: { id: JOB_ID, userId: USER_ID },
    ...overrides
  };
}

function pendingStep(key: string, overrides: Record<string, unknown> = {}) {
  return {
    stepKey: `fill:${ATTEMPT_ID}:${key}`,
    sequence: 0,
    action: "FILL_FIELD",
    semanticFieldKey: null,
    adapter: null,
    status: "PENDING",
    attemptNumber: 1,
    redactedValueSummary: null,
    errorCategory: null,
    artifactReference: null,
    startedAt: null,
    completedAt: null,
    ...overrides
  };
}

type ContactRow = {
  id: string;
  category: string;
  question: string;
  normalizedQuestion: string;
  answer: string;
  sensitive: boolean;
  isActive: boolean;
  updatedAt: Date;
};

function contactRow(id: string, question: string, answer: string, overrides: Partial<ContactRow> = {}): ContactRow {
  return {
    id,
    category: "CONTACT",
    question,
    normalizedQuestion: question.toLowerCase(),
    answer,
    sensitive: false,
    isActive: true,
    updatedAt: DB_NOW,
    ...overrides
  };
}

// The applicant's own confirmed name (application details), as saved Answer Vault rows.
const SAM_SYNTHETIC = [
  contactRow("contact-first", "First name", "Sam"),
  contactRow("contact-last", "Last name", "Synthetic"),
  contactRow("contact-email", "Email address", "sam@example.test")
];

function fakeState(options: {
  contactRows?: ContactRow[];
  run?: Record<string, unknown>;
  specs?: FieldSpec[];
  steps?: Array<Record<string, unknown>>;
  resumeText?: string;
  coverText?: string;
  stepUpdateCount?: number;
  policy?: Record<string, unknown> | null;
} = {}) {
  const state = {
    run: filledRun(options.run),
    verified: verifiedPacket(options.specs ?? [resumeSpec(), coverSpec(), textSpec()]),
    steps: options.steps ?? [pendingStep(RESUME_KEY), pendingStep(COVER_KEY), pendingStep(TEXT_KEY)],
    resumeText: options.resumeText ?? RESUME_TEXT,
    coverText: options.coverText ?? COVER_TEXT,
    stepUpdates: [] as Array<{ where: Record<string, unknown>; data: Record<string, unknown> }>,
    audits: [] as Array<Record<string, unknown>>,
    operations: [] as string[],
    contactRows: options.contactRows ?? SAM_SYNTHETIC,
    contactQueries: [] as Array<{ where: Record<string, unknown>; take: number }>
  };
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = Array.from(strings).join("?").replace(/\s+/g, " ");
      if (sql.includes("clock_timestamp")) return [{ now: DB_NOW }];
      if (sql.includes("FROM \"ApplicationRunStep\"")) {
        state.operations.push("lock-step");
        return state.steps.filter((step) => values.includes(step.stepKey));
      }
      if (sql.includes("FROM \"ApplicationRun\"")) {
        state.operations.push("lock-run");
        return values.includes(USER_ID) && values.includes(RUN_ID) ? [{ id: RUN_ID }] : [];
      }
      if (sql.includes("FROM \"ResumeVersion\"")) {
        state.operations.push("lock-resume");
        return values.includes(RESUME_ID)
          ? [{ id: RESUME_ID, userId: USER_ID, jobPostingId: JOB_ID, fullText: state.resumeText }]
          : [];
      }
      if (sql.includes("FROM \"GeneratedDocument\"")) {
        state.operations.push("lock-cover");
        return values.includes(COVER_ID)
          ? [{ id: COVER_ID, userId: USER_ID, jobPostingId: JOB_ID, type: "COVER_LETTER", content: state.coverText }]
          : [];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
    applicationRun: {
      findFirst: async () => ({ ...state.run, application: { ...state.run.application }, jobPosting: { ...state.run.jobPosting } })
    },
    applicationAutomationPolicy: {
      findUnique: async () => options.policy === undefined
        ? {
            id: "policy-1",
            userId: USER_ID,
            enabled: true,
            // QA-5: an extension Fill doesn't need the Assisted Fill mode, so neither does this route.
            mode: "PREPARE_ONLY",
            allowedHosts: ["jobs.ashbyhq.com"],
            blockedHosts: [],
            sensitiveAnswerPolicy: "EXCLUDE",
            finalReviewRequired: true
          }
        : options.policy
    },
    applicationAnswer: {
      findMany: async (args: { where: Record<string, unknown>; take: number }) => {
        state.operations.push("read-name");
        state.contactQueries.push(args);
        const { userId, category, isActive, sensitive } = args.where;
        return state.contactRows
          .filter((row) =>
            userId === USER_ID &&
            row.category === category &&
            (isActive === undefined || row.isActive === isActive) &&
            (sensitive === undefined || row.sensitive === sensitive))
          .slice(0, args.take);
      }
    },
    applicationRunStep: {
      updateMany: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        state.stepUpdates.push(args);
        if (options.stepUpdateCount !== undefined) return { count: options.stepUpdateCount };
        const step = state.steps.find((candidate) => candidate.stepKey === args.where.stepKey);
        if (!step || step.artifactReference !== null || step.status !== "PENDING") return { count: 0 };
        Object.assign(step, args.data);
        return { count: 1 };
      }
    },
    auditLog: {
      create: async (args: { data: Record<string, unknown> }) => {
        state.audits.push(args.data);
        return args.data;
      }
    }
  };
  const prismaClient = {
    $transaction: async (callback: (value: typeof tx) => Promise<unknown>) => {
      const steps = state.steps.map((step) => ({ ...step }));
      const audits = state.audits.length;
      try {
        return await callback(tx);
      } catch (error) {
        state.steps.splice(0, state.steps.length, ...steps);
        state.audits.splice(audits);
        throw error;
      }
    }
  };
  return { state, prismaClient };
}

function serviceFor(fake: ReturnType<typeof fakeState>, overrides: Record<string, unknown> = {}) {
  const rendered: Array<{ artifactType: string; content: string }> = [];
  const service = createFillAttemptDocumentService({
    prismaClient: fake.prismaClient as never,
    env: { APPLICATION_AUTOMATION_ENABLED: "true" },
    loadVerifiedCurrentAnswerPacketForLockedRunInTransaction: async () => fake.state.verified,
    assertCurrentApplicationRunEvidenceInTransaction: async () => "LEGACY_UNVERSIONED",
    renderCanonicalApplicationDocumentV1: async (input: { artifactType: string; content: string }) => {
      rendered.push(input);
      return SAFE_DOCX;
    },
    ...overrides
  });
  return { service, rendered };
}

function input(normalizedFieldKey = RESUME_KEY, overrides: Record<string, unknown> = {}) {
  return { userId: USER_ID, runId: RUN_ID, fillAttemptId: ATTEMPT_ID, normalizedFieldKey, ...overrides };
}

function refusedWith(code: string, status?: number) {
  return (error: unknown) =>
    error instanceof PublicApiError &&
    error.details?.code === code &&
    (status === undefined || error.status === status);
}

test.before(async () => {
  SAFE_DOCX = await safeDocx("synthetic résumé");
});

test("during a live attempt the approved résumé is issued once, with its exact bytes and hash recorded", async () => {
  const fake = fakeState();
  const { service, rendered } = serviceFor(fake);
  const delivery = await service.issueFillAttemptDocument(input());

  assert.deepEqual(rendered, [{ artifactType: "RESUME", content: RESUME_TEXT }]);
  assert.deepEqual(delivery, {
    artifactType: "RESUME",
    documentId: RESUME_ID,
    contentHash: RESUME_HASH,
    fileName: "Sam-Synthetic-Resume.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    byteLength: SAFE_DOCX.length,
    sha256: sha(SAFE_DOCX),
    base64: SAFE_DOCX.toString("base64")
  });

  const step = fake.state.steps.find((candidate) => candidate.stepKey === `fill:${ATTEMPT_ID}:${RESUME_KEY}`)!;
  assert.deepEqual(parseFillSentDocumentReference(step.artifactReference), {
    schema: "apply-pilot/fill-sent-document/v1",
    artifactType: "RESUME",
    documentId: RESUME_ID,
    contentHash: RESUME_HASH,
    fileSha256: sha(SAFE_DOCX),
    byteLength: SAFE_DOCX.length,
    fileName: "Sam-Synthetic-Resume.docx"
  });
  assert.equal(step.status, "PENDING");
  assert.deepEqual(fake.state.stepUpdates[0].where.artifactReference, null);

  // The audit names ids and hashes only: never the text or the bytes.
  assert.equal(fake.state.audits.length, 1);
  assert.equal(fake.state.audits[0].action, "application-run-fill-attempt.document-issued");
  const audit = JSON.stringify(fake.state.audits[0]);
  assert.ok(!audit.includes(SAFE_DOCX.toString("base64").slice(0, 40)));
  assert.ok(!audit.includes("Sam Synthetic"));

  await assert.rejects(service.issueFillAttemptDocument(input()), refusedWith("FILL_DOCUMENT_UNAVAILABLE", 409));
});

test("a cover-letter field is issued the run's selected cover letter", async () => {
  const fake = fakeState();
  const { service, rendered } = serviceFor(fake);
  const delivery = await service.issueFillAttemptDocument(input(COVER_KEY));
  assert.equal(delivery.artifactType, "COVER_LETTER");
  assert.equal(delivery.fileName, "Sam-Synthetic-Cover-Letter.docx");
  assert.deepEqual(rendered, [{ artifactType: "COVER_LETTER", content: COVER_TEXT }]);
});

test("the file is named after the applicant's own confirmed name, read for that user only", async () => {
  const fake = fakeState({
    contactRows: [
      contactRow("contact-first", "First name", "Zoë"),
      contactRow("contact-last", "Last name", "Ødegård-Lee"),
      contactRow("contact-full", "Full name", "Zoë Ann Ødegård-Lee")
    ]
  });
  const { service } = serviceFor(fake);
  const resume = await service.issueFillAttemptDocument(input());
  assert.equal(resume.fileName, "Zoe-Odegard-Lee-Resume.docx");
  const cover = await service.issueFillAttemptDocument(input(COVER_KEY));
  assert.equal(cover.fileName, "Zoe-Odegard-Lee-Cover-Letter.docx");

  // What was sent records the same name.
  const step = fake.state.steps.find((candidate) => candidate.stepKey === `fill:${ATTEMPT_ID}:${RESUME_KEY}`)!;
  assert.equal(parseFillSentDocumentReference(step.artifactReference).fileName, "Zoe-Odegard-Lee-Resume.docx");

  // Read for this user only, and only rows that can count: active and unmasked.
  assert.equal(fake.state.contactQueries.length, 2);
  for (const query of fake.state.contactQueries) {
    assert.deepEqual(query.where, { userId: USER_ID, category: "CONTACT", isActive: true, sensitive: false });
    assert.equal(query.take, 257);
  }
  // The name is never written to the audit record.
  assert.ok(!JSON.stringify(fake.state.audits).includes("Zo"));
});

test("with no confirmed name the file is plain Resume.docx or Cover-Letter.docx", async () => {
  const cases: Array<[string, ContactRow[]]> = [
    ["no saved name", []],
    ["a masked name", [
      contactRow("contact-first", "First name", "Sam", { sensitive: true }),
      contactRow("contact-last", "Last name", "Synthetic", { sensitive: true })
    ]],
    ["a turned-off name", [
      contactRow("contact-first", "First name", "Sam", { isActive: false }),
      contactRow("contact-last", "Last name", "Synthetic", { isActive: false })
    ]],
    // Two saved first names and two saved last names: neither is the confirmed one.
    ["duplicate names", [
      contactRow("contact-first-a", "First name", "Sam"),
      contactRow("contact-first-b", "Given name", "Samuel"),
      contactRow("contact-last-a", "Last name", "Synthetic"),
      contactRow("contact-last-b", "Surname", "Example")
    ]],
    ["only other details", [contactRow("contact-email", "Email address", "sam@example.test")]],
    ["a name with nothing to keep", [contactRow("contact-full", "Full name", "李雷")]]
  ];
  for (const [label, contactRows] of cases) {
    const fake = fakeState({ contactRows });
    const { service } = serviceFor(fake);
    assert.equal((await service.issueFillAttemptDocument(input())).fileName, "Resume.docx", label);
    assert.equal((await service.issueFillAttemptDocument(input(COVER_KEY))).fileName, "Cover-Letter.docx", label);
  }
});

test("a confirmed full name is used when first and last are not both confirmed", async () => {
  const fake = fakeState({ contactRows: [contactRow("contact-full", "Full name", "Mary Jane Watson")] });
  const { service } = serviceFor(fake);
  assert.equal((await service.issueFillAttemptDocument(input())).fileName, "Mary-Jane-Watson-Resume.docx");
});

test("a hostile saved name cannot put a path or a dot into the issued file name", async () => {
  const fake = fakeState({
    contactRows: [
      contactRow("contact-first", "First name", "../../etc"),
      contactRow("contact-last", "Last name", "passwd.docx\r\nX-Evil: 1")
    ]
  });
  const { service } = serviceFor(fake);
  const delivery = await service.issueFillAttemptDocument(input());
  assert.equal(delivery.fileName, "etc-passwd-docx-X-Evil-1-Resume.docx");
});

test("nothing is issued outside the run's own live attempt", async () => {
  const cases: Array<[Record<string, unknown>, Record<string, unknown>, string]> = [
    [{ state: "READY", fillAttemptId: null, fillLeaseExpiresAt: null }, {}, "FILL_STALE"],
    [{ state: "READY_FOR_USER_SUBMISSION", fillLeaseExpiresAt: null }, {}, "FILL_STALE"],
    [{}, { fillAttemptId: "c56a4180-65aa-42ec-a945-5fd21dec0538" }, "FILL_STALE"],
    [{ fillLeaseExpiresAt: new Date(DB_NOW.getTime() - 1) }, {}, "FILL_STALE"],
    [{ userId: "someone-else" }, {}, "FILL_INTERNAL"]
  ];
  for (const [runOverrides, inputOverrides, code] of cases) {
    const fake = fakeState({ run: runOverrides });
    const { service, rendered } = serviceFor(fake);
    await assert.rejects(service.issueFillAttemptDocument(input(RESUME_KEY, inputOverrides)), refusedWith(code), JSON.stringify(runOverrides));
    assert.equal(rendered.length, 0);
    assert.equal(fake.state.stepUpdates.length, 0);
  }
  const otherUser = fakeState();
  await assert.rejects(
    serviceFor(otherUser).service.issueFillAttemptDocument(input(RESUME_KEY, { userId: "intruder" })),
    refusedWith("FILL_INTERNAL", 404)
  );
});

test("only an acquired, still-pending document step of this attempt is issued", async () => {
  const cases: Array<[Parameters<typeof fakeState>[0], string]> = [
    [{ steps: [pendingStep(COVER_KEY)] }, "no step for the field"],
    [{ steps: [pendingStep(RESUME_KEY, { status: "SUCCEEDED", redactedValueSummary: "FILLED", completedAt: DB_NOW })] }, "finished step"],
    [{ steps: [pendingStep(RESUME_KEY, { artifactReference: "{}" })] }, "already sent"]
  ];
  for (const [options, label] of cases) {
    const fake = fakeState(options);
    const { service, rendered } = serviceFor(fake);
    await assert.rejects(service.issueFillAttemptDocument(input()), refusedWith("FILL_DOCUMENT_UNAVAILABLE", 409), label);
    assert.equal(rendered.length, 0, label);
  }
  const text = fakeState();
  await assert.rejects(serviceFor(text).service.issueFillAttemptDocument(input(TEXT_KEY)), refusedWith("FILL_DOCUMENT_UNAVAILABLE", 409));
});

test("the field must name the run's selected document, unrejected, and the form must take DOCX", async () => {
  const cases: Array<[FieldSpec, string]> = [
    [resumeSpec({ status: "REJECTED" }), "FILL_DOCUMENT_UNAVAILABLE"],
    [resumeSpec({ acceptedFileTypes: ["PDF"] }), "FILL_DOCUMENT_UNAVAILABLE"],
    [resumeSpec({
      proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: COVER_ID, contentHash: RESUME_HASH },
      sourceIds: [COVER_ID]
    }), "FILL_STALE"],
    [resumeSpec({
      proposal: { kind: "DOCUMENT_REFERENCE", artifactType: "RESUME", documentId: RESUME_ID, contentHash: "e".repeat(64) }
    }), "FILL_STALE"]
  ];
  for (const [spec, code] of cases) {
    const fake = fakeState({ specs: [spec] });
    const { service, rendered } = serviceFor(fake);
    await assert.rejects(service.issueFillAttemptDocument(input()), refusedWith(code), JSON.stringify(spec));
    assert.equal(rendered.length, 0);
  }
  // A pending (not yet reviewed) row is issued only because the attempt acquired its step.
  const pending = fakeState({ specs: [resumeSpec({ status: "PENDING" })] });
  assert.equal((await serviceFor(pending).service.issueFillAttemptDocument(input())).artifactType, "RESUME");
  // A DOCX-accepting list is fine.
  const docx = fakeState({ specs: [resumeSpec({ acceptedFileTypes: ["DOCX", "PDF"] })] });
  assert.equal((await serviceFor(docx).service.issueFillAttemptDocument(input())).artifactType, "RESUME");
});

test("a résumé whose text changed since the run was prepared is stale", async () => {
  const fake = fakeState({ resumeText: `${RESUME_TEXT}\n- edited later` });
  const { service, rendered } = serviceFor(fake);
  await assert.rejects(service.issueFillAttemptDocument(input()), refusedWith("FILL_STALE", 409));
  assert.equal(rendered.length, 0);
});

test("current evidence and the kill switch are checked before anything renders", async () => {
  const stale = fakeState();
  await assert.rejects(
    serviceFor(stale, {
      assertCurrentApplicationRunEvidenceInTransaction: async () => {
        throw new PublicApiError("stale", 409, { code: "RUN_DOCUMENT_EVIDENCE_STALE" });
      }
    }).service.issueFillAttemptDocument(input()),
    refusedWith("FILL_STALE", 409)
  );
  const off = fakeState();
  await assert.rejects(
    serviceFor(off, { env: {} }).service.issueFillAttemptDocument(input()),
    refusedWith("FILL_POLICY_DENIED", 403)
  );
});

test("a rendered file that fails the structure check, or is over 2 MiB, is never issued", async () => {
  const archive = new JSZip();
  archive.file("[Content_Types].xml", `<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  archive.file("_rels/.rels", `<Relationships><Relationship Id="r" Target="https://tracker.example.test/x" TargetMode="External"/></Relationships>`);
  archive.file("word/document.xml", "<w:document/>");
  const unsafe = await archive.generateAsync({ type: "nodebuffer" });
  const fake = fakeState();
  await assert.rejects(
    serviceFor(fake, { renderCanonicalApplicationDocumentV1: async () => unsafe }).service.issueFillAttemptDocument(input()),
    refusedWith("FILL_INTERNAL", 500)
  );
  assert.equal(fake.state.steps[0].artifactReference, null);

  const big = fakeState();
  const oversize = Buffer.concat([SAFE_DOCX, Buffer.alloc(2 * 1_024 * 1_024)]);
  await assert.rejects(
    serviceFor(big, { renderCanonicalApplicationDocumentV1: async () => oversize }).service.issueFillAttemptDocument(input()),
    refusedWith("FILL_DOCUMENT_UNAVAILABLE", 409)
  );
  assert.equal(big.state.steps[0].artifactReference, null);
});

test("a lost race on the step record issues nothing", async () => {
  const fake = fakeState({ stepUpdateCount: 0 });
  await assert.rejects(serviceFor(fake).service.issueFillAttemptDocument(input()), refusedWith("FILL_DOCUMENT_UNAVAILABLE", 409));
  assert.equal(fake.state.audits.length, 0);
});

test("the user's Fill policy and the run's host are checked before anything renders (review L3)", async () => {
  const base = {
    id: "policy-1",
    userId: USER_ID,
    enabled: true,
    mode: "FILL_AND_REVIEW",
    allowedHosts: ["jobs.ashbyhq.com"],
    blockedHosts: [],
    sensitiveAnswerPolicy: "EXCLUDE",
    finalReviewRequired: true
  };
  for (const policy of [
    null,
    { ...base, enabled: false },
    { ...base, allowedHosts: ["boards.greenhouse.io"] },
    { ...base, blockedHosts: ["jobs.ashbyhq.com"] },
    { ...base, userId: "someone-else" }
  ]) {
    const fake = fakeState({ policy });
    const { service, rendered } = serviceFor(fake);
    await assert.rejects(service.issueFillAttemptDocument(input()), refusedWith("FILL_POLICY_DENIED", 403), JSON.stringify(policy));
    assert.equal(rendered.length, 0);
  }
});

test("a row's review facts must agree with its status (review N1)", async () => {
  const approvedWrongHash = fakeState();
  const row = approvedWrongHash.state.verified.answerRows.find((candidate) => candidate.normalizedFieldKey === RESUME_KEY)!;
  (row as { finalValueHash: string }).finalValueHash = "0".repeat(64);
  await assert.rejects(serviceFor(approvedWrongHash).service.issueFillAttemptDocument(input()), refusedWith("FILL_INTERNAL"));

  const pendingButReviewed = fakeState({ specs: [resumeSpec({ status: "PENDING" })] });
  const pendingRow = pendingButReviewed.state.verified.answerRows[0];
  (pendingRow as { reviewedByUser: boolean }).reviewedByUser = true;
  await assert.rejects(serviceFor(pendingButReviewed).service.issueFillAttemptDocument(input()), refusedWith("FILL_INTERNAL"));
});

test("the issue record names who fetched the document: the companion's session or the extension's token (review F2)", async () => {
  const extension = fakeState();
  await serviceFor(extension).service.issueFillAttemptDocument(input(RESUME_KEY, { actorKind: "EXTENSION", tokenId: "tok_synthetic_1" }));
  const metadata = extension.state.audits[0].metadata as Record<string, unknown>;
  assert.equal(metadata.actorKind, "EXTENSION");
  assert.equal(metadata.tokenId, "tok_synthetic_1");

  const session = fakeState();
  await serviceFor(session).service.issueFillAttemptDocument(input(RESUME_KEY, { actorKind: "SESSION", tokenId: null }));
  const sessionMetadata = session.state.audits[0].metadata as Record<string, unknown>;
  assert.equal(sessionMetadata.actorKind, "SESSION");
  assert.equal(sessionMetadata.tokenId, null);
});
