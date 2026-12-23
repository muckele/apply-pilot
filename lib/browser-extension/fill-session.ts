import {
  ExtensionApiError,
  type ArmedRun,
  type ExtensionApiClient,
  type PublicPacket
} from "@/lib/browser-extension/api-client";
import {
  FillPlanError,
  finalizeBodyFromResults,
  planFillWrites,
  resolveDocumentWrites,
  stoppedBeforeWriting,
  type ExtensionWriterBindingSet,
  type FinalizeBody,
  type StoppedEarlyCode,
  type WorldWriteRequest,
  worldChipFailure
} from "@/lib/browser-extension/fill-plan";
import type { FillChipCheck } from "@/lib/application-runs/fill-document-delivery";
import { isExactRunTarget } from "@/lib/browser-extension/targets";

// One Fill for one Apply press, as the service worker runs it. Pure apart from the two ports, so
// the order of checks is unit-tested without Chrome.

export type FillTabPort = {
  read(): Promise<{ kind: "OK"; report: unknown; url: string } | { kind: "ERROR"; code: string }>;
  seal(bindings: ExtensionWriterBindingSet["bindings"]): Promise<string>;
  write(writes: readonly WorldWriteRequest[]): Promise<{ verified: boolean; results: unknown[] }>;
  highlight(questions: readonly string[]): Promise<void>;
  dispose(): Promise<void>;
};

// The refusals an extension Fill can still meet after QA-5 (the Assisted Fill switch, re-approving
// saved answers and "runs once" are gone for extension runs). Each is named in the side panel.
export const FILL_GATE_CODES = [
  "FILL_POLICY_DENIED",
  "FILL_REVIEW_REQUIRED",
  "FILL_NO_ELIGIBLE_FIELDS",
  "FILL_ALREADY_IN_PROGRESS",
  "FILL_STALE"
] as const;
export type FillGateCode = (typeof FILL_GATE_CODES)[number];

export type FieldResult = "FILLED" | "PRESERVED_EXISTING" | "MANUAL" | "FAILED" | "NOT_ATTEMPTED";
// Why the page left a field for the user, when the reason is worth saying: the location
// typeahead or a react-select dropdown found no single choice matching the saved answer, or the field's own widget
// changed what Fill typed so it couldn't be confirmed (Fix 1).
export type FieldNote = "NO_MATCHING_OPTION" | "FIELD_UNVERIFIED";

export type FillOutcome =
  | Readonly<{
    phase: "FILLED";
    packet: PublicPacket;
    fieldResults: Readonly<Record<string, FieldResult>>;
    fieldNotes?: Readonly<Record<string, FieldNote>>;
    stoppedCode: string | null;
    // The only stop was the last field, a file whose upload shows the file's name: the user is told
    // to check that field, not that Fill stopped partway (2026-12-04). The attempt is still
    // recorded as it ended (STOPPED_EARLY / FILL_WRITE_FAILED).
    lastFileUnconfirmed?: true;
    // The answers were typed, but the server never confirmed the final call that records them.
    unrecorded?: true;
  }>
  // `runState`: the run's last known state on the server, which decides whether it would accept the
  // user's "Yes, it went through" (panel-model.ts).
  | Readonly<{ phase: "WAITING"; gate: FillGateCode; packet: PublicPacket | null; runState: string }>
  | Readonly<{ phase: "WRONG_PAGE" }>
  | Readonly<{ phase: "FAILED"; code: string; packet: PublicPacket | null; runState: string }>;

function codeOf(error: unknown): string {
  if (error instanceof ExtensionApiError) return error.code ?? `HTTP_${error.status}`;
  if (error instanceof FillPlanError) return error.code;
  return "EXTENSION_INTERNAL";
}

function isGate(code: string): code is FillGateCode {
  return (FILL_GATE_CODES as readonly string[]).includes(code);
}

function fieldResults(body: FinalizeBody): Record<string, FieldResult> {
  return Object.fromEntries(body.steps.map((step) => [step.stepKey.split(":")[2], step.result]));
}

