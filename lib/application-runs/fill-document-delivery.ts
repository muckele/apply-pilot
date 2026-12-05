// QA-2c: how an approved résumé or cover letter travels from the server to the in-page writer
// during a live Fill. Shared by the server route, the companion (Node) and the extension's
// service worker, so it imports nothing at runtime: no node:crypto, no zod. The caller hashes
// the decoded bytes with whatever it has (node:crypto, or Web Crypto in the extension).

export const FILL_DOCUMENT_MAX_BYTES = 2 * 1_024 * 1_024;
export const FILL_DOCUMENT_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// The attached file is named after the applicant: "<First>-<Last>-Resume.docx" and
// "<First>-<Last>-Cover-Letter.docx", or plain "Resume.docx" / "Cover-Letter.docx" with no
// confirmed name. The server computes the name; every client and the protected world check it
// against this one strict pattern: ASCII letters and digits in hyphen-separated runs, at most
// 80 characters before the fixed suffix. No path separator, dot, space or control character
// can match.
export const FILL_DOCUMENT_FILE_SUFFIXES = Object.freeze({
  RESUME: "Resume.docx",
  COVER_LETTER: "Cover-Letter.docx"
} as const);
export const FILL_DOCUMENT_NAME_PREFIX_MAX_LENGTH = 80;
export const FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE =
  "^(?:[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,79}-)?(?:Resume|Cover-Letter)\\.docx$";
// Module-private, so no importer can recompile or shadow the instance the checks use (freezing
// would not stop RegExp.prototype.compile, which replaces the matcher before it fails).
// Importers get the source text and isFillDocumentFileName.
const FILL_DOCUMENT_FILE_NAME_PATTERN = new RegExp(FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE, "u");
// The longest name the pattern can match: an 80-character name, a hyphen and the longer suffix.
export const FILL_DOCUMENT_FILE_NAME_MAX_LENGTH =
  FILL_DOCUMENT_NAME_PREFIX_MAX_LENGTH + 1 + FILL_DOCUMENT_FILE_SUFFIXES.COVER_LETTER.length;
// The fixed names issued before applicant names. Accepted only when reading a stored
// sent-document record, never issued, sent to a client or attached again.
const LEGACY_FILL_DOCUMENT_FILE_NAMES = Object.freeze({
  RESUME: "apply-pilot-resume.docx",
  COVER_LETTER: "apply-pilot-cover-letter.docx"
} as const);
export const FILL_SENT_DOCUMENT_SCHEMA = "apply-pilot/fill-sent-document/v1";

// Why the protected world's file-chip rule didn't count a sent document as filled (2026-12-04,
// after the Figma run's false failure). A closed code, never page text: the world's result carries
// it, the extension's finalize step reports it, and the server keeps it in that step's sent-document
// record (artifactReference), so a failed attachment says which check failed. The world's
// PROTECTED_CHIP_CHECKS documents each code.
export const FILL_CHIP_CHECKS = [
  "OUTSIDE_CHANGE_HEAD",
  "OUTSIDE_CHANGE_WIDGET",
  "OUTSIDE_CHANGE_FORM",
  "OUTSIDE_CHANGE_PAGE",
  "OUTSIDE_EVENT",
  "NEW_TEXT",
  "BUSY",
  "NAME_NOT_SHOWN",
  "READING_CHANGED",
  "APPLICANT",
  "CANDIDATE_LOST",
  "WORK_BUDGET"
] as const;
export type FillChipCheck = (typeof FILL_CHIP_CHECKS)[number];

export function isFillChipCheck(value: unknown): value is FillChipCheck {
  return typeof value === "string" && (FILL_CHIP_CHECKS as readonly string[]).includes(value);
}

export type FillDocumentArtifactType = keyof typeof FILL_DOCUMENT_FILE_SUFFIXES;
// A name that passed isFillDocumentFileName: the only names issued, sent or attached.
export type FillDocumentFileName = string & { readonly __fillDocumentFileName: true };
// A name read back from a stored sent-document record: an issued name, or one of the fixed
// names issued before applicant names.
export type StoredFillDocumentFileName = FillDocumentFileName | (typeof LEGACY_FILL_DOCUMENT_FILE_NAMES)[FillDocumentArtifactType];

