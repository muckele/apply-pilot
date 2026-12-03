import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { PublicApiError } from "@/lib/api-errors";
import { issueFillAttemptDocument } from "@/lib/application-runs/fill-attempt-document";
import {
  isFillDocumentArtifactType,
  isFillDocumentFileName
} from "@/lib/application-runs/fill-document-delivery";
import {
  requireApplicationRunActor,
  type ApplicationRunActor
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

// Who may fetch a document: the companion, signed in with the browser session, and the
// extension, with its own APPLICATION_RUN_FILL token (QA-2c, part 2).
const DOCUMENT_ACTOR_KINDS: ReadonlySet<ApplicationRunActor["kind"]> = new Set(["SESSION", "EXTENSION"]);

type FillAttemptDocumentRouteDependencies = {
  requireActor: (request: Request) => Promise<ApplicationRunActor>;
  checkRateLimit: typeof checkRateLimit;
  issueFillAttemptDocument: typeof issueFillAttemptDocument;
};

type RouteContext = { params: Promise<{ id: string; fieldKey: string }> };

export function createFillAttemptDocumentRouteHandlers(dependencies: FillAttemptDocumentRouteDependencies) {
  return {
    async GET(request: NextRequest, context: RouteContext) {
      try {
        const actor = await dependencies.requireActor(request);
        if (!DOCUMENT_ACTOR_KINDS.has(actor.kind)) {
          throw new PublicApiError("Fill is not allowed by the current automation policy.", 403, { code: "FILL_POLICY_DENIED" });
        }
        const userId = actor.userId;
        const { id: runId, fieldKey } = pathSchema.parse(await context.params);
        const { attempt } = querySchema.parse(Object.fromEntries(request.nextUrl.searchParams.entries()));
        await dependencies.checkRateLimit(`application-runs:fill-attempt:document:${userId}`, 20, 60_000);
        const document = await dependencies.issueFillAttemptDocument({
          userId,
          runId,
          fillAttemptId: attempt,
          normalizedFieldKey: fieldKey,
          actorKind: actor.kind,
          tokenId: actor.tokenId
        });
        // Redundant defence: the service already checked the name inside its transaction. The
        // applicant-named file must pass the one strict pattern for its own document type.
        if (
          !isFillDocumentArtifactType(document?.artifactType) ||
          !isFillDocumentFileName(document.fileName, document.artifactType)
        ) {
          throw new PublicApiError("The document is unavailable.", 500, { code: "FILL_INTERNAL" });
        }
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
  requireActor: requireApplicationRunActor,
  checkRateLimit,
  issueFillAttemptDocument
});

export const GET = handlers.GET;
