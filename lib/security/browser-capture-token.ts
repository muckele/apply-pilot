import { createHash, randomBytes } from "node:crypto";

import { PublicApiError } from "@/lib/api-errors";
import { isEmailAllowedForAuth } from "@/lib/auth-access";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/security/rate-limit";

// Scopes the Settings token form may grant. APPLICATION_RUN_FILL is deliberately not here: only
// the extension's own sign-in (lib/browser-extension/session-token.ts) mints it.
export const browserCaptureScopes = ["JOB_CAPTURE", "APPLICATION_ANSWERS_READ"] as const;
export type BrowserCaptureScope = (typeof browserCaptureScopes)[number];

export const APPLICATION_RUN_FILL_SCOPE = "APPLICATION_RUN_FILL" as const;
export const extensionOnlyScopes = [APPLICATION_RUN_FILL_SCOPE] as const;
export type BrowserTokenScope = BrowserCaptureScope | (typeof extensionOnlyScopes)[number];

export function hashBrowserToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function createBrowserCaptureToken() {
  const token = `jmc_${randomBytes(32).toString("base64url")}`;
  return {
    token,
    tokenHash: hashBrowserToken(token),
    tokenPrefix: `${token.slice(0, 12)}...`
  };
}

export function readBearerBrowserToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization === null) return null;
  const [scheme, token] = authorization.split(/\s+/, 2);
  if (scheme?.toLowerCase() !== "bearer" || !token?.startsWith("jmc_")) return "";
  return token;
}

type BrowserTokenPrisma = {
  browserCaptureToken: {
    findUnique(args: {
      where: { tokenHash: string };
      include: { user: { select: { email: true } } };
    }): Promise<{
      id: string;
      userId: string;
      scopes: string[];
      expiresAt: Date | null;
      revokedAt: Date | null;
      user: { email: string | null };
    } | null>;
    update(args: { where: { id: string }; data: { lastUsedAt: Date } }): Promise<unknown>;
  };
};

export type ResolveBrowserTokenDependencies = {
  prismaClient: BrowserTokenPrisma;
  now(): Date;
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<void>;
  env: Parameters<typeof isEmailAllowedForAuth>[1];
};

function invalidToken() {
  return new PublicApiError("This browser capture token is invalid, expired, or missing permission.", 401);
}

export async function resolveBrowserToken(
  request: Request,
  scope: BrowserTokenScope,
  dependencies: ResolveBrowserTokenDependencies
) {
  const token = readBearerBrowserToken(request);
  if (!token) throw new PublicApiError("A valid browser capture token is required.", 401);

  const record = await dependencies.prismaClient.browserCaptureToken.findUnique({
    where: { tokenHash: hashBrowserToken(token) },
    include: { user: { select: { email: true } } }
  });
  const now = dependencies.now();

  if (
    !record ||
    record.revokedAt ||
    (record.expiresAt && record.expiresAt.getTime() <= now.getTime()) ||
    !record.scopes.includes(scope) ||
    !isEmailAllowedForAuth(record.user.email, dependencies.env)
  ) {
    throw invalidToken();
  }

  await dependencies.checkRateLimit(`browser-capture:${record.id}`, 60, 60_000);
  await dependencies.prismaClient.browserCaptureToken.update({
    where: { id: record.id },
    data: { lastUsedAt: now }
  });

  return record;
}

export async function requireBrowserCaptureToken(request: Request, scope: BrowserTokenScope) {
  return resolveBrowserToken(request, scope, {
    prismaClient: prisma as unknown as BrowserTokenPrisma,
    now: () => new Date(),
    checkRateLimit,
    env: process.env
  });
}

export function browserCaptureCorsHeaders(request: Request) {
  const origin = request.headers.get("origin");
  const headers = new Headers({
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-max-age": "600",
    vary: "Origin"
  });

  if (origin?.startsWith("chrome-extension://")) {
    headers.set("access-control-allow-origin", origin);
  }

  return headers;
}