// The page's answers line up with the writes it was sent, in order. A file the world sent whose
// upload shows its name, but whose chip couldn't be counted, is a field to check, as Fix 1's.
function fieldNotes(writes: readonly WorldWriteRequest[], results: readonly unknown[]): Record<string, FieldNote> {
  const notes: Record<string, FieldNote> = {};
  results.forEach((result, index) => {
    const value = result as { status?: unknown; reason?: unknown } | null;
    const write = writes[index];
    if (write && value?.status === "MANUAL" && value.reason === "NO_MATCHING_OPTION") notes[write.normalizedFieldKey] = "NO_MATCHING_OPTION";
    if (write && value?.status === "FAILED" && value.reason === "FIELD_UNVERIFIED") notes[write.normalizedFieldKey] = "FIELD_UNVERIFIED";
    if (write && worldChipFailure(result)?.chipShown === true) notes[write.normalizedFieldKey] = "FIELD_UNVERIFIED";
  });
  return notes;
}

// The checks that prove nothing outside the file's own upload changed: the upload itself wasn't done
// (busy, new text beside the name, no name). The world gives one of these only when, at its last
// look, no outside change or event had been seen and the reading and every field were as before.
// Any other check may hide another answer changing (security review F1 and its re-check R1: the
// world keeps only the first outside change, so a <head> or page change first says nothing about
// what came after), and the user is told the Fill stopped and to check every field.
const CHIP_CHECKS_LOCAL_TO_FILE: ReadonlySet<FillChipCheck> = new Set<FillChipCheck>([
  "BUSY",
  "NEW_TEXT",
  "NAME_NOT_SHOWN"
]);

// The attempt stopped only at its last field, a file whose upload shows the file's name, for a
// reason that left the rest of the form alone.
function stoppedOnlyAtShownFile(finalize: FinalizeBody, writes: readonly WorldWriteRequest[], results: readonly unknown[]): boolean {
  const last = finalize.steps[finalize.steps.length - 1];
  const lastWrite = writes[writes.length - 1];
  return finalize.errorCode === "FILL_WRITE_FAILED" &&
    last !== undefined &&
    last.result === "FAILED" &&
    last.chipCheck !== undefined &&
    CHIP_CHECKS_LOCAL_TO_FILE.has(last.chipCheck) &&
    finalize.steps.every((step) => step.result !== "NOT_ATTEMPTED") &&
    results.length === writes.length &&
    lastWrite !== undefined &&
    lastWrite.fieldType === "FILE_UPLOAD" &&
    last.stepKey.endsWith(`:${lastWrite.normalizedFieldKey}`) &&
    worldChipFailure(results[results.length - 1])?.chipShown === true;
}

// Questions the user still has to answer: every packet row Fill did not fill or find filled.
export function questionsLeftForYou(packet: PublicPacket, results: Readonly<Record<string, FieldResult>>): string[] {
  return packet.answers
    .filter((answer) => results[answer.normalizedFieldKey] !== "FILLED" && results[answer.normalizedFieldKey] !== "PRESERVED_EXISTING")
    .map((answer) => answer.question)
    .filter((question): question is string => typeof question === "string" && question.length > 0);
}

type Api = Pick<ExtensionApiClient, "publishInspection" | "writerBindings" | "acquireFill" | "finalizeFill" | "fillStatus" | "recoverFill" | "fillDocument">;

// A document that fails its checks, or an attempt that went stale or was refused, stops the Fill
// before anything is written (QA-2c). Any other failure to fetch a document (the server couldn't
// send it right now, a rate limit, the network) leaves only that field for the user.
function documentStopCode(error: unknown): StoppedEarlyCode {
  const code = error instanceof ExtensionApiError ? error.code : null;
  if (code === "FILL_STALE" || code === "FILL_POLICY_DENIED") return code;
  return "FILL_TARGET_TRUST_LOST";
}

