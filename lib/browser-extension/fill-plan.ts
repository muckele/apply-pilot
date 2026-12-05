import {
  FIELD_ONLY_FILL_ERROR,
  FILL_ELIGIBLE_FIELD_TYPES,
  type FillEligibleFieldType
} from "@/lib/application-runs/fill-attempt-domain";
import {
  isFillChipCheck,
  verifyFillDocumentDelivery,
  type FillChipCheck,
  type FillDocumentArtifactType,
  type FillFileWriteProposal
} from "@/lib/application-runs/fill-document-delivery";

// Pure: bundled into the extension's service worker. Turns the server's Fill acquisition into
// the exact writes the protected world will be asked for, and the world's answers into the
// finalize body the server expects. It mirrors fill-orchestration.ts (the companion's path):
// same eligible types, same per-field checks, same result mapping, same stop-at-first-failure.
// The proposal rules mirror fill-writer-proposal.ts, which can't be bundled (node:crypto);
// tests/browser-extension-fill-plan.test.ts keeps the two in step.

export const EXTENSION_WRITABLE_FIELD_TYPES = FILL_ELIGIBLE_FIELD_TYPES;
export type ExtensionWritableFieldType = FillEligibleFieldType;

export type StoppedEarlyCode =
  | "FILL_POLICY_DENIED"
  | "FILL_STALE"
  | "FILL_TARGET_TRUST_LOST"
  | "FILL_UNEXPECTED_MUTATION"
  | "FILL_WRITE_FAILED"
  | "FILL_INTERNAL";

export type ExtensionWriterBinding = Readonly<{
  normalizedFieldKey: string;
  fieldFingerprint: string;
  fieldType: ExtensionWritableFieldType;
  sourceOrdinal: Readonly<{ form: number; section: number; field: number }>;
  choices: readonly Readonly<{
    choiceKey: string;
    sourceOrdinal: Readonly<{ form: number; section: number; field: number; choice: number }>;
  }>[];
}>;

export type ExtensionWriterBindingSet = Readonly<{
  formFingerprint: string;
  bindings: readonly ExtensionWriterBinding[];
}>;

export type FillProposal =
  | Readonly<{ kind: "SCALAR"; value: string }>
  | Readonly<{ kind: "OPTIONS"; optionKeys: readonly string[] }>
  | Readonly<{ kind: "BOOLEAN"; value: true }>
  // FILE_UPLOAD (QA-2c): the approved document's identity. Its bytes are fetched after acquisition.
  | Readonly<{ kind: "DOCUMENT_REFERENCE"; artifactType: FillDocumentArtifactType; documentId: string; contentHash: string }>;

export type FillAcquisition = Readonly<{
  attemptId: string;
  runStateVersion: number;
  formInspectionVersion: number;
  answerPacketVersion: number;
  formFingerprint: string;
  eligibleFields: readonly Readonly<{
    stepKey: string;
    normalizedFieldKey: string;
    fieldFingerprint: string;
    fieldType: ExtensionWritableFieldType;
    proposal: FillProposal;
  }>[];
}>;

// A planned write. A file field still names its document here; resolveDocumentWrites swaps in
// the verified bytes before anything reaches the page.
export type PlannedWrite = Readonly<{
  normalizedFieldKey: string;
  fieldFingerprint: string;
  fieldType: ExtensionWritableFieldType;
  proposal: FillProposal;
}>;

// Exactly what writeCandidateField takes as `request`.
export type WorldWriteRequest = Readonly<{
  normalizedFieldKey: string;
  fieldFingerprint: string;
  fieldType: ExtensionWritableFieldType;
  proposal: Exclude<FillProposal, { kind: "DOCUMENT_REFERENCE" }> | FillFileWriteProposal;
}>;

// chipCheck: on a file step the world's chip rule couldn't count (FAILED / FILL_WRITE_FAILED), why,
// as a closed code. The server keeps it in that step's sent-document record.
export type FinalizeStep = Readonly<{
  stepKey: string;
  result: "FILLED" | "PRESERVED_EXISTING" | "MANUAL" | "FAILED" | "NOT_ATTEMPTED";
  errorCode: StoppedEarlyCode | null;
  chipCheck?: FillChipCheck;
}>;

export type FinalizeBody = Readonly<{
  action: "FINALIZE";
  fillAttemptId: string;
  expectedStateVersion: number;
  outcome: "COMPLETED" | "STOPPED_EARLY";
  errorCode: StoppedEarlyCode | null;
  steps: readonly FinalizeStep[];
}>;

export class FillPlanError extends Error {
  readonly code = "FILL_INTERNAL" as const;

  constructor(reason: string) {
    super(`Fill plan refused: ${reason}`);
    this.name = "FillPlanError";
  }
}

