import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { PublicApiError } from "@/lib/api-errors";
import {
  assertApplicationJsonContentType,
  readBoundedApplicationRunPacketJson
} from "@/lib/application-runs/answer-packet-api";
import { applicationRunPathSchema } from "@/lib/application-runs/contracts";
import { requireApplicationRunUserId, type RequireApplicationRunUserId } from "@/lib/application-runs/http/run-actor";
import { buildExtensionWriterBindings } from "@/lib/browser-extension/writer-bindings";
import { findOwnedExtensionRun, type ExtensionRunPrisma } from "@/lib/browser-extension/http/run-lookup";
import { isExactRunTarget } from "@/lib/browser-extension/targets";
import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { apiErrorResponse } from "@/lib/user-context";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const bodySchema = z
  .object({
    observedUrl: z.string().max(4096),
    inspectionReport: z.unknown()
  })
  .strict();

type Dependencies = {
  requireUserId: RequireApplicationRunUserId;
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<void>;
  prismaClient: ExtensionRunPrisma;
};

type RouteContext = { params: Promise<{ id: string }> };

export function createExtensionWriterBindingsHandlers(dependencies: Dependencies) {
  return {
    async POST(request: NextRequest, context: RouteContext) {
      try {
        const userId = await dependencies.requireUserId(request);
        const { id: runId } = applicationRunPathSchema.parse(await context.params);
        await dependencies.checkRateLimit(`browser-extension:writer-bindings:${userId}`, 20, 60_000);
        assertApplicationJsonContentType(request);
        const body = bodySchema.parse(await readBoundedApplicationRunPacketJson(request));
        const run = await findOwnedExtensionRun(dependencies.prismaClient, userId, runId);
        const target = parseExecutionTargetUrl(run.applyUrlSnapshot);
        if (!target || target.host !== run.applyHost || !isExactRunTarget(body.observedUrl, run.applyUrlSnapshot)) {
          throw new PublicApiError("This page is not the run's own application form.", 409, {
            code: "RUN_TARGET_MISMATCH"
          });
        }
        const result = await buildExtensionWriterBindings({
          report: body.inspectionReport,
          authoritativeApplyHost: target.host
        });
        return NextResponse.json(result, { headers: NO_STORE });
      } catch (error) {
        const response = apiErrorResponse(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
    }
  };
}

const handlers = createExtensionWriterBindingsHandlers({
  requireUserId: requireApplicationRunUserId,
  checkRateLimit,
  prismaClient: prisma as unknown as ExtensionRunPrisma
});

export const POST = handlers.POST;
