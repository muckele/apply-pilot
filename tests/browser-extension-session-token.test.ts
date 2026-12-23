import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { NextRequest } from "next/server";

import {
  APPLICATION_RUN_FILL_SCOPE,
  hashBrowserToken,
  resolveBrowserToken
} from "@/lib/security/browser-capture-token";
import {
  EXTENSION_TOKEN_NAME,
  EXTENSION_TOKEN_TTL_MS,
  MAX_ACTIVE_EXTENSION_TOKENS,
  KEEP_TOKEN_MIN_REMAINING_MS,
  UNPACKED_EXTENSION_ID,
  allowedExtensionOrigins,
  mintExtensionSessionToken
} from "@/lib/browser-extension/session-token";
import { createBrowserExtensionSessionHandlers } from "@/lib/browser-extension/http/session";
import { UnauthorizedError } from "@/lib/user-context";

const NOW = new Date("2026-12-01T12:00:00.000Z");
const EXTENSION_ORIGIN = `chrome-extension://${UNPACKED_EXTENSION_ID}`;

type TokenRow = {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  tokenPrefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

function fakePrisma(seed: TokenRow[] = [], users: Record<string, string | null> = {}) {
  const rows = [...seed];
  const audits: Array<{ action: string; resourceId: string }> = [];
  let next = rows.length;
  const client = {
    rows,
    audits,
    browserCaptureToken: {
      async findMany(args: { where: { userId: string; name: string } }) {
        const where = args.where;
        return rows
          .filter((row) =>
            row.userId === where.userId &&
            row.name === where.name &&
            row.revokedAt === null &&
            row.scopes.includes(APPLICATION_RUN_FILL_SCOPE) &&
            row.expiresAt !== null &&
            row.expiresAt.getTime() > NOW.getTime()
          )
          .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
          .map((row) => ({ id: row.id }));
      },
      async updateMany(args: { where: { id?: { in: string[] } | string; userId: string }; data: { revokedAt: Date } }) {
        let count = 0;
        for (const row of rows) {
          const idMatches = typeof args.where.id === "string"
            ? row.id === args.where.id
            : args.where.id?.in.includes(row.id);
          if (idMatches && row.userId === args.where.userId && row.revokedAt === null) {
            row.revokedAt = args.data.revokedAt;
            count += 1;
          }
        }
        return { count };
      },
      async create(args: { data: Omit<TokenRow, "id" | "lastUsedAt" | "revokedAt" | "createdAt"> }) {
        next += 1;
        const row: TokenRow = {
          id: `token-${next}`,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: new Date(NOW.getTime() + next),
          ...args.data
        };
        rows.push(row);
        return { id: row.id, expiresAt: row.expiresAt };
      },
      async findUnique(args: { where: { tokenHash: string } }) {
        const row = rows.find((candidate) => candidate.tokenHash === args.where.tokenHash);
        return row ? { ...row, user: { email: users[row.userId] ?? null } } : null;
      },
      async update(args: { where: { id: string }; data: { lastUsedAt: Date } }) {
        const row = rows.find((candidate) => candidate.id === args.where.id);
        if (row) row.lastUsedAt = args.data.lastUsedAt;
        return row;
      }
    },
    auditLog: {
      async create(args: { data: { action: string; resourceId: string } }) {
        audits.push({ action: args.data.action, resourceId: args.data.resourceId });
        return args.data;
      }
    },
    async $transaction<T>(callback: (tx: unknown) => Promise<T>) {
      return callback(client);
    }
  };
  return client;
}

function liveExtensionRow(id: string, userId: string, createdAt: Date): TokenRow {
  return {
    id,
    userId,
    name: EXTENSION_TOKEN_NAME,
    tokenHash: `hash-${id}`,
    tokenPrefix: "jmc_xxxxxxxx...",
    scopes: ["JOB_CAPTURE", APPLICATION_RUN_FILL_SCOPE],
    lastUsedAt: null,
    expiresAt: new Date(NOW.getTime() + 60_000),
    revokedAt: null,
    createdAt
  };
}

function postRequest(origin: string | null) {
  const headers = new Headers();
  if (origin) headers.set("origin", origin);
  return new NextRequest("http://localhost/api/browser-extension/session", { method: "POST", headers });
}

function handlers(client: ReturnType<typeof fakePrisma>, userId: string | null = "user-a") {
  return createBrowserExtensionSessionHandlers({
    prismaClient: client as never,
    now: () => NOW,
    env: {},
    async requireUserId() {
      if (!userId) throw new UnauthorizedError();
      return userId;
    },
    async checkRateLimit() {}
  });
}

test("the unpacked extension ID is derived from the manifest's public key", async () => {
  const { readFile } = await import("node:fs/promises");
  const manifest = JSON.parse(await readFile("browser-extension/manifest.json", "utf8")) as { key: string };
  const digest = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
  const id = [...digest].map((character) => String.fromCharCode(97 + Number.parseInt(character, 16))).join("");
  assert.equal(id, UNPACKED_EXTENSION_ID);
});

test("allowed extension origins are the unpacked ID plus any configured IDs", () => {
  assert.deepEqual([...allowedExtensionOrigins({})], [EXTENSION_ORIGIN]);
  const configured = allowedExtensionOrigins({ APPLY_PILOT_EXTENSION_IDS: " abcdefghijklmnopabcdefghijklmnop , not-an-id " });
  assert.ok(configured.has("chrome-extension://abcdefghijklmnopabcdefghijklmnop"));
  assert.ok(!configured.has("chrome-extension://not-an-id"));
});

test("mints a token with JOB_CAPTURE and APPLICATION_RUN_FILL that expires in 8 hours", async () => {
  const client = fakePrisma();
  const minted = await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  assert.match(minted.token, /^jmc_[A-Za-z0-9_-]{43}$/);
  assert.equal(minted.expiresAt.getTime(), NOW.getTime() + EXTENSION_TOKEN_TTL_MS);
  assert.equal(EXTENSION_TOKEN_TTL_MS, 8 * 60 * 60 * 1000);
  const row = client.rows.at(-1)!;
  assert.equal(row.userId, "user-a");
  assert.equal(row.name, EXTENSION_TOKEN_NAME);
  assert.deepEqual(row.scopes, ["JOB_CAPTURE", APPLICATION_RUN_FILL_SCOPE]);
  assert.equal(row.tokenHash, hashBrowserToken(minted.token));
  assert.ok(!client.rows.some((candidate) => candidate.tokenHash === minted.token), "plaintext is never stored");
  assert.deepEqual(client.audits.map((audit) => audit.action), ["browser-extension-session.create"]);
});

test("revokes the oldest live extension token when a fourth is minted", async () => {
  const client = fakePrisma([
    liveExtensionRow("old", "user-a", new Date(NOW.getTime() - 3000)),
    liveExtensionRow("middle", "user-a", new Date(NOW.getTime() - 2000)),
    liveExtensionRow("newest", "user-a", new Date(NOW.getTime() - 1000)),
    liveExtensionRow("someone-else", "user-b", new Date(NOW.getTime() - 4000))
  ]);
  assert.equal(MAX_ACTIVE_EXTENSION_TOKENS, 3);
  await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  const revoked = client.rows.filter((row) => row.revokedAt !== null).map((row) => row.id);
  assert.deepEqual(revoked, ["old"]);
});

test("refuses a request whose Origin is not an allowed extension, before anything is created", async () => {
  for (const origin of [null, "https://evil.example", "chrome-extension://abcdefghijklmnopabcdefghijklmnop"]) {
    const client = fakePrisma();
    const response = await handlers(client).POST(postRequest(origin));
    assert.equal(response.status, 403, `origin ${origin}`);
    assert.equal(client.rows.length, 0);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
});

test("refuses without a signed-in session", async () => {
  const client = fakePrisma();
  const response = await handlers(client, null).POST(postRequest(EXTENSION_ORIGIN));
  assert.equal(response.status, 401);
  assert.equal(client.rows.length, 0);
});

test("POST returns the token once, never cached", async () => {
  const client = fakePrisma();
  const response = await handlers(client).POST(postRequest(EXTENSION_ORIGIN));
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json() as { token: string; expiresAt: string };
  assert.match(body.token, /^jmc_/);
  assert.equal(body.expiresAt, new Date(NOW.getTime() + EXTENSION_TOKEN_TTL_MS).toISOString());
});

function postWithToken(token: string) {
  const headers = new Headers({ origin: EXTENSION_ORIGIN, authorization: `Bearer ${token}` });
  return new NextRequest("http://localhost/api/browser-extension/session", { method: "POST", headers });
}

test("a sign-in that presents the account's own live token keeps it: nothing is minted or revoked", async () => {
  const client = fakePrisma();
  // Two other browsers of the same account, then this one.
  await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  const held = await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  for (let save = 0; save < 5; save += 1) {
    const response = await handlers(client).POST(postWithToken(held.token));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { token: held.token, expiresAt: held.expiresAt.toISOString() });
  }
  assert.equal(client.rows.length, 3);
  assert.deepEqual(client.rows.filter((row) => row.revokedAt !== null), [], "the account's other browsers stay signed in");
});

test("a presented token is replaced when it is another account's, revoked, nearly expired, or not an extension token", async () => {
  const cases: Array<[string, (row: TokenRow) => void]> = [
    ["another account", (row) => { row.userId = "user-b"; }],
    ["revoked", (row) => { row.revokedAt = NOW; }],
    ["nearly expired", (row) => { row.expiresAt = new Date(NOW.getTime() + KEEP_TOKEN_MIN_REMAINING_MS - 1); }],
    ["already expired", (row) => { row.expiresAt = new Date(NOW.getTime() - 1); }],
    ["with no expiry", (row) => { row.expiresAt = null; }],
    ["a Settings token", (row) => { row.scopes = ["JOB_CAPTURE"]; }]
  ];
  for (const [name, change] of cases) {
    const client = fakePrisma();
    const held = await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
    change(client.rows[0]);
    const response = await handlers(client).POST(postWithToken(held.token));
    assert.equal(response.status, 201, name);
    const body = await response.json() as { token: string };
    assert.notEqual(body.token, held.token, name);
    assert.equal(client.rows.length, 2, name);
  }
});

test("a kept token is answered no-store, an unknown or malformed one mints as before, and no cookie is still signed out", async () => {
  const client = fakePrisma();
  const held = await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  const kept = await handlers(client).POST(postWithToken(held.token));
  assert.equal(kept.status, 200);
  assert.match(kept.headers.get("cache-control") ?? "", /no-store/);
  for (const presented of ["jmc_never_issued", "not-a-token"]) {
    const response = await handlers(client).POST(postWithToken(presented));
    assert.equal(response.status, 201, presented);
  }
  const malformed = new NextRequest("http://localhost/api/browser-extension/session", {
    method: "POST",
    headers: new Headers({ origin: EXTENSION_ORIGIN, authorization: "Basic abc" })
  });
  assert.equal((await handlers(client).POST(malformed)).status, 201);
  assert.equal((await handlers(client, null).POST(postWithToken(held.token))).status, 401, "a token alone never signs in");
});

test("DELETE revokes only the presented token", async () => {
  const client = fakePrisma([], { "user-a": "a@example.com" });
  const first = await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  const response = await handlers(client).DELETE(new NextRequest("http://localhost/api/browser-extension/session", {
    method: "DELETE",
    headers: { authorization: `Bearer ${first.token}` }
  }));
  assert.equal(response.status, 200);
  const revoked = client.rows.filter((row) => row.revokedAt !== null);
  assert.equal(revoked.length, 1);
  assert.equal(revoked[0].tokenHash, hashBrowserToken(first.token));
});

test("a token resolves only with its scope, while live, for an allowed account", async () => {
  const client = fakePrisma([], { "user-a": "a@example.com" });
  const minted = await mintExtensionSessionToken({ prismaClient: client as never, now: () => NOW }, "user-a");
  const request = (token: string) => new Request("http://localhost/x", { headers: { authorization: `Bearer ${token}` } });
  const deps = { prismaClient: client as never, now: () => NOW, checkRateLimit: async () => {}, env: {} };

  const record = await resolveBrowserToken(request(minted.token), APPLICATION_RUN_FILL_SCOPE, deps);
  assert.equal(record.userId, "user-a");

  await assert.rejects(resolveBrowserToken(request(minted.token), "APPLICATION_ANSWERS_READ", deps), { status: 401 });
  await assert.rejects(resolveBrowserToken(request("jmc_unknown"), APPLICATION_RUN_FILL_SCOPE, deps), { status: 401 });
  await assert.rejects(resolveBrowserToken(request("aet_wrongkind"), APPLICATION_RUN_FILL_SCOPE, deps), { status: 401 });

  await assert.rejects(
    resolveBrowserToken(request(minted.token), APPLICATION_RUN_FILL_SCOPE, { ...deps, now: () => new Date(NOW.getTime() + EXTENSION_TOKEN_TTL_MS) }),
    { status: 401 }
  );

  await assert.rejects(
    resolveBrowserToken(request(minted.token), APPLICATION_RUN_FILL_SCOPE, { ...deps, env: { AUTH_ALLOWED_EMAILS: "owner@example.com" } }),
    { status: 401 }
  );

  client.rows.at(-1)!.revokedAt = NOW;
  await assert.rejects(resolveBrowserToken(request(minted.token), APPLICATION_RUN_FILL_SCOPE, deps), { status: 401 });
});

test("the Settings token form never grants APPLICATION_RUN_FILL", async () => {
  const { browserCaptureScopes } = await import("@/lib/security/browser-capture-token");
  assert.deepEqual([...browserCaptureScopes], ["JOB_CAPTURE", "APPLICATION_ANSWERS_READ"]);
  const { readFile } = await import("node:fs/promises");
  const source = await readFile("app/api/browser-capture/tokens/route.ts", "utf8");
  assert.ok(!source.includes("APPLICATION_RUN_FILL"));
  assert.ok(!source.includes("extensionOnlyScopes"));
});
