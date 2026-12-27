// Exact costs below use the December 2026 Gemini price; see the helper.
import "./gemini-december-price-clock";

import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { z } from "zod";

import { generateJson } from "@/lib/ai/client";
import { APPLICATION_DOCUMENT_PROMPT_VERSION } from "@/lib/ai/application-document-version";
import { PublicApiError } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

function paidEnvironment(t: TestContext) {
  const changes: Record<string, string | undefined> = {
    AI_ENABLED: "true",
    AI_MOCK_MODE: "false",
    AI_PROVIDER: "gemini",
    AI_PROVIDER_OVERRIDES: "",
    GEMINI_API_KEY: "synthetic-never-log",
    OPENAI_API_KEY: undefined,
    OPENAI_MOCK_MODE: undefined,
    AI_MAX_REQUEST_COST_CENTS: undefined,
    AI_CONFIRMATION_THRESHOLD_CENTS: undefined
  };
  for (const [name, value] of Object.entries(changes)) {
    const prior = process.env[name];
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

function installLedger(
  t: TestContext,
  priorAttempt: "RESERVED" | "UNCERTAIN" | null = null,
  cachedOutput: Record<string, unknown> | null = null,
  failReconciliation = false
) {
  let reservation: Record<string, unknown> | null = null;
  const reservations: Array<Record<string, unknown>> = [];
  const reconciliations: Array<Record<string, unknown>> = [];
  const cacheWrites: Array<Record<string, unknown>> = [];

  const cacheQueries: Array<Record<string, unknown>> = [];
  stub(t, prisma.aIResponseCache, "findFirst", async (query: Record<string, unknown>) => {
    cacheQueries.push(query);
    return cachedOutput ? { output: cachedOutput } : null;
  });
  stub(t, prisma.aIBudgetReservation, "findMany", async () => []);
  stub(t, prisma.aIBudgetReservation, "findFirst", async () => priorAttempt
    ? { id: "prior-reservation", status: priorAttempt }
    : null);
  stub(t, prisma.aISettings, "upsert", async () => ({
    monthlyBudgetCents: 500,
    automationBudgetCents: 150,
    maxAnalysesPerSync: 5,
    modelOverride: null
  }));
  // Compatibility with the legacy generic path; guarded document generation
  // must stop consulting these aggregate-only helpers.
  stub(t, prisma.aIUsageEvent, "aggregate", async () => ({ _sum: { estimatedCostMicros: 0 } }));
  stub(t, prisma.aIUsageEvent, "count", async () => 0);
  stub(t, prisma.aIUsageEvent, "create", async () => ({}));

  const tx = {
    aIBudgetLedger: {
      upsert: async () => ({ id: "ledger-1" }),
      updateMany: async () => ({ count: 1 })
    },
    aIBudgetReservation: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        reservation = { id: "reservation-1", ledgerId: "ledger-1", status: "RESERVED", ...data };
        reservations.push(data);
        return reservation;
      },
      findUniqueOrThrow: async () => reservation,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        reconciliations.push(data);
        if (failReconciliation) throw new Error("synthetic reconciliation failure with private detail");
        reservation = { ...reservation, ...data };
        return reservation;
      }
    },
    aIUsageEvent: { create: async () => ({}) },
    aIResponseCache: {
      upsert: async ({ create }: { create: Record<string, unknown> }) => {
        cacheWrites.push(create);
        return create;
      }
    },
    $executeRaw: async () => 1
  };
  stub(t, prisma, "$transaction", async (callback: (transaction: typeof tx) => unknown) => callback(tx));

  return { reservations, reconciliations, cacheWrites, cacheQueries };
}

const schema = z.object({ value: z.string() }).strict();
const providerWireSchema = z.object({ text: z.string(), factId: z.string() }).strict();
const responseJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: { value: { type: "string" } },
  required: ["value"]
};

