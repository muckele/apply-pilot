import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import { APPLY_TICKET_TTL_MS, applyGoHref, signApplyTicket, verifyApplyTicket } from "@/lib/browser-extension/apply-ticket";
import { createApplyGoHandlers } from "@/lib/browser-extension/http/apply-go";
import { createExtensionAppliesHandlers } from "@/lib/browser-extension/http/applies";
import type { ExtensionRunRow } from "@/lib/browser-extension/http/run-lookup";
import { isExactRunTarget, parseApplyGoUrl } from "@/lib/browser-extension/targets";
import { UnauthorizedError } from "@/lib/user-context";

const SECRET = "synthetic-test-secret-0123456789";
const NOW = new Date("2026-12-01T12:00:00.000Z");
const RUN = "clz8w7m9a0002qwer1234tyui";
const OTHER_RUN = "clz8w7m9a0009qwer1234tyui";
const APPLY_URL = "https://jobs.ashbyhq.com/synthetic-co/6f1c1a52-0000-4000-8000-000000000001/application";

function ticket(userId = "user-b", runId = RUN, expiresAt = new Date(NOW.getTime() + APPLY_TICKET_TTL_MS)) {
  return signApplyTicket({ secret: SECRET, userId, runId, expiresAt });
}

test("a ticket verifies only for its own user, run and time", () => {
  const good = ticket();
  assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-b", runId: RUN, ticket: good, now: NOW }), true);
  assert.equal(APPLY_TICKET_TTL_MS, 12 * 60 * 60 * 1000);
  assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-a", runId: RUN, ticket: good, now: NOW }), false);
  assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-b", runId: OTHER_RUN, ticket: good, now: NOW }), false);
  assert.equal(verifyApplyTicket({ secret: "another-secret-0123456789abc", userId: "user-b", runId: RUN, ticket: good, now: NOW }), false);
  assert.equal(verifyApplyTicket({
    secret: SECRET, userId: "user-b", runId: RUN, ticket: good, now: new Date(NOW.getTime() + APPLY_TICKET_TTL_MS)
  }), false);
  const [expiry, mac] = good.split(".");
  assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-b", runId: RUN, ticket: `${Number(expiry) + 60}.${mac}`, now: NOW }), false);
  assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-b", runId: RUN, ticket: `${expiry}.${mac.slice(1)}A`, now: NOW }), false);
  for (const junk of [null, undefined, "", "abc", 42, `${expiry}.${mac}.x`]) {
    assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-b", runId: RUN, ticket: junk, now: NOW }), false);
  }
  assert.equal(verifyApplyTicket({ secret: "", userId: "user-b", runId: RUN, ticket: good, now: NOW }), false);
  assert.throws(() => signApplyTicket({ secret: "short", userId: "u", runId: RUN, expiresAt: NOW }));
});

test("the exact-target rule ignores only the #fragment", () => {
  assert.equal(isExactRunTarget(APPLY_URL, APPLY_URL), true);
  assert.equal(isExactRunTarget(`${APPLY_URL}#form`, APPLY_URL), true);
  assert.equal(isExactRunTarget(APPLY_URL.replace("JOBS", "jobs").replace("jobs.ashbyhq.com", "JOBS.ashbyhq.com"), APPLY_URL), true);
  for (const other of [
    `${APPLY_URL}?utm_source=x`,
    `${APPLY_URL}/`,
    APPLY_URL.replace("/application", ""),
    APPLY_URL.replace("https:", "http:"),
    APPLY_URL.replace("jobs.ashbyhq.com", "jobs.ashbyhq.com.evil.example"),
    "not a url"
  ]) {
    assert.equal(isExactRunTarget(other, APPLY_URL), false, other);
  }
});

test("only the configured origin's /apply-go/ links are read", () => {
  const value = `http://localhost:3000/apply-go/${RUN}?t=${ticket()}`;
  assert.deepEqual(parseApplyGoUrl(value, "http://localhost:3000"), { runId: RUN, ticket: ticket() });
  assert.equal(parseApplyGoUrl(value, "https://apply-pilot-sepia.vercel.app"), null);
  assert.equal(parseApplyGoUrl(`http://localhost:3000/apply-go/${RUN}`, "http://localhost:3000"), null);
  assert.equal(parseApplyGoUrl(`http://localhost:3000/apply-go/../jobs?t=${ticket()}`, "http://localhost:3000"), null);
});

function runRow(overrides: Partial<ExtensionRunRow> = {}): ExtensionRunRow {
  return {
    id: RUN,
    state: "READY",
    stateVersion: 7,
    applyUrlSnapshot: APPLY_URL,
    applyHost: "jobs.ashbyhq.com",
    currentFormInspectionVersion: 0,
    currentAnswerPacketVersion: 0,
    jobPosting: { title: "Synthetic Role", company: "Synthetic Co" },
    ...overrides
  };
}

function prismaOwnedBy(owner: string, row = runRow()) {
  return {
    applicationRun: {
      async findFirst(args: { where: { id: string; userId: string } }) {
        return args.where.id === row.id && args.where.userId === owner ? row : null;
      }
    }
  };
}

function applies(owner: string, caller: string, row = runRow()) {
  return createExtensionAppliesHandlers({
    requireUserId: async () => caller,
    checkRateLimit: async () => {},
    prismaClient: prismaOwnedBy(owner, row),
    secret: () => SECRET,
    now: () => NOW
  });
}

