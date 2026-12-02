import {
  parseApplicationAnswerProposal,
  type ApplicationAnswerProposal
} from "@/lib/application-runs/answer-packet-domain";
import {
  FILL_ELIGIBLE_FIELD_TYPES,
  FillAttemptDomainError
} from "@/lib/application-runs/fill-attempt-domain";
import {
  expectedBase64Length,
  FILL_DOCUMENT_FILE_NAMES,
  FILL_DOCUMENT_MAX_BYTES,
  FILL_DOCUMENT_MEDIA_TYPE,
  type FillDocumentArtifactType,
  type FillFileWriteProposal
} from "@/lib/application-runs/fill-document-delivery";

// Server and companion only: this module pulls in the answer-packet hashing (node:crypto),
// so the browser bundle keeps importing fill-attempt-domain alone.

const eligibleFieldTypes = new Set<string>(FILL_ELIGIBLE_FIELD_TYPES);

function invalidFillDomain(): never {
  throw new FillAttemptDomainError();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// The exact proposal each writable type is acquired with: one scalar for text-like types, one
// option for SELECT_ONE and RADIO_GROUP, 1-20 sorted distinct options for CHECKBOX_GROUP, a
// tick for CHECKBOX_BOOLEAN, and the approved document's identity for FILE_UPLOAD. Anything
// else is an internal error. A FILE_UPLOAD's bytes are fetched only after acquisition.
export type FillWriterProposal =
  | Readonly<{ kind: "SCALAR"; value: string }>
  | Readonly<{ kind: "OPTIONS"; optionKeys: readonly [string] }>
  | Readonly<{ kind: "OPTIONS"; optionKeys: readonly string[] }>
  | Readonly<{ kind: "BOOLEAN"; value: true }>
  | Readonly<{
      kind: "DOCUMENT_REFERENCE";
      artifactType: FillDocumentArtifactType;
      documentId: string;
      contentHash: string;
    }>;

// What the companion hands the in-page writer: the acquired proposal, except that a FILE_UPLOAD
// carries the verified bytes instead of the reference.
export type FillWriteRequestProposal =
  | Exclude<FillWriterProposal, { kind: "DOCUMENT_REFERENCE" }>
  | FillFileWriteProposal;

export function parseFillWriterProposal(value: unknown, fieldType: string): FillWriterProposal {
  if (!isRecord(value) || !eligibleFieldTypes.has(fieldType)) invalidFillDomain();
  let proposal: ApplicationAnswerProposal;
  try {
    proposal = parseApplicationAnswerProposal(value);
  } catch {
    invalidFillDomain();
  }
  if (fieldType === "SELECT_ONE" || fieldType === "RADIO_GROUP") {
    if (!hasExactKeys(value, ["kind", "optionKeys"]) || proposal.kind !== "OPTIONS" || proposal.optionKeys.length !== 1) {
      invalidFillDomain();
    }
    return Object.freeze({
      kind: "OPTIONS" as const,
      optionKeys: Object.freeze([proposal.optionKeys[0]]) as readonly [string]
    });
  }
  if (fieldType === "CHECKBOX_GROUP") {
    if (!hasExactKeys(value, ["kind", "optionKeys"]) || proposal.kind !== "OPTIONS" || proposal.optionKeys.length < 1) {
      invalidFillDomain();
    }
    return Object.freeze({ kind: "OPTIONS" as const, optionKeys: Object.freeze([...proposal.optionKeys]) });
  }
  if (fieldType === "CHECKBOX_BOOLEAN") {
    if (!hasExactKeys(value, ["kind", "value"]) || proposal.kind !== "BOOLEAN" || proposal.value !== true) {
      invalidFillDomain();
    }
    return Object.freeze({ kind: "BOOLEAN" as const, value: true as const });
  }
  if (fieldType === "FILE_UPLOAD") {
    if (
      !hasExactKeys(value, ["kind", "artifactType", "documentId", "contentHash"]) ||
      proposal.kind !== "DOCUMENT_REFERENCE"
    ) {
      invalidFillDomain();
    }
    return Object.freeze({
      kind: "DOCUMENT_REFERENCE" as const,
      artifactType: proposal.artifactType,
      documentId: proposal.documentId,
      contentHash: proposal.contentHash
    });
  }
  if (!hasExactKeys(value, ["kind", "value"]) || proposal.kind !== "SCALAR") invalidFillDomain();
  return Object.freeze({ kind: "SCALAR" as const, value: proposal.value });
}

const SHA256 = /^[a-f0-9]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const documentFileNames = new Set<string>(Object.values(FILL_DOCUMENT_FILE_NAMES));

// Shape and bounds of a write request's proposal. For FILE_UPLOAD the bytes were verified
// against the acquired reference before this request was built; the world hashes them again.
export function parseFillWriteRequestProposal(value: unknown, fieldType: string): FillWriteRequestProposal {
  if (fieldType !== "FILE_UPLOAD") {
    const parsed = parseFillWriterProposal(value, fieldType);
    if (parsed.kind === "DOCUMENT_REFERENCE") invalidFillDomain();
    return parsed;
  }
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["kind", "fileName", "mediaType", "byteLength", "sha256", "base64"]) ||
    value.kind !== "FILE" ||
    typeof value.fileName !== "string" ||
    !documentFileNames.has(value.fileName) ||
    value.mediaType !== FILL_DOCUMENT_MEDIA_TYPE ||
    typeof value.byteLength !== "number" ||
    !Number.isSafeInteger(value.byteLength) ||
    value.byteLength < 1 ||
    value.byteLength > FILL_DOCUMENT_MAX_BYTES ||
    typeof value.sha256 !== "string" ||
    !SHA256.test(value.sha256) ||
    typeof value.base64 !== "string" ||
    value.base64.length !== expectedBase64Length(value.byteLength) ||
    !BASE64.test(value.base64)
  ) {
    invalidFillDomain();
  }
  return Object.freeze({
    kind: "FILE" as const,
    fileName: value.fileName as FillFileWriteProposal["fileName"],
    mediaType: FILL_DOCUMENT_MEDIA_TYPE,
    byteLength: value.byteLength,
    sha256: value.sha256,
    base64: value.base64
  });
}