function leaveDocumentForUser(error: unknown): boolean {
  if (!(error instanceof ExtensionApiError)) return error instanceof TypeError;
  return error.code !== "FILL_STALE" && error.code !== "FILL_POLICY_DENIED";
}

// QA-2c: once a file has gone to the page, a write the content script can't confirm may still
// have attached it. Such a Fill isn't finalized: its lease runs out and recovery records the
// unconfirmed steps as failed, keeping the "sent" record for the attempt's history. That page is
// never filled again (one Fill per Apply press); a later press opens a fresh copy of the form.
export const FILL_WRITE_UNCONFIRMED = "FILL_WRITE_UNCONFIRMED";

// Chrome stops a service worker after 30 idle seconds, and waiting on a fetch counts as idle.
// Publishing a form can wait minutes for its written answers, so a light extension API call
// (`ping`) runs every 20 seconds while a Fill does.
const KEEP_AWAKE_EVERY_MS = 20_000;

export async function keepingAwake<T>(ping: () => void, task: () => Promise<T>): Promise<T> {
  const timer = setInterval(ping, KEEP_AWAKE_EVERY_MS);
  try {
    return await task();
  } finally {
    clearInterval(timer);
  }
}

// The final call only records what was already typed, so a passing fault (no connection, a server
// error, a rate limit) is tried again after these waits.
const FINALIZE_RETRY_WAITS_MS = [1_000, 3_000];

function worthRetrying(error: unknown): boolean {
  return !(error instanceof ExtensionApiError) || error.status === 0 || error.status === 429 || error.status >= 500;
}

// Whether the server has the Fill's result.
async function recordFill(api: Api, runId: string, body: FinalizeBody, wait: (ms: number) => Promise<void>): Promise<boolean> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await api.finalizeFill(runId, body);
      return true;
    } catch (error) {
      if (!worthRetrying(error) || attempt >= FINALIZE_RETRY_WAITS_MS.length) break;
      await wait(FINALIZE_RETRY_WAITS_MS[attempt]);
    }
  }
  // Only the answer may have been lost on its way back.
  return api.fillStatus(runId).then((status) => status.state === "READY_FOR_USER_SUBMISSION", () => false);
}

