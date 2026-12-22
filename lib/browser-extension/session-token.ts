import {
  APPLICATION_RUN_FILL_SCOPE,
  createBrowserCaptureToken,
  hashBrowserToken,
  type ResolveBrowserTokenDependencies
} from "@/lib/security/browser-capture-token";

// The Apply Pilot extension signs in from the browser's own Apply Pilot session: no codes, no
// pasted tokens. What it gets is an ordinary BrowserCaptureToken row with one extra scope that
// the Settings token form never grants.

export const EXTENSION_TOKEN_NAME = "Apply Pilot extension";
export const EXTENSION_TOKEN_SCOPES = ["JOB_CAPTURE", APPLICATION_RUN_FILL_SCOPE] as const;
// Hard constant: a longer lifetime must be a reviewed code change, not configuration.
export const EXTENSION_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
export const MAX_ACTIVE_EXTENSION_TOKENS = 3;

// Derived from the public `key` in browser-extension/manifest.json (a test checks it), so a copy
// installed by hand keeps one ID on every machine. The Chrome Web Store gives its copy another
// ID, added through APPLY_PILOT_EXTENSION_IDS before anyone can sign in from it.
export const UNPACKED_EXTENSION_ID = "pjhmhcgokpjogapiojdkeiljjifecnhd";

const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

export function allowedExtensionOrigins(env: Readonly<Record<string, string | undefined>>): ReadonlySet<string> {
  const ids = [
    UNPACKED_EXTENSION_ID,
    ...(env.APPLY_PILOT_EXTENSION_IDS ?? "").split(",").map((id) => id.trim())
  ].filter((id) => EXTENSION_ID_PATTERN.test(id));
  return new Set(ids.map((id) => `chrome-extension://${id}`));
}

type ExtensionTokenPrisma = {
  $transaction<T>(callback: (tx: ExtensionTokenTransaction) => Promise<T>): Promise<T>;
};

type ExtensionTokenTransaction = {
  browserCaptureToken: {
    findMany(args: {
      where: {
        userId: string;
        name: string;
        revokedAt: null;
        expiresAt: { gt: Date };
        scopes: { has: string };
      };
      orderBy: { createdAt: "desc" };
      select: { id: true };
    }): Promise<Array<{ id: string }>>;
    updateMany(args: {
      where: { id: { in: string[] }; userId: string; revokedAt: null };
      data: { revokedAt: Date };
    }): Promise<{ count: number }>;
    create(args: {
      data: {
        userId: string;
        name: string;
        tokenHash: string;
        tokenPrefix: string;
        scopes: string[];
        expiresAt: Date;
      };
      select: { id: true; expiresAt: true };
    }): Promise<{ id: string; expiresAt: Date | null }>;
  };
  auditLog: {
    create(args: {
      data: {
        userId: string;
        action: string;
        resource: string;
        resourceId: string;
        metadata: Record<string, unknown>;
      };
    }): Promise<unknown>;
  };
};

export type ExtensionSessionTokenDependencies = {
  prismaClient: ExtensionTokenPrisma;
  now(): Date;
};

export async function mintExtensionSessionToken(
  dependencies: ExtensionSessionTokenDependencies,
  userId: string
): Promise<{ token: string; expiresAt: Date; tokenId: string }> {
  const now = dependencies.now();
  const expiresAt = new Date(now.getTime() + EXTENSION_TOKEN_TTL_MS);
  const generated = createBrowserCaptureToken();

  const created = await dependencies.prismaClient.$transaction(async (tx) => {
    const live = await tx.browserCaptureToken.findMany({
      where: {
        userId,
        name: EXTENSION_TOKEN_NAME,
        revokedAt: null,
        expiresAt: { gt: now },
        scopes: { has: APPLICATION_RUN_FILL_SCOPE }
      },
      orderBy: { createdAt: "desc" },
      select: { id: true }
    });
    const superseded = live.slice(MAX_ACTIVE_EXTENSION_TOKENS - 1).map((row) => row.id);
    if (superseded.length > 0) {
      await tx.browserCaptureToken.updateMany({
        where: { id: { in: superseded }, userId, revokedAt: null },
        data: { revokedAt: now }
      });
    }

    const row = await tx.browserCaptureToken.create({
      data: {
        userId,
        name: EXTENSION_TOKEN_NAME,
        tokenHash: generated.tokenHash,
        tokenPrefix: generated.tokenPrefix,
        scopes: [...EXTENSION_TOKEN_SCOPES],
        expiresAt
      },
      select: { id: true, expiresAt: true }
    });

    await tx.auditLog.create({
      data: {
        userId,
        action: "browser-extension-session.create",
        resource: "BrowserCaptureToken",
        resourceId: row.id,
        metadata: {
          scopes: [...EXTENSION_TOKEN_SCOPES],
          expiresAt: expiresAt.toISOString(),
          supersededCount: superseded.length
        }
      }
    });

    return row;
  });

  return { token: generated.token, expiresAt, tokenId: created.id };
}

// How long a token must still have left for a sign-in to keep it rather than mint a new one.
export const KEEP_TOKEN_MIN_REMAINING_MS = 15 * 60 * 1000;

// A sign-in that presents the token this browser already holds keeps it, when it is the signed-in
// account's own live extension token with time left. Minting another would retire the account's
// oldest beyond three, signing its other browsers out. A token from another account, a revoked or
// nearly expired one, or a Settings token (never APPLICATION_RUN_FILL) is not kept: a new one is minted.
export async function keptExtensionTokenExpiry(
  dependencies: Readonly<{ prismaClient: ResolveBrowserTokenDependencies["prismaClient"]; now(): Date }>,
  token: string,
  userId: string
): Promise<Date | null> {
  const record = await dependencies.prismaClient.browserCaptureToken.findUnique({
    where: { tokenHash: hashBrowserToken(token) },
    include: { user: { select: { email: true } } }
  });
  if (
    !record ||
    record.userId !== userId ||
    record.revokedAt ||
    !record.expiresAt ||
    !record.scopes.includes(APPLICATION_RUN_FILL_SCOPE) ||
    record.expiresAt.getTime() - dependencies.now().getTime() < KEEP_TOKEN_MIN_REMAINING_MS
  ) {
    return null;
  }
  return record.expiresAt;
}
