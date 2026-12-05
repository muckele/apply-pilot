import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  PROTECTED_ATTACHMENT_FILE_NAME_PATTERN,
  PROTECTED_ATTACHMENT_MEDIA_TYPE,
  PROTECTED_CHIP_CHECKS,
  PROTECTED_MAX_ATTACHMENT_BYTES
} from "@/lib/application-browser/protected-browser-world";
import {
  FILL_CHIP_CHECKS,
  FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE,
  FILL_DOCUMENT_MAX_BYTES,
  FILL_DOCUMENT_MEDIA_TYPE,
  FillDocumentDeliveryError,
  fillDocumentFileName,
  fillDocumentNamePrefix,
  isFillDocumentFileName,
  isFillSentDocumentReference,
  parseFillDocumentDelivery,
  parseFillSentDocumentReference,
  recordFillChipCheck,
  serializeFillSentDocumentReference,
  verifyFillDocumentDelivery
} from "@/lib/application-runs/fill-document-delivery";

const DOCUMENT_ID = "clw0000000000000000000009";
const CONTENT_HASH = "c".repeat(64);
const BYTES = Buffer.concat([Buffer.from("PK\u0003\u0004", "latin1"), Buffer.from("synthetic docx body")]);
const SHA = createHash("sha256").update(BYTES).digest("hex");
const nodeSha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const reference = { artifactType: "RESUME" as const, documentId: DOCUMENT_ID, contentHash: CONTENT_HASH };

function delivery(overrides: Record<string, unknown> = {}) {
  return {
    artifactType: "RESUME",
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileName: "Ada-Example-Resume.docx",
    mediaType: FILL_DOCUMENT_MEDIA_TYPE,
    byteLength: BYTES.length,
    sha256: SHA,
    base64: BYTES.toString("base64"),
    ...overrides
  };
}

async function refused(promise: Promise<unknown>, reason: string) {
  await assert.rejects(promise, (error: unknown) =>
    error instanceof FillDocumentDeliveryError && error.reason === reason && error.code === "FILL_TARGET_TRUST_LOST");
}

const PATTERN = new RegExp(FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE, "u");

test("the compiled pattern the checks use is not exported, so no importer can loosen it", async () => {
  const exported = await import("@/lib/application-runs/fill-document-delivery");
  for (const value of Object.values(exported)) assert.equal(value instanceof RegExp, false);
});

test("the delivery contract matches the protected world's attachment limits exactly", () => {
  assert.equal(FILL_DOCUMENT_MAX_BYTES, PROTECTED_MAX_ATTACHMENT_BYTES);
  assert.equal(FILL_DOCUMENT_MEDIA_TYPE, PROTECTED_ATTACHMENT_MEDIA_TYPE);
  // One strict pattern: the route, the companion, the extension and the world all check this one.
  assert.equal(PROTECTED_ATTACHMENT_FILE_NAME_PATTERN, FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE);
  assert.equal(PATTERN.source, FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE);
  assert.ok(FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE.startsWith("^"));
  assert.ok(FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE.endsWith("$"));
});

test("the files are named after the applicant's confirmed name", () => {
  const ada = { firstName: "Ada", lastName: "Example", fullName: "Ada Example" };
  assert.equal(fillDocumentFileName("RESUME", ada), "Ada-Example-Resume.docx");
  assert.equal(fillDocumentFileName("COVER_LETTER", ada), "Ada-Example-Cover-Letter.docx");
  // First and last name win over the full name, which may carry a middle name.
  assert.equal(
    fillDocumentFileName("RESUME", { firstName: "Mary", lastName: "Watson", fullName: "Mary Jane Watson" }),
    "Mary-Watson-Resume.docx"
  );
  // Without both, the confirmed full name is used as written.
  assert.equal(
    fillDocumentFileName("RESUME", { firstName: null, lastName: null, fullName: "Mary Jane Watson" }),
    "Mary-Jane-Watson-Resume.docx"
  );
  assert.equal(
    fillDocumentFileName("RESUME", { firstName: "Mary", lastName: null, fullName: "Mary Jane Watson" }),
    "Mary-Jane-Watson-Resume.docx"
  );
  assert.equal(fillDocumentFileName("RESUME", { firstName: "Cher", lastName: null, fullName: null }), "Cher-Resume.docx");
});

