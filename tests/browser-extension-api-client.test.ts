import assert from "node:assert/strict";
import { test } from "node:test";

import { isDevelopmentCopy, isSelectableAppOrigin } from "@/lib/browser-extension/app-origin";
import { createExtensionApiClient, isAllowedAppOrigin } from "@/lib/browser-extension/api-client";

function memoryStore(initial: string | null = null) {
  let token = initial;
  return {
    get: async () => token,
    set: async (value: string) => {
      token = value;
    },
    clear: async () => {
      token = null;
    },
    peek: () => token
  };
}

type Call = { url: string; init: RequestInit };

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("only production and this computer's Apply Pilot are allowed origins", () => {
  assert.equal(isAllowedAppOrigin("https://apply-pilot-sepia.vercel.app"), true);
  assert.equal(isAllowedAppOrigin("http://localhost:3000"), true);
  assert.equal(isAllowedAppOrigin("http://localhost:51234"), true);
  for (const bad of ["https://evil.example", "http://127.0.0.1:3000", "https://localhost:3000", "http://localhost:3000/", "javascript:alert(1)"]) {
    assert.equal(isAllowedAppOrigin(bad), false, bad);
  }
  assert.throws(() => createExtensionApiClient({ appOrigin: "https://evil.example", fetch: async () => json(200, {}), tokenStore: memoryStore() }));
});

test("mints from the browser session first, then sends only the bearer token", async () => {
  const calls: Call[] = [];
  const store = memoryStore();
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: store,
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/api/browser-extension/session")) return json(201, { token: "jmc_one", expiresAt: "2026-12-01T20:00:00.000Z" });
      return json(200, { runId: "r", current: null });
    }
  });
  await client.answerPacket("clz8w7m9a0002qwer1234tyui");
  assert.equal(calls[0].init.credentials, "include");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[1].init.credentials, "omit");
  assert.equal(calls[1].init.redirect, "error");
  assert.equal((calls[1].init.headers as Record<string, string>).authorization, "Bearer jmc_one");
  assert.equal(store.peek(), "jmc_one");
});

test("a sign-in presents the token this browser holds, so Apply Pilot can keep it", async () => {
  const sent: Array<string | undefined> = [];
  const fetch = async (_url: string, init: RequestInit) => {
    sent.push((init.headers as Record<string, string> | undefined)?.authorization);
    return json(200, { token: "jmc_held", expiresAt: "2026-12-01T20:00:00.000Z" });
  };
  const store = memoryStore("jmc_held");
  await createExtensionApiClient({ appOrigin: "http://localhost:3000", fetch, tokenStore: store }).mintToken();
  await createExtensionApiClient({ appOrigin: "http://localhost:3000", fetch, tokenStore: memoryStore() }).mintToken();
  assert.deepEqual(sent, ["Bearer jmc_held", undefined]);
  assert.equal(store.peek(), "jmc_held");
});

test("re-mints once after a 401, then gives up", async () => {
  const calls: string[] = [];
  let minted = 0;
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_stale"),
    fetch: async (url, init) => {
      calls.push(`${init.method} ${url.replace("http://localhost:3000", "")} ${(init.headers as Record<string, string> | undefined)?.authorization ?? ""}`);
      if (url.endsWith("/session")) {
        minted += 1;
        return json(201, { token: `jmc_fresh${minted}`, expiresAt: "2026-12-01T20:00:00.000Z" });
      }
      return json(401, { error: "expired" });
    }
  });
  await assert.rejects(client.answerPacket("clz8w7m9a0002qwer1234tyui"), { status: 401 });
  assert.deepEqual(calls, [
    "GET /api/application-runs/clz8w7m9a0002qwer1234tyui/answer-packet Bearer jmc_stale",
    "POST /api/browser-extension/session ",
    "GET /api/application-runs/clz8w7m9a0002qwer1234tyui/answer-packet Bearer jmc_fresh1"
  ]);
});

