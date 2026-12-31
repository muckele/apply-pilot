import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { after as afterAll, test, type TestContext } from "node:test";

// Next's request storage reads this global when it loads, so set it before any app import.
const globals = globalThis as { AsyncLocalStorage?: unknown };
const priorAsyncLocalStorage = globals.AsyncLocalStorage;
globals.AsyncLocalStorage = AsyncLocalStorage;
afterAll(() => { globals.AsyncLocalStorage = priorAsyncLocalStorage; });

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

/** Opens a page as the signed-in sample person and returns what was left to run after it was sent. */
async function openPage(t: TestContext, env: Record<string, string | undefined>, agreed = true) {
  for (const [name, value] of Object.entries({ ALLOW_DEMO_USER: "true", DEFAULT_DEMO_USER_ID: "user-1", ...env })) {
    const prior = process.env[name];
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  const { prisma } = await import("@/lib/prisma");
  const { requirePageUserId } = await import("@/lib/page-context");
  stub(t, prisma.user, "upsert", async () => ({ id: "user-1" }));
  stub(t, prisma.auditLog, "findFirst", async () => (agreed ? { id: "terms-1" } : null));
  // The page guard also records a tester's last visit (lib/tester-limit); seen just now, so nothing is written.
  stub(t, prisma.user, "findUnique", async () => ({ email: "sample@example.com", testerProgress: { lastSeenAt: new Date() } }));

  const tasks: Array<() => Promise<void>> = [];
  const afterContext = { after: (task: () => Promise<void>) => tasks.push(task) };
  const userId = await workAsyncStorage.run({ route: "/jobs", afterContext } as never, () =>
    workUnitAsyncStorage.run({ type: "request", phase: "action", headers: new Headers(), cookies: {} } as never, () =>
      requirePageUserId()));
  assert.equal(userId, "user-1");
  return tasks;
}

test("a signed-in page view on the live site leaves that person's daily search to run after it", async (t) => {
  const { prisma } = await import("@/lib/prisma");
  const [task, ...others] = await openPage(t, { VERCEL_ENV: "production", THEIRSTACK_API_KEY: "synthetic-theirstack-key" });
  assert.equal(others.length, 0);

  const claimsRead: string[][] = [];
  stub(t, prisma.rateLimitBucket, "findMany", async ({ where }: { where: { key: { in: string[] } } }) => {
    claimsRead.push(where.key.in);
    return [{ key: where.key.in[0], count: 3 }]; // Today's three searches are used, so nothing more happens.
  });
  await task();
  assert.equal(claimsRead.length, 1);
  assert.match(claimsRead[0][0], /^daily-job-search:\d{4}-\d{2}-\d{2}:user-1$/);
});

test("previews, a build run on a laptop, and development never search, so they can't spend credits", async (t) => {
  for (const VERCEL_ENV of ["preview", "development", undefined]) {
    assert.equal((await openPage(t, { VERCEL_ENV })).length, 0, String(VERCEL_ENV));
  }
});

test("someone who hasn't agreed to the current terms is sent to agree first, and nothing is searched", async (t) => {
  const { CURRENT_TERMS_VERSION, TERMS_ACCEPTED_ACTION } = await import("@/lib/terms-acceptance");
  let destination: string | undefined;
  await assert.rejects(
    openPage(t, { VERCEL_ENV: "production", THEIRSTACK_API_KEY: "synthetic-theirstack-key" }, false),
    (error: unknown) => {
      destination = String((error as { digest?: string }).digest ?? "").split(";")[2];
      return true;
    }
  );
  assert.equal(destination, "/agree");

  // The check asks for this version of the terms, so an older agreement doesn't count.
  const { prisma } = await import("@/lib/prisma");
  const calls: Array<{ where: unknown }> = [];
  stub(t, prisma.auditLog, "findFirst", async (args: { where: unknown }) => { calls.push(args); return null; });
  const { hasAcceptedCurrentTerms } = await import("@/lib/terms-acceptance");
  assert.equal(await hasAcceptedCurrentTerms("user-1"), false);
  assert.deepEqual(calls[0].where, {
    userId: "user-1",
    action: TERMS_ACCEPTED_ACTION,
    metadata: { path: ["termsVersion"], equals: CURRENT_TERMS_VERSION }
  });
});
