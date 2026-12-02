import {
  APPLICATION_RUN_FILL_SCOPE,
  requireBrowserCaptureToken
} from "@/lib/security/browser-capture-token";
import { requireUserId } from "@/lib/user-context";

// Who is calling a run route: the signed-in browser session, or the Apply Pilot extension with
// its APPLICATION_RUN_FILL token. Either way the caller is reduced to one userId, and every run
// service already scopes its queries to { id: runId, userId }, so another user's run is a 404.
//
// `kind` reaches acquireFillAttempt (QA-5): an EXTENSION Fill drops the companion-era gates
// (re-approving the user's own saved answers, the Assisted Fill switch, "runs once"); a SESSION
// Fill keeps every one.
export type ApplicationRunActor = Readonly<{
  userId: string;
  kind: "SESSION" | "EXTENSION";
  tokenId: string | null;
}>;

export type RequireApplicationRunUserId = (request: Request) => Promise<string>;

type ActorDependencies = {
  requireUserId(): Promise<string>;
  resolveExtensionToken(request: Request): Promise<{ id: string; userId: string }>;
};

export function createApplicationRunActorResolver(dependencies: ActorDependencies) {
  return async function resolveApplicationRunActor(request: Request): Promise<ApplicationRunActor> {
    // A request that presents any Authorization header is judged on that header alone. A bad or
    // under-scoped token is a 401; it never falls back to the cookie.
    if (request.headers.has("authorization")) {
      const record = await dependencies.resolveExtensionToken(request);
      return Object.freeze({ userId: record.userId, kind: "EXTENSION", tokenId: record.id });
    }
    return Object.freeze({ userId: await dependencies.requireUserId(), kind: "SESSION", tokenId: null });
  };
}

export const requireApplicationRunActor = createApplicationRunActorResolver({
  requireUserId,
  resolveExtensionToken: (request) => requireBrowserCaptureToken(request, APPLICATION_RUN_FILL_SCOPE)
});

export const requireApplicationRunUserId: RequireApplicationRunUserId = async (request) =>
  (await requireApplicationRunActor(request)).userId;
