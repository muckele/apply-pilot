import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";

import { chromium, type Browser, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import {
  correlateProtectedApplicationFormExtraction,
  type CorrelatedProtectedApplicationFormExtraction
} from "@/lib/application-browser/form-inspection-correlation";
import {
  createProtectedApplicationBrowserSession,
  ProtectedBrowserSessionError,
  type ProtectedApplicationBrowserSession,
  type ProtectedCandidateFieldWriteRequest
} from "@/lib/application-browser/protected-browser-session";
import { PROTECTED_ATTACHMENT_SETTLE_QUIET_MS } from "@/lib/application-browser/protected-browser-world";
import type { NormalizedApplicationFormField } from "@/lib/application-runs/form-inspection";

import {
  assertNoSubmission,
  createFormFillFixturePage,
  protectedWriterTrapScript,
  type FormFillTrapSnapshot
} from "./form-fill-fixtures";
import { installDirectProtectedWorld } from "./protected-world-direct";

// QA-2 (D-J): the protected writer attaches the exact approved résumé or cover letter to an
// empty single-file input. Synthetic data: page only; nothing reaches the network.

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const SYNTHETIC_DOCX = Buffer.from("PK\u0003\u0004 synthetic approved résumé for Ada Example", "utf8");
const OTHER_BYTES = Buffer.from("PK\u0003\u0004 a different document", "utf8");

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileProposal(
  bytes: Uint8Array = SYNTHETIC_DOCX,
  overrides: Record<string, unknown> = {}
): ProtectedCandidateFieldWriteRequest["proposal"] {
  return {
    kind: "FILE",
    fileName: "Ada-Example-Resume.docx",
    mediaType: DOCX,
    byteLength: bytes.byteLength,
    sha256: sha256(bytes),
    base64: Buffer.from(bytes).toString("base64"),
    ...overrides
  } as unknown as ProtectedCandidateFieldWriteRequest["proposal"];
}

function fileWriterFixture(): string {
  return `<!doctype html><html><body>
    <form aria-label="File writer test application" action="https://fixture.invalid/__apply_pilot_submit" method="post">
      <label for="resume">Resume</label><input id="resume" type="file" accept=".pdf,.docx">
      <label for="cover">Cover letter</label><input id="cover" type="file">
      <label for="portfolio">Portfolio files</label><input id="portfolio" type="file" multiple accept=".pdf">
      <label for="transcript">Transcript</label><input id="transcript" type="file" accept=".pdf">
      <label for="refusing">Writing sample</label><input id="refusing" type="file">
      <label for="folder">Project folder</label><input id="folder" type="file" webkitdirectory>
      <button id="submit-control" type="submit">Submit application</button>
    </form>
    ${protectedWriterTrapScript(`
        // A widget that refuses the file: it empties the input as soon as it changes.
        document.getElementById('refusing').addEventListener('change', event => {
          event.currentTarget.value = '';
        });
`)}
  </body></html>`;
}

let browser: Browser;

before(async () => {
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    if (error instanceof Error && /executable.*(doesn'?t exist|missing|not found)|playwright install/i.test(error.message)) {
      throw new Error(MISSING_CHROMIUM_MESSAGE);
    }
    throw error;
  }
});

after(async () => {
  await browser?.close();
});

type FileFixture = Readonly<{
  page: Page;
  session: ProtectedApplicationBrowserSession;
  correlated: CorrelatedProtectedApplicationFormExtraction;
  traps(): Promise<FormFillTrapSnapshot>;
}>;

async function fileFixture(
  prepare?: (page: Page) => Promise<void>,
  html: string = fileWriterFixture()
): Promise<FileFixture> {
  let protectedSession: ProtectedApplicationBrowserSession | null = null;
  const fixture = await createFormFillFixturePage(browser, async (page) => {
    protectedSession = await createProtectedApplicationBrowserSession({ page });
  }, html);
  assert.ok(protectedSession);
  const session = protectedSession as ProtectedApplicationBrowserSession;
  await prepare?.(fixture.page);
  await session.waitUntilReady();
  const extraction = await session.extractApplicationForm();
  try {
    const correlated = await correlateProtectedApplicationFormExtraction({
      extraction,
      authoritativeApplyHost: "fixture.invalid"
    });
    return { page: fixture.page, session, correlated, traps: fixture.traps };
  } catch (error) {
    await extraction.dispose().catch(() => undefined);
    await session.close().catch(() => undefined);
    await fixture.page.context().close().catch(() => undefined);
    throw error;
  }
}

async function cleanup(value: FileFixture): Promise<void> {
  await value.correlated.dispose().catch(() => undefined);
  await value.session.close();
  await value.page.context().close();
}

function fieldFor(value: FileFixture, question: string): NormalizedApplicationFormField {
  const matches = value.correlated.normalizedSnapshot.forms.flatMap((form) =>
    form.sections.flatMap((section) => section.fields)
  ).filter((field) => field.question === question);
  assert.equal(matches.length, 1, `expected one normalized field for ${question}`);
  return matches[0];
}

function requestFor(
  field: NormalizedApplicationFormField,
  proposal: ProtectedCandidateFieldWriteRequest["proposal"],
  fieldType = "FILE_UPLOAD"
): ProtectedCandidateFieldWriteRequest {
  return {
    normalizedFieldKey: field.normalizedFieldKey,
    fieldFingerprint: field.fieldFingerprint,
    fieldType: fieldType as ProtectedCandidateFieldWriteRequest["fieldType"],
    proposal
  };
}

type AttachedFile = Readonly<{ name: string; type: string; size: number; base64: string }>;

async function attachedFiles(page: Page, id: string): Promise<AttachedFile[]> {
  return page.evaluate(async (controlId) => {
    const input = document.getElementById(controlId) as HTMLInputElement;
    const files: AttachedFile[] = [];
    for (const file of Array.from(input.files ?? [])) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      files.push({ name: file.name, type: file.type, size: file.size, base64: btoa(binary) });
    }
    return files;
  }, id);
}

