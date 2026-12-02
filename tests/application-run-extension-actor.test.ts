import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import { PublicApiError } from "@/lib/api-errors";
import { createApplicationRunActorResolver } from "@/lib/application-runs/http/run-actor";
import { createCompleteApplicationRunByUserRouteHandlers } from "@/lib/application-runs/http/complete-by-user";
import { createApplicationRunAnswerPacketRouteHandlers } from "@/lib/application-runs/http/answer-packet";
import { createApplicationRunFillAttemptRouteHandlers } from "@/lib/application-runs/http/fill-attempt";
import { createPublishApplicationRunFormInspectionRouteHandlers } from "@/lib/application-runs/http/form-inspection";
import { createApplicationRunRouteHandlers } from "@/lib/application-runs/http/get-run";
import { createReviewApplicationRunAnswerRouteHandlers } from "@/lib/application-runs/http/answer-review";
import { UnauthorizedError } from "@/lib/user-context";

const RUN_OF_B = "clz8w7m9a0002qwer1234tyui";
const ANSWER_ID = "clz8w7m9a0003qwer1234tyui";
const TOKEN_A = "jmc_token-for-user-a";
const TOKEN_B = "jmc_token-for-user-b";

function resolver(calls: { session: number; token: number }) {
  return createApplicationRunActorResolver({
    async requireUserId() {
      calls.session += 1;
      return "cookie-user";
    },
    async resolveExtensionToken(request) {
      calls.token += 1;
      const header = request.headers.get("authorization");
      if (header === `Bearer ${TOKEN_A}`) return { id: "token-a", userId: "user-a" };
      if (header === `Bearer ${TOKEN_B}`) return { id: "token-b", userId: "user-b" };
      throw new PublicApiError("This browser capture token is invalid, expired, or missing permission.", 401);
    }
  });
}

test("a bearer token with APPLICATION_RUN_FILL resolves to its own user and kind EXTENSION", async () => {
  const calls = { session: 0, token: 0 };
  const actor = await resolver(calls)(new Request("http://localhost/x", { headers: { authorization: `Bearer ${TOKEN_A}` } }));
  assert.deepEqual(actor, { userId: "user-a", kind: "EXTENSION", tokenId: "token-a" });
  assert.equal(calls.session, 0);
});

test("without an Authorization header the session cookie decides", async () => {
  const calls = { session: 0, token: 0 };
  const actor = await resolver(calls)(new Request("http://localhost/x"));
  assert.deepEqual(actor, { userId: "cookie-user", kind: "SESSION", tokenId: null });
  assert.equal(calls.token, 0);
});

test("a bad or under-scoped bearer token is refused and never falls back to the cookie", async () => {
  for (const header of ["Bearer jmc_unknown", "Basic abc", "Bearer "]) {
    const calls = { session: 0, token: 0 };
    await assert.rejects(
      resolver(calls)(new Request("http://localhost/x", { headers: { authorization: header } })),
      { status: 401 }
    );
    assert.equal(calls.session, 0, header);
  }
});

// The services below model the real ones' owner scoping: they look a run up by
// { id: runId, userId } and say RUN_NOT_FOUND otherwise. The point here is that the
// token alone decides userId, so a caller can never choose another user.
function ownerScoped<T>(seen: string[], result: T) {
  return async (input: { userId: string; runId: string } | string, maybeRunId?: string) => {
    const userId = typeof input === "string" ? input : input.userId;
    const runId = typeof input === "string" ? maybeRunId : input.runId;
    seen.push(userId);
    if (runId !== RUN_OF_B || userId !== "user-b") {
      throw new PublicApiError("This application run was not found.", 404, { code: "RUN_NOT_FOUND" });
    }
    return result;
  };
}

