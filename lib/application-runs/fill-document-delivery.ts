// QA-2c: how an approved résumé or cover letter travels from the server to the in-page writer
// during a live Fill. Shared by the server route, the companion (Node) and the extension's
// service worker, so it imports nothing at runtime: no node:crypto, no zod. The caller hashes
// the decoded bytes with whatever it has (node:crypto, or Web Crypto in the extension).

export const FILL_DOCUMENT_MAX_BYTES = 2 * 1_024 * 1_024;
export const FILL_DOCUMENT_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// The only two names the server ever issues; the protected world accepts exactly these.
export const FILL_DOCUMENT_FILE_NAMES = Object.freeze({
  RESUME: "apply-pilot-resume.docx",
  COVER_LETTER: "apply-pilot-cover-letter.docx"
} as const);
export const FILL_SENT_DOCUMENT_SCHEMA = "apply-pilot/fill-sent-document/v1";

export type FillDocumentArtifactType = keyof typeof FILL_DOCUMENT_FILE_NAMES;
export type FillDocumentFileName = (typeof FILL_DOCUMENT_FILE_NAMES)[FillDocumentArtifactType];

// What the acquired DOCUMENT_REFERENCE names: the approved text identity, not the file bytes.
export type FillDocumentReference = Readonly<{
  artifactType: FillDocumentArtifactType;
  documentId: string;
  contentHash: string;
}>;

// The document route's JSON body. `sha256` is over the exact rendered bytes in `base64`.
export type FillDocumentDelivery = Readonly<FillDocumentReference & {
  fileName: FillDocumentFileName;
  mediaType: typeof FILL_DOCUMENT_MEDIA_TYPE;
  byteLength: number;
  sha256: string;
  base64: string;
}>;

// Exactly the writer's FILE proposal (protected-browser-session.ts).
export type FillFileWriteProposal = Readonly<{
  kind: "FILE";
  fileName: FillDocumentFileName;
  mediaType: typeof FILL_DOCUMENT_MEDIA_TYPE;
  byteLength: number;
  sha256: string;
  base64: string;
}>;

// "What I sent": stored in the Fill step's existing artifactReference column when the server
// issues the bytes. No bytes, no text: ids and hashes only.
export type FillSentDocumentReference = Readonly<FillDocumentReference & {
  schema: typeof FILL_SENT_DOCUMENT_SCHEMA;
  fileSha256: string;
  byteLength: number;
  fileName: FillDocumentFileName;
}>;

export class FillDocumentDeliveryError extends Error {
  readonly code = "FILL_TARGET_TRUST_LOST" as const;

  constructor(readonly reason: string) {
    super(`The approved document could not be verified: ${reason}`);
    this.name = "FillDocumentDeliveryError";
  }
}

const SHA256 = /^[a-f0-9]{64}$/;
// answer-packet-domain.ts's SAFE_IDENTIFIER_PATTERN.
const DOCUMENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_BASE64_LENGTH = 4 * Math.ceil(FILL_DOCUMENT_MAX_BYTES / 3);
const DELIVERY_KEYS = [
  "artifactType",
  "base64",
  "byteLength",
  "contentHash",
  "documentId",
  "fileName",
  "mediaType",
  "sha256"
] as const;
const SENT_KEYS = [
  "artifactType",
  "byteLength",
  "contentHash",
  "documentId",
  "fileName",
  "fileSha256",
  "schema"
] as const;

function refuse(reason: string): never {
  throw new FillDocumentDeliveryError(reason);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}

function isArtifactType(value: unknown): value is FillDocumentArtifactType {
  return value === "RESUME" || value === "COVER_LETTER";
}

function isByteLength(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= FILL_DOCUMENT_MAX_BYTES;
}

export function fillDocumentFileName(artifactType: FillDocumentArtifactType): FillDocumentFileName {
  return FILL_DOCUMENT_FILE_NAMES[artifactType];
}

export function expectedBase64Length(byteLength: number): number {
  return 4 * Math.ceil(byteLength / 3);
}