test("with no confirmed name the files are plain Resume.docx and Cover-Letter.docx", () => {
  assert.equal(fillDocumentFileName("RESUME", null), "Resume.docx");
  assert.equal(fillDocumentFileName("COVER_LETTER", null), "Cover-Letter.docx");
  const empty = { firstName: "  ", lastName: "", fullName: null };
  assert.equal(fillDocumentFileName("RESUME", empty), "Resume.docx");
  // A name with no Latin letters or digits at all leaves nothing to keep.
  assert.equal(
    fillDocumentFileName("COVER_LETTER", { firstName: "李", lastName: "雷", fullName: "李雷" }),
    "Cover-Letter.docx"
  );
});

test("accents become plain ASCII letters", () => {
  const cases: Array<[string, string, string]> = [
    ["José", "Núñez", "Jose-Nunez"],
    ["Zoë", "Ødegård-Lee", "Zoe-Odegard-Lee"],
    ["Łukasz", "Żółć", "Lukasz-Zolc"],
    ["Søren", "Straße", "Soren-Strasse"],
    ["Ægir", "Þórsson", "AEgir-Thorsson"],
    ["François", "Œuvre", "Francois-OEuvre"],
    ["Đặng", "Thị", "Dang-Thi"],
    ["Ａｄａ", "ﬁnch", "Ada-finch"]
  ];
  for (const [firstName, lastName, expected] of cases) {
    assert.equal(fillDocumentNamePrefix({ firstName, lastName, fullName: null }), expected, `${firstName} ${lastName}`);
  }
  assert.equal(fillDocumentNamePrefix({ firstName: "Seán", lastName: "O'Brien", fullName: null }), "Sean-OBrien");
  assert.equal(fillDocumentNamePrefix({ firstName: "D’Arcy", lastName: "Smith", fullName: null }), "DArcy-Smith");
  // An acute accent typed as an apostrophe is stripped too, before NFKD splits it.
  assert.equal(fillDocumentNamePrefix({ firstName: "Liam", lastName: "O´Brien", fullName: null }), "Liam-OBrien");
  assert.equal(fillDocumentNamePrefix({ firstName: "Ana", lastName: "Dʼaz", fullName: null }), "Ana-Daz");
});

test("a name can never put a path, a dot, a control character or a header into the file name", () => {
  const hostile: Array<[string, string]> = [
    ["../../etc/passwd", "etc-passwd"],
    ["..\\..\\Windows\\System32", "Windows-System32"],
    ["Ada.Example", "Ada-Example"],
    ["resume.pdf", "resume-pdf"],
    [".docx", "docx"],
    ["Ada\u0000Example", "Ada-Example"],
    ["Ada\r\nContent-Disposition: attachment", "Ada-Content-Disposition-attachment"],
    ["Ada‮exe.docx", "Ada-exe-docx"],
    ["  --Ada--  ", "Ada"],
    ["Ada   ---   Example", "Ada-Example"],
    ["<script>alert(1)</script>", "script-alert-1-script"],
    ["%2e%2e%2f", "2e-2e-2f"],
    ["CON", "CON"],
    ["Ada/Example", "Ada-Example"]
  ];
  for (const [fullName, expected] of hostile) {
    const name = { firstName: null, lastName: null, fullName };
    assert.equal(fillDocumentNamePrefix(name), expected, JSON.stringify(fullName));
    const resume = fillDocumentFileName("RESUME", name);
    assert.ok(isFillDocumentFileName(resume, "RESUME"), resume);
    assert.ok(/^[A-Za-z0-9-]+\.docx$/.test(resume), resume);
  }
});

test("the name is cut to 80 characters before the suffix, never ending on a hyphen", () => {
  const long = { firstName: "A".repeat(50), lastName: "B".repeat(50), fullName: null };
  const prefix = fillDocumentNamePrefix(long);
  assert.equal(prefix.length, 80);
  assert.equal(prefix, `${"A".repeat(50)}-${"B".repeat(29)}`);
  assert.equal(fillDocumentFileName("COVER_LETTER", long), `${prefix}-Cover-Letter.docx`);
  // A cut that lands just after a hyphen drops it.
  assert.equal(fillDocumentNamePrefix({ firstName: "C".repeat(79), lastName: "Dee", fullName: null }), "C".repeat(79));
  // Very long input is bounded before it is processed.
  const huge = { firstName: "é".repeat(100_000), lastName: "x", fullName: null };
  assert.ok(fillDocumentNamePrefix(huge).length <= 80);
  assert.ok(isFillDocumentFileName(fillDocumentFileName("RESUME", huge), "RESUME"));
});

