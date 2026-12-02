import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { PublicApiError } from "@/lib/api-errors";
import { cuidPathIdSchema } from "@/lib/application-runs/contracts";
import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { requireApplicationRunUserId, type RequireApplicationRunUserId } from "@/lib/application-runs/http/run-actor";
import { verifyApplyTicket } from "@/lib/browser-extension/apply-ticket";
import { findOwnedExtensionRun, type ExtensionRunPrisma } from "@/lib/browser-extension/http/run-lookup";
import { isSupportedApplicationHost } from "@/lib/browser-extension/targets";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { apiErrorResponse } from "@/lib/user-context";

const NO_STORE = { "Cache-Control": "no-store" } as const;

const bodySchema = z.object({ runId: cuidPathIdSchema, ticket: z.string().max(80) }).strict();

type Dependencies = {
  requireUserId: RequireApplicationRunUserId;
  checkRateLimit(key: string, limit: number, windowMs: number): Promise<void>;
  prismaClient: ExtensionRunPrisma;
  secret(): string;
  now(): Date;
};

// The extension saw the user's own tab open an Apply link. It confirms the press here: the
// ticket must be the one Apply Pilot rendered for this token's own user and run.
export function createExtensionAppliesHandlers(dependencies: Dependencies) {
  return {
    async POST(request: NextRequest) {
      try {
        const userId = await dependencies.requireUserId(request);
        await dependencies.checkRateLimit(`browser-extension:applies:${userId}`, 30, 60_000);
        const body = bodySchema.parse(await request.json());
        const run = await findOwnedExtensionRun(dependencies.prismaClient, userId, body.runId);
        if (!verifyApplyTicket({
          secret: dependencies.secret(),
          userId,
          runId: run.id,
          ticket: body.ticket,
          now: dependencies.now()
        })) {
          throw new PublicApiError("This Apply link has expired. Press Apply again.", 403, {
            code: "APPLY_TICKET_INVALID"
          });
        }
        const target = parseExecutionTargetUrl(run.applyUrlSnapshot);
        if (!target || target.host !== run.applyHost || !isSupportedApplicationHost(target.host)) {
          throw new PublicApiError("Apply Pilot can fill forms on Greenhouse, Lever and Ashby only.", 409, {
            code: "RUN_HOST_UNSUPPORTED"
          });
        }
        return NextResponse.json({
          run: {
            id: run.id,
            state: run.state,
            stateVersion: run.stateVersion,
            applyUrl: target.url.toString(),
            applyHost: target.host,
            formInspectionVersion: run.currentFormInspectionVersion,
            answerPacketVersion: run.currentAnswerPacketVersion,
            jobTitle: run.jobPosting.title,
            company: run.jobPosting.company,
            // The verified press. The extension's form read carries it back as the user's consent
            // to draft the form's written questions (QA-3, http/form-inspection.ts).
            applyTicket: body.ticket
          }
        }, { headers: NO_STORE });
      } catch (error) {
        const response = apiErrorResponse(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
    }
  };
}

const handlers = createExtensionAppliesHandlers({
  requireUserId: requireApplicationRunUserId,
  checkRateLimit,
  prismaClient: prisma as unknown as ExtensionRunPrisma,
  secret: () => process.env.AUTH_SECRET ?? "",
  now: () => new Date()
});

export const POST = handlers.POST;