function assertNoInteractionAuthority(traps: FormFillTrapSnapshot): void {
  assert.equal(traps.checkedSetter, 0);
  assert.equal(traps.filesSetter, 0, "the world must not use the page's files setter");
  assert.equal(traps.eventConstructor, 0);
  assert.equal(traps.dispatchEvent, 0);
  assert.equal(traps.beforeinput, 0);
  assert.equal(traps.click, 0, "the writer never clicks anything, Submit included");
  assert.equal(traps.focus, 0);
  assert.equal(traps.keyboard, 0);
  assert.equal(traps.pointer, 0);
  assert.equal(traps.mouse, 0);
  assertNoSubmission(traps);
}

test("the exact approved document is attached to an empty single-file input with owned events only", async () => {
  const value = await fileFixture();
  try {
    const field = fieldFor(value, "Resume");
    assert.equal(field.fieldType, "FILE_UPLOAD");
    assert.deepEqual(
      await value.session.writeCandidateField(value.correlated.candidate, requestFor(field, fileProposal())),
      { status: "FILLED" }
    );
    assert.deepEqual(await attachedFiles(value.page, "resume"), [{
      name: "Ada-Example-Resume.docx",
      type: DOCX,
      size: SYNTHETIC_DOCX.byteLength,
      base64: SYNTHETIC_DOCX.toString("base64")
    }]);
    const traps = await value.traps();
    assert.deepEqual(traps.eventDetails, ["input", "change"].map((type) => ({
      target: "resume",
      type,
      bubbles: true,
      cancelable: false,
      composed: false,
      isTrusted: false
    })));
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("an input that already holds a file is preserved", async () => {
  const value = await fileFixture(async (page) => {
    await page.setInputFiles("#cover", {
      name: "applicant-own-letter.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("SECRET-APPLICANT-OWN-FILE")
    });
  });
  try {
    const before = await value.traps();
    const result = await value.session.writeCandidateField(
      value.correlated.candidate,
      requestFor(fieldFor(value, "Cover letter"), fileProposal(SYNTHETIC_DOCX, { fileName: "Ada-Example-Cover-Letter.docx" }))
    );
    assert.deepEqual(result, { status: "PRESERVED_EXISTING" });
    assert.equal(JSON.stringify(result).includes("SECRET"), false);
    const files = await attachedFiles(value.page, "cover");
    assert.deepEqual(files.map((file) => file.name), ["applicant-own-letter.pdf"]);
    const after = await value.traps();
    assert.equal(after.input + after.change, before.input + before.change);
    assertNoInteractionAuthority(after);
  } finally {
    await cleanup(value);
  }
});

test("a multiple-file input stays manual and nothing is attached", async () => {
  const value = await fileFixture();
  try {
    const field = fieldFor(value, "Portfolio files");
    assert.equal(field.fieldType, "UNSUPPORTED");
    assert.deepEqual(
      await value.session.writeCandidateField(value.correlated.candidate, requestFor(field, fileProposal())),
      { status: "FAILED", reason: "TARGET_INVALID" }
    );
    assert.deepEqual(await attachedFiles(value.page, "portfolio"), []);
    const traps = await value.traps();
    assert.equal(traps.input + traps.change, 0);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a wrong hash or a wrong size attaches nothing", async () => {
  for (const proposal of [
    fileProposal(SYNTHETIC_DOCX, { sha256: sha256(OTHER_BYTES) }),
    fileProposal(SYNTHETIC_DOCX, { base64: OTHER_BYTES.toString("base64"), byteLength: OTHER_BYTES.byteLength }),
    fileProposal(SYNTHETIC_DOCX, { byteLength: SYNTHETIC_DOCX.byteLength + 3 })
  ]) {
    const value = await fileFixture();
    try {
      // The session only checks shape and bounds; the isolated world hashes the bytes itself.
      assert.deepEqual(
        await value.session.writeCandidateField(
          value.correlated.candidate,
          requestFor(fieldFor(value, "Resume"), proposal)
        ),
        { status: "FAILED", reason: "TARGET_INVALID" }
      );
      assert.deepEqual(await attachedFiles(value.page, "resume"), []);
      const traps = await value.traps();
      assert.equal(traps.input + traps.change, 0);
      assertNoInteractionAuthority(traps);
    } finally {
      await cleanup(value);
    }
  }
});

test("an input whose accept list excludes the document type stays manual", async () => {
  const value = await fileFixture();
  try {
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(fieldFor(value, "Transcript"), fileProposal())
      ),
      { status: "MANUAL", reason: "UNWRITABLE" }
    );
    assert.deepEqual(await attachedFiles(value.page, "transcript"), []);
    assertNoInteractionAuthority(await value.traps());
  } finally {
    await cleanup(value);
  }
});

test("a replaced input means nothing is attached", async () => {
  const value = await fileFixture();
  try {
    const field = fieldFor(value, "Resume");
    await value.page.evaluate(() => {
      const input = document.getElementById("resume")!;
      input.replaceWith(input.cloneNode(true));
    });
    assert.deepEqual(
      await value.session.writeCandidateField(value.correlated.candidate, requestFor(field, fileProposal())),
      { status: "FAILED", reason: "CANDIDATE_INVALID" }
    );
    assert.deepEqual(await attachedFiles(value.page, "resume"), []);
    const traps = await value.traps();
    assert.equal(traps.input + traps.change, 0);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a widget that refuses the file fails that field (its listeners may already have the bytes), and nothing else", async () => {
  const value = await fileFixture();
  try {
    // Fix 1: the widget emptied its own input and changed nothing else, so only this field
    // failed. It maps to FILL_WRITE_FAILED like WRITE_FAILED: possibly delivered, never sent again.
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(fieldFor(value, "Writing sample"), fileProposal())
      ),
      { status: "FAILED", reason: "FIELD_UNVERIFIED" }
    );
    assert.deepEqual(await attachedFiles(value.page, "refusing"), []);
    assertNoInteractionAuthority(await value.traps());
  } finally {
    await cleanup(value);
  }
});

test("oversized, mistyped or misnamed files are refused before they reach the page", async () => {
  const oversized = Buffer.alloc(2 * 1024 * 1024 + 1, 0x41);
  for (const proposal of [
    fileProposal(oversized),
    fileProposal(SYNTHETIC_DOCX, { mediaType: "text/html" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "../resume.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "resume.exe" }),
    // Only applicant-named DOCX files that pass the one strict pattern are accepted.
    fileProposal(SYNTHETIC_DOCX, { fileName: "resume.pdf.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "CON.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "apply-pilot-resume.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "Ada.Example-Resume.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "Ada/Example-Resume.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: "Ada--Example-Resume.docx" }),
    fileProposal(SYNTHETIC_DOCX, { fileName: `${"A".repeat(81)}-Resume.docx` }),
    fileProposal(SYNTHETIC_DOCX, { base64: "not base64!" }),
    fileProposal(SYNTHETIC_DOCX, { extra: true })
  ]) {
    const value = await fileFixture();
    try {
      await assert.rejects(
        value.session.writeCandidateField(value.correlated.candidate, requestFor(fieldFor(value, "Resume"), proposal)),
        (error: unknown) => error instanceof ProtectedBrowserSessionError
      );
      assert.deepEqual(await attachedFiles(value.page, "resume"), []);
      assertNoInteractionAuthority(await value.traps());
    } finally {
      await cleanup(value);
    }
  }
});

test("a directory picker stays manual and nothing is attached", async () => {
  const value = await fileFixture();
  try {
    const field = fieldFor(value, "Project folder");
    assert.equal(field.fieldType, "UNSUPPORTED");
    assert.deepEqual(
      await value.session.writeCandidateField(value.correlated.candidate, requestFor(field, fileProposal())),
      { status: "FAILED", reason: "TARGET_INVALID" }
    );
    assert.deepEqual(await attachedFiles(value.page, "folder"), []);
    assertNoInteractionAuthority(await value.traps());
  } finally {
    await cleanup(value);
  }
});

test("the isolated world itself refuses any file name outside the one strict pattern", async () => {
  // No session check in front: the world's own pattern is the last boundary.
  const fixture = await createFormFillFixturePage(browser, undefined, fileWriterFixture());
  const world = await installDirectProtectedWorld(fixture.page);
  try {
    for (const fileName of [
      "../Ada-Resume.docx",
      "..\\Ada-Resume.docx",
      "Ada/Example-Resume.docx",
      "Ada.Example-Resume.docx",
      "Ada Example-Resume.docx",
      "Ada\u0000-Resume.docx",
      "Ada\r\n-Resume.docx",
      "José-Resume.docx",
      "Ada-Example-Resume.docx.exe",
      "Ada-Example-resume.docx",
      "-Resume.docx",
      "Ada--Example-Resume.docx",
      "apply-pilot-resume.docx",
      `${"A".repeat(81)}-Resume.docx`,
      `${"A".repeat(5_000)}-Resume.docx`,
      ""
    ]) {
      const sealed = await world.readAndSeal("fixture.invalid");
      const binding = sealed.bindingFor("Resume");
      assert.deepEqual(
        await world.call("writeCandidateField", {
          candidateId: sealed.candidateId,
          request: {
            normalizedFieldKey: binding.normalizedFieldKey,
            fieldFingerprint: binding.fieldFingerprint,
            fieldType: "FILE_UPLOAD",
            proposal: fileProposal(SYNTHETIC_DOCX, { fileName })
          }
        }),
        { status: "FAILED", reason: "TARGET_INVALID" },
        JSON.stringify(fileName)
      );
      assert.deepEqual(await attachedFiles(fixture.page, "resume"), []);
    }
    // The applicant-named file, and the plain name with no confirmed name, are attached.
    for (const [question, id, fileName] of [
      ["Resume", "resume", "Zoe-Odegard-Lee-Resume.docx"],
      ["Cover letter", "cover", "Cover-Letter.docx"]
    ] as const) {
      const sealed = await world.readAndSeal("fixture.invalid");
      const binding = sealed.bindingFor(question);
      // A file is sent once the page has settled; this page is quiet after a short wait, so the one
      // call sends it.
      await fixture.page.waitForTimeout(PROTECTED_ATTACHMENT_SETTLE_QUIET_MS + 100);
      assert.deepEqual(
        await world.call("writeCandidateField", {
          candidateId: sealed.candidateId,
          request: {
            normalizedFieldKey: binding.normalizedFieldKey,
            fieldFingerprint: binding.fieldFingerprint,
            fieldType: "FILE_UPLOAD",
            proposal: fileProposal(SYNTHETIC_DOCX, { fileName })
          }
        }),
        { status: "FILLED" }
      );
      assert.deepEqual((await attachedFiles(fixture.page, id)).map((file) => file.name), [fileName]);
    }
    assertNoInteractionAuthority(await fixture.traps());
  } finally {
    await world.detach();
    await fixture.page.context().close();
  }
});

// Greenhouse's upload widget, through the session (owner, 2026-12-04): before the change event
// returns, the widget swaps its input for a progress bar; it shows the file's name only when its
// upload is done, which can take longer than one browser call. The session keeps asking for as long
// as the world may wait (PROTECTED_TYPEAHEAD_MAX_MS), as it does for the location typeahead.
function chipWidgetFixture(uploadMs: number): string {
  return `<!doctype html><html><head><style>
      .visually-hidden{position:absolute!important;width:1px!important;height:1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
    </style></head><body>
    <form aria-label="Chip widget test application" action="https://fixture.invalid/__apply_pilot_submit" method="post">
      <label for="first">First name</label><input id="first" type="text">
      <div role="group" aria-labelledby="upload-label-resume" class="file-upload">
        <div id="upload-label-resume">Resume/CV</div>
        <div class="file-upload__wrapper"><div class="button-container">
          <button type="button">Attach</button>
          <label class="visually-hidden" for="resume">Attach</label>
          <input id="resume" class="visually-hidden" type="file" accept=".pdf,.docx">
        </div></div>
      </div>
      <button id="submit-control" type="submit">Submit application</button>
    </form>
    ${protectedWriterTrapScript(`
        window.__uploads = [];
        document.getElementById('resume').addEventListener('change', event => {
          const file = event.currentTarget.files[0];
          window.__uploads.push(file.name);
          const wrapper = document.querySelector('.file-upload__wrapper');
          wrapper.querySelector('.button-container').remove();
          const bar = document.createElement('div');
          bar.setAttribute('role', 'progressbar');
          bar.setAttribute('aria-valuenow', '0');
          wrapper.append(bar);
          setTimeout(() => {
            bar.remove();
            const chip = document.createElement('p');
            chip.textContent = file.name;
            wrapper.append(chip);
          }, ${uploadMs});
        });
`)}
  </body></html>`;
}

test("Greenhouse's upload widget through the session: a chip that shows after a slow upload is FILLED", async () => {
  // Longer than one browser call (5 s), inside the world's wait for the chip (7 s).
  const value = await fileFixture(undefined, chipWidgetFixture(5_500));
  try {
    const field = fieldFor(value, "Resume/CV");
    assert.equal(field.fieldType, "FILE_UPLOAD");
    assert.deepEqual(
      await value.session.writeCandidateField(value.correlated.candidate, requestFor(field, fileProposal())),
      { status: "FILLED" }
    );
    assert.deepEqual(await value.page.evaluate(() => (window as unknown as { __uploads: string[] }).__uploads), ["Ada-Example-Resume.docx"]);
    const traps = await value.traps();
    assert.deepEqual(traps.eventDetails.map((event) => `${event.target}:${event.type}`), ["resume:input", "resume:change"]);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});