test("the one strict pattern accepts only applicant-named DOCX files of the right kind", () => {
  const accepted: Array<[string, "RESUME" | "COVER_LETTER"]> = [
    ["Resume.docx", "RESUME"],
    ["Cover-Letter.docx", "COVER_LETTER"],
    ["Ada-Example-Resume.docx", "RESUME"],
    ["Ada-Example-Cover-Letter.docx", "COVER_LETTER"],
    ["Cher-Resume.docx", "RESUME"],
    ["X1-Resume.docx", "RESUME"],
    [`${"A".repeat(80)}-Resume.docx`, "RESUME"],
    [`${"A".repeat(40)}-${"B".repeat(39)}-Cover-Letter.docx`, "COVER_LETTER"]
  ];
  for (const [name, type] of accepted) {
    assert.ok(isFillDocumentFileName(name, type), name);
    assert.ok(isFillDocumentFileName(name), name);
  }
  const refusedNames = [
    "apply-pilot-resume.docx",
    "apply-pilot-cover-letter.docx",
    "resume.docx",
    "Ada-Example-resume.docx",
    "Ada-Example-Resume.DOCX",
    "Ada-Example-Resume.docx.exe",
    "Ada-Example-Resume.pdf",
    "AdaResume.docx",
    "-Resume.docx",
    "Ada--Example-Resume.docx",
    "Ada-Example--Resume.docx",
    "../Ada-Resume.docx",
    "..-Resume.docx",
    "Ada/Example-Resume.docx",
    "Ada\\Example-Resume.docx",
    "Ada.Example-Resume.docx",
    "Ada Example-Resume.docx",
    "Ada\u0000-Resume.docx",
    "Ada\n-Resume.docx",
    "José-Resume.docx",
    "Ada-Example-Resume.docx ",
    " Ada-Example-Resume.docx",
    `${"A".repeat(81)}-Resume.docx`,
    `${"A".repeat(40)}-${"B".repeat(40)}-Cover-Letter.docx`,
    "CON.docx",
    "Resume",
    ".docx",
    "",
    `${"A".repeat(10_000)}-Resume.docx`
  ];
  for (const name of refusedNames) {
    assert.equal(isFillDocumentFileName(name), false, JSON.stringify(name));
    assert.equal(PATTERN.test(name), false, JSON.stringify(name));
  }
  for (const value of [null, undefined, 1, {}, ["Resume.docx"]]) {
    assert.equal(isFillDocumentFileName(value), false);
  }
  // The suffix must match the document it names.
  assert.equal(isFillDocumentFileName("Ada-Example-Cover-Letter.docx", "RESUME"), false);
  assert.equal(isFillDocumentFileName("Ada-Example-Resume.docx", "COVER_LETTER"), false);
  assert.equal(isFillDocumentFileName("Cover-Letter.docx", "RESUME"), false);
  assert.equal(isFillDocumentFileName("Resume.docx", "COVER_LETTER"), false);
});

test("a verified delivery becomes exactly the writer's FILE proposal", async () => {
  const proposal = await verifyFillDocumentDelivery(delivery(), reference, nodeSha);
  assert.deepEqual(proposal, {
    kind: "FILE",
    fileName: "Ada-Example-Resume.docx",
    mediaType: FILL_DOCUMENT_MEDIA_TYPE,
    byteLength: BYTES.length,
    sha256: SHA,
    base64: BYTES.toString("base64")
  });
  assert.ok(Object.isFrozen(proposal));
  const unnamed = await verifyFillDocumentDelivery(delivery({ fileName: "Resume.docx" }), reference, nodeSha);
  assert.equal(unnamed.fileName, "Resume.docx");
});

test("a wrong hash, a wrong size or a different document is refused before any write", async () => {
  await refused(verifyFillDocumentDelivery(delivery({ sha256: "0".repeat(64) }), reference, nodeSha), "file hash");
  await refused(verifyFillDocumentDelivery(delivery({ byteLength: BYTES.length + 1 }), reference, nodeSha), "size");
  await refused(verifyFillDocumentDelivery(delivery({ byteLength: BYTES.length + 4 }), reference, nodeSha), "encoding");
  const shorter = Buffer.concat([BYTES, Buffer.from("xyz")]);
  await refused(
    verifyFillDocumentDelivery(delivery({ base64: shorter.toString("base64"), byteLength: shorter.length - 1 }), reference, nodeSha),
    "size"
  );
  await refused(verifyFillDocumentDelivery(delivery({ documentId: "clw0000000000000000000010" }), reference, nodeSha), "reference");
  await refused(verifyFillDocumentDelivery(delivery({ contentHash: "d".repeat(64) }), reference, nodeSha), "reference");
  await refused(
    verifyFillDocumentDelivery(delivery({ artifactType: "COVER_LETTER", fileName: "Ada-Example-Cover-Letter.docx" }), reference, nodeSha),
    "reference"
  );
});

