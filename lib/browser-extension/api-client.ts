// Pure (fetch is injected): bundled into the extension's service worker, the only place the
// token ever lives. Content scripts and extension pages never call the API.

import { isAllowedAppOrigin } from "@/lib/browser-extension/app-origin";

export class ExtensionApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null, message: string) {
    super(message);
    this.name = "ExtensionApiError";
    this.status = status;
    this.code = code;
  }
}

export type TokenStore = {
  get(): Promise<string | null>;
  set(token: string, expiresAt: string): Promise<void>;
  clear(): Promise<void>;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type ArmedRun = Readonly<{
  id: string;
  state: string;
  stateVersion: number;
  applyUrl: string;
  applyHost: string;
  formInspectionVersion: number;
  answerPacketVersion: number;
  jobTitle: string;
  company: string;
  // The Apply press's ticket, echoed by `applies` once verified (QA-3).
  applyTicket?: string;
}>;

export { DEFAULT_APP_ORIGIN, isAllowedAppOrigin } from "@/lib/browser-extension/app-origin";

async function errorFrom(response: Response): Promise<ExtensionApiError> {
  const body = await response.json().catch(() => null) as { error?: unknown; code?: unknown } | null;
  return new ExtensionApiError(
    response.status,
    typeof body?.code === "string" ? body.code : null,
    typeof body?.error === "string" ? body.error : `Apply Pilot answered ${response.status}.`
  );
}

// The server answers 401 both to a signed-out browser and to an account that isn't on the invite
// list, and tells them apart only in words (lib/user-context.ts; a test keeps the two in step).
const NOT_INVITED_ANSWER = "Account is not approved for this private deployment";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export function createExtensionApiClient(input: Readonly<{
  appOrigin: string;
  fetch: FetchLike;
  tokenStore: TokenStore;
}>) {
  if (!isAllowedAppOrigin(input.appOrigin)) throw new Error("Unsupported Apply Pilot origin.");
  const origin = input.appOrigin;

  // fetch rejects only when no answer came back: offline, or Apply Pilot couldn't be reached.
  async function call(url: string, init: RequestInit): Promise<Response> {
    try {
      return await input.fetch(url, init);
    } catch {
      throw new ExtensionApiError(0, "UNREACHABLE", "Apply Pilot couldn't be reached.");
    }
  }

  // Signs in from the browser's Apply Pilot session. The token this browser already holds goes
  // along: Apply Pilot keeps it when it is still the signed-in account's, so a sign-in doesn't
  // retire the token another browser of the same account is using.
  async function mintToken(): Promise<string> {
    const current = await input.tokenStore.get();
    const response = await call(`${origin}/api/browser-extension/session`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      ...(current ? { headers: { authorization: `Bearer ${current}` } } : {})
    });
    if (response.status === 401) {
      const { message } = await errorFrom(response);
      throw new ExtensionApiError(401, message === NOT_INVITED_ANSWER ? "NOT_INVITED" : "SIGNED_OUT", message);
    }
    if (!response.ok) throw await errorFrom(response);
    const body = await response.json() as { token?: unknown; expiresAt?: unknown };
    if (typeof body.token !== "string" || !body.token.startsWith("jmc_") || typeof body.expiresAt !== "string") {
      throw new ExtensionApiError(502, null, "Apply Pilot returned an unexpected sign-in.");
    }
    await input.tokenStore.set(body.token, body.expiresAt);
    return body.token;
  }

  async function send(token: string, method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<Response> {
    return call(`${origin}${path}`, {
      method,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      headers: {
        ...extraHeaders,
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  }

  // A 401 means the token ran out or was revoked: mint one more from the browser session and
  // retry once. A second 401 is final.
  async function request<T>(method: string, path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
    let token = await input.tokenStore.get() ?? await mintToken();
    let response = await send(token, method, path, body, extraHeaders);
    if (response.status === 401) {
      await input.tokenStore.clear();
      token = await mintToken();
      response = await send(token, method, path, body, extraHeaders);
    }
    if (!response.ok) throw await errorFrom(response);
    return await response.json() as T;
  }

  const run = (runId: string) => `/api/application-runs/${encodeURIComponent(runId)}`;

  return {
    origin,
    mintToken,
    async signOut() {
      const token = await input.tokenStore.get();
      await input.tokenStore.clear();
      if (token) await send(token, "DELETE", "/api/browser-extension/session").catch(() => undefined);
    },
    // The token may be from before the website changed accounts. A saved job goes to whoever is
    // signed in there now, so each save checks the sign-in afresh (the same account keeps its token).
    async captureJob(job: Record<string, unknown>) {
      await mintToken();
      return request<{ job: { title: string; company: string }; path: string }>("POST", "/api/browser-capture", job);
    },
    // An application that isn't the token's account's may be the signed-in one's: ask once more as them.
    async applies(runId: string, ticket: string) {
      const press = () => request<{ run: ArmedRun }>("POST", "/api/browser-extension/applies", { runId, ticket });
      try {
        return await press();
      } catch (error) {
        if (!(error instanceof ExtensionApiError) || error.code !== "RUN_NOT_FOUND") throw error;
        await mintToken();
        return press();
      }
    },
    getRun: (runId: string) => request<{ run: { state: string; stateVersion: number } }>("GET", run(runId)),
    publishInspection: (runId: string, body: {
      expectedStateVersion: number;
      expectedFormInspectionVersion: number;
      expectedAnswerPacketVersion: number;
      observedUrl: string;
      inspectionReport: unknown;
    }, applyTicket?: string) => request<{ run: { id: string; state: string; stateVersion: number }; current: PublicPacket }>(
      "POST", `${run(runId)}/form-inspection`, body,
      // The press's ticket is the consent to draft the form's written answers with Gemini (QA-3).
      applyTicket ? { "x-apply-ticket": applyTicket } : undefined
    ),
    writerBindings: (runId: string, body: { observedUrl: string; inspectionReport: unknown }) =>
      request<{ formFingerprint: string; bindings: unknown[] }>(
        "POST", `/api/browser-extension/runs/${encodeURIComponent(runId)}/writer-bindings`, body
      ),
    // This build fetches and attaches the approved documents (QA-2c).
    acquireFill: (runId: string, expectedStateVersion: number) =>
      request<unknown>("POST", `${run(runId)}/fill-attempt`, { expectedStateVersion, attachDocuments: true }),
    // The approved résumé or cover letter for one acquired file field, during the live attempt.
    async fillDocument(runId: string, fillAttemptId: string, normalizedFieldKey: string) {
      if (!UUID.test(fillAttemptId) || !SHA256.test(normalizedFieldKey)) {
        throw new ExtensionApiError(400, null, "Invalid document request.");
      }
      return request<unknown>("GET", `${run(runId)}/fill-attempt/documents/${normalizedFieldKey}?attempt=${fillAttemptId}`);
    },
    finalizeFill: (runId: string, body: unknown) => request<unknown>("PATCH", `${run(runId)}/fill-attempt`, body),
    fillStatus: (runId: string) => request<FillStatus>("GET", `${run(runId)}/fill-attempt`),
    // A Fill left running by a closed tab: once its lease has run out, the server marks its
    // unfinished fields failed and the run can be filled again (QA-5, "press Apply again").
    recoverFill: (runId: string, body: { fillAttemptId: string; expectedStateVersion: number }) =>
      request<{ state: string; stateVersion: number }>("PATCH", `${run(runId)}/fill-attempt`, {
        action: "RECOVER_EXPIRED",
        fillAttemptId: body.fillAttemptId,
        expectedStateVersion: body.expectedStateVersion
      }),
    answerPacket: (runId: string) => request<{ runId: string; current: PublicPacket | null }>("GET", `${run(runId)}/answer-packet`),
    completeByUser: (runId: string) =>
      request<{ run: { state: string } }>("POST", `${run(runId)}/complete-by-user`, {
        attestation: "USER_PERSONALLY_SUBMITTED_ON_EMPLOYER_SITE"
      })
  };
}

export type ExtensionApiClient = ReturnType<typeof createExtensionApiClient>;

export type FillStatus = Readonly<{
  state: string;
  stateVersion: number;
  fillAttemptId: string | null;
  leaseLive: boolean;
  expiredRecoveryRequired: boolean;
}>;

// The owner-safe packet as GET /answer-packet and the publish route return it.
export type PublicPacketAnswer = Readonly<{
  id: string;
  normalizedFieldKey: string;
  question: string | null;
  fieldType: string;
  classification: unknown;
  // Which detail the question asks for ("contact.location"…); absent from older servers.
  semanticFieldKey?: string | null;
  disposition: string;
  dispositionReason: string | null;
  choices: readonly Readonly<{ key: string; label: string; disabled: boolean }>[];
  proposal: unknown;
  required: boolean;
  requiresReview: boolean;
  sensitive: boolean;
  valueRedacted: boolean;
  status: string;
  reviewedByUser: boolean;
  reviewedAt: string | null;
  // "Written by Apply Pilot — check it" (QA-3); absent from older servers.
  writtenByApplyPilot?: boolean;
  // Left because nothing is saved that the field could take, in any country (the server's
  // reading, 2026-12-04); absent from older servers and from a plain read.
  nothingSaved?: boolean;
}>;

export type PublicPacket = Readonly<{
  inspectionVersion: number;
  answerPacketVersion: number;
  packetHash: string | null;
  reviewedAt: string | null;
  summary: Readonly<Record<string, unknown>>;
  answers: readonly PublicPacketAnswer[];
}>;