function geminiResponse(
  value: unknown,
  usage = { inputTokens: 100, outputTokens: 20, thinkingTokens: 0 }
) {
  return new Response(JSON.stringify({
    candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(value) }] } }],
    usageMetadata: {
      promptTokenCount: usage.inputTokens,
      cachedContentTokenCount: 0,
      candidatesTokenCount: usage.outputTokens,
      thoughtsTokenCount: usage.thinkingTokens,
      totalTokenCount: usage.inputTokens + usage.outputTokens + usage.thinkingTokens
    }
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function installGemini(t: TestContext, handler: typeof fetch) {
  stub(t, globalThis, "fetch", handler);
}

function documentRequest(options: {
  confirmed?: boolean;
  payload?: unknown;
  feature?: "RESUME_TAILOR" | "COVER_LETTER";
  promptVersion?: string;
  providerBoundary?: boolean;
  validate?: (value: { value: string }) => { value: string };
  withoutSchema?: boolean;
} = {}) {
  const feature = options.feature ?? "RESUME_TAILOR";
  return generateJson({
    promptName: feature === "RESUME_TAILOR" ? "resumeTailorPrompt" : "coverLetterPrompt",
    systemPrompt: "Return only source-supported content.",
    payload: options.payload ?? { resume: { rawText: "Synthetic TypeScript evidence." } },
    schema: options.withoutSchema ? undefined : schema,
    providerSchema: options.providerBoundary ? providerWireSchema : undefined,
    decodeProvider: options.providerBoundary
      ? (value) => {
          const wire = providerWireSchema.parse(value);
          return { value: `${wire.text}:${wire.factId}` };
        }
      : undefined,
    validate: options.validate,
    responseJsonSchema,
    context: {
      userId: "synthetic-user",
      feature,
      promptVersion: options.promptVersion ?? APPLICATION_DOCUMENT_PROMPT_VERSION,
      highCostConfirmed: options.confirmed,
      dataSharingConfirmed: options.confirmed
    }
  });
}

