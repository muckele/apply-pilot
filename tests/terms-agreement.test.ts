import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { after as afterAll, test, type TestContext } from "node:test";

// Next's request storage reads this global when it loads, so set it before any app import.
const globals = globalThis as { AsyncLocalStorage?: unknown };
const priorAsyncLocalStorage = globals.AsyncLocalStorage;
globals.AsyncLocalStorage = AsyncLocalStorage;
afterAll(() => { globals.AsyncLocalStorage = priorAsyncLocalStorage; });

/** Loaded inside each test, after the global above is in place. */
async function app() {
  const [{ LEGAL_DETAILS }, { prisma }, { agreeToTerms }] = await Promise.all([
    import("@/lib/legal-details"),
    import("@/lib/prisma"),
    import("@/app/(public)/agree/actions")
  ]);
  return { LEGAL_DETAILS, prisma, agreeToTerms };
}

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

async function asDemoUser(t: TestContext) {
  const loaded = await app();
  for (const [name, value] of Object.entries({ ALLOW_DEMO_USER: "true", DEFAULT_DEMO_USER_ID: "user-1" })) {
    const prior = process.env[name];
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    process.env[name] = value;
  }
  stub(t, loaded.prisma.user, "upsert", async () => ({ id: "user-1" }));
  return loaded;
}

/** Runs a server action as a request, and says where its redirect() was sending the person. */
async function redirectOf(action: () => Promise<unknown>) {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  try {
    await workAsyncStorage.run({ route: "/agree" } as never, () =>
      workUnitAsyncStorage.run({ type: "request", phase: "action", headers: new Headers(), cookies: {} } as never, action));
  } catch (error) {
    if (!(error as { digest?: string }).digest) throw error;
    return String((error as { digest?: string }).digest).split(";")[2];
  }
  return undefined;
}

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

test("Continue without the box ticked records nothing and asks again", async (t) => {
  const { prisma, agreeToTerms } = await asDemoUser(t);
  const writes: unknown[] = [];
  stub(t, prisma.auditLog, "findFirst", async () => null);
  stub(t, prisma.auditLog, "create", async (args: unknown) => { writes.push(args); return {}; });

  assert.equal(await redirectOf(() => agreeToTerms(form({}))), "/agree?missing=1");
  assert.equal(await redirectOf(() => agreeToTerms(form({ agree: "on" }))), "/agree?missing=1");
  assert.equal(writes.length, 0);
});

test("ticking the box records this version of the terms and opens the app", async (t) => {
  const { prisma, agreeToTerms, LEGAL_DETAILS } = await asDemoUser(t);
  const writes: Array<{ data: Record<string, unknown> }> = [];
  stub(t, prisma.auditLog, "findFirst", async () => null);
  stub(t, prisma.auditLog, "create", async (args: { data: Record<string, unknown> }) => { writes.push(args); return {}; });

  assert.equal(await redirectOf(() => agreeToTerms(form({ agree: "yes" }))), "/dashboard");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].data.userId, "user-1");
  assert.equal(writes[0].data.action, "sign-up.terms-accepted");
  assert.deepEqual(writes[0].data.metadata, { source: "agree-page", termsVersion: LEGAL_DETAILS.effectiveDate });
});

test("the agree page needs the box ticked and uses the same words as the sign-up box", () => {
  const page = readFileSync("app/(public)/agree/page.tsx", "utf8");
  assert.match(page, /type="checkbox" name="agree" value="yes" required/);
  assert.match(page, /I&apos;m \{LEGAL_DETAILS\.minimumAge\} or over, and I agree to Apply Pilot&apos;s/);
  const proxy = readFileSync("proxy.ts", "utf8");
  assert.doesNotMatch(proxy.match(/publicPagePaths = new Set\(\[(.*)\]\)/)?.[1] ?? "", /\/agree/, "it needs a session, like the app");
});