test("bytes that are not a zip are refused even when the hash matches", async () => {
  const text = Buffer.from("plain text pretending to be a document");
  await refused(
    verifyFillDocumentDelivery(delivery({
      byteLength: text.length,
      base64: text.toString("base64"),
      sha256: nodeSha(text)
    }), reference, nodeSha),
    "format"
  );
});

test("the delivery shape is closed: names, types, sizes and encoding are exact", () => {
  const bad: Array<[Record<string, unknown>, string]> = [
    [{ fileName: "resume.docx" }, "file name"],
    [{ fileName: "Ada-Example-Cover-Letter.docx" }, "file name"],
    [{ fileName: "Cover-Letter.docx" }, "file name"],
    // The old fixed names are never issued again, so a client refuses them too.
    [{ fileName: "apply-pilot-resume.docx" }, "file name"],
    [{ fileName: "../Ada-Resume.docx" }, "file name"],
    [{ fileName: "Ada.Example-Resume.docx" }, "file name"],
    [{ fileName: 7 }, "file name"],
    [{ mediaType: "application/pdf" }, "media type"],
    [{ byteLength: 0 }, "size"],
    [{ byteLength: FILL_DOCUMENT_MAX_BYTES + 1 }, "size"],
    [{ byteLength: 1.5 }, "size"],
    [{ base64: `${BYTES.toString("base64").slice(0, -4)}!!!!` }, "encoding"],
    [{ base64: ` ${BYTES.toString("base64").slice(1)}` }, "encoding"],
    [{ sha256: SHA.toUpperCase() }, "file hash"],
    [{ documentId: "../other" }, "document id"],
    [{ artifactType: "PORTFOLIO" }, "artifact type"],
    [{ extra: true }, "shape"]
  ];
  for (const [overrides, reason] of bad) {
    assert.throws(() => parseFillDocumentDelivery(delivery(overrides)), (error: unknown) =>
      error instanceof FillDocumentDeliveryError && error.reason === reason, JSON.stringify(overrides));
  }
  assert.throws(() => parseFillDocumentDelivery(null), FillDocumentDeliveryError);
  assert.throws(() => parseFillDocumentDelivery([]), FillDocumentDeliveryError);
});

test("an oversized base64 string is refused by length before its content is read", () => {
  const huge = "A".repeat(4 * Math.ceil(FILL_DOCUMENT_MAX_BYTES / 3) + 4);
  assert.throws(
    () => parseFillDocumentDelivery(delivery({ base64: huge, byteLength: FILL_DOCUMENT_MAX_BYTES })),
    (error: unknown) => error instanceof FillDocumentDeliveryError && error.reason === "encoding"
  );
});

test("the sent-document record holds ids, hashes and the issued name, in one canonical form", () => {
  const serialized = serializeFillSentDocumentReference({
    artifactType: "RESUME",
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileSha256: SHA,
    byteLength: BYTES.length,
    fileName: "Ada-Example-Resume.docx"
  });
  assert.equal(
    serialized,
    JSON.stringify({
      schema: "apply-pilot/fill-sent-document/v1",
      artifactType: "RESUME",
      documentId: DOCUMENT_ID,
      contentHash: CONTENT_HASH,
      fileSha256: SHA,
      byteLength: BYTES.length,
      fileName: "Ada-Example-Resume.docx"
    })
  );
  assert.deepEqual(parseFillSentDocumentReference(serialized).fileSha256, SHA);
  assert.throws(() => parseFillSentDocumentReference(serialized.replace("RESUME", "COVER_LETTER")), FillDocumentDeliveryError);
  assert.throws(() => parseFillSentDocumentReference("{}"), FillDocumentDeliveryError);
  assert.throws(() => parseFillSentDocumentReference(null), FillDocumentDeliveryError);
  assert.throws(() => serializeFillSentDocumentReference({
    artifactType: "RESUME",
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileSha256: SHA,
    byteLength: 0,
    fileName: "Ada-Example-Resume.docx"
  }), FillDocumentDeliveryError);
  for (const fileName of ["Ada-Example-Cover-Letter.docx", "../Ada-Resume.docx", "Ada.Example-Resume.docx"]) {
    assert.throws(() => serializeFillSentDocumentReference({
      artifactType: "RESUME",
      documentId: DOCUMENT_ID,
      contentHash: CONTENT_HASH,
      fileSha256: SHA,
      byteLength: BYTES.length,
      fileName
    }), FillDocumentDeliveryError, fileName);
  }
});

