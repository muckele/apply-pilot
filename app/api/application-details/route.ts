import { NextRequest, NextResponse } from "next/server";

import { applicationDetailsPageInputSchema } from "@/lib/application-details-answers";
import { loadApplicationDetailsPage, saveApplicationDetailsPage } from "@/lib/application-details-store";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { apiErrorResponse, requireUserId } from "@/lib/user-context";

export async function GET() {
  try {
    const userId = await requireUserId();
    return NextResponse.json(await loadApplicationDetailsPage(userId));
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// Saving is the applicant's confirmation that Fill may use these values (D034), including where
// they live and their work eligibility, saved as the sign-up's own rows (D039, 2026-12-04).
export async function PUT(request: NextRequest) {
  try {
    const userId = await requireUserId();
    await checkRateLimit(`application-details:save:${userId}`, 20, 60_000);
    const input = applicationDetailsPageInputSchema.parse(await request.json());
    return NextResponse.json(await saveApplicationDetailsPage(userId, input));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