// A signed out of the website and B signed in, while the extension still held A's token.
test("after the website's account changes, Apply and Save both use the account signed in now", async () => {
  const calls: string[] = [];
  const client = (store: ReturnType<typeof memoryStore>) => createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: store,
    fetch: async (url, init) => {
      const bearer = (init.headers as Record<string, string> | undefined)?.authorization ?? "";
      calls.push(`${url.slice(url.lastIndexOf("/") + 1)} ${bearer}`.trim());
      if (url.endsWith("/session")) return json(201, { token: "jmc_b", expiresAt: "2026-12-01T20:00:00.000Z" });
      if (url.endsWith("/browser-capture")) return json(201, { job: { title: "T", company: "C" }, path: "/jobs/1" });
      return bearer === "Bearer jmc_b" ? json(200, { run: { id: "r" } }) : json(404, { error: "no", code: "RUN_NOT_FOUND" });
    }
  });
  const store = memoryStore("jmc_a");
  assert.deepEqual(await client(store).applies("clz8w7m9a0002qwer1234tyui", "t"), { run: { id: "r" } });
  assert.deepEqual(calls.splice(0), ["applies Bearer jmc_a", "session Bearer jmc_a", "applies Bearer jmc_b"]);
  assert.equal(store.peek(), "jmc_b");

  await client(memoryStore("jmc_a")).captureJob({ title: "T" });
  // The held token goes along; Apply Pilot answers with the account signed in now.
  assert.deepEqual(calls.splice(0), ["session Bearer jmc_a", "browser-capture Bearer jmc_b"]);
});

test("an application that isn't in the signed-in account is refused after one fresh sign-in", async () => {
  let sent = 0;
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_a"),
    fetch: async (url) => {
      if (url.endsWith("/session")) return json(201, { token: "jmc_b", expiresAt: "2026-12-01T20:00:00.000Z" });
      sent += 1;
      return json(404, { error: "no", code: "RUN_NOT_FOUND" });
    }
  });
  await assert.rejects(client.applies("clz8w7m9a0002qwer1234tyui", "t"), { code: "RUN_NOT_FOUND" });
  assert.equal(sent, 2);
});

test("a signed-out browser is reported as SIGNED_OUT, and API errors keep their code", async () => {
  const signedOut = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore(),
    fetch: async () => json(401, { error: "Authentication required" })
  });
  await assert.rejects(signedOut.answerPacket("clz8w7m9a0002qwer1234tyui"), { code: "SIGNED_OUT" });

  const gated = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_ok"),
    fetch: async () => json(403, { error: "Fill is not allowed by the current automation policy.", code: "FILL_POLICY_DENIED" })
  });
  await assert.rejects(gated.acquireFill("clz8w7m9a0002qwer1234tyui", 3), { status: 403, code: "FILL_POLICY_DENIED" });
});

// lib/user-context.ts answers 401 to both, and only its words tell them apart.
test("an account that isn't invited is told apart from a signed-out browser", async () => {
  const { readFile } = await import("node:fs/promises");
  const notInvited = "Account is not approved for this private deployment";
  assert.ok((await readFile("lib/user-context.ts", "utf8")).includes(`new UnauthorizedError("${notInvited}")`), "the server still says it this way");
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore(),
    fetch: async () => json(401, { error: notInvited })
  });
  await assert.rejects(client.mintToken(), { status: 401, code: "NOT_INVITED" });
});

test("a request that never reached Apply Pilot has its own code, never the browser's words", async () => {
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_ok"),
    fetch: async () => { throw new TypeError("Failed to fetch"); }
  });
  await assert.rejects(client.getRun("clz8w7m9a0002qwer1234tyui"), { name: "ExtensionApiError", code: "UNREACHABLE" });
  await assert.rejects(client.mintToken(), { name: "ExtensionApiError", code: "UNREACHABLE" });
});

test("completion is the user's own attestation", async () => {
  let sent: unknown = null;
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_ok"),
    fetch: async (_url, init) => {
      sent = JSON.parse(String(init.body));
      return json(200, { run: { state: "COMPLETED_BY_USER" } });
    }
  });
  await client.completeByUser("clz8w7m9a0002qwer1234tyui");
  assert.deepEqual(sent, { attestation: "USER_PERSONALLY_SUBMITTED_ON_EMPLOYER_SITE" });
});

test("the extension cannot approve answers: QA-5 fills the user's own saved answers without a per-answer OK", () => {
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_ok"),
    fetch: async () => json(500, {})
  });
  assert.equal("reviewAnswer" in client, false);
});

test("an expired Fill is recovered through the existing fill-attempt route, with an exact body", async () => {
  const sent: Array<{ url: string; method: string; body: unknown }> = [];
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_ok"),
    fetch: async (url, init) => {
      sent.push({ url, method: String(init.method), body: init.body === undefined ? undefined : JSON.parse(String(init.body)) });
      return json(200, { state: "READY_FOR_USER_SUBMISSION", stateVersion: 10 });
    }
  });
  await client.fillStatus("clz8w7m9a0002qwer1234tyui");
  await client.recoverFill("clz8w7m9a0002qwer1234tyui", { fillAttemptId: "6f1c1a52-0000-4000-8000-0000000000bb", expectedStateVersion: 9 });
  assert.deepEqual(sent, [
    { url: "http://localhost:3000/api/application-runs/clz8w7m9a0002qwer1234tyui/fill-attempt", method: "GET", body: undefined },
    {
      url: "http://localhost:3000/api/application-runs/clz8w7m9a0002qwer1234tyui/fill-attempt",
      method: "PATCH",
      body: { action: "RECOVER_EXPIRED", fillAttemptId: "6f1c1a52-0000-4000-8000-0000000000bb", expectedStateVersion: 9 }
    }
  ]);
});