// Shape and bounds only. The base64 length is checked before the alphabet regex reads it.
export function parseFillDocumentDelivery(value: unknown): FillDocumentDelivery {
  if (!isRecord(value) || !exactKeys(value, DELIVERY_KEYS)) refuse("shape");
  const { artifactType, documentId, contentHash, fileName, mediaType, byteLength, sha256, base64 } = value;
  if (!isArtifactType(artifactType)) refuse("artifact type");
  if (typeof documentId !== "string" || !DOCUMENT_ID.test(documentId)) refuse("document id");
  if (typeof contentHash !== "string" || !SHA256.test(contentHash)) refuse("content hash");
  if (fileName !== fillDocumentFileName(artifactType)) refuse("file name");
  if (mediaType !== FILL_DOCUMENT_MEDIA_TYPE) refuse("media type");
  if (!isByteLength(byteLength)) refuse("size");
  if (typeof sha256 !== "string" || !SHA256.test(sha256)) refuse("file hash");
  if (
    typeof base64 !== "string" ||
    base64.length > MAX_BASE64_LENGTH ||
    base64.length !== expectedBase64Length(byteLength) ||
    !BASE64.test(base64)
  ) refuse("encoding");
  return Object.freeze({
    artifactType,
    documentId,
    contentHash,
    fileName: fileName as FillDocumentFileName,
    mediaType: FILL_DOCUMENT_MEDIA_TYPE,
    byteLength,
    sha256,
    base64
  });
}

export function decodeFillDocumentBase64(base64: string, byteLength: number): Uint8Array {
  if (base64.length !== expectedBase64Length(byteLength) || !BASE64.test(base64)) refuse("encoding");
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    refuse("encoding");
  }
  if (binary.length !== byteLength) refuse("size");
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// The client's check before it asks the world to attach anything: the delivery names exactly
// the acquired reference, decodes to exactly byteLength bytes, starts like a zip, and hashes
// to the issued sha256. The world decodes and hashes again before it builds the File.
export async function verifyFillDocumentDelivery(
  value: unknown,
  reference: FillDocumentReference,
  sha256Hex: (bytes: Uint8Array) => string | Promise<string>
): Promise<FillFileWriteProposal> {
  const delivery = parseFillDocumentDelivery(value);
  if (
    delivery.artifactType !== reference.artifactType ||
    delivery.documentId !== reference.documentId ||
    delivery.contentHash !== reference.contentHash
  ) refuse("reference");
  const bytes = decodeFillDocumentBase64(delivery.base64, delivery.byteLength);
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
    refuse("format");
  }
  if ((await sha256Hex(bytes)) !== delivery.sha256) refuse("file hash");
  return Object.freeze({
    kind: "FILE",
    fileName: delivery.fileName,
    mediaType: delivery.mediaType,
    byteLength: delivery.byteLength,
    sha256: delivery.sha256,
    base64: delivery.base64
  });
}

export function serializeFillSentDocumentReference(input: Omit<FillSentDocumentReference, "schema">): string {
  const parsed = parseFillSentDocumentReference(JSON.stringify({ schema: FILL_SENT_DOCUMENT_SCHEMA, ...input }));
  // Fixed key order, so equal records are equal strings.
  return JSON.stringify({
    schema: parsed.schema,
    artifactType: parsed.artifactType,
    documentId: parsed.documentId,
    contentHash: parsed.contentHash,
    fileSha256: parsed.fileSha256,
    byteLength: parsed.byteLength,
    fileName: parsed.fileName
  });
}

export function parseFillSentDocumentReference(value: unknown): FillSentDocumentReference {
  if (typeof value !== "string" || value.length > 1_024) refuse("sent record");
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    refuse("sent record");
  }
  if (!isRecord(raw) || !exactKeys(raw, SENT_KEYS)) refuse("sent record");
  const { schema, artifactType, documentId, contentHash, fileSha256, byteLength, fileName } = raw;
  if (
    schema !== FILL_SENT_DOCUMENT_SCHEMA ||
    !isArtifactType(artifactType) ||
    typeof documentId !== "string" ||
    !DOCUMENT_ID.test(documentId) ||
    typeof contentHash !== "string" ||
    !SHA256.test(contentHash) ||
    typeof fileSha256 !== "string" ||
    !SHA256.test(fileSha256) ||
    !isByteLength(byteLength) ||
    fileName !== fillDocumentFileName(artifactType)
  ) refuse("sent record");
  return Object.freeze({
    schema: FILL_SENT_DOCUMENT_SCHEMA,
    artifactType,
    documentId,
    contentHash,
    fileSha256,
    byteLength,
    fileName: fileName as FillDocumentFileName
  });
}

export function isFillSentDocumentReference(value: unknown): boolean {
  try {
    parseFillSentDocumentReference(value);
    return true;
  } catch {
    return false;
  }
}
