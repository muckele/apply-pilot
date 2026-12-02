import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  PROTECTED_ATTACHMENT_FILE_NAMES,
  PROTECTED_ATTACHMENT_MEDIA_TYPE,
  PROTECTED_MAX_ATTACHMENT_BYTES
} from "@/lib/application-browser/protected-browser-world";
import {
  FILL_DOCUMENT_FILE_NAMES,
  FILL_DOCUMENT_MAX_BYTES,
  FILL_DOCUMENT_MEDIA_TYPE,
  FillDocumentDeliveryError,
  parseFillDocumentDelivery,
  parseFillSentDocumentReference,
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
    fileName: "apply-pilot-resume.docx",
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

test("the delivery contract matches the protected world's attachment limits exactly", () => {
  assert.equal(FILL_DOCUMENT_MAX_BYTES, PROTECTED_MAX_ATTACHMENT_BYTES);
  assert.equal(FILL_DOCUMENT_MEDIA_TYPE, PROTECTED_ATTACHMENT_MEDIA_TYPE);
  assert.deepEqual(Object.values(FILL_DOCUMENT_FILE_NAMES).sort(), [...PROTECTED_ATTACHMENT_FILE_NAMES].sort());
});

test("a verified delivery becomes exactly the writer's FILE proposal", async () => {
  const proposal = await verifyFillDocumentDelivery(delivery(), reference, nodeSha);
  assert.deepEqual(proposal, {
    kind: "FILE",
    fileName: "apply-pilot-resume.docx",
    mediaType: FILL_DOCUMENT_MEDIA_TYPE,
    byteLength: BYTES.length,
    sha256: SHA,
    base64: BYTES.toString("base64")
  });
  assert.ok(Object.isFrozen(proposal));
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
    verifyFillDocumentDelivery(delivery({ artifactType: "COVER_LETTER", fileName: "apply-pilot-cover-letter.docx" }), reference, nodeSha),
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
    [{ fileName: "apply-pilot-cover-letter.docx" }, "file name"],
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

test("the sent-document record holds ids and hashes only, in one canonical form", () => {
  const serialized = serializeFillSentDocumentReference({
    artifactType: "RESUME",
    documentId: DOCUMENT_ID,
    contentHash: CONTENT_HASH,
    fileSha256: SHA,
    byteLength: BYTES.length,
    fileName: "apply-pilot-resume.docx"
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
      fileName: "apply-pilot-resume.docx"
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
