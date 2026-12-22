import { NextRequest, NextResponse } from "next/server";

import { PublicApiError } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import {
  APPLICATION_RUN_FILL_SCOPE,
  readBearerBrowserToken,
  resolveBrowserToken,
  type ResolveBrowserTokenDependencies
} from "@/lib/security/browser-capture-token";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  allowedExtensionOrigins,
  keptExtensionTokenExpiry,
  mintExtensionSessionToken,
  type ExtensionSessionTokenDependencies
} from "@/lib/browser-extension/session-token";
import { apiErrorResponse, requireUserId } from "@/lib/user-context";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type SessionPrisma = ExtensionSessionTokenDependencies["prismaClient"] &
  ResolveBrowserTokenDependencies["prismaClient"] & {
    browserCaptureToken: {
      updateMany(args: {
        where: { id: string; userId: string; revokedAt: null };
        data: { revokedAt: Date };
      }): Promise<{ count: number }>;
    };
    auditLog: {
      create(args: {
        data: { userId: string; action: string; resource: string; resourceId: string; metadata: Record<string, unknown> };
      }): Promise<unknown>;
    };
  };

export type BrowserExtensionSessionDependencies = {
  prismaClient: SessionPrisma;
  now(): Date;
  env: NodeJS.ProcessEnv | Record<string, string | undefined>;
  requireUserId(): Promise<string>;
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<void>;
};

function withNoStore(response: NextResponse) {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export function createBrowserExtensionSessionHandlers(dependencies: BrowserExtensionSessionDependencies) {
  return {
    // Signs the extension in from the browser's own Apply Pilot cookie. Only the extension's own
    // origin may ask (web pages cannot set Origin to chrome-extension://), and no CORS grant is
    // given to any web origin.
    async POST(request: NextRequest) {
      try {
        const origin = request.headers.get("origin");
        if (!origin || !allowedExtensionOrigins(dependencies.env).has(origin)) {
          throw new PublicApiError("Only the Apply Pilot extension can sign in here.", 403, {
            code: "EXTENSION_ORIGIN_REFUSED"
          });
        }
        const userId = await dependencies.requireUserId();
        await dependencies.checkRateLimit(`browser-extension:session:${userId}`, 10, 60_000);
        // The token this browser already holds, if it is still this account's: kept, not replaced.
        const presented = readBearerBrowserToken(request);
        const keptUntil = presented ? await keptExtensionTokenExpiry(dependencies, presented, userId) : null;
        if (presented && keptUntil) {
          return NextResponse.json({ token: presented, expiresAt: keptUntil.toISOString() }, { status: 200, headers: NO_STORE });
        }
        const minted = await mintExtensionSessionToken(dependencies, userId);
        return NextResponse.json(
          { token: minted.token, expiresAt: minted.expiresAt.toISOString() },
          { status: 201, headers: NO_STORE }
        );
      } catch (error) {
        return withNoStore(apiErrorResponse(error));
      }
    },

    // The extension's "Sign out": revokes only the token presented.
    async DELETE(request: NextRequest) {
      try {
        const record = await resolveBrowserToken(request, APPLICATION_RUN_FILL_SCOPE, {
          prismaClient: dependencies.prismaClient,
          now: dependencies.now,
          checkRateLimit: dependencies.checkRateLimit,
          env: dependencies.env
        });
        const now = dependencies.now();
        await dependencies.prismaClient.browserCaptureToken.updateMany({
          where: { id: record.id, userId: record.userId, revokedAt: null },
          data: { revokedAt: now }
        });
        await dependencies.prismaClient.auditLog.create({
          data: {
            userId: record.userId,
            action: "browser-extension-session.revoke",
            resource: "BrowserCaptureToken",
            resourceId: record.id,
            metadata: {}
          }
        });
        return NextResponse.json({ revoked: true }, { headers: NO_STORE });
      } catch (error) {
        return withNoStore(apiErrorResponse(error));
      }
    }
  };
}

const handlers = createBrowserExtensionSessionHandlers({
  prismaClient: prisma as unknown as SessionPrisma,
  now: () => new Date(),
  env: process.env,
  requireUserId,
  checkRateLimit
});

export const POST = handlers.POST;
export const DELETE = handlers.DELETE;
