import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/security/rate-limit";
import { listSignUpMatches, runSignUpDiscoveryBatch } from "@/lib/sign-up/discovery";
import { assertTesterCanSearch } from "@/lib/tester-limit/service";
import { apiErrorResponse, requireUserId } from "@/lib/user-context";

const PRIVATE_NO_STORE = { "Cache-Control": "private, no-store" } as const;

function withNoStore(response: NextResponse) {
  response.headers.set("Cache-Control", PRIVATE_NO_STORE["Cache-Control"]);
  return response;
}

const batchSchema = z.object({ offset: z.number().int().min(0).max(1_000) });

// Checks the next few public company boards for the person's roles, then returns the real count.
export async function POST(request: NextRequest) {
  try {
    const userId = await requireUserId();
    await checkRateLimit(`sign-up:matches:${userId}`, 20, 60_000);
    await assertTesterCanSearch(userId);
    const { offset } = batchSchema.parse(await request.json());
    return NextResponse.json(await runSignUpDiscoveryBatch(userId, { offset }), { headers: PRIVATE_NO_STORE });
  } catch (error) {
    return withNoStore(apiErrorResponse(error));
  }
}

// The person's best matching jobs, for the last screen.
export async function GET(request: NextRequest) {
  try {
    const userId = await requireUserId();
    const limit = z.coerce.number().int().min(1).max(10).catch(5).parse(request.nextUrl.searchParams.get("limit"));
    return NextResponse.json(await listSignUpMatches(userId, limit), { headers: PRIVATE_NO_STORE });
  } catch (error) {
    return withNoStore(apiErrorResponse(error));
  }
}
