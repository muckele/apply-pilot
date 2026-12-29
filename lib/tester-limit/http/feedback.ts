import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/security/rate-limit";
import { testerFeedbackBodySchema } from "@/lib/tester-limit/questions";
import { saveTesterFeedback, saveTesterFinalNote } from "@/lib/tester-limit/service";
import { apiErrorResponse, requireUserId } from "@/lib/user-context";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type TesterFeedbackRouteDependencies = {
  requireUserId: typeof requireUserId;
  checkRateLimit: typeof checkRateLimit;
  saveTesterFeedback: typeof saveTesterFeedback;
  saveTesterFinalNote: typeof saveTesterFinalNote;
};

// POST /api/tester-feedback: the tester feedback form (/feedback), or a finished tester's final note.
export function createTesterFeedbackRouteHandlers(dependencies: TesterFeedbackRouteDependencies) {
  return {
    async POST(request: NextRequest) {
      try {
        const userId = await dependencies.requireUserId();
        await dependencies.checkRateLimit(`tester-feedback:${userId}`, 10, 60_000);
        const body = testerFeedbackBodySchema.parse(await request.json());
        const result = body.form === "feedback"
          ? await dependencies.saveTesterFeedback(userId, body.answers)
          : await dependencies.saveTesterFinalNote(userId, body.finalNote);
        return NextResponse.json({ saved: true, ...result }, { headers: NO_STORE });
      } catch (error) {
        const response = apiErrorResponse(error);
        response.headers.set("Cache-Control", "no-store");
        return response;
      }
    }
  };
}

const handlers = createTesterFeedbackRouteHandlers({
  requireUserId,
  checkRateLimit,
  saveTesterFeedback: (userId, answers) => saveTesterFeedback(userId, answers),
  saveTesterFinalNote: (userId, finalNote) => saveTesterFinalNote(userId, finalNote)
});

export const POST = handlers.POST;
