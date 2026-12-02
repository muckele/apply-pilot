import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import * as routeModule from "@/app/api/application-runs/[id]/fill-attempt/route";
import { createApplicationRunFillAttemptRouteHandlers } from "@/lib/application-runs/http/fill-attempt";
import { PublicApiError } from "@/lib/api-errors";
import { createApplicationRunFillAttemptService } from "@/lib/application-runs/fill-attempt";
import { UnauthorizedError } from "@/lib/user-context";

const USER_ID = "user-1";
const RUN_ID = "clz8w7m9a0002qwer1234tyui";
const FILL_ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";
const STEP_KEY = `fill:${FILL_ATTEMPT_ID}:${"a".repeat(64)}`;

function request(method: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/application-runs/${RUN_ID}/fill-attempt`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  });
}

function context(id = RUN_ID) {
  return { params: Promise.resolve({ id }) };
}

const SESSION_ACTOR = Object.freeze({ userId: USER_ID, kind: "SESSION" as const, tokenId: null });
const EXTENSION_ACTOR = Object.freeze({ userId: USER_ID, kind: "EXTENSION" as const, tokenId: "token-1" });

function dependencies(overrides: Record<string, unknown> = {}) {
  return {
    requireActor: async () => SESSION_ACTOR,
    checkRateLimit: async () => undefined,
    acquireFillAttempt: async () => ({ operation: "acquire" }) as never,
    getFillAttemptStatus: async () => ({ operation: "status" }) as never,
    finalizeFillAttempt: async () => ({ operation: "finalize" }) as never,
    recoverExpiredFillAttempt: async () => ({ operation: "recover" }) as never,
    ...overrides
  };
}

test("fill-attempt route exposes only POST, GET, and PATCH", () => {
  assert.equal(typeof routeModule.POST, "function");
  assert.equal(typeof routeModule.GET, "function");
  assert.equal(typeof routeModule.PATCH, "function");
  assert.equal("PUT" in routeModule, false);
  assert.equal("DELETE" in routeModule, false);
});

test("POST authenticates, validates, rate limits, and delegates exact acquisition authority", async () => {
  const calls: unknown[] = [];
  const expected = { attemptId: FILL_ATTEMPT_ID, runStateVersion: 8 };
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    requireActor: async () => { calls.push("auth"); return SESSION_ACTOR; },
    checkRateLimit: async (key: string, limit: number, windowMs: number) => {
      calls.push(["rate", key, limit, windowMs]);
    },
    acquireFillAttempt: async (input: unknown) => {
      calls.push(["acquire", input]);
      return expected as never;
    }
  }));

  const response = await handlers.POST(request("POST", { expectedStateVersion: 7 }), context());

  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), expected);
  assert.deepEqual(calls, [
    "auth",
    ["rate", `application-runs:fill-attempt:acquire:${USER_ID}`, 10, 60_000],
    ["acquire", { userId: USER_ID, runId: RUN_ID, expectedStateVersion: 7, actorKind: "SESSION" }]
  ]);
});

test("POST passes the caller's own kind: only the extension's token makes a Fill an extension Fill (QA-5)", async () => {
  const seen: unknown[] = [];
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    requireActor: async () => EXTENSION_ACTOR,
    acquireFillAttempt: async (input: unknown) => {
      seen.push(input);
      return { attemptId: FILL_ATTEMPT_ID } as never;
    }
  }));
  const response = await handlers.POST(request("POST", { expectedStateVersion: 7 }), context());
  assert.equal(response.status, 201);
  assert.deepEqual(seen, [{ userId: USER_ID, runId: RUN_ID, expectedStateVersion: 7, actorKind: "EXTENSION" }]);

  // A signed-in page cannot claim to be the extension through the body.
  const reached: unknown[] = [];
  const session = createApplicationRunFillAttemptRouteHandlers(dependencies({
    acquireFillAttempt: async (input: unknown) => {
      reached.push(input);
      return { attemptId: FILL_ATTEMPT_ID } as never;
    }
  }));
  for (const body of [
    { expectedStateVersion: 7, actorKind: "EXTENSION" },
    { expectedStateVersion: 7, kind: "EXTENSION" }
  ]) {
    const refused = await session.POST(request("POST", body), context());
    assert.equal(refused.status, 422, JSON.stringify(body));
  }
  assert.deepEqual(reached, []);
});

test("POST passes a client's attachDocuments flag through, and only the literal true", async () => {
  const calls: unknown[] = [];
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    acquireFillAttempt: async (input: unknown) => { calls.push(input); return {} as never; }
  }));
  const accepted = await handlers.POST(request("POST", { expectedStateVersion: 7, attachDocuments: true }), context());
  assert.equal(accepted.status, 201);
  assert.deepEqual(calls, [{ userId: USER_ID, runId: RUN_ID, expectedStateVersion: 7, actorKind: "SESSION", attachDocuments: true }]);
  for (const attachDocuments of [false, "true", 1]) {
    const refused = await handlers.POST(request("POST", { expectedStateVersion: 7, attachDocuments }), context());
    assert.equal(refused.status, 422, String(attachDocuments));
  }
  assert.equal(calls.length, 1);
});

test("GET validates and delegates an owner-only read with a per-field-safe rate limit", async () => {
  const calls: unknown[] = [];
  const expected = { state: "FILLING", fieldOperationAllowed: true };
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    requireActor: async () => { calls.push("auth"); return EXTENSION_ACTOR; },
    checkRateLimit: async (key: string, limit: number, windowMs: number) => {
      calls.push(["rate", key, limit, windowMs]);
    },
    getFillAttemptStatus: async (input: unknown) => {
      calls.push(["status", input]);
      return expected as never;
    }
  }));

  const response = await handlers.GET(request("GET"), context());

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), expected);
  assert.deepEqual(calls, [
    "auth",
    ["rate", `application-runs:fill-attempt:status:${USER_ID}`, 300, 60_000],
    ["status", { userId: USER_ID, runId: RUN_ID }]
  ]);
});

test("PATCH explicitly dispatches exact FINALIZE and RECOVER_EXPIRED inputs", async () => {
  const calls: unknown[] = [];
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    checkRateLimit: async (key: string, limit: number, windowMs: number) => {
      calls.push(["rate", key, limit, windowMs]);
    },
    finalizeFillAttempt: async (input: unknown) => {
      calls.push(["finalize", input]);
      return { operation: "finalize" } as never;
    },
    recoverExpiredFillAttempt: async (input: unknown) => {
      calls.push(["recover", input]);
      return { operation: "recover" } as never;
    }
  }));
  const finalization = {
    action: "FINALIZE",
    fillAttemptId: FILL_ATTEMPT_ID,
    expectedStateVersion: 8,
    outcome: "COMPLETED",
    errorCode: null,
    steps: [{ stepKey: STEP_KEY, result: "FILLED", errorCode: null }]
  };

  const finalized = await handlers.PATCH(request("PATCH", finalization), context());
  assert.equal(finalized.status, 200);
  assert.equal(finalized.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await finalized.json(), { operation: "finalize" });
  const finalizeCall = calls.at(-1);
  assert.ok(Array.isArray(finalizeCall));
  assert.equal(finalizeCall[0], "finalize");
  assert.deepEqual(finalizeCall[1], {
    userId: USER_ID,
    runId: RUN_ID,
    fillAttemptId: FILL_ATTEMPT_ID,
    expectedStateVersion: 8,
    outcome: "COMPLETED",
    errorCode: null,
    steps: [{ stepKey: STEP_KEY, result: "FILLED", errorCode: null }]
  });
  assert.equal("action" in (finalizeCall[1] as object), false);

  const recovered = await handlers.PATCH(request("PATCH", {
    action: "RECOVER_EXPIRED",
    fillAttemptId: FILL_ATTEMPT_ID,
    expectedStateVersion: 8
  }), context());
  assert.equal(recovered.status, 200);
  assert.equal(recovered.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await recovered.json(), { operation: "recover" });
  assert.deepEqual(calls.at(-1), ["recover", {
    userId: USER_ID,
    runId: RUN_ID,
    fillAttemptId: FILL_ATTEMPT_ID,
    expectedStateVersion: 8
  }]);
  assert.equal(calls.filter((call) => Array.isArray(call) && call[0] === "finalize").length, 1);
  assert.equal(calls.filter((call) => Array.isArray(call) && call[0] === "recover").length, 1);
  assert.deepEqual(calls.filter((call) => Array.isArray(call) && call[0] === "rate"), [
    ["rate", `application-runs:fill-attempt:mutate:${USER_ID}`, 30, 60_000],
    ["rate", `application-runs:fill-attempt:mutate:${USER_ID}`, 30, 60_000]
  ]);
});

test("PATCH FINALIZE omits its routing discriminator before the real strict Fill-service boundary", async () => {
  let transactionCalls = 0;
  const realFinalizeService = createApplicationRunFillAttemptService({
    prismaClient: {
      $transaction: async () => {
        transactionCalls += 1;
        throw new PublicApiError("The application run changed before Fill acquisition completed.", 409, {
          code: "FILL_STALE"
        });
      }
    } as never
  });
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    finalizeFillAttempt: realFinalizeService.finalizeFillAttempt
  }));

  const response = await handlers.PATCH(request("PATCH", {
    action: "FINALIZE",
    fillAttemptId: FILL_ATTEMPT_ID,
    expectedStateVersion: 8,
    outcome: "COMPLETED",
    errorCode: null,
    steps: [{ stepKey: STEP_KEY, result: "FILLED", errorCode: null }]
  }), context());

  assert.equal(transactionCalls, 1);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "The application run changed before Fill acquisition completed.",
    code: "FILL_STALE"
  });
});

test("authentication, path, and strict Zod failures are no-store and never call Fill services", async () => {
  let serviceCalls = 0;
  let rateCalls = 0;
  const serviceFailure = async () => { serviceCalls += 1; throw new Error("unexpected service call"); };
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    checkRateLimit: async () => { rateCalls += 1; },
    acquireFillAttempt: serviceFailure,
    getFillAttemptStatus: serviceFailure,
    finalizeFillAttempt: serviceFailure,
    recoverExpiredFillAttempt: serviceFailure
  }));

  const invalidPath = await handlers.POST(request("POST", { expectedStateVersion: 7 }), context("not-a-cuid"));
  assert.equal(invalidPath.status, 422);
  assert.equal(invalidPath.headers.get("Cache-Control"), "no-store");
  assert.equal(rateCalls, 0);
  const invalidGetPath = await handlers.GET(request("GET"), context("not-a-cuid"));
  assert.equal(invalidGetPath.status, 422);
  assert.equal(invalidGetPath.headers.get("Cache-Control"), "no-store");
  assert.equal(rateCalls, 0);

  for (const body of [
    {},
    { expectedStateVersion: "7" },
    { expectedStateVersion: 7, userId: "attacker" }
  ]) {
    const response = await handlers.POST(request("POST", body), context());
    assert.equal(response.status, 422);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }

  for (const body of [
    { action: "COMPLETE", fillAttemptId: FILL_ATTEMPT_ID, expectedStateVersion: 8 },
    { action: "RECOVER_EXPIRED", fillAttemptId: FILL_ATTEMPT_ID, expectedStateVersion: 8, steps: [] },
    { action: "RECOVER_EXPIRED", fillAttemptId: "not-a-uuid", expectedStateVersion: 8 },
    {
      action: "FINALIZE",
      fillAttemptId: FILL_ATTEMPT_ID,
      expectedStateVersion: 8,
      outcome: "COMPLETED",
      steps: [{ stepKey: STEP_KEY, result: "FILLED", errorCode: null }]
    },
    {
      action: "FINALIZE",
      fillAttemptId: FILL_ATTEMPT_ID,
      expectedStateVersion: 8,
      outcome: "STOPPED_EARLY",
      errorCode: "UNKNOWN",
      steps: [{ stepKey: STEP_KEY, result: "FAILED", errorCode: "FILL_INTERNAL" }]
    },
    {
      action: "FINALIZE",
      fillAttemptId: FILL_ATTEMPT_ID,
      expectedStateVersion: 8,
      outcome: "COMPLETED",
      errorCode: null,
      steps: [{ stepKey: STEP_KEY, result: "FILLED", errorCode: null, private: true }]
    },
    {
      action: "FINALIZE",
      fillAttemptId: FILL_ATTEMPT_ID,
      expectedStateVersion: 8,
      outcome: "COMPLETED",
      errorCode: null,
      steps: [{ stepKey: STEP_KEY, result: "UNKNOWN", errorCode: null }]
    }
  ]) {
    const response = await handlers.PATCH(request("PATCH", body), context());
    assert.equal(response.status, 422);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  assert.equal(serviceCalls, 0);

  const unauthorized = createApplicationRunFillAttemptRouteHandlers(dependencies({
    requireActor: async () => { throw new UnauthorizedError(); },
    checkRateLimit: async () => { throw new Error("unexpected rate call"); },
    acquireFillAttempt: serviceFailure
  }));
  const unauthorizedResponse = await unauthorized.POST(
    request("POST", { expectedStateVersion: 7, userId: "attacker" }),
    context()
  );
  assert.equal(unauthorizedResponse.status, 401);
  assert.equal(unauthorizedResponse.headers.get("Cache-Control"), "no-store");
  assert.equal(serviceCalls, 0);
});

test("non-Zod Fill service errors preserve their public status", async () => {
  const handlers = createApplicationRunFillAttemptRouteHandlers(dependencies({
    getFillAttemptStatus: async () => {
      throw new PublicApiError("The fill attempt was not found.", 404, { code: "RUN_NOT_FOUND" });
    }
  }));

  const response = await handlers.GET(request("GET"), context());
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    error: "The fill attempt was not found.",
    code: "RUN_NOT_FOUND"
  });
});