test("document generation requires both data and exact-cost confirmation before reservation or dispatch", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  let geminiCalls = 0;
  installGemini(t, async () => { geminiCalls += 1; throw new Error("must not call"); });

  await assert.rejects(documentRequest(), (error: unknown) =>
    error instanceof PublicApiError && error.status === 428 &&
    error.details?.code === "AI_COST_CONFIRMATION_REQUIRED" &&
    error.details.maximumCostMicros === 72_000 &&
    error.details.dataType === "application_packet" &&
    error.details.provider === "gemini" &&
    error.details.model === "gemini-3.8-flash" &&
    error.details.promptVersion === APPLICATION_DOCUMENT_PROMPT_VERSION
  );
  assert.equal(geminiCalls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("document generation requires the approved Gemini runtime and does not fall back", async (t) => {
  paidEnvironment(t);
  delete process.env.AI_ENABLED;
  const ledger = installLedger(t);
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  await assert.rejects(documentRequest({ confirmed: true }), /unavailable in local mode/iu);

  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("a retired global provider selection fails closed instead of reaching any provider", async (t) => {
  paidEnvironment(t);
  process.env.AI_PROVIDER = "openai";
  process.env.OPENAI_API_KEY = "unused-synthetic-openai-key";
  const ledger = installLedger(t);
  let calls = 0;
  installGemini(t, async () => {
    calls += 1;
    return geminiResponse({ value: "supported" });
  });

  await assert.rejects(documentRequest({ confirmed: true }), /unavailable in local mode/iu);

  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("an OpenAI key cannot replace a missing Gemini credential", async (t) => {
  paidEnvironment(t);
  process.env.OPENAI_API_KEY = "unused-synthetic-openai-key";
  delete process.env.GEMINI_API_KEY;
  const ledger = installLedger(t);
  let geminiCalls = 0;
  installGemini(t, async () => { geminiCalls += 1; throw new Error("must not call"); });

  await assert.rejects(documentRequest({ confirmed: true }), /unavailable in local mode/iu);

  assert.equal(geminiCalls, 0);
  assert.equal(ledger.reservations.length, 0);
});

// Since 2026-11-16 the cache holds the provider's draft from before the checks, so a cached request
// re-runs today's checks and repairs on it. Before, it held the finished output, so a later fix to
// the checks never reached a cached request.
const cachedDraft = (draft: unknown) => ({ format: "provider-draft-1", draft });

test("confirmed resume tailoring reserves its exact cap, sends one capped request, and caches only output that passed its checks", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
  installGemini(t, async (input, init) => {
    requests.push({
      url: String(input),
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>
    });
    return geminiResponse({ value: "supported" });
  });

  const result = await documentRequest({ confirmed: true });

  assert.equal(result.data.value, "supported");
  assert.equal(requests.length, 1);
  assert.match(requests[0].url, /\/models\/gemini-3\.8-flash:generateContent$/u);
  assert.equal(requests[0].headers.get("x-goog-api-key"), "synthetic-never-log");
  assert.equal(requests[0].headers.has("authorization"), false);
  const generation = requests[0].body.generationConfig as Record<string, unknown>;
  assert.equal(generation.maxOutputTokens, 12_000);
  assert.deepEqual(generation.thinkingConfig, { thinkingLevel: "LOW" });
  assert.equal(generation.responseMimeType, "application/json");
  assert.deepEqual(generation.responseJsonSchema, responseJsonSchema);
  assert.equal(ledger.reservations[0].maximumCostMicros, 72_000);
  assert.equal(ledger.reservations[0].promptVersion, APPLICATION_DOCUMENT_PROMPT_VERSION);
  assert.equal(ledger.reconciliations[0].status, "SUCCEEDED");
  assert.equal(ledger.cacheWrites.length, 1);
  assert.deepEqual(ledger.cacheWrites[0].output, cachedDraft({ value: "supported" }));
});

test("confirmed cover-letter generation uses its smaller output cap and exact reservation", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  const requests: Array<Record<string, unknown>> = [];
  installGemini(t, async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return geminiResponse({ value: "supported" });
  });

  const result = await documentRequest({ confirmed: true, feature: "COVER_LETTER" });

  assert.equal(result.data.value, "supported");
  assert.equal(requests.length, 1);
  assert.equal((requests[0].generationConfig as Record<string, unknown>).maxOutputTokens, 6_000);
  assert.equal(ledger.reservations[0].maximumCostMicros, 49_500);
});

test("cache lookups are isolated by prompt version and validated without dispatch or reservation", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, cachedDraft({ value: "cached-supported" }));
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  const result = await documentRequest({ promptVersion: "5" });

  assert.equal(result.data.value, "cached-supported");
  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
  assert.equal(ledger.cacheQueries.length, 1);
  const where = ledger.cacheQueries[0].where as Record<string, unknown>;
  assert.equal(where.userId, "synthetic-user");
  assert.equal(where.provider, "gemini");
  assert.equal(where.model, "gemini-3.8-flash");
  assert.equal(where.promptName, "resumeTailorPrompt");
  assert.equal(where.promptVersion, "5");
  assert.equal(where.requestHash, result.meta.requestHash);
  assert.ok(Array.isArray(where.OR));
});

test("provider-wire decoding caches the assembled draft while cache reads validate the assembled shape", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  installGemini(t, async () => geminiResponse({ text: "supported", factId: "fact:0001" }));

  const result = await documentRequest({ confirmed: true, providerBoundary: true });

  assert.equal(result.data.value, "supported:fact:0001");
  assert.deepEqual(ledger.cacheWrites[0].output, cachedDraft({ value: "supported:fact:0001" }));
});

test("a cached assembled draft bypasses the incompatible provider-wire schema and decoder", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, cachedDraft({ value: "cached-assembled" }));
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  const result = await documentRequest({ providerBoundary: true });

  assert.equal(result.data.value, "cached-assembled");
  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("a result is cached as the provider's draft, before the checks that finish it", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  installGemini(t, async () => geminiResponse({ value: "draft" }));

  const result = await documentRequest({ confirmed: true, validate: ({ value }) => ({ value: `${value}+finished` }) });

  assert.equal(result.data.value, "draft+finished");
  assert.equal(ledger.cacheWrites.length, 1);
  assert.deepEqual(ledger.cacheWrites[0].output, cachedDraft({ value: "draft" }));
});

