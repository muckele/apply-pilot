import { NextRequest, NextResponse } from "next/server";

import { createApplicationRunBodySchema } from "@/lib/application-runs/contracts";
import { createApplicationRun } from "@/lib/application-runs/service";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { assertTesterCanStartApplication } from "@/lib/tester-limit/service";
import { apiErrorResponse, requireUserId } from "@/lib/user-context";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type ApplicationRunsRouteDependencies = {
  requireUserId: typeof requireUserId;
  checkRateLimit: typeof checkRateLimit;
  createApplicationRun: typeof createApplicationRun;
  /** The tester limit (lib/tester-limit): refuses a new application while paused or finished. */
  assertTesterCanStartApplication: (userId: string, input: { applicationId: string; idempotencyKey: string }) => Promise<void>;
};

export function createApplicationRunsRouteHandlers(dependencies: ApplicationRunsRouteDependencies) {
  return {
    async POST(request: NextRequest) {
      try {
        const userId = await dependencies.requireUserId();
        const input = createApplicationRunBodySchema.parse(await request.json());
        await dependencies.checkRateLimit(`application-runs:create:${userId}`, 20, 60_000);
        await dependencies.assertTesterCanStartApplication(userId, input);
        const result = await dependencies.createApplicationRun(userId, input);
        return NextResponse.json(result, {
          status: result.replayed ? 200 : 201,
          headers: NO_STORE
        });
      } catch (error) {
        const response = apiErrorResponse(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
    }
  };
}

const handlers = createApplicationRunsRouteHandlers({
  requireUserId,
  checkRateLimit,
  createApplicationRun,
  assertTesterCanStartApplication: (userId, input) => assertTesterCanStartApplication(userId, input)
});

export const POST = handlers.POST;
