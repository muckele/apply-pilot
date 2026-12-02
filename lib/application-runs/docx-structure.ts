import { inflateRawSync } from "node:zlib";

// QA-2c, security review note N5: before the server hands a rendered DOCX to a live Fill, it
// checks that the bytes are a plain zip holding a Word document and nothing that reaches out:
// no external relationship, no attached template, no macros or embedded objects, no DTDs.
// The renderer is our own, so this is a second line, not a parser for arbitrary uploads. Every
// read is bounded before it happens: entry count, entry sizes, total inflated size.

const MAX_ENTRIES = 200;
const MAX_ENTRY_BYTES = 8 * 1_024 * 1_024;
const MAX_TOTAL_INFLATED_BYTES = 32 * 1_024 * 1_024;
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_LENGTH = 22;
const WORD_MAIN_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const REQUIRED_PARTS = ["[Content_Types].xml", "_rels/.rels", "word/document.xml"] as const;
// The internal parts a plain Word document links to. Everything else (hyperlinks, images, OLE
// objects, alt chunks, sub-documents, attached templates) is refused: our renderer emits none.
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const ALLOWED_RELATIONSHIP_TYPES = new Set([
  `${OFFICE}officeDocument`,
  "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  `${OFFICE}extended-properties`,
  `${OFFICE}custom-properties`,
  `${OFFICE}styles`,
  `${OFFICE}stylesWithEffects`,
  `${OFFICE}numbering`,
  `${OFFICE}footnotes`,
  `${OFFICE}endnotes`,
  `${OFFICE}settings`,
  `${OFFICE}webSettings`,
  `${OFFICE}comments`,
  `${OFFICE}fontTable`,
  `${OFFICE}theme`,
  `${OFFICE}header`,
  `${OFFICE}footer`
]);

export class DocxStructureError extends Error {
  constructor(readonly reason: string) {
    super(`The rendered document failed the structure check: ${reason}`);
    this.name = "DocxStructureError";
  }
}

function refuse(reason: string): never {
  throw new DocxStructureError(reason);
}

type Entry = Readonly<{
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}>;

function findEndOfCentralDirectory(bytes: Buffer): number {
  if (bytes.length < EOCD_MIN_LENGTH) refuse("not a zip");
  // The record must end exactly at the end of the buffer (with its own comment, if any).
  const earliest = Math.max(0, bytes.length - EOCD_MIN_LENGTH - 0xffff);
  for (let offset = bytes.length - EOCD_MIN_LENGTH; offset >= earliest; offset -= 1) {
    if (bytes.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    if (offset + EOCD_MIN_LENGTH + bytes.readUInt16LE(offset + 20) === bytes.length) return offset;
  }
  return refuse("not a zip");
}

function decodeName(raw: Buffer): string {
  const name = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  if (
    name.length === 0 ||
    name.length > 255 ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.split("/").some((segment) => segment === ".." || segment === ".") ||
    /[\u0000-\u001f\u007f:]/u.test(name)
  ) refuse("entry name");
  return name;
}

function readEntries(bytes: Buffer): Entry[] {
  const eocd = findEndOfCentralDirectory(bytes);
  const diskNumber = bytes.readUInt16LE(eocd + 4);
  const centralDisk = bytes.readUInt16LE(eocd + 6);
  const entriesOnDisk = bytes.readUInt16LE(eocd + 8);
  const totalEntries = bytes.readUInt16LE(eocd + 10);
  const centralSize = bytes.readUInt32LE(eocd + 12);
  const centralOffset = bytes.readUInt32LE(eocd + 16);
  if (
    diskNumber !== 0 ||
    centralDisk !== 0 ||
    entriesOnDisk !== totalEntries ||
    totalEntries === 0xffff ||
    centralOffset === 0xffffffff ||
    centralSize === 0xffffffff
  ) refuse("unsupported zip");
  if (totalEntries < REQUIRED_PARTS.length || totalEntries > MAX_ENTRIES) refuse("entry count");
  if (centralOffset + centralSize !== eocd) refuse("central directory");

  const entries: Entry[] = [];
  const names = new Set<string>();
  let cursor = centralOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > eocd || bytes.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) refuse("central directory");
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localHeaderOffset = bytes.readUInt32LE(cursor + 42);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > eocd) refuse("central directory");
    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0) refuse("encrypted entry");
    if (method !== 0 && method !== 8) refuse("compression method");
    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) refuse("unsupported zip");
    if (uncompressedSize > MAX_ENTRY_BYTES || compressedSize > bytes.length) refuse("entry size");
    if (method === 0 && compressedSize !== uncompressedSize) refuse("entry size");
    const name = decodeName(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    if (names.has(name)) refuse("duplicate entry");
    names.add(name);
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    cursor = next;
  }
  if (cursor !== eocd) refuse("central directory");
  return entries;
}

function readEntryBytes(bytes: Buffer, entry: Entry, centralOffset: number): Buffer {
  const local = entry.localHeaderOffset;
  if (local + 30 > centralOffset || bytes.readUInt32LE(local) !== LOCAL_SIGNATURE) refuse("local header");
  const nameLength = bytes.readUInt16LE(local + 26);
  const extraLength = bytes.readUInt16LE(local + 28);
  const nameStart = local + 30;
  if (nameStart + nameLength > centralOffset) refuse("local header");
  if (bytes.subarray(nameStart, nameStart + nameLength).toString("utf8") !== entry.name) refuse("local header");
  const dataStart = nameStart + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > centralOffset) refuse("local header");
  const data = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) return data;
  let inflated: Buffer;
  try {
    inflated = inflateRawSync(data, { maxOutputLength: Math.max(1, entry.uncompressedSize) });
  } catch {
    refuse("entry size");
  }
  if (inflated.length !== entry.uncompressedSize) refuse("entry size");
  return inflated;
}