test("checks that edit their input in place do not change the cached draft", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  installGemini(t, async () => geminiResponse({ value: "draft" }));

  // Without a schema the checks receive the draft itself rather than a parsed copy.
  const result = await documentRequest({
    confirmed: true,
    withoutSchema: true,
    validate: (value) => {
      value.value = `${value.value}+finished`;
      return value;
    }
  });

  assert.equal(result.data.value, "draft+finished");
  assert.deepEqual(ledger.cacheWrites[0].output, cachedDraft({ value: "draft" }));
});

test("a cached draft re-runs today's checks, without dispatch or reservation", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, cachedDraft({ value: "draft" }));
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  const result = await documentRequest({ validate: ({ value }) => ({ value: `${value}+finished today` }) });

  assert.equal(result.data.value, "draft+finished today");
  assert.equal(result.meta.estimatedCostMicros, 0);
  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("a finished result cached before drafts were cached is not reused", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, { value: "finished-before" });
  let calls = 0;
  installGemini(t, async () => { calls += 1; return geminiResponse({ value: "fresh" }); });

  await assert.rejects(documentRequest(), (error: unknown) =>
    error instanceof PublicApiError && error.status === 428 && error.details?.code === "AI_COST_CONFIRMATION_REQUIRED");
  assert.equal(calls, 0);

  const result = await documentRequest({ confirmed: true });

  assert.equal(result.data.value, "fresh");
  assert.equal(calls, 1);
  assert.deepEqual(ledger.cacheWrites.at(-1)?.output, cachedDraft({ value: "fresh" }));
});

test("a cached draft that today's checks refuse is not reused", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, cachedDraft({ value: "stale" }));
  let calls = 0;
  installGemini(t, async () => { calls += 1; return geminiResponse({ value: "fresh" }); });
  const validate = ({ value }: { value: string }) => {
    if (value === "stale") throw new PublicApiError("Synthetic refusal.", 422, { code: "SYNTHETIC_REFUSAL" });
    return { value };
  };

  await assert.rejects(documentRequest({ validate }), (error: unknown) =>
    error instanceof PublicApiError && error.status === 428);
  assert.equal(calls, 0);

  const result = await documentRequest({ confirmed: true, validate });

  assert.equal(result.data.value, "fresh");
  assert.equal(calls, 1);
  assert.deepEqual(ledger.cacheWrites.at(-1)?.output, cachedDraft({ value: "fresh" }));
});

test("an error other than a refusal while re-checking a cached draft still surfaces, without dispatch", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, cachedDraft({ value: "draft" }));
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });
  const validate = () => {
    throw new PublicApiError("Synthetic outage.", 503, { code: "SYNTHETIC_OUTAGE" });
  };

  await assert.rejects(documentRequest({ confirmed: true, validate }), (error: unknown) =>
    error instanceof PublicApiError && error.status === 503);
  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("current document requests query only the current cache identity, not legacy versions", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, cachedDraft({ value: "cached-current" }));
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  const result = await documentRequest();

  assert.equal(result.data.value, "cached-current");
  assert.equal(calls, 0);
  assert.equal(ledger.cacheQueries.length, 1);
  const where = ledger.cacheQueries[0].where as Record<string, unknown>;
  assert.equal(where.promptVersion, APPLICATION_DOCUMENT_PROMPT_VERSION);
  assert.notEqual(where.promptVersion, "7");
  assert.notEqual(where.promptVersion, "10");
});

test("oversize document input fails before cache, reservation, or provider dispatch", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  await assert.rejects(
    documentRequest({
      confirmed: true,
      payload: { resume: { rawText: "x".repeat(170_000) } }
    }),
    /Resume text exceeds the 30,000-token AI input limit/
  );
  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});