// 2026-12-04: a FAILED file step's record also says why the world's chip rule didn't count it.
test("a sent record can carry why the file chip didn't count: one closed code, last, and only that", () => {
  const serialized = serializeFillSentDocumentReference({
    artifactType: "RESUME",
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileSha256: SHA,
    byteLength: BYTES.length,
    fileName: "Ada-Example-Resume.docx"
  });
  const checked = recordFillChipCheck(serialized, "OUTSIDE_CHANGE_WIDGET");
  assert.equal(checked, `${serialized.slice(0, -1)},"chipCheck":"OUTSIDE_CHANGE_WIDGET"}`);
  assert.equal(parseFillSentDocumentReference(checked).chipCheck, "OUTSIDE_CHANGE_WIDGET");
  assert.equal(parseFillSentDocumentReference(serialized).chipCheck, undefined);
  assert.equal(isFillSentDocumentReference(checked), true);
  // Written again, the code is replaced, never added twice.
  assert.equal(recordFillChipCheck(checked, "BUSY"), `${serialized.slice(0, -1)},"chipCheck":"BUSY"}`);
  // An unknown code, page text, or any other extra key is no record.
  for (const tampered of [
    `${serialized.slice(0, -1)},"chipCheck":"Ada-Example-Resume.docx"}`,
    `${serialized.slice(0, -1)},"chipCheck":null}`,
    `${serialized.slice(0, -1)},"chipCheck":"BUSY","chipShown":true}`,
    `${serialized.slice(0, -1)},"note":"BUSY"}`
  ]) {
    assert.equal(isFillSentDocumentReference(tampered), false, tampered);
  }
  assert.throws(() => recordFillChipCheck(serialized, "Ada" as never), FillDocumentDeliveryError);
  assert.throws(() => recordFillChipCheck("{}", "BUSY"), FillDocumentDeliveryError);
  // The world and the record share the one list.
  assert.deepEqual([...PROTECTED_CHIP_CHECKS], [...FILL_CHIP_CHECKS]);
  assert.ok(FILL_CHIP_CHECKS.every((check) => /^[A-Z_]+$/u.test(check)));
});

test("a sent record written before applicant names still reads, but is never written again", () => {
  // Steps issued before this change hold the old fixed names; finalize and recovery keep reading them.
  const legacy = (artifactType: string, fileName: string) => JSON.stringify({
    schema: "apply-pilot/fill-sent-document/v1",
    artifactType,
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileSha256: SHA,
    byteLength: BYTES.length,
    fileName
  });
  assert.equal(parseFillSentDocumentReference(legacy("RESUME", "apply-pilot-resume.docx")).fileName, "apply-pilot-resume.docx");
  assert.equal(
    parseFillSentDocumentReference(legacy("COVER_LETTER", "apply-pilot-cover-letter.docx")).fileName,
    "apply-pilot-cover-letter.docx"
  );
  assert.equal(parseFillSentDocumentReference(legacy("COVER_LETTER", "Cover-Letter.docx")).fileName, "Cover-Letter.docx");
  assert.throws(() => parseFillSentDocumentReference(legacy("RESUME", "apply-pilot-cover-letter.docx")), FillDocumentDeliveryError);
  assert.throws(() => parseFillSentDocumentReference(legacy("COVER_LETTER", "Ada-Resume.docx")), FillDocumentDeliveryError);
  assert.throws(() => parseFillSentDocumentReference(legacy("RESUME", "../apply-pilot-resume.docx")), FillDocumentDeliveryError);
  // Never issued again: the serializer refuses the old names.
  assert.throws(() => serializeFillSentDocumentReference({
    artifactType: "RESUME",
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileSha256: SHA,
    byteLength: BYTES.length,
    fileName: "apply-pilot-resume.docx"
  }), FillDocumentDeliveryError);
});

test("a document id follows the answer packet's own identifier rule", async () => {
  for (const documentId of ["clw0000000000000000000009", "resume_1-A", "x".repeat(128)]) {
    assert.equal(parseFillDocumentDelivery(delivery({ documentId })).documentId, documentId);
  }
  for (const documentId of ["../other", "-leading", "x".repeat(129), "", "a b"]) {
    assert.throws(() => parseFillDocumentDelivery(delivery({ documentId })), FillDocumentDeliveryError, documentId);
  }
});