const SHA256 = /^[a-f0-9]{64}$/;
// answer-packet-domain.ts's SAFE_IDENTIFIER_PATTERN, for a document reference's id.
const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
// answer-packet-domain.ts's scalar limits. The server already applied these, and its Unicode
// checks, when it built the packet; this is the extension's second line.
const MAX_SCALAR_CODE_POINTS = 2_048;
const MAX_SCALAR_UTF8_BYTES = 8 * 1_024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function writableType(value: unknown): value is ExtensionWritableFieldType {
  return typeof value === "string" && (EXTENSION_WRITABLE_FIELD_TYPES as readonly string[]).includes(value);
}

const MAX_CHECKBOX_OPTIONS = 20;

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// One option for SELECT_ONE and RADIO_GROUP; 1-20 options for CHECKBOX_GROUP (sorted and
// de-duplicated first, as the companion's parser does); a tick (never an untick) for
// CHECKBOX_BOOLEAN; one non-blank value within the packet's size limits otherwise. Every option
// must be one of this field's own bound choices.
export function parseFillProposal(value: unknown, fieldType: ExtensionWritableFieldType, binding: Pick<ExtensionWriterBinding, "choices">): FillProposal {
  if (!isRecord(value)) throw new FillPlanError("proposal");
  if (fieldType === "FILE_UPLOAD") {
    if (
      value.kind !== "DOCUMENT_REFERENCE" ||
      !exactKeys(value, ["kind", "artifactType", "documentId", "contentHash"]) ||
      (value.artifactType !== "RESUME" && value.artifactType !== "COVER_LETTER") ||
      typeof value.documentId !== "string" ||
      !SAFE_IDENTIFIER.test(value.documentId) ||
      typeof value.contentHash !== "string" ||
      !SHA256.test(value.contentHash)
    ) throw new FillPlanError("document");
    return Object.freeze({
      kind: "DOCUMENT_REFERENCE",
      artifactType: value.artifactType,
      documentId: value.documentId,
      contentHash: value.contentHash
    });
  }
  if (fieldType === "SELECT_ONE" || fieldType === "RADIO_GROUP" || fieldType === "CHECKBOX_GROUP") {
    const raw = value.optionKeys;
    if (
      value.kind !== "OPTIONS" ||
      !exactKeys(value, ["kind", "optionKeys"]) ||
      !Array.isArray(raw) ||
      !raw.every((key) => typeof key === "string" && SHA256.test(key))
    ) throw new FillPlanError("option");
    const optionKeys = [...new Set(raw as string[])].sort();
    if (
      optionKeys.length < 1 ||
      optionKeys.length > (fieldType === "CHECKBOX_GROUP" ? MAX_CHECKBOX_OPTIONS : 1) ||
      !optionKeys.every((key) => binding.choices.some((choice) => choice.choiceKey === key))
    ) throw new FillPlanError("option");
    return Object.freeze({ kind: "OPTIONS", optionKeys: Object.freeze(optionKeys) });
  }
  if (fieldType === "CHECKBOX_BOOLEAN") {
    if (value.kind !== "BOOLEAN" || !exactKeys(value, ["kind", "value"]) || value.value !== true) {
      throw new FillPlanError("boolean");
    }
    return Object.freeze({ kind: "BOOLEAN", value: true });
  }
  if (
    value.kind !== "SCALAR" ||
    !exactKeys(value, ["kind", "value"]) ||
    typeof value.value !== "string" ||
    value.value.trim().length === 0 ||
    [...value.value].length > MAX_SCALAR_CODE_POINTS ||
    new TextEncoder().encode(value.value).length > MAX_SCALAR_UTF8_BYTES
  ) throw new FillPlanError("scalar");
  return Object.freeze({ kind: "SCALAR", value: value.value });
}