// The applicant's own confirmed name, from their application details. Unconfirmed parts are null.
export type FillDocumentApplicantName = Readonly<{
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
}>;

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
// issues the bytes. Ids, hashes and the issued file name, which carries the applicant's own
// name; never the bytes or the document text. No API returns this column.
// A FAILED step's record may also say why the chip rule didn't count it (chipCheck), added once,
// when the attempt is finalized. That closed code alone is read back by the run's Fill status (GET).
export type FillSentDocumentReference = Readonly<FillDocumentReference & {
  schema: typeof FILL_SENT_DOCUMENT_SCHEMA;
  fileSha256: string;
  byteLength: number;
  fileName: StoredFillDocumentFileName;
  chipCheck?: FillChipCheck;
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
const SENT_KEYS_WITH_CHIP_CHECK = [
  "artifactType",
  "byteLength",
  "chipCheck",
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

export function isFillDocumentArtifactType(value: unknown): value is FillDocumentArtifactType {
  return value === "RESUME" || value === "COVER_LETTER";
}

function isByteLength(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= FILL_DOCUMENT_MAX_BYTES;
}

// Letters that carry no combining mark to strip, written the way an ASCII keyboard would.
const LATIN_LETTER_FOLDS: Readonly<Record<string, string>> = Object.freeze({
  "ß": "ss", "ẞ": "SS", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ø": "o", "Ø": "O",
  "đ": "d", "Đ": "D", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ł": "l", "Ł": "L",
  "ı": "i", "ħ": "h", "Ħ": "H", "ŋ": "ng", "Ŋ": "Ng", "ĸ": "k"
});
// An apostrophe joins a name ("O'Brien" is "OBrien"). Stripped before NFKD, which would turn
// the acute accent U+00B4 into a space and a combining mark.
const APOSTROPHES = /['’ʼ‘`´]/gu;
// Generous for any real name, and bounds the work done on a stored value.
const NAME_INPUT_MAX_LENGTH = 400;

function nameSegment(value: string | null): string {
  if (typeof value !== "string") return "";
  return value
    .slice(0, NAME_INPUT_MAX_LENGTH)
    .replace(APOSTROPHES, "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[ßẞæÆœŒøØđĐðÐþÞłŁıħĦŋŊĸ]/gu, (letter) => LATIN_LETTER_FOLDS[letter] ?? "")
    .replace(APOSTROPHES, "")
    // Anything else outside A-Z, a-z and 0-9 becomes one hyphen.
    .replace(/[^A-Za-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

// "<First>-<Last>" from the applicant's confirmed name, as ASCII letters and digits in
// hyphen-separated runs, at most 80 characters. Empty when there is nothing to keep.
export function fillDocumentNamePrefix(name: FillDocumentApplicantName | null): string {
  if (name === null) return "";
  const first = nameSegment(name.firstName);
  const last = nameSegment(name.lastName);
  const full = nameSegment(name.fullName);
  const chosen = first && last ? `${first}-${last}` : full || first || last;
  return chosen.slice(0, FILL_DOCUMENT_NAME_PREFIX_MAX_LENGTH).replace(/-+$/u, "");
}

// The name the server issues for this document. It always passes isFillDocumentFileName.
export function fillDocumentFileName(
  artifactType: FillDocumentArtifactType,
  name: FillDocumentApplicantName | null
): FillDocumentFileName {
  const prefix = fillDocumentNamePrefix(name);
  const suffix = FILL_DOCUMENT_FILE_SUFFIXES[artifactType];
  const fileName: string = prefix ? `${prefix}-${suffix}` : suffix;
  if (!isFillDocumentFileName(fileName, artifactType)) refuse("file name");
  return fileName;
}

// The one strict check. With an artifact type, the suffix must also name that document.
export function isFillDocumentFileName(
  value: unknown,
  artifactType?: FillDocumentArtifactType
): value is FillDocumentFileName {
  if (
    typeof value !== "string" ||
    value.length > FILL_DOCUMENT_FILE_NAME_MAX_LENGTH ||
    !FILL_DOCUMENT_FILE_NAME_PATTERN.test(value)
  ) return false;
  if (artifactType === undefined) return true;
  if (!isFillDocumentArtifactType(artifactType)) return false;
  const suffix = FILL_DOCUMENT_FILE_SUFFIXES[artifactType];
  return value === suffix || value.endsWith(`-${suffix}`);
}

export function expectedBase64Length(byteLength: number): number {
  return 4 * Math.ceil(byteLength / 3);
}

// Shape and bounds only. The base64 length is checked before the alphabet regex reads it.
export function parseFillDocumentDelivery(value: unknown): FillDocumentDelivery {
  if (!isRecord(value) || !exactKeys(value, DELIVERY_KEYS)) refuse("shape");
  const { artifactType, documentId, contentHash, fileName, mediaType, byteLength, sha256, base64 } = value;
  if (!isFillDocumentArtifactType(artifactType)) refuse("artifact type");
  if (typeof documentId !== "string" || !DOCUMENT_ID.test(documentId)) refuse("document id");
  if (typeof contentHash !== "string" || !SHA256.test(contentHash)) refuse("content hash");
  if (!isFillDocumentFileName(fileName, artifactType)) refuse("file name");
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

// A stored record may hold a name issued before applicant names; a new record never does.
function isStoredFillDocumentFileName(
  value: unknown,
  artifactType: FillDocumentArtifactType
): value is StoredFillDocumentFileName {
  return isFillDocumentFileName(value, artifactType) || value === LEGACY_FILL_DOCUMENT_FILE_NAMES[artifactType];
}

export function serializeFillSentDocumentReference(
  // Validating boundary: the name must pass the one strict pattern for its document.
  input: Omit<FillSentDocumentReference, "schema" | "fileName" | "chipCheck"> & { fileName: string }
): string {
  if (!isFillDocumentFileName(input.fileName, input.artifactType)) refuse("sent record");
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
  if (!isRecord(raw) || !(exactKeys(raw, SENT_KEYS) || exactKeys(raw, SENT_KEYS_WITH_CHIP_CHECK))) refuse("sent record");
  if ("chipCheck" in raw && !isFillChipCheck(raw.chipCheck)) refuse("sent record");
  const { schema, artifactType, documentId, contentHash, fileSha256, byteLength, fileName } = raw;
  if (
    schema !== FILL_SENT_DOCUMENT_SCHEMA ||
    !isFillDocumentArtifactType(artifactType) ||
    typeof documentId !== "string" ||
    !DOCUMENT_ID.test(documentId) ||
    typeof contentHash !== "string" ||
    !SHA256.test(contentHash) ||
    typeof fileSha256 !== "string" ||
    !SHA256.test(fileSha256) ||
    !isByteLength(byteLength) ||
    !isStoredFillDocumentFileName(fileName, artifactType)
  ) refuse("sent record");
  return Object.freeze({
    schema: FILL_SENT_DOCUMENT_SCHEMA,
    artifactType,
    documentId,
    contentHash,
    fileSha256,
    byteLength,
    fileName,
    ...(isFillChipCheck(raw.chipCheck) ? { chipCheck: raw.chipCheck } : {})
  });
}

// The stored record with why the chip rule didn't count the sent document, in the fixed key order
// with chipCheck last. Throws on anything that isn't a valid stored record.
export function recordFillChipCheck(reference: string, chipCheck: FillChipCheck): string {
  const parsed = parseFillSentDocumentReference(reference);
  if (!isFillChipCheck(chipCheck)) refuse("sent record");
  return JSON.stringify({
    schema: parsed.schema,
    artifactType: parsed.artifactType,
    documentId: parsed.documentId,
    contentHash: parsed.contentHash,
    fileSha256: parsed.fileSha256,
    byteLength: parsed.byteLength,
    fileName: parsed.fileName,
    chipCheck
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