function isActiveContent(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".bin") ||
    lower.includes("/embeddings/") ||
    lower.includes("/activex/") ||
    lower.startsWith("customui/") ||
    lower.endsWith(".dotm") ||
    lower.endsWith(".docm");
}

function relationshipTargets(xml: string): string[] {
  const targets: string[] = [];
  for (const match of xml.matchAll(/\bTarget\s*=\s*(["'])(.*?)\1/gsu)) targets.push(match[2]);
  return targets;
}

function checkRelationships(xml: string): void {
  if (/\bTargetMode\s*=\s*(["'])\s*external\s*\1/iu.test(xml)) refuse("external relationship");
  // A target with a scheme, a protocol-relative or a UNC path points outside the package
  // whatever its TargetMode says.
  for (const target of relationshipTargets(xml)) {
    const trimmed = target.trim();
    if (/^[a-z][a-z0-9+.-]*:/iu.test(trimmed) || trimmed.startsWith("//") || trimmed.startsWith("\\\\")) {
      refuse("external relationship");
    }
  }
  if (/attachedTemplate/iu.test(xml)) refuse("attached template");
  // Plain, unprefixed elements and attributes only: the renderer emits nothing else, and a prefix
  // or a repeated attribute could show these checks a different value than a consumer reads.
  if (/<\/?[\w.-]+:Relationships?\b/u.test(xml)) refuse("relationship type");
  for (const match of xml.matchAll(/<Relationship\b[^>]*>/gsu)) {
    if (/\s[\w.-]+:[\w.-]+\s*=/u.test(match[0])) refuse("relationship type");
    const types = attributes(match[0], "Type");
    const modes = attributes(match[0], "TargetMode");
    if (types.length !== 1 || modes.length > 1) refuse("relationship type");
    if (modes.length === 1 && modes[0] !== "Internal") refuse("external relationship");
    if (!ALLOWED_RELATIONSHIP_TYPES.has(types[0])) refuse("relationship type");
  }
}

// Every value of an exact, whitespace-preceded attribute name in one tag.
function attributes(tag: string, name: string): string[] {
  return [...tag.matchAll(new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "gsu"))].map((match) => match[2]);
}

function attribute(tag: string, name: string): string | null {
  const values = attributes(tag, name);
  return values.length === 1 ? values[0] : null;
}

// The content type of /word/document.xml, whatever order the Override's attributes are in.
function mainPartContentType(xml: string): string | null {
  let found: string | null = null;
  for (const match of xml.matchAll(/<Override\b[^>]*>/gsu)) {
    if (attribute(match[0], "PartName") !== "/word/document.xml") continue;
    if (found !== null) return null;
    found = attribute(match[0], "ContentType");
  }
  return found;
}

export function assertSafeDocxStructure(input: Uint8Array): void {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const entries = readEntries(bytes);
  const centralOffset = bytes.readUInt32LE(findEndOfCentralDirectory(bytes) + 16);
  const names = new Set(entries.map((entry) => entry.name));
  for (const part of REQUIRED_PARTS) if (!names.has(part)) refuse("missing part");

  let totalInflated = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const entry of entries) {
    if (entry.name.endsWith("/")) {
      if (entry.uncompressedSize !== 0) refuse("entry size");
      continue;
    }
    if (isActiveContent(entry.name)) refuse("active content");
    totalInflated += entry.uncompressedSize;
    if (totalInflated > MAX_TOTAL_INFLATED_BYTES) refuse("entry size");
    const content = readEntryBytes(bytes, entry, centralOffset);
    const lower = entry.name.toLowerCase();
    if (!lower.endsWith(".xml") && !lower.endsWith(".rels")) continue;
    // UTF-8 only, so the checks below read the same text a consumer will.
    if (content.length >= 2 && ((content[0] === 0xff && content[1] === 0xfe) || (content[0] === 0xfe && content[1] === 0xff))) {
      refuse("encoding");
    }
    let xml: string;
    try {
      xml = decoder.decode(content);
    } catch {
      refuse("encoding");
    }
    if (xml.includes("\u0000")) refuse("encoding");
    const declared = /^\uFEFF?<\?xml\b[^>]*\bencoding\s*=\s*(["'])(.*?)\1/u.exec(xml);
    if (declared && declared[2].toLowerCase() !== "utf-8") refuse("encoding");
    if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) refuse("document type declaration");
    // No character references in the package's own wiring: they could spell a scheme, a mode
    // or a relationship type the checks below would not see.
    if (
      (lower.endsWith(".rels") || entry.name === "[Content_Types].xml" || lower === "word/settings.xml") &&
      /&(?!(?:amp|lt|gt|quot|apos);)/u.test(xml)
    ) refuse("entity reference");
    if (lower.endsWith(".rels")) checkRelationships(xml);
    if (lower === "word/settings.xml" && /attachedTemplate/iu.test(xml)) refuse("attached template");
    if (entry.name === "[Content_Types].xml") {
      if (mainPartContentType(xml) !== WORD_MAIN_CONTENT_TYPE) refuse("content type");
      if (/macroEnabled|vbaProject|template\.main\+xml/iu.test(xml)) refuse("content type");
    }
  }
}
