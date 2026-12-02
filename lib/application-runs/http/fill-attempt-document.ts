import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { issueFillAttemptDocument } from "@/lib/application-runs/fill-attempt-document";
import {
  requireApplicationRunUserId,
  type RequireApplicationRunUserId
} from "@/lib/application-runs/http/run-actor";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { apiErrorResponse } from "@/lib/user-context";

// QA-2c: the companion (and, next, the extension) fetches the approved résumé or cover letter
// for one acquired file field of its own live Fill attempt. The bytes are in the JSON body
// only: never in a URL, a redirect or a cache.

const NO_STORE = { "Cache-Control": "no-store" } as const;

const pathSchema = z.object({
  id: z.string().cuid(),
  fieldKey: z.string().regex(/^[a-f0-9]{64}$/)
}).strict();
const querySchema = z.object({ attempt: z.string().uuid() }).strict();

type FillAttemptDocumentRouteDependencies = {
  requireUserId: RequireApplicationRunUserId;
  checkRateLimit: typeof checkRateLimit;
  issueFillAttemptDocument: typeof issueFillAttemptDocument;
};

type RouteContext = { params: Promise<{ id: string; fieldKey: string }> };

export function createFillAttemptDocumentRouteHandlers(dependencies: FillAttemptDocumentRouteDependencies) {
  return {
    async GET(request: NextRequest, context: RouteContext) {
      try {
        const userId = await dependencies.requireUserId(request);
        const { id: runId, fieldKey } = pathSchema.parse(await context.params);
        const { attempt } = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams.entries()));
        await dependencies.checkRateLimit(`application-runs:fill-attempt:document:${userId}`, 20, 60_000);
        const document = await dependencies.issueFillAttemptDocument({
          userId,
          runId,
          fillAttemptId: attempt,
          normalizedFieldKey: fieldKey
        });
        return NextResponse.json(document, { headers: NO_STORE });
      } catch (error) {
        const response = apiErrorResponse(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
    }
  };
}

const handlers = createFillAttemptDocumentRouteHandlers({
  requireUserId: requireApplicationRunUserId,
  checkRateLimit,
  issueFillAttemptDocument
});

export const GET = handlers.GET;