function appliesRequest(body: unknown) {
  return new NextRequest("http://localhost/api/browser-extension/applies", {
    method: "POST",
    headers: { authorization: "Bearer jmc_x", "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("applies returns the run's exact target for the token's own run", async () => {
  const pressed = ticket();
  const response = await applies("user-b", "user-b").POST(appliesRequest({ runId: RUN, ticket: pressed }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json() as { run: Record<string, unknown> };
  assert.deepEqual(body.run, {
    id: RUN,
    state: "READY",
    stateVersion: 7,
    applyUrl: APPLY_URL,
    applyHost: "jobs.ashbyhq.com",
    formInspectionVersion: 0,
    answerPacketVersion: 0,
    jobTitle: "Synthetic Role",
    company: "Synthetic Co",
    // The verified press, which the extension's form read carries as consent to draft (QA-3).
    applyTicket: pressed
  });
});

test("applies: another user's run is a 404, even with that user's own ticket", async () => {
  const response = await applies("user-b", "user-a").POST(appliesRequest({ runId: RUN, ticket: ticket("user-b") }));
  assert.equal(response.status, 404);
});

test("applies: a ticket for another user, run or time is refused", async () => {
  for (const bad of [ticket("user-a"), ticket("user-b", OTHER_RUN), ticket("user-b", RUN, new Date(NOW.getTime() - 1000)), "123.abc"]) {
    const response = await applies("user-b", "user-b").POST(appliesRequest({ runId: RUN, ticket: bad }));
    assert.equal(response.status, 403, bad);
  }
});

test("applies: a run on an unsupported host is not armed", async () => {
  const workday = runRow({ applyUrlSnapshot: "https://synthetic.wd1.myworkdayjobs.com/en-US/careers/job/1/apply", applyHost: "synthetic.wd1.myworkdayjobs.com" });
  const response = await applies("user-b", "user-b", workday).POST(appliesRequest({ runId: RUN, ticket: ticket() }));
  assert.equal(response.status, 409);
  assert.equal((await response.json() as { code: string }).code, "RUN_HOST_UNSUPPORTED");
});

function applyGo(owner: string, caller: string | null, row = runRow()) {
  return createApplyGoHandlers({
    requireUserId: async () => {
      if (!caller) throw new UnauthorizedError();
      return caller;
    },
    prismaClient: prismaOwnedBy(owner, row),
    secret: () => SECRET,
    now: () => NOW
  });
}

function goRequest(value: string | null, runId = RUN) {
  const url = new URL(`http://localhost/apply-go/${runId}`);
  if (value !== null) url.searchParams.set("t", value);
  return new NextRequest(url);
}

test("apply-go opens the owner's exact form with no referrer and no script", async () => {
  const response = await applyGo("user-b", "user-b").GET(goRequest(ticket()), { params: Promise.resolve({ runId: RUN }) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  const html = await response.text();
  assert.ok(html.includes(`<meta http-equiv="refresh" content="0;url=${APPLY_URL}">`));
  assert.ok(html.includes('<meta name="referrer" content="no-referrer">'));
  assert.ok(!html.includes("<script"));
  assert.ok(!html.includes(RUN), "the run ID never reaches the employer page");
});

test("apply-go escapes the target into the page", async () => {
  const quoted = runRow({ applyUrlSnapshot: `${APPLY_URL}?q="><script>x</script>` });
  const response = await applyGo("user-b", "user-b", quoted).GET(goRequest(ticket()), { params: Promise.resolve({ runId: RUN }) });
  const html = await response.text();
  assert.ok(!html.includes("<script>x"));
});

test("apply-go refuses other users, bad tickets, unsafe targets and signed-out callers", async () => {
  const params = { params: Promise.resolve({ runId: RUN }) };
  assert.equal((await applyGo("user-b", "user-a").GET(goRequest(ticket("user-a")), params)).status, 404);
  assert.equal((await applyGo("user-b", "user-b").GET(goRequest(null), { params: Promise.resolve({ runId: RUN }) })).status, 403);
  assert.equal((await applyGo("user-b", "user-b").GET(goRequest(ticket("user-a")), { params: Promise.resolve({ runId: RUN }) })).status, 403);
  assert.equal((await applyGo("user-b", "user-b").GET(goRequest(ticket()), { params: Promise.resolve({ runId: "../../jobs" }) })).status, 404);
  const insecure = runRow({ applyUrlSnapshot: APPLY_URL.replace("https:", "http:") });
  assert.equal((await applyGo("user-b", "user-b", insecure).GET(goRequest(ticket()), { params: Promise.resolve({ runId: RUN }) })).status, 409);
  assert.equal((await applyGo("user-b", null).GET(goRequest(ticket()), { params: Promise.resolve({ runId: RUN }) })).status, 401);
});

test("the Apply button's link carries a ticket for that user and run, or nothing without a secret", () => {
  const href = applyGoHref({ secret: SECRET, userId: "user-b", runId: RUN, now: NOW })!;
  const url = new URL(href, "https://app.example.com");
  assert.equal(url.pathname, `/apply-go/${RUN}`);
  assert.equal(verifyApplyTicket({ secret: SECRET, userId: "user-b", runId: RUN, ticket: url.searchParams.get("t"), now: NOW }), true);
  assert.equal(applyGoHref({ secret: undefined, userId: "user-b", runId: RUN, now: NOW }), null);
  assert.equal(applyGoHref({ secret: "short", userId: "user-b", runId: RUN, now: NOW }), null);
});
