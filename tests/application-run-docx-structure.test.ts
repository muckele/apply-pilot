import assert from "node:assert/strict";
import { test } from "node:test";

import JSZip from "jszip";

import { assertSafeDocxStructure, DocxStructureError } from "@/lib/application-runs/docx-structure";
import { renderCanonicalApplicationDocumentV1 } from "@/lib/documents/export-renderer";

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOCUMENT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Synthetic</w:t></w:r></w:p></w:body></w:document>`;

async function zip(entries: Record<string, string | Uint8Array>, compression: "STORE" | "DEFLATE" = "DEFLATE"): Promise<Buffer> {
  const archive = new JSZip();
  for (const [name, content] of Object.entries(entries)) archive.file(name, content);
  return archive.generateAsync({ type: "nodebuffer", compression });
}

function minimal(extra: Record<string, string | Uint8Array> = {}): Record<string, string | Uint8Array> {
  return {
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": ROOT_RELS,
    "word/document.xml": DOCUMENT,
    ...extra
  };
}

function refusedWith(reason: string) {
  return (error: unknown) => error instanceof DocxStructureError && error.reason === reason;
}

test("the server's own rendered résumé and cover letter pass the structure check", async () => {
  for (const artifactType of ["RESUME", "COVER_LETTER"] as const) {
    const bytes = await renderCanonicalApplicationDocumentV1({
      artifactType,
      content: "Sam Synthetic\nsam@example.test\n\nEXPERIENCE\nEngineer, Example Co\n- Built synthetic things"
    });
    assert.doesNotThrow(() => assertSafeDocxStructure(bytes));
  }
});

test("a minimal stored or deflated OOXML package passes", async () => {
  assertSafeDocxStructure(await zip(minimal(), "STORE"));
  assertSafeDocxStructure(await zip(minimal()));
});

test("bytes that are not a zip are refused", () => {
  assert.throws(() => assertSafeDocxStructure(Buffer.from("not a zip at all")), refusedWith("not a zip"));
  assert.throws(() => assertSafeDocxStructure(Buffer.alloc(0)), refusedWith("not a zip"));
});

test("a package missing the Word main part or its content type is refused", async () => {
  const withoutDocument = minimal();
  delete withoutDocument["word/document.xml"];
  await assert.rejects(async () => assertSafeDocxStructure(await zip(withoutDocument)), refusedWith("missing part"));
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({
      "[Content_Types].xml": CONTENT_TYPES.replace("wordprocessingml.document.main+xml", "wordprocessingml.template.main+xml")
    }))),
    refusedWith("content type")
  );
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({
      "[Content_Types].xml": CONTENT_TYPES.replace("document.main+xml", "document.main+xml\"/><Override PartName=\"/x\" ContentType=\"application/vnd.ms-word.document.macroEnabled.main+xml")
    }))),
    refusedWith("content type")
  );
});

test("an external relationship is refused (N5)", async () => {
  const external = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="https://tracker.example.test/pixel.png" TargetMode="External"/></Relationships>`;
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/_rels/document.xml.rels": external }))),
    refusedWith("external relationship")
  );
  const quietScheme = external.replace(' TargetMode="External"', "");
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/_rels/document.xml.rels": quietScheme }))),
    refusedWith("external relationship")
  );
  const singleQuoted = external.replace('TargetMode="External"', "TargetMode = 'external'").replace("https://tracker.example.test/pixel.png", "media/pixel.png");
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/_rels/document.xml.rels": singleQuoted }))),
    refusedWith("external relationship")
  );
});

