import { NextRequest, NextResponse } from "next/server";

import {
  assertApplicationJsonContentType,
  readBoundedApplicationRunPacketJson,
  toPublicApplicationRunAnswerPacket
} from "@/lib/application-runs/answer-packet-api";
import {
  createApplicationRunAnswerPacketService,
  type publishFormInspectionAndAnswerPacket
} from "@/lib/application-runs/answer-packet-service";
import {
  applicationRunPathSchema,
  publishApplicationRunFormInspectionBodySchema
} from "@/lib/application-runs/contracts";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { requireApplicationRunActor, type ApplicationRunActor } from "@/lib/application-runs/http/run-actor";
import { draftWrittenAnswersForRun } from "@/lib/application-runs/written-answers";
import { verifyApplyTicket } from "@/lib/browser-extension/apply-ticket";
import { apiErrorResponse } from "@/lib/user-context";

const NO_STORE = { "Cache-Control": "no-store" } as const;

// The Apply ticket the extension was armed with (lib/browser-extension/apply-ticket.ts). On the
// extension's publish it stands for the user's Apply press.
export const APPLY_TICKET_HEADER = "x-apply-ticket";

type WrittenAnswersConsent = (input: { actor: ApplicationRunActor; runId: string; ticket: string | null }) => boolean;

// D039 decision 3 and the QA-3 follow-up, item 3: pressing Apply is the user's confirmation that
// the form's written questions, their résumé facts, the lines saved for this job and their saved
// experience answers that match a question go to Google Gemini to draft answers, at no extra
// charge; the Apply page says so beside the button (lib/apply-page/ai-data-copy.ts). The press is proved by the ticket Apply Pilot rendered on that
// page for this user and this run, so an extension token alone (stolen, or replayed by another
// page) can't spend the user's AI budget. A signed-in browser session (the companion) never
// carries it: its runs keep their own review and draft nothing here. The per-request ceiling, the
// monthly ledger and the 8-question limit still apply to every call.
export function createApplyPressWrittenAnswersConsent(input: Readonly<{ secret: () => string; now: () => Date }>): WrittenAnswersConsent {
  return ({ actor, runId, ticket }) =>
    actor.kind === "EXTENSION" &&
    ticket !== null &&
    verifyApplyTicket({ secret: input.secret(), userId: actor.userId, runId, ticket, now: input.now() });
}

type PublishApplicationRunFormInspectionRouteDependencies = {
  requireActor: (request: Request) => Promise<ApplicationRunActor>;
  checkRateLimit: typeof checkRateLimit;
  publishFormInspectionAndAnswerPacket: typeof publishFormInspectionAndAnswerPacket;
  // Omitted: no caller's publish ever drafts written answers.
  writtenAnswersConsent?: WrittenAnswersConsent;
};

type RouteContext = { params: Promise<{ id: string }> };

export function createPublishApplicationRunFormInspectionRouteHandlers(
  dependencies: PublishApplicationRunFormInspectionRouteDependencies
) {
  return {
    async POST(request: NextRequest, context: RouteContext) {
      try {
        const actor = await dependencies.requireActor(request);
        const userId = actor.userId;
        const { id: runId } = applicationRunPathSchema.parse(await context.params);
        await dependencies.checkRateLimit(
          `application-runs:form-inspection:publish:${userId}`,
          10,
          60_000
        );
        assertApplicationJsonContentType(request);
        const body = publishApplicationRunFormInspectionBodySchema.parse(
          await readBoundedApplicationRunPacketJson(request)
        );
        const consented = dependencies.writtenAnswersConsent?.({
          actor,
          runId,
          ticket: request.headers.get(APPLY_TICKET_HEADER)
        });
        const result = await dependencies.publishFormInspectionAndAnswerPacket({
          userId,
          runId,
          expectedStateVersion: body.expectedStateVersion,
          expectedFormInspectionVersion: body.expectedFormInspectionVersion,
          expectedAnswerPacketVersion: body.expectedAnswerPacketVersion,
          observedUrl: body.observedUrl,
          inspectionReport: body.inspectionReport,
          ...(consented ? { writtenAnswers: { highCostConfirmed: true, dataSharingConfirmed: true } } : {})
        });
        return NextResponse.json(
          {
            replayed: result.replayed,
            run: {
              id: result.runId,
              state: result.state,
              stateVersion: result.stateVersion
            },
            current: toPublicApplicationRunAnswerPacket(result.packet),
            writtenAnswers: result.writtenAnswers ?? null
          },
          { status: result.replayed ? 200 : 201, headers: NO_STORE }
        );
      } catch (error) {
        const response = apiErrorResponse(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
    }
  };
}

// The packet builder with the Gemini drafter handed in (the builder itself never imports AI code).
const { publishFormInspectionAndAnswerPacket: publishWithWrittenAnswers } = createApplicationRunAnswerPacketService({
  draftWrittenAnswers: draftWrittenAnswersForRun
});

const handlers = createPublishApplicationRunFormInspectionRouteHandlers({
  requireActor: requireApplicationRunActor,
  checkRateLimit,
  publishFormInspectionAndAnswerPacket: publishWithWrittenAnswers,
  writtenAnswersConsent: createApplyPressWrittenAnswersConsent({
    secret: () => process.env.AUTH_SECRET ?? "",
    now: () => new Date()
  })
});

export const POST = handlers.POST;