export async function runExtensionFill(input: Readonly<{
  api: Api;
  tab: FillTabPort;
  run: ArmedRun;
  wait?: (ms: number) => Promise<void>;
}>): Promise<FillOutcome> {
  const { api, tab, run, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = input;
  let packet: PublicPacket | null = null;
  let runState = run.state;
  try {
    const read = await tab.read();
    if (read.kind !== "OK") return { phase: "FAILED", code: read.code, packet: null, runState };
    if (!isExactRunTarget(read.url, run.applyUrl)) return { phase: "WRONG_PAGE" };

    // Pressing Apply again is how a user retries, so a Fill a closed tab left running is
    // recovered once its lease has run out. One that is still live is left alone.
    let stateVersion = run.stateVersion;
    if (run.state === "FILLING") {
      const status = await api.fillStatus(run.id);
      if (!status.expiredRecoveryRequired || typeof status.fillAttemptId !== "string") {
        return { phase: "WAITING", gate: "FILL_ALREADY_IN_PROGRESS", packet: null, runState };
      }
      ({ state: runState, stateVersion } = await api.recoverFill(run.id, {
        fillAttemptId: status.fillAttemptId,
        expectedStateVersion: status.stateVersion
      }));
    }

    const published = await api.publishInspection(run.id, {
      expectedStateVersion: stateVersion,
      expectedFormInspectionVersion: run.formInspectionVersion,
      expectedAnswerPacketVersion: run.answerPacketVersion,
      observedUrl: read.url,
      inspectionReport: read.report
    }, run.applyTicket);
    packet = published.current;
    runState = published.run.state;

    const bindings = await api.writerBindings(run.id, { observedUrl: read.url, inspectionReport: read.report }) as ExtensionWriterBindingSet;
    if (await tab.seal(bindings.bindings) !== "SEALED") return { phase: "FAILED", code: "FORM_CORRELATION_INVALID", packet, runState };

    let acquired: unknown;
    try {
      acquired = await api.acquireFill(run.id, published.run.stateVersion);
    } catch (error) {
      const code = codeOf(error);
      if (code === "FILL_NO_ELIGIBLE_FIELDS") await tab.highlight(questionsLeftForYou(packet, {}));
      if (isGate(code)) return { phase: "WAITING", gate: code, packet, runState };
      throw error;
    }
    runState = "FILLING";

    let finalize: FinalizeBody;
    let notes: Record<string, FieldNote> = {};
    let lastFileUnconfirmed = false;
    try {
      const plan = planFillWrites(acquired, bindings);
      const resolved:
        | { writes: WorldWriteRequest[]; leftForUser: ReadonlySet<string>; stop: null }
        | { writes: null; leftForUser: null; stop: StoppedEarlyCode } =
        await resolveDocumentWrites(
          plan.writes,
          (normalizedFieldKey) => api.fillDocument(run.id, plan.acquisition.attemptId, normalizedFieldKey),
          leaveDocumentForUser
        ).then(
          (result) => ({ writes: result.writes, leftForUser: result.leftForUser, stop: null }),
          (error: unknown) => ({ writes: null, leftForUser: null, stop: documentStopCode(error) })
        );
      if (resolved.writes === null) {
        finalize = stoppedBeforeWriting(plan.acquisition, resolved.stop);
      } else {
        const sendsFile = resolved.writes.some((write) => write.fieldType === "FILE_UPLOAD");
        let written: Awaited<ReturnType<FillTabPort["write"]>> | null;
        try {
          written = await tab.write(resolved.writes);
        } catch (error) {
          if (sendsFile) return { phase: "FAILED", code: FILL_WRITE_UNCONFIRMED, packet, runState };
          throw error;
        }
        const reply = written as { verified?: unknown; results?: unknown } | null;
        if (reply?.verified === true && Array.isArray(reply.results)) {
          finalize = finalizeBodyFromResults(plan.acquisition, reply.results, resolved.leftForUser);
          notes = fieldNotes(resolved.writes, reply.results);
          lastFileUnconfirmed = stoppedOnlyAtShownFile(finalize, resolved.writes, reply.results);
        } else if (sendsFile && !(reply?.verified === false && Array.isArray(reply.results) && reply.results.length === 0)) {
          return { phase: "FAILED", code: FILL_WRITE_UNCONFIRMED, packet, runState };
        } else {
          finalize = stoppedBeforeWriting(plan.acquisition, "FILL_TARGET_TRUST_LOST");
        }
      }
    } catch (error) {
      const raw = acquired as { attemptId?: unknown; runStateVersion?: unknown; eligibleFields?: unknown };
      if (typeof raw.attemptId !== "string" || typeof raw.runStateVersion !== "number" || !Array.isArray(raw.eligibleFields)) throw error;
      finalize = stoppedBeforeWriting(
        { attemptId: raw.attemptId, runStateVersion: raw.runStateVersion, eligibleFields: raw.eligibleFields as { stepKey: string }[] },
        "FILL_INTERNAL"
      );
    }

    // From here the form is as Fill left it, whatever happens to the record or the outlines.
    const recorded = await recordFill(api, run.id, finalize, wait);
    const results = fieldResults(finalize);
    await tab.highlight(questionsLeftForYou(packet, results)).catch(() => undefined);
    return {
      phase: "FILLED",
      packet,
      fieldResults: results,
      fieldNotes: notes,
      stoppedCode: finalize.errorCode,
      ...(lastFileUnconfirmed ? { lastFileUnconfirmed: true as const } : {}),
      ...(recorded ? {} : { unrecorded: true as const })
    };
  } catch (error) {
    return { phase: "FAILED", code: codeOf(error), packet, runState };
  } finally {
    await tab.dispose().catch(() => undefined);
  }
}