test("an attached template is refused, in the relationships or in settings (N5)", async () => {
  const templateRel = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="template.dotm"/></Relationships>`;
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/_rels/settings.xml.rels": templateRel }))),
    refusedWith("attached template")
  );
  const settings = `<?xml version="1.0"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:attachedTemplate r:id="rId1"/></w:settings>`;
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/settings.xml": settings }))),
    refusedWith("attached template")
  );
});

test("macros, embedded objects, DTDs and unsafe entry names are refused", async () => {
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/vbaProject.bin": new Uint8Array([1, 2, 3]) }))),
    refusedWith("active content")
  );
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/embeddings/oleObject1.xlsx": new Uint8Array([1]) }))),
    refusedWith("active content")
  );
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/document.xml": `<!DOCTYPE x [<!ENTITY a "b">]>${DOCUMENT}` }))),
    refusedWith("document type declaration")
  );
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "../escape.xml": "<x/>" }))),
    refusedWith("entry name")
  );
});

test("a zip bomb is refused by its declared size before it is inflated", async () => {
  const large = "a".repeat(9 * 1_024 * 1_024);
  await assert.rejects(
    async () => assertSafeDocxStructure(await zip(minimal({ "word/media/big.xml": large }))),
    refusedWith("entry size")
  );
});

test("a package whose central directory and local headers disagree is refused", async () => {
  const bytes = await zip(minimal(), "STORE");
  const tampered = Buffer.from(bytes);
  // Corrupt the first local header's signature.
  tampered[0] = 0x00;
  assert.throws(() => assertSafeDocxStructure(tampered), DocxStructureError);
  // Truncate the archive: the end record no longer sits at the end.
  assert.throws(() => assertSafeDocxStructure(bytes.subarray(0, bytes.length - 3)), DocxStructureError);
});

test("escapes, other encodings and unknown relationship types can't slip past the check (review L2)", async () => {
  const rels = (relationship: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationship}</Relationships>`;
  const styles = `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
  assertSafeDocxStructure(await zip(minimal({ "word/_rels/document.xml.rels": rels(styles) })));

  const cases: Array<[string, Record<string, string | Uint8Array>, string]> = [
    ["escaped external mode", { "word/_rels/document.xml.rels": rels(styles.replace('Target="styles.xml"', 'Target="http&#58;//tracker.example.test/x" TargetMode="&#69;xternal"')) }, "entity reference"],
    ["escaped template type", { "word/_rels/settings.xml.rels": rels(`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/&#97;ttachedTemplate" Target="t.dotm"/>`) }, "entity reference"],
    ["alt chunk", { "word/_rels/document.xml.rels": rels(`<Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="chunk.html"/>`) }, "relationship type"],
    ["hyperlink", { "word/_rels/document.xml.rels": rels(`<Relationship Id="rId8" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="page.html"/>`) }, "relationship type"],
    ["internal mode spelled oddly", { "word/_rels/document.xml.rels": rels(styles.replace("/>", ' TargetMode="Other"/>')) }, "external relationship"],
    ["UTF-16 part", { "word/_rels/document.xml.rels": new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(rels(styles), "utf16le")])) }, "encoding"],
    ["declared other encoding", { "word/_rels/document.xml.rels": rels(styles).replace('encoding="UTF-8"', 'encoding="UTF-16"') }, "encoding"],
    ["invalid UTF-8", { "word/document.xml": new Uint8Array([0x3c, 0x77, 0xff, 0xfe, 0x3e]) }, "encoding"]
  ];
  for (const [label, entries, reason] of cases) {
    await assert.rejects(async () => assertSafeDocxStructure(await zip(minimal(entries))), refusedWith(reason), label);
  }
});

test("a decoy attribute, a prefixed element or a repeated attribute can't hide a relationship's type (review R1)", async () => {
  const rels = (relationship: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships" xmlns:x="urn:x" xmlns:r="http://schemas.openxmlformats.org/package/2006/relationships">${relationship}</Relationships>`;
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
  for (const [label, relationship] of [
    ["decoy namespaced attribute", `<Relationship Id="rId7" x:Type="${office}styles" Type="${office}aFChunk" Target="chunk.html"/>`],
    ["prefixed element", `<r:Relationship Id="rId8" Type="${office}oleObject" Target="media/obj.dat"/>`],
    ["repeated attribute", `<Relationship Id="rId9" Type="${office}styles" Type="${office}aFChunk" Target="chunk.html"/>`]
  ] as const) {
    await assert.rejects(
      async () => assertSafeDocxStructure(await zip(minimal({ "word/_rels/document.xml.rels": rels(relationship) }))),
      refusedWith("relationship type"),
      label
    );
  }
});
