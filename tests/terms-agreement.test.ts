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

/** Runs code the way a request would, so Next's headers() and redirect() work. */
async function inRequest<T>(action: () => Promise<T>) {
  const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
  const { workUnitAsyncStorage } = await import("next/dist/server/app-render/work-unit-async-storage.external.js");
  return workAsyncStorage.run({ route: "/agree" } as never, () =>
    workUnitAsyncStorage.run({ type: "request", phase: "action", headers: new Headers(), cookies: {} } as never, action));
}

/** Runs a server action as a request, and says where its redirect() was sending the person. */
async function redirectOf(action: () => Promise<unknown>) {
  try {
    await inRequest(action);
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

  assert.equal(await redirectOf(() => agreeToTerms(form({}))), "/agree?missing=1&next=%2Fdashboard");
  assert.equal(await redirectOf(() => agreeToTerms(form({ agree: "on" }))), "/agree?missing=1&next=%2Fdashboard");
  assert.equal(
    await redirectOf(() => agreeToTerms(form({ next: "/application-runs/run-1/browser" }))),
    "/agree?missing=1&next=%2Fapplication-runs%2Frun-1%2Fbrowser",
    "the page they were going to is kept"
  );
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

test("after agreeing, the person goes back to the app page that sent them, never off the site", async (t) => {
  const { prisma, agreeToTerms } = await asDemoUser(t);
  stub(t, prisma.auditLog, "findFirst", async () => null);
  stub(t, prisma.auditLog, "create", async () => ({}));
  const goes = (next: string) => redirectOf(() => agreeToTerms(form({ agree: "yes", next })));

  assert.equal(await goes("/application-runs/run-1/browser"), "/application-runs/run-1/browser");
  assert.equal(await goes("/jobs?tab=new"), "/jobs?tab=new");
  assert.equal(await goes("https://evil.example/x"), "/dashboard");
  assert.equal(await goes("//evil.example"), "/dashboard");
  assert.equal(await goes("/agree?next=%2Fjobs"), "/dashboard", "never back to /agree");
});

test("the paid search routes refuse someone who hasn't agreed to the current terms", async (t) => {
  const { prisma } = await asDemoUser(t);
  const { requireAgreedUserId, TERMS_NOT_ACCEPTED_MESSAGE } = await import("@/lib/terms-acceptance");
  stub(t, prisma.auditLog, "findFirst", async () => null);
  await assert.rejects(inRequest(requireAgreedUserId), (error: { status?: number; message?: string }) =>
    error.status === 403 && error.message === TERMS_NOT_ACCEPTED_MESSAGE);
  stub(t, prisma.auditLog, "findFirst", async () => ({ id: "row-1" }));
  assert.equal(await inRequest(requireAgreedUserId), "user-1");

  for (const route of [
    "app/api/jobs/discover/route.ts",
    "app/api/jobs/sync/route.ts",
    "app/api/job-sources/[id]/sync/route.ts",
    "app/api/job-sources/[id]/test/route.ts"
  ]) {
    const source = readFileSync(route, "utf8");
    assert.match(source, /await requireAgreedUserId\(\)/, route);
    assert.doesNotMatch(source, /requireUserId/, route);
  }
});

test("the proxy tells app pages which page was asked for, so /agree can return there", () => {
  const proxy = readFileSync("proxy.ts", "utf8");
  assert.match(proxy, /headers\.set\(REQUESTED_PATH_HEADER, request\.nextUrl\.pathname \+ request\.nextUrl\.search\)/);
  const guard = readFileSync("lib/page-context.ts", "utf8");
  assert.match(guard, /get\("x-apply-pilot-path"\)/);
  assert.match(proxy, /REQUESTED_PATH_HEADER = "x-apply-pilot-path"/);
});

test("the agree page needs the box ticked and uses the same words as the sign-up box", () => {
  const page = readFileSync("app/(public)/agree/page.tsx", "utf8");
  assert.match(page, /type="checkbox" name="agree" value="yes" required/);
  assert.match(page, /I&apos;m \{LEGAL_DETAILS\.minimumAge\} or over, and I agree to Apply Pilot&apos;s/);
  const proxy = readFileSync("proxy.ts", "utf8");
  assert.doesNotMatch(proxy.match(/publicPagePaths = new Set\(\[(.*)\]\)/)?.[1] ?? "", /\/agree/, "it needs a session, like the app");
});