export function planFillWrites(
  value: unknown,
  bindingSet: ExtensionWriterBindingSet
): Readonly<{ acquisition: FillAcquisition; writes: readonly PlannedWrite[] }> {
  if (
    !isRecord(value) ||
    typeof value.attemptId !== "string" ||
    !UUID.test(value.attemptId) ||
    !isVersion(value.runStateVersion) ||
    !isVersion(value.formInspectionVersion) ||
    !isVersion(value.answerPacketVersion) ||
    typeof value.formFingerprint !== "string" ||
    !Array.isArray(value.eligibleFields) ||
    value.eligibleFields.length === 0
  ) throw new FillPlanError("acquisition");
  if (value.formFingerprint !== bindingSet.formFingerprint) throw new FillPlanError("form fingerprint");

  const byKey = new Map(bindingSet.bindings.map((binding) => [binding.normalizedFieldKey, binding]));
  const seen = new Set<string>();
  const fields: FillAcquisition["eligibleFields"][number][] = [];
  const writes: PlannedWrite[] = [];
  for (const raw of value.eligibleFields as unknown[]) {
    if (!isRecord(raw) || typeof raw.normalizedFieldKey !== "string" || !SHA256.test(raw.normalizedFieldKey)) {
      throw new FillPlanError("field");
    }
    const key = raw.normalizedFieldKey;
    const binding = byKey.get(key);
    if (
      !binding ||
      seen.has(key) ||
      raw.stepKey !== `fill:${value.attemptId}:${key}` ||
      raw.fieldFingerprint !== binding.fieldFingerprint ||
      !writableType(raw.fieldType) ||
      raw.fieldType !== binding.fieldType
    ) throw new FillPlanError("binding");
    seen.add(key);
    const proposal = parseFillProposal(raw.proposal, raw.fieldType, binding);
    fields.push(Object.freeze({
      stepKey: raw.stepKey,
      normalizedFieldKey: key,
      fieldFingerprint: binding.fieldFingerprint,
      fieldType: binding.fieldType,
      proposal
    }));
    writes.push(Object.freeze({
      normalizedFieldKey: key,
      fieldFingerprint: binding.fieldFingerprint,
      fieldType: binding.fieldType,
      proposal
    }));
  }

  return Object.freeze({
    acquisition: Object.freeze({
      attemptId: value.attemptId,
      runStateVersion: value.runStateVersion,
      formInspectionVersion: value.formInspectionVersion,
      answerPacketVersion: value.answerPacketVersion,
      formFingerprint: value.formFingerprint,
      eligibleFields: Object.freeze(fields)
    }),
    writes: Object.freeze(writes)
  });
}

export async function webCryptoSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", copy.buffer));
  let hex = "";
  for (const byte of digest) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

// QA-2c: each file field's document is fetched once, after acquisition, and checked here
// (reference, size, zip signature, SHA-256 by Web Crypto) before it becomes the world's FILE
// write. The world hashes the bytes again before it builds the File. A failed check throws,
// and the caller stops the Fill before anything is written. A fetch the caller says to leave
// for the user (the server couldn't send it right now) drops only that field.
export async function resolveDocumentWrites(
  writes: readonly PlannedWrite[],
  fetchDocument: (normalizedFieldKey: string) => Promise<unknown>,
  leaveForUser: (error: unknown) => boolean = () => false
): Promise<Readonly<{ writes: WorldWriteRequest[]; leftForUser: ReadonlySet<string> }>> {
  const resolved: WorldWriteRequest[] = [];
  const leftForUser = new Set<string>();
  for (const write of writes) {
    const { proposal } = write;
    if (write.fieldType !== "FILE_UPLOAD") {
      if (proposal.kind === "DOCUMENT_REFERENCE") throw new FillPlanError("document");
      resolved.push(Object.freeze({ ...write, proposal }));
      continue;
    }
    if (proposal.kind !== "DOCUMENT_REFERENCE") throw new FillPlanError("document");
    let delivery: unknown;
    try {
      delivery = await fetchDocument(write.normalizedFieldKey);
    } catch (error) {
      if (!leaveForUser(error)) throw error;
      leftForUser.add(write.normalizedFieldKey);
      continue;
    }
    const file = await verifyFillDocumentDelivery(delivery, proposal, webCryptoSha256Hex);
    resolved.push(Object.freeze({
      normalizedFieldKey: write.normalizedFieldKey,
      fieldFingerprint: write.fieldFingerprint,
      fieldType: write.fieldType,
      proposal: file
    }));
  }
  return Object.freeze({ writes: resolved, leftForUser });
}

// Fix 1: the world wrote the field, the page's reaction stayed inside that field, and its value
// can't be confirmed. Only that field failed ("check this question"); the Fill goes on. The
// content script keeps writing after it, and so does this plan.
export function isFieldOnlyWorldFailure(value: unknown): boolean {
  return isRecord(value) && value.status === "FAILED" && value.reason === "FIELD_UNVERIFIED";
}

// A file write the world's chip rule couldn't count: WRITE_FAILED with why (chipCheck, a closed code)
// and whether the upload's group shows the file's name (chipShown). Exactly that shape, or null.
export function worldChipFailure(value: unknown): Readonly<{ chipCheck: FillChipCheck; chipShown: boolean }> | null {
  if (
    !isRecord(value) ||
    !exactKeys(value, ["status", "reason", "chipCheck", "chipShown"]) ||
    value.status !== "FAILED" ||
    value.reason !== "WRITE_FAILED" ||
    !isFillChipCheck(value.chipCheck) ||
    typeof value.chipShown !== "boolean"
  ) return null;
  return Object.freeze({ chipCheck: value.chipCheck, chipShown: value.chipShown });
}