test("token-dense Gemini input fails the input bound before reservation or dispatch", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  let calls = 0;
  const counted: string[] = [];
  installGemini(t, async (input) => {
    // Over the byte bound, only the free countTokens method may be asked; here it
    // reports a count over the limit, so nothing is generated or reserved.
    if (String(input).endsWith(":countTokens")) {
      counted.push(String(input));
      return new Response(JSON.stringify({ totalTokens: 60_000 }), { status: 200 });
    }
    calls += 1;
    throw new Error("must not call");
  });

  await assert.rejects(
    documentRequest({
      confirmed: true,
      payload: { resume: { rawText: "x".repeat(60_000) } }
    }),
    (error: unknown) => error instanceof PublicApiError &&
      error.status === 413 && error.details?.code === "AI_INPUT_TOO_LARGE"
  );
  assert.equal(calls, 0);
  assert.equal(counted.length, 1);
  assert.equal(ledger.reservations.length, 0);
});

test("an uncertain document-provider outcome consumes the reservation once and never retries", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  let calls = 0;
  installGemini(t, async () => {
    calls += 1;
    throw new Error("synthetic disconnect with private detail");
  });

  await assert.rejects(
    documentRequest({ confirmed: true }),
    (error: unknown) => error instanceof PublicApiError &&
      error.details?.code === "APPLICATION_DOCUMENT_PROVIDER_UNCERTAIN" &&
      error.details.retryable === false &&
      !error.message.includes("private detail")
  );
  assert.equal(calls, 1);
  assert.equal(ledger.reconciliations[0].status, "UNCERTAIN");
  assert.equal(ledger.reconciliations[0].actualCostMicros, 72_000);
  assert.equal(ledger.cacheWrites.length, 0);
});

test("a Gemini HTTP rejection is definite, unbilled, and never retried", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t);
  let calls = 0;
  installGemini(t, async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" } }), {
      status: 429,
      headers: { "content-type": "application/json" }
    });
  });

  await assert.rejects(
    documentRequest({ confirmed: true }),
    (error: unknown) => error instanceof PublicApiError &&
      error.details?.code === "APPLICATION_DOCUMENT_PROVIDER_REJECTED" &&
      error.details?.billingStatus === "not_charged" &&
      error.details?.retryable === true
  );
  assert.equal(calls, 1);
  assert.equal(ledger.reconciliations[0].status, "FAILED");
  assert.equal(ledger.reconciliations[0].actualCostMicros, 0);
});

test("billing reconciliation failure is visible, non-retryable, and never swallowed", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, null, null, true);
  let calls = 0;
  installGemini(t, async () => {
    calls += 1;
    return geminiResponse({ value: "supported" });
  });

  await assert.rejects(
    documentRequest({ confirmed: true }),
    (error: unknown) => error instanceof PublicApiError &&
      error.status === 503 &&
      error.details?.code === "APPLICATION_DOCUMENT_RECONCILIATION_UNCERTAIN" &&
      error.details?.billingStatus === "uncertain" &&
      error.details?.retryable === false &&
      !error.message.includes("private detail")
  );
  assert.equal(calls, 1);
  assert.equal(ledger.reservations.length, 1);
  assert.equal(ledger.cacheWrites.length, 0);
  assert.equal(ledger.reconciliations.length, 2);
});

test("a prior uncertain identical document request blocks redispatch", async (t) => {
  paidEnvironment(t);
  const ledger = installLedger(t, "UNCERTAIN");
  let calls = 0;
  installGemini(t, async () => { calls += 1; throw new Error("must not call"); });

  await assert.rejects(
    documentRequest({ confirmed: true }),
    (error: unknown) => error instanceof PublicApiError &&
      error.status === 409 && error.details?.code === "APPLICATION_DOCUMENT_PRIOR_OUTCOME_UNCERTAIN"
  );
  assert.equal(calls, 0);
  assert.equal(ledger.reservations.length, 0);
});
