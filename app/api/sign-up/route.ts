import { NextRequest, NextResponse } from "next/server";

import { checkRateLimit } from "@/lib/security/rate-limit";
import { signUpSaveSchema } from "@/lib/sign-up/answers";
import { loadSignUpState, saveSignUpScreen } from "@/lib/sign-up/store";
import { apiErrorResponse, requireUserId } from "@/lib/user-context";

const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" } as const;

// The signed-in person's sign-up state, read again after the résumé parse changes it.
export async function GET() {
  try {
    const userId = await requireUserId();
    return NextResponse.json({ state: await loadSignUpState(userId) }, { headers: PRIVATE_NO_STORE });
  } catch (error) {
    const response = apiErrorResponse(error);
    response.headers.set("Cache-Control", PRIVATE_NO_STORE["Cache-Control"]);
    return response;
  }
}

// Saves one sign-up screen's answer as soon as it is given.
export async function PATCH(request: NextRequest) {
  try {
    const userId = await requireUserId();
    const input = signUpSaveSchema.parse(await request.json());
    // The screen position is saved on every move; it has its own budget so it never uses up the
    // answers' budget.
    if (input.screen === "step") await checkRateLimit(`sign-up:step:${userId}`, 120, 60_000);
    else await checkRateLimit(`sign-up:save:${userId}`, 60, 60_000);
    const result = await saveSignUpScreen(userId, input);
    return NextResponse.json(result, { headers: PRIVATE_NO_STORE });
  } catch (error) {
    const response = apiErrorResponse(error);
    response.headers.set("Cache-Control", PRIVATE_NO_STORE["Cache-Control"]);
    return response;
  }
}