function mapWorldWriteResult(value: unknown): {
  result: FinalizeStep["result"];
  errorCode: StoppedEarlyCode | null;
  fieldOnly?: true;
  chipCheck?: FillChipCheck;
} {
  const chip = worldChipFailure(value);
  if (chip !== null) return { result: "FAILED", errorCode: "FILL_WRITE_FAILED", chipCheck: chip.chipCheck };
  if (isRecord(value)) {
    if (value.status === "FILLED") return { result: "FILLED", errorCode: null };
    if (value.status === "PRESERVED_EXISTING") return { result: "PRESERVED_EXISTING", errorCode: null };
    // NO_MATCHING_OPTION: the location typeahead or a react-select dropdown found no single choice for the saved answer.
    if (value.status === "MANUAL" && (value.reason === "UNWRITABLE" || value.reason === "NO_MATCHING_OPTION")) {
      return { result: "MANUAL", errorCode: null };
    }
    if (isFieldOnlyWorldFailure(value)) return { result: "FAILED", errorCode: FIELD_ONLY_FILL_ERROR, fieldOnly: true };
    if (value.status === "FAILED") {
      if (value.reason === "CANDIDATE_INVALID" || value.reason === "TARGET_INVALID") {
        return { result: "FAILED", errorCode: "FILL_TARGET_TRUST_LOST" };
      }
      if (value.reason === "UNEXPECTED_ACTIVITY") return { result: "FAILED", errorCode: "FILL_UNEXPECTED_MUTATION" };
      if (value.reason === "WRITE_FAILED") return { result: "FAILED", errorCode: "FILL_WRITE_FAILED" };
    }
  }
  return { result: "FAILED", errorCode: "FILL_INTERNAL" };
}

type AcquisitionLike = Readonly<{
  attemptId: string;
  runStateVersion: number;
  eligibleFields: readonly Readonly<{ stepKey: string }>[];
}>;

function untouched(acquisition: AcquisitionLike): FinalizeStep[] {
  return acquisition.eligibleFields.map((field) => ({ stepKey: field.stepKey, result: "NOT_ATTEMPTED", errorCode: null }));
}

function body(acquisition: AcquisitionLike, steps: FinalizeStep[], errorCode: StoppedEarlyCode | null): FinalizeBody {
  return Object.freeze({
    action: "FINALIZE",
    fillAttemptId: acquisition.attemptId,
    expectedStateVersion: acquisition.runStateVersion,
    outcome: errorCode === null ? "COMPLETED" : "STOPPED_EARLY",
    errorCode,
    steps: Object.freeze(steps.map((step) => Object.freeze({ ...step })))
  });
}

export function stoppedBeforeWriting(acquisition: AcquisitionLike, errorCode: StoppedEarlyCode): FinalizeBody {
  return body(acquisition, untouched(acquisition), errorCode);
}

// `results` is what the content script returned, in eligibleFields order. It stops after the
// first FAILED other than a field-only one (FIELD_UNVERIFIED), so a shorter list than expected
// without such a FAILED is itself a failure. Fields in `leftForUser` were never sent to the page
// and end MANUAL.
export function finalizeBodyFromResults(
  acquisition: AcquisitionLike,
  tabResults: readonly unknown[],
  leftForUser: ReadonlySet<string> = new Set()
): FinalizeBody {
  const results: unknown[] = [];
  let next = 0;
  for (const field of acquisition.eligibleFields) {
    if (leftForUser.has(field.stepKey.slice(field.stepKey.lastIndexOf(":") + 1))) {
      results.push({ status: "MANUAL", reason: "UNWRITABLE" });
    } else if (next < tabResults.length) {
      results.push(tabResults[next]);
      next += 1;
    } else {
      break;
    }
  }
  const steps = untouched(acquisition);
  for (let index = 0; index < steps.length; index += 1) {
    if (index >= results.length) return body(acquisition, steps, "FILL_INTERNAL");
    const mapped = mapWorldWriteResult(results[index]);
    steps[index] = {
      stepKey: steps[index].stepKey,
      result: mapped.result,
      errorCode: mapped.errorCode,
      ...(mapped.chipCheck !== undefined ? { chipCheck: mapped.chipCheck } : {})
    };
    if (mapped.result === "FAILED" && mapped.fieldOnly !== true) return body(acquisition, steps, mapped.errorCode ?? "FILL_INTERNAL");
  }
  if (results.length !== steps.length) return body(acquisition, steps, "FILL_INTERNAL");
  return body(acquisition, steps, null);
}
