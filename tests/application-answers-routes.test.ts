import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { after, test, type TestContext } from "node:test";

import type { NextRequest } from "next/server";

// The Settings routes for saved answers, with the skills of an experience answer (D041). The
// demo-user fallback is the signed-in user; the database is a stub.

const changes: Record<string, string> = {
  DATABASE_URL: "postgresql://invalid:invalid@127.0.0.1:1/invalid",
  DIRECT_URL: "postgresql://invalid:invalid@127.0.0.1:1/invalid",
  AUTH_SECRET: "synthetic-route-secret-without-session",
  ALLOW_DEMO_USER: "true"
};
const prior = Object.fromEntries(Object.keys(changes).map((name) => [name, process.env[name]]));
const priorAsyncLocalStorage = globalThis.AsyncLocalStorage;
Object.assign(process.env, changes);
globalThis.AsyncLocalStorage = AsyncLocalStorage;
after(() => {
  for (const [name, value] of Object.entries(prior)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  globalThis.AsyncLocalStorage = priorAsyncLocalStorage;
});

type Row = Record<string, unknown>;

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

async function invoke(path: string, method: string, body: Row, handler: (request: NextRequest) => Promise<Response>) {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const request = new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return workAsyncStorage.run({ route: path } as never, () =>
    workUnitAsyncStorage.run({ type: "request", phase: "action", headers: new Headers(), cookies: {} } as never, () => handler(request as NextRequest)));
}

async function setup(t: TestContext) {
  const { prisma } = await import("@/lib/prisma");
  const writes: Row[] = [];
  const existing = { id: "answer-1", category: "EXPERIENCE", question: "Salesforce", normalizedQuestion: "salesforce" };
  stub(t, prisma.user, "upsert", async () => ({ id: "demo-user" }));
  stub(t, prisma, "$queryRaw", async () => [{ count: 1 }]);
  stub(t, prisma.rateLimitBucket, "deleteMany", async () => ({ count: 0 }));
  stub(t, prisma.applicationAnswer, "findUnique", async () => null);
  stub(t, prisma.applicationAnswer, "findFirst", async () => null);
  stub(t, prisma.applicationAnswer, "findFirstOrThrow", async () => existing);
  const write = async ({ data }: { data: Row }) => { writes.push(data); return { id: "answer-1", ...data }; };
  stub(t, prisma, "$transaction", async (work: (tx: unknown) => Promise<unknown>) =>
    work({ applicationAnswer: { create: write, update: write }, auditLog: { create: async () => ({}) } }));
  return writes;
}

const post = async (body: Row) => {
  const { POST } = await import("../app/api/application-answers/route");
  return invoke("/api/application-answers", "POST", body, POST);
};
const patch = async (body: Row) => {
  const { PATCH } = await import("../app/api/application-answers/[id]/route");
  return invoke("/api/application-answers/answer-1", "PATCH", body, (request) => PATCH(request, { params: Promise.resolve({ id: "answer-1" }) }));
};

test("an experience answer is added with its skills, tidied", async (t) => {
  const writes = await setup(t);
  const response = await post({ category: "EXPERIENCE", question: "Salesforce", answer: "Ran Salesforce.", skills: [" Salesforce ", "salesforce", "Sales  Cloud"] });
  assert.equal(response.status, 201);
  assert.deepEqual(writes[0]!.skills, ["Salesforce", "Sales Cloud"]);
});

test("editing skills changes them; an edit without skills leaves them alone", async (t) => {
  const writes = await setup(t);
  assert.equal((await patch({ skills: ["HubSpot"] })).status, 200);
  assert.equal((await patch({ skills: [] })).status, 200);
  assert.equal((await patch({ isActive: false })).status, 200);
  assert.deepEqual(writes.map((data) => data.skills), [["HubSpot"], [], undefined]);
});

test("too many, too long or empty skills are refused in plain words and nothing is written", async (t) => {
  const writes = await setup(t);
  for (const skills of [Array.from({ length: 13 }, (_, index) => `skill ${index}`), ["a".repeat(61)], [" "]]) {
    for (const send of [post, patch]) {
      const response = await send({ category: "EXPERIENCE", question: "Salesforce", answer: "Ran Salesforce.", skills });
      assert.equal(response.status, 422);
      assert.match(((await response.json()) as { error: string }).error, /^Skills/u);
    }
  }
  assert.equal(writes.length, 0);
});

test("an answer kept for a very short requirement can still be edited", async (t) => {
  const writes = await setup(t);
  assert.equal((await patch({ question: "R", answer: "Built R models." })).status, 200);
  assert.equal(writes[0]!.normalizedQuestion, "r");
});
