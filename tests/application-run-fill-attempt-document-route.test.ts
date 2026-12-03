import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import * as routeModule from "@/app/api/application-runs/[id]/fill-attempt/documents/[fieldKey]/route";
import { PublicApiError } from "@/lib/api-errors";
import { createFillAttemptDocumentRouteHandlers } from "@/lib/application-runs/http/fill-attempt-document";
import { UnauthorizedError } from "@/lib/user-context";

const USER_ID = "user-1";
const RUN_ID = "clz8w7m9a0002qwer1234tyui";
const ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";
const FIELD_KEY = "a".repeat(64);

function request(query = `?attempt=${ATTEMPT_ID}`) {
  return new NextRequest(
    `http://localhost/api/application-runs/${RUN_ID}/fill-attempt/documents/${FIELD_KEY}${query}`,
    { method: "GET" }
  );
}

function context(id = RUN_ID, fieldKey = FIELD_KEY) {
  return { params: Promise.resolve({ id, fieldKey }) };
}

const ISSUED = { artifactType: "RESUME", fileName: "Ada-Example-Resume.docx", base64: "UEsDBA==" };

function dependencies(overrides: Record<string, unknown> = {}) {
  return {
    requireActor: async () => ({ userId: USER_ID, kind: "SESSION" as const, tokenId: null }),
    checkRateLimit: async () => undefined,
    issueFillAttemptDocument: async () => ISSUED as never,
    ...overrides
  };
}

test("the document route exposes GET only", () => {
  assert.equal(typeof routeModule.GET, "function");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal(method in routeModule, false);
});

test("GET authenticates, validates, rate limits and returns the issued document uncached", async () => {
  const calls: unknown[] = [];
  const issued = ISSUED;
  const handlers = createFillAttemptDocumentRouteHandlers(dependencies({
    requireActor: async () => { calls.push("auth"); return { userId: USER_ID, kind: "SESSION" as const, tokenId: null }; },
    checkRateLimit: async (key: string, limit: number, windowMs: number) => { calls.push(["rate", key, limit, windowMs]); },
    issueFillAttemptDocument: async (input: unknown) => { calls.push(["issue", input]); return issued as never; }
  }));
  const response = await handlers.GET(request(), context());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), issued);
  assert.deepEqual(calls, [
    "auth",
    ["rate", `application-runs:fill-attempt:document:${USER_ID}`, 20, 60_000],
    ["issue", { userId: USER_ID, runId: RUN_ID, fillAttemptId: ATTEMPT_ID, normalizedFieldKey: FIELD_KEY, actorKind: "SESSION", tokenId: null }]
  ]);
});

test("a malformed run, field key or attempt is refused before the service runs", async () => {
  for (const [query, ctx] of [
    ["", context()],
    ["?attempt=not-a-uuid", context()],
    [`?attempt=${ATTEMPT_ID}&extra=1`, context()],
    [`?attempt=${ATTEMPT_ID}`, context("bad id")],
    [`?attempt=${ATTEMPT_ID}`, context(RUN_ID, "A".repeat(64))],
    [`?attempt=${ATTEMPT_ID}`, context(RUN_ID, "a".repeat(63))]
  ] as const) {
    let issued = false;
    const handlers = createFillAttemptDocumentRouteHandlers(dependencies({
      issueFillAttemptDocument: async () => { issued = true; return {} as never; }
    }));
    const response = await handlers.GET(request(query), ctx);
    assert.equal(response.status, 422, query);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal(issued, false);
  }
});

test("service refusals and sign-in failures keep their closed codes and stay uncached", async () => {
  const refused = createFillAttemptDocumentRouteHandlers(dependencies({
    issueFillAttemptDocument: async () => {
      throw new PublicApiError("No approved document can be sent for this field.", 409, { code: "FILL_DOCUMENT_UNAVAILABLE" });
    }
  }));
  const response = await refused.GET(request(), context());
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal((await response.json()).code, "FILL_DOCUMENT_UNAVAILABLE");

  const unauthenticated = createFillAttemptDocumentRouteHandlers(dependencies({
    requireActor: async () => { throw new UnauthorizedError(); }
  }));
  const denied = await unauthenticated.GET(request(), context());
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get("Cache-Control"), "no-store");
});

test("the signed-in session (the companion) and the extension's own token both fetch documents (QA-2c part 2)", async () => {
  for (const actor of [
    { userId: USER_ID, kind: "SESSION" as const, tokenId: null },
    { userId: USER_ID, kind: "EXTENSION" as const, tokenId: "tok1" }
  ]) {
    const calls: unknown[] = [];
    const handlers = createFillAttemptDocumentRouteHandlers(dependencies({
      requireActor: async () => actor,
      issueFillAttemptDocument: async (input: unknown) => { calls.push(input); return ISSUED as never; }
    }));
    const response = await handlers.GET(request(), context());
    assert.equal(response.status, 200, actor.kind);
    assert.deepEqual(calls, [{
      userId: USER_ID,
      runId: RUN_ID,
      fillAttemptId: ATTEMPT_ID,
      normalizedFieldKey: FIELD_KEY,
      actorKind: actor.kind,
      tokenId: actor.tokenId
    }]);
  }
});

test("the route sends only a file name that passes the one strict pattern for its document", async () => {
  for (const issued of [
    { artifactType: "RESUME", fileName: "Resume.docx", base64: "UEsDBA==" },
    { artifactType: "COVER_LETTER", fileName: "Ada-Example-Cover-Letter.docx", base64: "UEsDBA==" }
  ]) {
    const handlers = createFillAttemptDocumentRouteHandlers(dependencies({ issueFillAttemptDocument: async () => issued as never }));
    const response = await handlers.GET(request(), context());
    assert.equal(response.status, 200, issued.fileName);
    assert.equal((await response.json()).fileName, issued.fileName);
  }
  for (const issued of [
    { artifactType: "RESUME", fileName: "../Ada-Resume.docx", base64: "UEsDBA==" },
    { artifactType: "RESUME", fileName: "Ada.Example-Resume.docx", base64: "UEsDBA==" },
    { artifactType: "RESUME", fileName: "Ada-Example-Cover-Letter.docx", base64: "UEsDBA==" },
    { artifactType: "RESUME", fileName: "apply-pilot-resume.docx", base64: "UEsDBA==" },
    { artifactType: "RESUME", base64: "UEsDBA==" },
    // A name is only ever checked against its own document type.
    { fileName: "Ada-Example-Resume.docx", base64: "UEsDBA==" },
    { artifactType: "PORTFOLIO", fileName: "Ada-Example-Resume.docx", base64: "UEsDBA==" }
  ]) {
    const handlers = createFillAttemptDocumentRouteHandlers(dependencies({ issueFillAttemptDocument: async () => issued as never }));
    const response = await handlers.GET(request(), context());
    assert.equal(response.status, 500, JSON.stringify(issued));
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.code, "FILL_INTERNAL");
    assert.equal(JSON.stringify(body).includes("UEsDBA"), false);
  }
});
