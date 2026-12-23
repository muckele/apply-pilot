import { NextRequest } from "next/server";

import { cuidPathIdSchema } from "@/lib/application-runs/contracts";
import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { verifyApplyTicket } from "@/lib/browser-extension/apply-ticket";
import type { ExtensionRunPrisma } from "@/lib/browser-extension/http/run-lookup";
import { EXTENSION_RUN_SELECT } from "@/lib/browser-extension/http/run-lookup";
import { prisma } from "@/lib/prisma";
import { requireUserId as requireSessionUserId, UnauthorizedError } from "@/lib/user-context";

// GET /apply-go/<runId>?t=<ticket>: the Apply button's link. It opens the run's exact employer
// form through a page on Apply Pilot's own origin, which is how the extension (if installed)
// learns which run the new tab belongs to. No script, no referrer: the employer sees neither
// the run ID nor Apply Pilot.

type Dependencies = {
  requireUserId(): Promise<string>;
  prismaClient: ExtensionRunPrisma;
  secret(): string;
  now(): Date;
};

type RouteContext = { params: Promise<{ runId: string }> };

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex"
} as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function page(status: number, title: string, body: string, refreshTo?: string): Response {
  const refresh = refreshTo
    ? `<meta http-equiv="refresh" content="0;url=${escapeHtml(refreshTo)}">`
    : "";
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">${refresh}` +
      `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>` +
      `<style>body{font:16px/1.5 system-ui,sans-serif;margin:3rem auto;max-width:32rem;padding:0 1rem;color:#0f172a}</style>` +
      `</head><body>${body}</body></html>`,
    { status, headers: SECURITY_HEADERS }
  );
}

export function createApplyGoHandlers(dependencies: Dependencies) {
  return {
    async GET(request: NextRequest, context: RouteContext) {
      let userId: string;
      try {
        userId = await dependencies.requireUserId();
      } catch (error) {
        if (error instanceof UnauthorizedError) {
          return page(401, "Sign in to Apply Pilot", "<p>Sign in to Apply Pilot, then press Apply again.</p>");
        }
        throw error;
      }

      const { runId: rawRunId } = await context.params;
      const parsedRunId = cuidPathIdSchema.safeParse(rawRunId);
      const run = parsedRunId.success
        ? await dependencies.prismaClient.applicationRun.findFirst({
            where: { id: parsedRunId.data, userId },
            select: EXTENSION_RUN_SELECT
          })
        : null;
      if (!run) {
        return page(404, "Apply link not found", "<p>This Apply link isn't for your account.</p>");
      }

      if (!verifyApplyTicket({
        secret: dependencies.secret(),
        userId,
        runId: run.id,
        ticket: request.nextUrl.searchParams.get("t"),
        now: dependencies.now()
      })) {
        return page(403, "Apply link expired", "<p>This Apply link has expired. Go back to the job's Apply page, refresh it, then press Apply again.</p>");
      }

      const target = parseExecutionTargetUrl(run.applyUrlSnapshot);
      if (!target || target.host !== run.applyHost) {
        return page(409, "Application link unavailable", "<p>This job's application link isn't a safe https address, so Apply Pilot won't open it.</p>");
      }

      const href = target.url.toString();
      return page(
        200,
        "Opening the application…",
        `<p>Opening the employer's application form…</p><p><a href="${escapeHtml(href)}" rel="noreferrer">Open it</a> if nothing happens.</p>`,
        href
      );
    }
  };
}

const handlers = createApplyGoHandlers({
  requireUserId: requireSessionUserId,
  prismaClient: prisma as unknown as ExtensionRunPrisma,
  secret: () => process.env.AUTH_SECRET ?? "",
  now: () => new Date()
});

export const GET = handlers.GET;
