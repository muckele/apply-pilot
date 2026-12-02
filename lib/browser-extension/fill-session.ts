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
  type WorldWriteRequest
} from "@/lib/browser-extension/fill-plan";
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

export type FillOutcome =
  | Readonly<{ phase: "FILLED"; packet: PublicPacket; fieldResults: Readonly<Record<string, FieldResult>>; stoppedCode: string | null }>
  | Readonly<{ phase: "WAITING"; gate: FillGateCode; packet: PublicPacket | null }>
  | Readonly<{ phase: "WRONG_PAGE" }>
  | Readonly<{ phase: "FAILED"; code: string; packet: PublicPacket | null }>;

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

// Questions the user still has to answer: every packet row Fill did not fill or find filled.
export function questionsLeftForYou(packet: PublicPacket, results: Readonly<Record<string, FieldResult>>): string[] {
  return packet.answers
    .filter((answer) => results[answer.normalizedFieldKey] !== "FILLED" && results[answer.normalizedFieldKey] !== "PRESERVED_EXISTING")
    .map((answer) => answer.question)
    .filter((question): question is string => typeof question === "string" && question.length > 0);
}

type Api = Pick<ExtensionApiClient, "publishInspection" | "writerBindings" | "acquireFill" | "finalizeFill" | "fillStatus" | "recoverFill" | "fillDocument">;

// A document that can't be fetched or verified stops the Fill before anything is written (QA-2c).
function documentStopCode(error: unknown): StoppedEarlyCode {
  const code = error instanceof ExtensionApiError ? error.code : null;
  if (code === "FILL_STALE" || code === "FILL_POLICY_DENIED") return code;
  return "FILL_TARGET_TRUST_LOST";
}

export async function runExtensionFill(input: Readonly<{ api: Api; tab: FillTabPort; run: ArmedRun }>): Promise<FillOutcome> {
  const { api, tab, run } = input;
  let packet: PublicPacket | null = null;
  try {
    const read = await tab.read();
    if (read.kind !== "OK") return { phase: "FAILED", code: read.code, packet: null };
    if (!isExactRunTarget(read.url, run.applyUrl)) return { phase: "WRONG_PAGE" };

    // Pressing Apply again is how a user retries, so a Fill a closed tab left running is
    // recovered once its lease has run out. One that is still live is left alone.
    let stateVersion = run.stateVersion;
    if (run.state === "FILLING") {
      const status = await api.fillStatus(run.id);
      if (!status.expiredRecoveryRequired || typeof status.fillAttemptId !== "string") {
        return { phase: "WAITING", gate: "FILL_ALREADY_IN_PROGRESS", packet: null };
      }
      stateVersion = (await api.recoverFill(run.id, {
        fillAttemptId: status.fillAttemptId,
        expectedStateVersion: status.stateVersion
      })).stateVersion;
    }

    const published = await api.publishInspection(run.id, {
      expectedStateVersion: stateVersion,
      expectedFormInspectionVersion: run.formInspectionVersion,
      expectedAnswerPacketVersion: run.answerPacketVersion,
      observedUrl: read.url,
      inspectionReport: read.report
    });
    packet = published.current;

    const bindings = await api.writerBindings(run.id, { observedUrl: read.url, inspectionReport: read.report }) as ExtensionWriterBindingSet;
    if (await tab.seal(bindings.bindings) !== "SEALED") return { phase: "FAILED", code: "FORM_CORRELATION_INVALID", packet };

    let acquired: unknown;
    try {
      acquired = await api.acquireFill(run.id, published.run.stateVersion);
    } catch (error) {
      const code = codeOf(error);
      if (code === "FILL_NO_ELIGIBLE_FIELDS") await tab.highlight(questionsLeftForYou(packet, {}));
      if (isGate(code)) return { phase: "WAITING", gate: code, packet };
      throw error;
    }

    let finalize: FinalizeBody;
    try {
      const plan = planFillWrites(acquired, bindings);
      const resolved: { writes: WorldWriteRequest[]; stop: null } | { writes: null; stop: StoppedEarlyCode } =
        await resolveDocumentWrites(
          plan.writes,
          (normalizedFieldKey) => api.fillDocument(run.id, plan.acquisition.attemptId, normalizedFieldKey)
        ).then(
          (writes) => ({ writes, stop: null }),
          (error: unknown) => ({ writes: null, stop: documentStopCode(error) })
        );
      if (resolved.writes === null) {
        finalize = stoppedBeforeWriting(plan.acquisition, resolved.stop);
      } else {
        const written = await tab.write(resolved.writes);
        finalize = written.verified
          ? finalizeBodyFromResults(plan.acquisition, written.results)
          : stoppedBeforeWriting(plan.acquisition, "FILL_TARGET_TRUST_LOST");
      }
    } catch (error) {
      const raw = acquired as { attemptId?: unknown; runStateVersion?: unknown; eligibleFields?: unknown };
      if (typeof raw.attemptId !== "string" || typeof raw.runStateVersion !== "number" || !Array.isArray(raw.eligibleFields)) throw error;
      finalize = stoppedBeforeWriting(
        { attemptId: raw.attemptId, runStateVersion: raw.runStateVersion, eligibleFields: raw.eligibleFields as { stepKey: string }[] },
        "FILL_INTERNAL"
      );
    }

    await api.finalizeFill(run.id, finalize);
    const results = fieldResults(finalize);
    await tab.highlight(questionsLeftForYou(packet, results));
    return { phase: "FILLED", packet, fieldResults: results, stoppedCode: finalize.errorCode };
  } catch (error) {
    return { phase: "FAILED", code: codeOf(error), packet };
  } finally {
    await tab.dispose().catch(() => undefined);
  }
}