function bearer(token: string, path: string, method: string, body?: unknown) {
  return new NextRequest(`http://localhost/api/application-runs/${RUN_OF_B}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

const tokenUserId = async (request: Request) => (await resolver({ session: 0, token: 0 })(request)).userId;
const tokenActor = async (request: Request) => resolver({ session: 0, token: 0 })(request);

const context = { params: Promise.resolve({ id: RUN_OF_B }) };
const noRateLimit = async () => {};

type RouteCase = {
  name: string;
  call(token: string, seen: string[]): Promise<Response>;
  okStatus: number;
};

const routeCases: RouteCase[] = [
  {
    name: "GET run",
    okStatus: 200,
    call: (token, seen) => createApplicationRunRouteHandlers({
      requireUserId: tokenUserId,
      checkRateLimit: noRateLimit,
      getApplicationRun: ownerScoped(seen, { id: RUN_OF_B }) as never
    }).GET(bearer(token, "", "GET"), context)
  },
  {
    name: "POST form-inspection",
    okStatus: 201,
    call: (token, seen) => createPublishApplicationRunFormInspectionRouteHandlers({
      requireUserId: tokenUserId,
      checkRateLimit: noRateLimit,
      publishFormInspectionAndAnswerPacket: (async (input: { userId: string; runId: string }) => {
        await ownerScoped(seen, null)(input);
        throw new Error("unreachable in this test");
      }) as never
    }).POST(bearer(token, "/form-inspection", "POST", {
      expectedStateVersion: 1,
      expectedFormInspectionVersion: 0,
      expectedAnswerPacketVersion: 0,
      observedUrl: "https://jobs.ashbyhq.com/acme/1/application",
      inspectionReport: { schemaVersion: 1, forms: [] }
    }), context)
  },
  {
    name: "GET answer-packet",
    okStatus: 200,
    call: (token, seen) => createApplicationRunAnswerPacketRouteHandlers({
      requireUserId: tokenUserId,
      checkRateLimit: noRateLimit,
      getCurrentAnswerPacket: ownerScoped(seen, { runId: RUN_OF_B, current: null }) as never
    }).GET(bearer(token, "/answer-packet", "GET"), context)
  },
  {
    name: "POST fill-attempt",
    okStatus: 201,
    call: (token, seen) => createApplicationRunFillAttemptRouteHandlers({
      requireActor: tokenActor,
      checkRateLimit: noRateLimit,
      acquireFillAttempt: ownerScoped(seen, { attemptId: "x" }) as never,
      getFillAttemptStatus: ownerScoped(seen, {}) as never,
      finalizeFillAttempt: ownerScoped(seen, {}) as never,
      recoverExpiredFillAttempt: ownerScoped(seen, {}) as never
    }).POST(bearer(token, "/fill-attempt", "POST", { expectedStateVersion: 3 }), context)
  },
  {
    name: "POST complete-by-user",
    okStatus: 200,
    call: (token, seen) => createCompleteApplicationRunByUserRouteHandlers({
      requireUserId: tokenUserId,
      checkRateLimit: noRateLimit,
      completeApplicationRunByUser: ownerScoped(seen, {
        id: RUN_OF_B,
        state: "COMPLETED_BY_USER",
        stateVersion: 9,
        completedAt: new Date("2026-12-01T00:00:00.000Z")
      }) as never
    }).POST(bearer(token, "/complete-by-user", "POST", {
      attestation: "USER_PERSONALLY_SUBMITTED_ON_EMPLOYER_SITE"
    }), context)
  }
];

for (const routeCase of routeCases) {
  test(`${routeCase.name}: user A's token cannot reach user B's run`, async () => {
    const seen: string[] = [];
    const response = await routeCase.call(TOKEN_A, seen);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.ok(seen.length > 0, "the owner-scoped service decided");
    assert.deepEqual(seen, seen.map(() => "user-a"), JSON.stringify(seen));
  });

  test(`${routeCase.name}: a refused token never reaches the service`, async () => {
    const seen: string[] = [];
    const response = await routeCase.call("jmc_unknown", seen);
    assert.equal(response.status, 401);
    assert.deepEqual(seen, []);
  });
}

test("the owner's own token reaches the owner's run", async () => {
  for (const routeCase of routeCases.filter((candidate) => candidate.name !== "POST form-inspection")) {
    const seen: string[] = [];
    const response = await routeCase.call(TOKEN_B, seen);
    assert.equal(response.status, routeCase.okStatus, routeCase.name);
    assert.ok(seen.every((userId) => userId === "user-b"));
  }
});

test("a session-only caller is unchanged: no cookie is still 401", async () => {
  const handlers = createApplicationRunRouteHandlers({
    requireUserId: async (request: Request) => (await createApplicationRunActorResolver({
      async requireUserId() {
        throw new UnauthorizedError();
      },
      async resolveExtensionToken() {
        throw new Error("not reached");
      }
    })(request)).userId,
    checkRateLimit: noRateLimit,
    getApplicationRun: (async () => ({})) as never
  });
  const response = await handlers.GET(new Request(`http://localhost/api/application-runs/${RUN_OF_B}`), context);
  assert.equal(response.status, 401);
});

test("QA-5: the extension's token reaches Fill as an EXTENSION run, and the session cookie as SESSION", async () => {
  const kinds: unknown[] = [];
  const handlers = createApplicationRunFillAttemptRouteHandlers({
    requireActor: tokenActor,
    checkRateLimit: noRateLimit,
    acquireFillAttempt: (async (input: { actorKind: unknown }) => {
      kinds.push(input.actorKind);
      return { attemptId: "x" };
    }) as never,
    getFillAttemptStatus: (async () => ({})) as never,
    finalizeFillAttempt: (async () => ({})) as never,
    recoverExpiredFillAttempt: (async () => ({})) as never
  });
  const viaToken = await handlers.POST(bearer(TOKEN_B, "/fill-attempt", "POST", { expectedStateVersion: 3 }), context);
  assert.equal(viaToken.status, 201);
  const viaCookie = await handlers.POST(new NextRequest(`http://localhost/api/application-runs/${RUN_OF_B}/fill-attempt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ expectedStateVersion: 3 })
  }), context);
  assert.equal(viaCookie.status, 201);
  assert.deepEqual(kinds, ["EXTENSION", "SESSION"]);
});

test("QA-5: approving an answer is the signed-in session's alone; the extension's token reaches no review", async () => {
  const authArgs: number[] = [];
  const seen: string[] = [];
  const handlers = createReviewApplicationRunAnswerRouteHandlers({
    requireUserId: (async (...args: unknown[]) => {
      authArgs.push(args.length);
      throw new UnauthorizedError();
    }) as never,
    checkRateLimit: noRateLimit,
    reviewApplicationRunAnswer: ownerScoped(seen, { id: ANSWER_ID }) as never
  });
  const response = await handlers.POST(
    bearer(TOKEN_B, `/answers/${ANSWER_ID}/review`, "POST", { status: "APPROVED", answerPacketVersion: 1 }),
    { params: Promise.resolve({ id: RUN_OF_B, answerId: ANSWER_ID }) }
  );
  assert.equal(response.status, 401);
  assert.deepEqual(authArgs, [0], "the session check never sees the request, so never its bearer token");
  assert.deepEqual(seen, []);
});