test("Fill says it attaches documents, and fetches each one with the bearer token from its attempt-scoped URL (QA-2c)", async () => {
  const sent: Array<{ url: string; method: string; body: unknown; authorization: string | null; credentials: unknown }> = [];
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore("jmc_ok"),
    fetch: async (url, init) => {
      sent.push({
        url,
        method: String(init.method),
        body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
        authorization: new Headers(init.headers).get("authorization"),
        credentials: init.credentials
      });
      return json(200, { ok: true });
    }
  });
  const runId = "clz8w7m9a0002qwer1234tyui";
  const attempt = "6f1c1a52-0000-4000-8000-0000000000bb";
  const key = "a".repeat(64);
  await client.acquireFill(runId, 7);
  await client.fillDocument(runId, attempt, key);
  assert.deepEqual(sent, [
    {
      url: `http://localhost:3000/api/application-runs/${runId}/fill-attempt`,
      method: "POST",
      body: { expectedStateVersion: 7, attachDocuments: true },
      authorization: "Bearer jmc_ok",
      credentials: "omit"
    },
    {
      url: `http://localhost:3000/api/application-runs/${runId}/fill-attempt/documents/${key}?attempt=${attempt}`,
      method: "GET",
      body: undefined,
      authorization: "Bearer jmc_ok",
      credentials: "omit"
    }
  ]);
  for (const [badAttempt, badKey] of [["not-a-uuid", key], [attempt, "../../x"], [attempt, "A".repeat(64)]]) {
    await assert.rejects(client.fillDocument(runId, badAttempt, badKey));
  }
  assert.equal(sent.length, 2);
});

test("the form read carries the Apply press's ticket, which is the consent to draft written answers", async () => {
  const calls: Call[] = [];
  const client = createExtensionApiClient({
    appOrigin: "http://localhost:3000",
    tokenStore: memoryStore(),
    fetch: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/api/browser-extension/session")) return json(201, { token: "jmc_one", expiresAt: "2026-12-01T20:00:00.000Z" });
      return json(201, { run: { id: "r", state: "REVIEW_REQUIRED", stateVersion: 5 }, current: null });
    }
  });
  const body = {
    expectedStateVersion: 4,
    expectedFormInspectionVersion: 0,
    expectedAnswerPacketVersion: 0,
    observedUrl: "https://jobs.ashbyhq.com/synthetic-co/1/application",
    inspectionReport: {}
  };
  await client.publishInspection("clz8w7m9a0002qwer1234tyui", body, "1767225600.ticket");
  await client.publishInspection("clz8w7m9a0002qwer1234tyui", body);
  const publishes = calls.filter((call) => call.url.endsWith("/form-inspection"));
  assert.equal((publishes[0].init.headers as Record<string, string>)["x-apply-ticket"], "1767225600.ticket");
  assert.equal("x-apply-ticket" in (publishes[1].init.headers as Record<string, string>), false);
  assert.equal(JSON.parse(String(publishes[0].init.body)).applyTicket, undefined);
});

// The packaging step drops "http://localhost/*" from the Chrome Web Store copy's manifest.
test("only an unpacked development copy can be pointed at Apply Pilot on this computer", () => {
  const unpacked = { host_permissions: ["https://apply-pilot-sepia.vercel.app/*", "http://localhost/*"] };
  const store = { host_permissions: ["https://apply-pilot-sepia.vercel.app/*"] };
  assert.equal(isDevelopmentCopy(unpacked), true);
  assert.equal(isDevelopmentCopy(store), false);
  assert.equal(isDevelopmentCopy({}), false);
  assert.equal(isSelectableAppOrigin("http://localhost:3000", unpacked), true);
  assert.equal(isSelectableAppOrigin("http://localhost:3000", store), false);
  for (const copy of [unpacked, store]) {
    assert.equal(isSelectableAppOrigin("https://apply-pilot-sepia.vercel.app", copy), true);
    assert.equal(isSelectableAppOrigin("https://evil.example", copy), false);
  }
});
