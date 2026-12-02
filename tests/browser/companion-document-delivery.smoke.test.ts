import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { chromium, type Browser, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import { createPlaywrightTargetController } from "@/lib/application-browser/coordinator";
import { createGuardedFillOrchestrationService } from "@/lib/application-browser/fill-orchestration";
import { createApplicationFormInspectionController } from "@/lib/application-browser/form-inspection-controller";
import { createProtectedApplicationBrowserSession } from "@/lib/application-browser/protected-browser-session";
import type {
  BrowserFillAcquisition,
  BrowserFillFinalizeInput,
  SameOriginClientWithFill
} from "@/lib/application-browser/same-origin-client";
import { assertSafeDocxStructure } from "@/lib/application-runs/docx-structure";
import {
  FILL_DOCUMENT_MEDIA_TYPE,
  type FillDocumentDelivery
} from "@/lib/application-runs/fill-document-delivery";
import {
  buildNormalizedApplicationFormInspection,
  type NormalizedApplicationFormField
} from "@/lib/application-runs/form-inspection";
import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";
import { renderCanonicalApplicationDocumentV1 } from "@/lib/documents/export-renderer";

// QA-2c: the companion attaches the approved résumé (and cover letter) to synthetic Ashby- and
// Greenhouse-shaped forms, through the real protected session, controller and orchestration.
// The server is simulated here with a real rendered DOCX; every page request is answered
// locally, so nothing reaches the internet. All data is synthetic.

const ASHBY_URL = "https://jobs.ashbyhq.com/acme-synthetic/00000000-0000-4000-8000-000000000001/application";
const GREENHOUSE_URL = "https://job-boards.greenhouse.io/acmesynthetic/jobs/1234567";
const RUN_ID = "clz8w7m9a0002qwer1234tyui";
const ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";
const RESUME_ID = "clw0000000000000000000006";
const COVER_ID = "clw0000000000000000000007";
const RESUME_TEXT = "Sam Synthetic\nsam@example.test\n\nEXPERIENCE\nEngineer, Example Co\n- Built synthetic things";
const COVER_TEXT = "Dear Acme Synthetic team,\n\nI would like to help you build synthetic things.\n\nSam Synthetic";
const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");

let browser: Browser;
let resumeBytes: Buffer;
let coverBytes: Buffer;
// The applicant's own synthetic file, for the cases where they choose or drop one themselves.
const ownFileDirectory = mkdtempSync(join(tmpdir(), "apply-pilot-qa2c-"));
const ownFilePath = join(ownFileDirectory, "my-own-resume.pdf");
writeFileSync(ownFilePath, "applicant's own synthetic résumé");

before(async () => {
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    if (error instanceof Error && /executable.*(doesn'?t exist|missing|not found)|playwright install/i.test(error.message)) {
      throw new Error(MISSING_CHROMIUM_MESSAGE);
    }
    throw error;
  }
  resumeBytes = await renderCanonicalApplicationDocumentV1({ artifactType: "RESUME", content: RESUME_TEXT });
  coverBytes = await renderCanonicalApplicationDocumentV1({ artifactType: "COVER_LETTER", content: COVER_TEXT });
  assertSafeDocxStructure(resumeBytes);
  assertSafeDocxStructure(coverBytes);
});

after(async () => {
  await browser?.close();
  rmSync(ownFileDirectory, { recursive: true, force: true });
});

// Counts every way the page could see a submission or an interaction, without patching any
// intrinsic the protected world might be tricked into using (it uses its own captured ones).
const TRAPS = `<script>
  window.__traps = { submit: 0, submitClicks: 0, click: 0, focus: 0, keyboard: 0, pointer: 0, changes: [] };
  document.addEventListener("submit", (event) => { window.__traps.submit += 1; event.preventDefault(); }, true);
  document.addEventListener("click", (event) => {
    window.__traps.click += 1;
    if (event.target && event.target.matches && event.target.matches("[type=submit], #submit-application")) window.__traps.submitClicks += 1;
  }, true);
  document.addEventListener("focusin", () => { window.__traps.focus += 1; }, true);
  document.addEventListener("keydown", () => { window.__traps.keyboard += 1; }, true);
  document.addEventListener("pointerdown", () => { window.__traps.pointer += 1; }, true);
  document.addEventListener("change", (event) => { window.__traps.changes.push(event.target.id + ":" + event.isTrusted); }, true);
</script>`;

// Ashby-style upload: a styled drop zone ("Upload File or drag and drop here") over the native
// input, hidden from view in one of three ways. A clipped or off-screen input is still a control
// the reader sees; one with display:none or opacity:0 is not.
type ResumeHiding = "visible" | "clipped" | "offscreen" | "display-none" | "opacity-zero";
const HIDING_STYLES: Record<ResumeHiding, string> = {
  visible: "",
  clipped: ` style="position:absolute;clip:rect(0 0 0 0);width:1px;height:1px;overflow:hidden;margin:-1px;padding:0;border:0"`,
  offscreen: ` style="position:absolute;left:-10000px"`,
  "display-none": ` style="display:none"`,
  "opacity-zero": ` style="position:absolute;inset:0;opacity:0"`
};

function ashbyHtml(options: { resumeAccept?: string; extraScript?: string; resumeHiding?: ResumeHiding } = {}): string {
  const accept = options.resumeAccept === undefined ? "" : ` accept="${options.resumeAccept}"`;
  const hiding = options.resumeHiding ?? "visible";
  const resume = hiding === "visible"
    ? `<div><label for="_systemfield_resume">Resume</label><input id="_systemfield_resume" type="file"${accept} required><button type="button">Upload File</button></div>`
    : `<div><label for="_systemfield_resume">Resume</label><div class="drop-zone" style="position:relative;min-height:60px"><button type="button">Upload File</button> or drag and drop here<input id="_systemfield_resume" type="file"${accept}${HIDING_STYLES[hiding]} required></div></div>`;
  return `<!doctype html><html><head><title>Synthetic Role @ Acme</title></head><body><div id="root">
    <h1>Synthetic Role</h1>
    <div role="tablist">
      <a role="tab" id="overview" href="#overview-panel">Overview</a>
      <a role="tab" id="job-application-form" aria-selected="true" href="#form">Application</a>
    </div>
    <div tabindex="0" role="tabpanel" aria-labelledby="job-application-form" id="form">
      <div><p>Autofill from resume</p><input id="autofill" type="file" aria-label="Autofill from resume"><button type="button">Upload file</button></div>
      <div><label for="_systemfield_name">Name</label><input id="_systemfield_name" name="_systemfield_name" type="text" required></div>
      <div><label for="_systemfield_email">Email</label><input id="_systemfield_email" name="_systemfield_email" type="email" required></div>
      ${resume}
      <div><label for="q-linkedin">LinkedIn</label><input id="q-linkedin" name="q-linkedin" type="text"></div>
      <button type="submit" id="submit-application">Submit Application</button>
    </div>
  </div>${TRAPS}${options.extraScript ? `<script>${options.extraScript}</script>` : ""}</body></html>`;
}

// Greenhouse-style upload: "Attach", "Dropbox", "Google Drive" and "Enter manually" buttons over a
// visually hidden native input.
function greenhouseHtml(options: { dropZone?: boolean } = {}): string {
  const resume = options.dropZone
    ? `<div><label for="resume">Resume/CV</label><div class="file-upload" style="position:relative"><button type="button">Attach</button><button type="button">Dropbox</button><button type="button">Google Drive</button><button type="button">Enter manually</button><input id="resume" name="resume" type="file" accept=".pdf,.doc,.docx,.txt,.rtf"${HIDING_STYLES.clipped} required></div></div>`
    : `<div><label for="resume">Resume/CV</label><input id="resume" name="resume" type="file" accept=".pdf,.doc,.docx,.txt,.rtf" required></div>`;
  return `<!doctype html><html><head><title>Job Application for Synthetic Role at Acme Synthetic</title></head><body>
    <form id="application-form" action="https://job-boards.greenhouse.io/__apply_pilot_submit" method="post">
      <h2>Apply for this job</h2>
      <div><label for="first_name">First Name</label><input id="first_name" name="first_name" type="text" required></div>
      <div><label for="last_name">Last Name</label><input id="last_name" name="last_name" type="text" required></div>
      <div><label for="email">Email</label><input id="email" name="email" type="email" required></div>
      ${resume}
      <div><label for="cover_letter">Cover Letter</label><input id="cover_letter" name="cover_letter" type="file" accept=".pdf,.doc,.docx,.txt,.rtf"></div>
      <div><label for="linkedin">LinkedIn Profile</label><input id="linkedin" name="linkedin" type="url"></div>
      <button type="submit" id="submit-application">Submit application</button>
    </form>${TRAPS}</body></html>`;
}

function delivery(artifactType: "RESUME" | "COVER_LETTER", overrides: Partial<Record<keyof FillDocumentDelivery, unknown>> = {}) {
  const bytes = artifactType === "RESUME" ? resumeBytes : coverBytes;
  return {
    artifactType,
    documentId: artifactType === "RESUME" ? RESUME_ID : COVER_ID,
    contentHash: sha256(artifactType === "RESUME" ? RESUME_TEXT : COVER_TEXT),
    fileName: artifactType === "RESUME" ? "apply-pilot-resume.docx" : "apply-pilot-cover-letter.docx",
    mediaType: FILL_DOCUMENT_MEDIA_TYPE,
    byteLength: bytes.length,
    sha256: sha256(bytes),
    base64: bytes.toString("base64"),
    ...overrides
  } as FillDocumentDelivery;
}

type Harness = Readonly<{
  page: Page;
  fields: readonly NormalizedApplicationFormField[];
  field(question: string): NormalizedApplicationFormField;
  fill(input: Readonly<{
    text?: Readonly<{ question: string; value: string }>;
    documents: ReadonlyArray<Readonly<{ question: string; artifactType: "RESUME" | "COVER_LETTER" }>>;
    serve?: (artifactType: "RESUME" | "COVER_LETTER") => unknown | Promise<unknown>;
    reinspectFirst?: boolean;
  }>): Promise<BrowserFillFinalizeInput>;
}>;

async function withCompanion(url: string, html: string, run: (harness: Harness) => Promise<void>): Promise<void> {
  const host = new URL(url).hostname;
  const context = await browser.newContext();
  const unsafeCodes: string[] = [];
  const targetController = createPlaywrightTargetController({
    context,
    onUnsafe: (code) => { unsafeCodes.push(code); },
    testOnlyCreateProtectedSession: (page) => createProtectedApplicationBrowserSession({ page }),
    async testOnlyFulfillMainDocument(_request, route) {
      await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    }
  });
  const target = parseExecutionTargetUrl(url);
  assert.ok(target);
  let controller: ReturnType<typeof createApplicationFormInspectionController> | null = null;
  const outbound: string[] = [];
  try {
    await targetController.open({ target, policy: { effectiveEnabled: true, allowedHosts: [host], blockedHosts: [] } }, () => undefined);
    const page = targetController.page();
    const protectedTarget = targetController.formInspectionTarget();
    assert.ok(page);
    assert.ok(protectedTarget);
    await page.route("**/*", async (route, request) => {
      if (request.isNavigationRequest()) { await route.fallback(); return; }
      outbound.push(request.url());
      await route.abort("blockedbyclient");
    });
    controller = createApplicationFormInspectionController({ target: protectedTarget, authoritativeApplyHost: host });
    let generation = await controller.inspect();
    const normalize = () => buildNormalizedApplicationFormInspection({ authoritativeApplyHost: host, report: generation.inspectionReport });
    let normalized = normalize();
    const flatten = () => normalized.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
    const field = (question: string) => {
      const matches = flatten().filter((candidate) => candidate.question === question);
      assert.equal(matches.length, 1, `one field for ${question}`);
      return matches[0];
    };

    await run({
      page,
      get fields() { return flatten(); },
      field,
      async fill(input) {
        if (input.reinspectFirst) {
          generation = await controller!.inspect();
          normalized = normalize();
        }
        const eligibleFields: BrowserFillAcquisition["eligibleFields"][number][] = [];
        if (input.text) {
          const text = field(input.text.question);
          eligibleFields.push({
            stepKey: `fill:${ATTEMPT_ID}:${text.normalizedFieldKey}`,
            normalizedFieldKey: text.normalizedFieldKey,
            fieldFingerprint: text.fieldFingerprint,
            fieldType: text.fieldType as "TEXT",
            proposal: { kind: "SCALAR", value: input.text.value }
          });
        }
        const documentKeys = new Map<string, "RESUME" | "COVER_LETTER">();
        for (const document of input.documents) {
          const file = field(document.question);
          assert.equal(file.fieldType, "FILE_UPLOAD", document.question);
          assert.equal(file.permittedDisposition, "PROPOSABLE", document.question);
          documentKeys.set(file.normalizedFieldKey, document.artifactType);
          eligibleFields.push({
            stepKey: `fill:${ATTEMPT_ID}:${file.normalizedFieldKey}`,
            normalizedFieldKey: file.normalizedFieldKey,
            fieldFingerprint: file.fieldFingerprint,
            fieldType: "FILE_UPLOAD",
            proposal: {
              kind: "DOCUMENT_REFERENCE",
              artifactType: document.artifactType,
              documentId: document.artifactType === "RESUME" ? RESUME_ID : COVER_ID,
              contentHash: sha256(document.artifactType === "RESUME" ? RESUME_TEXT : COVER_TEXT)
            }
          });
        }
        const acquisition: BrowserFillAcquisition = {
          attemptId: ATTEMPT_ID,
          runStateVersion: 8,
          leaseExpiresAt: "2026-12-02T20:10:00.000Z",
          formInspectionVersion: 2,
          answerPacketVersion: 3,
          packetHash: "e".repeat(64),
          formFingerprint: normalized.formFingerprint,
          eligibleFields
        };
        let finalization: BrowserFillFinalizeInput | null = null;
        const client = {
          async getApplicationRun() {
            return { id: RUN_ID, state: "READY" as const, stateVersion: 7, completedAt: null, applyHost: host, applyUrlSnapshot: url };
          },
          async getAutomationPolicy() {
            return { effectiveEnabled: true, allowedHosts: [host], blockedHosts: [] };
          },
          async getCurrentAnswerPacket() {
            return { runId: RUN_ID, current: { inspectionVersion: 2, answerPacketVersion: 3 } };
          },
          async publishFormInspection(): Promise<never> { throw new Error("not in this smoke"); },
          async acquireFillAttempt(_input: unknown, assertReadyToDispatch: () => void) {
            assertReadyToDispatch();
            return acquisition;
          },
          async getFillAttemptStatus() {
            return {
              state: "FILLING" as const,
              stateVersion: 8,
              fillAttemptId: ATTEMPT_ID,
              fillLeaseExpiresAt: acquisition.leaseExpiresAt,
              leaseLive: true,
              expiredRecoveryRequired: false,
              fieldOperationAllowed: true,
              outcome: null,
              errorCode: null,
              steps: []
            };
          },
          async getFillAttemptDocument(request: { runId: string; fillAttemptId: string; normalizedFieldKey: string }) {
            assert.equal(request.runId, RUN_ID);
            assert.equal(request.fillAttemptId, ATTEMPT_ID);
            const artifactType = documentKeys.get(request.normalizedFieldKey);
            assert.ok(artifactType);
            return (await (input.serve ?? delivery)(artifactType)) as FillDocumentDelivery;
          },
          async finalizeFillAttempt(finalizeInput: BrowserFillFinalizeInput, assertReadyToDispatch: () => void) {
            assertReadyToDispatch();
            finalization = structuredClone(finalizeInput);
            return {
              state: "READY_FOR_USER_SUBMISSION" as const,
              stateVersion: finalizeInput.expectedStateVersion + 1,
              fillAttemptId: finalizeInput.fillAttemptId,
              fillLeaseExpiresAt: null,
              leaseLive: false,
              expiredRecoveryRequired: false,
              fieldOperationAllowed: false,
              outcome: finalizeInput.outcome,
              errorCode: finalizeInput.errorCode,
              steps: finalizeInput.steps
            };
          },
          async recoverExpiredFillAttempt(): Promise<never> { throw new Error("not in this smoke"); }
        } satisfies SameOriginClientWithFill;
        const service = createGuardedFillOrchestrationService({
          client,
          controller: {
            currentTargetUrl: () => protectedTarget.currentTargetUrl(),
            assertCurrent: (generationId) => controller!.assertCurrent(generationId),
            assertAcquiredFillAuthority: (generationId, authority) => controller!.assertAcquiredFillAuthority(generationId, authority),
            writeApprovedField: (generationId, request) => controller!.writeApprovedField(generationId, request)
          },
          now: () => Date.parse("2026-12-02T20:00:00.000Z")
        });
        const outcome = await service.execute({
          runId: RUN_ID,
          generationId: generation.generationId,
          formInspectionVersion: 2,
          answerPacketVersion: 3,
          frozenTargetUrl: url,
          assertActive: () => undefined
        });
        assert.equal(outcome.disposition, "FINALIZED");
        assert.ok(finalization);
        return finalization;
      }
    });
    assert.deepEqual(unsafeCodes, []);
    assert.deepEqual(outbound, [], "the page sent nothing anywhere");
    const traps = await page.evaluate(() => (window as unknown as { __traps: Record<string, number> }).__traps);
    assert.equal(traps.submit, 0);
    assert.equal(traps.submitClicks, 0);
    assert.equal(traps.click, 0);
    assert.equal(traps.focus, 0);
    assert.equal(traps.keyboard, 0);
    assert.equal(traps.pointer, 0);
  } finally {
    await controller?.close();
    await targetController.close();
    await context.close();
  }
}

// Test-only read of what the employer's page now holds in the input: name, type, size, hash.
async function attached(page: Page, id: string) {
  return page.evaluate(async (inputId) => {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    if (!input || !input.files) return null;
    if (input.files.length === 0) return { count: 0 };
    const file = input.files[0];
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const sha = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return { count: input.files.length, name: file.name, type: file.type, size: file.size, sha };
  }, id);
}

function expectedFile(artifactType: "RESUME" | "COVER_LETTER") {
  const bytes = artifactType === "RESUME" ? resumeBytes : coverBytes;
  return {
    count: 1,
    name: artifactType === "RESUME" ? "apply-pilot-resume.docx" : "apply-pilot-cover-letter.docx",
    type: FILL_DOCUMENT_MEDIA_TYPE,
    size: bytes.length,
    sha: sha256(bytes)
  };
}

test("Ashby-shaped form: the companion attaches the approved résumé, last, with its exact bytes", async () => {
  await withCompanion(ASHBY_URL, ashbyHtml(), async ({ page, field, fill }) => {
    assert.equal(field("Resume").semanticFieldKey, "document.resume");
    // Ashby's "Autofill from resume" upload rewrites the form from whatever it is given: it is
    // never proposed, so the résumé never goes there.
    assert.notEqual(field("Autofill from resume").permittedDisposition, "PROPOSABLE");
    const finalization = await fill({
      text: { question: "LinkedIn", value: "https://www.linkedin.com/in/sam-synthetic" },
      documents: [{ question: "Resume", artifactType: "RESUME" }]
    });
    assert.equal(finalization.outcome, "COMPLETED");
    assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED", "FILLED"]);
    assert.deepEqual(await attached(page, "_systemfield_resume"), expectedFile("RESUME"));
    assert.deepEqual(await attached(page, "autofill"), { count: 0 });
    assert.equal(await page.inputValue("#q-linkedin"), "https://www.linkedin.com/in/sam-synthetic");
  });
});

test("Greenhouse-shaped form: the companion attaches the résumé and the cover letter to their own inputs", async () => {
  await withCompanion(GREENHOUSE_URL, greenhouseHtml(), async ({ page, field, fill }) => {
    assert.equal(field("Resume/CV").semanticFieldKey, "document.resume");
    assert.equal(field("Cover Letter").semanticFieldKey, "document.cover_letter");
    const finalization = await fill({
      text: { question: "LinkedIn Profile", value: "https://www.linkedin.com/in/sam-synthetic" },
      documents: [
        { question: "Resume/CV", artifactType: "RESUME" },
        { question: "Cover Letter", artifactType: "COVER_LETTER" }
      ]
    });
    assert.equal(finalization.outcome, "COMPLETED");
    assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED", "FILLED", "FILLED"]);
    assert.deepEqual(await attached(page, "resume"), expectedFile("RESUME"));
    assert.deepEqual(await attached(page, "cover_letter"), expectedFile("COVER_LETTER"));
  });
});

test("a wrong hash or a wrong size attaches nothing, and the Fill stops before any write", async () => {
  for (const [label, serve] of [
    ["wrong hash", () => delivery("RESUME", { sha256: "0".repeat(64) })],
    ["wrong size", () => {
      const longer = Buffer.concat([resumeBytes, Buffer.from([0, 0, 0])]);
      return delivery("RESUME", { byteLength: longer.length, base64: longer.toString("base64") });
    }],
    ["another document's bytes", () => delivery("RESUME", {
      byteLength: coverBytes.length,
      base64: coverBytes.toString("base64")
    })]
  ] as const) {
    await withCompanion(GREENHOUSE_URL, greenhouseHtml(), async ({ page, fill }) => {
      const finalization = await fill({
        text: { question: "LinkedIn Profile", value: "https://www.linkedin.com/in/sam-synthetic" },
        documents: [{ question: "Resume/CV", artifactType: "RESUME" }],
        serve
      });
      assert.equal(finalization.outcome, "STOPPED_EARLY", label);
      assert.equal(finalization.errorCode, "FILL_TARGET_TRUST_LOST", label);
      assert.deepEqual(finalization.steps.map((step) => step.result), ["NOT_ATTEMPTED", "NOT_ATTEMPTED"], label);
      assert.deepEqual(await attached(page, "resume"), { count: 0 }, label);
      assert.equal(await page.inputValue("#linkedin"), "", label);
    });
  }
});

test("an input that already holds the applicant's own file is preserved", async () => {
  await withCompanion(GREENHOUSE_URL, greenhouseHtml(), async ({ page, fill }) => {
    // The applicant's own file, placed without any event (as some widgets restore a draft).
    await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["applicant's own synthetic résumé"], "my-own-resume.pdf", { type: "application/pdf" }));
      (document.getElementById("resume") as HTMLInputElement).files = transfer.files;
    });
    const finalization = await fill({
      text: { question: "LinkedIn Profile", value: "https://www.linkedin.com/in/sam-synthetic" },
      documents: [{ question: "Resume/CV", artifactType: "RESUME" }],
      reinspectFirst: true
    });
    assert.equal(finalization.outcome, "COMPLETED");
    assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED", "PRESERVED_EXISTING"]);
    const kept = await attached(page, "resume");
    assert.equal(kept?.count, 1);
    assert.equal((kept as { name: string }).name, "my-own-resume.pdf");
  });
});

test("an input swapped for another after reading attaches nothing", async () => {
  await withCompanion(GREENHOUSE_URL, greenhouseHtml(), async ({ page, fill }) => {
    const finalization = await fill({
      text: { question: "LinkedIn Profile", value: "https://www.linkedin.com/in/sam-synthetic" },
      documents: [{ question: "Resume/CV", artifactType: "RESUME" }],
      async serve(artifactType) {
        // The page replaces the résumé input with an identical-looking one after inspection.
        await page.evaluate(() => {
          const original = document.getElementById("resume") as HTMLInputElement;
          const replacement = original.cloneNode(true) as HTMLInputElement;
          original.replaceWith(replacement);
        });
        return delivery(artifactType);
      }
    });
    assert.equal(finalization.outcome, "STOPPED_EARLY");
    assert.equal(finalization.steps.some((step) => step.result === "FILLED"), false);
    assert.deepEqual(await attached(page, "resume"), { count: 0 });
  });
});

test("a file the applicant chose themselves is never replaced, even after the widget empties its input: the field is left to them", async () => {
  // Many upload widgets read the chosen file, show it as a chip and empty the native input.
  const widget = `document.getElementById("_systemfield_resume").addEventListener("change", (event) => {
    if (event.isTrusted) setTimeout(() => { event.target.value = ""; }, 0);
  });`;
  await withCompanion(ASHBY_URL, ashbyHtml({ extraScript: widget }), async ({ page, fill }) => {
    // Chrome's own file-input path, as a real file chooser: trusted input and change events.
    const cdp = await page.context().newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#_systemfield_resume" });
    await cdp.send("DOM.setFileInputFiles", { nodeId, files: [ownFilePath] });
    await cdp.detach();
    await page.waitForFunction(() => (document.getElementById("_systemfield_resume") as HTMLInputElement).files?.length === 0);
    const traps = await page.evaluate(() => (window as unknown as { __traps: { changes: string[] } }).__traps.changes);
    assert.deepEqual(traps, ["_systemfield_resume:true"]);
    const finalization = await fill({
      text: { question: "LinkedIn", value: "https://www.linkedin.com/in/sam-synthetic" },
      documents: [{ question: "Resume", artifactType: "RESUME" }],
      reinspectFirst: true
    });
    assert.equal(finalization.outcome, "COMPLETED");
    assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED", "MANUAL"]);
    assert.deepEqual(await attached(page, "_systemfield_resume"), { count: 0 });
  });
});

test("an Ashby-shaped résumé input whose accept list also names formats the reader doesn't know still takes DOCX", async () => {
  await withCompanion(ASHBY_URL, ashbyHtml({ resumeAccept: ".pdf,.doc,.docx,.odt,.rtf,.txt,.pages" }), async ({ page, field, fill }) => {
    assert.equal(field("Resume").fieldType, "FILE_UPLOAD");
    const finalization = await fill({ documents: [{ question: "Resume", artifactType: "RESUME" }] });
    assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED"]);
    assert.deepEqual(await attached(page, "_systemfield_resume"), expectedFile("RESUME"));
  });
});

test("a résumé input that names only formats other than DOCX stays the applicant's", async () => {
  await withCompanion(ASHBY_URL, ashbyHtml({ resumeAccept: ".pdf,.odt" }), async ({ field }) => {
    assert.equal(field("Resume").fieldType, "UNSUPPORTED");
  });
  await withCompanion(ASHBY_URL, ashbyHtml({ resumeAccept: ".pdf" }), async ({ field }) => {
    assert.deepEqual(field("Resume").constraints.acceptedFileTypes, ["PDF"]);
  });
});

test("a file the applicant dropped onto the page is never replaced: the field is left to them", async () => {
  // A drop zone that takes the file itself and never touches the native input.
  const dropZone = `document.getElementById("form").addEventListener("dragover", (event) => event.preventDefault());
    document.getElementById("form").addEventListener("drop", (event) => { event.preventDefault(); window.__dropped = event.isTrusted; });`;
  await withCompanion(ASHBY_URL, ashbyHtml({ extraScript: dropZone }), async ({ page, fill }) => {
    const box = await page.locator("#_systemfield_resume").boundingBox();
    assert.ok(box);
    const cdp = await page.context().newCDPSession(page);
    const data = { items: [], files: [ownFilePath], dragOperationsMask: 1 };
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send("Input.dispatchDragEvent", { type: "dragEnter", ...at, data });
    await cdp.send("Input.dispatchDragEvent", { type: "dragOver", ...at, data });
    await cdp.send("Input.dispatchDragEvent", { type: "drop", ...at, data });
    await cdp.detach();
    assert.equal(await page.evaluate(() => (window as unknown as { __dropped?: boolean }).__dropped), true);
    const finalization = await fill({
      documents: [{ question: "Resume", artifactType: "RESUME" }],
      reinspectFirst: true
    });
    assert.deepEqual(finalization.steps.map((step) => step.result), ["MANUAL"]);
    assert.deepEqual(await attached(page, "_systemfield_resume"), { count: 0 });
  });
});

test("a file the applicant chose in a shadow-root widget is never replaced either", async () => {
  // A custom upload widget, outside the form, whose own file input lives in an open shadow root:
  // its change event never reaches the window, but its input event does. (Inside the form, the
  // reader refuses a shadow root outright, so nothing is filled there at all.)
  const widget = `const host = document.createElement("div");
    host.id = "widget-host";
    document.body.append(host);
    host.attachShadow({ mode: "open" }).innerHTML = '<input id="inner" type="file">';`;
  await withCompanion(ASHBY_URL, ashbyHtml({ extraScript: widget }), async ({ page, fill }) => {
    const cdp = await page.context().newCDPSession(page);
    const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
    const find = (node: { nodeId: number; localName?: string; attributes?: string[]; children?: unknown[]; shadowRoots?: unknown[] }): number | null => {
      if (node.localName === "input" && node.attributes?.includes("inner")) return node.nodeId;
      for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])] as typeof node[]) {
        const found = find(child);
        if (found !== null) return found;
      }
      return null;
    };
    const nodeId = find(root as never);
    assert.ok(nodeId);
    await cdp.send("DOM.setFileInputFiles", { nodeId, files: [ownFilePath] });
    await cdp.detach();
    const finalization = await fill({
      documents: [{ question: "Resume", artifactType: "RESUME" }],
      reinspectFirst: true
    });
    assert.deepEqual(finalization.steps.map((step) => step.result), ["MANUAL"]);
    assert.deepEqual(await attached(page, "_systemfield_resume"), { count: 0 });
  });
});

// The owner's Linear (Ashby) form showed a styled drop zone ("…drop here") and, in production, a
// "Resume" field read as UNSUPPORTED. The probes behind these tests: the reader sees a native file
// input that is clipped or moved off-screen (and, before QA-2c, refused it for an accept list
// naming formats it doesn't know), while an input with display:none or opacity:0 is not read at
// all, so there would be no "Resume" field. The writer only ever targets that one native, sealed,
// empty, single-file input; a hidden input is never adopted.
test("Ashby-style drop zone over a clipped or off-screen input: that native input is the field and gets the résumé", async () => {
  for (const hiding of ["clipped", "offscreen"] as const) {
    await withCompanion(ASHBY_URL, ashbyHtml({ resumeHiding: hiding, resumeAccept: ".pdf,.doc,.docx,.odt,.rtf,.txt" }), async ({ page, field, fill }) => {
      assert.equal(field("Resume").fieldType, "FILE_UPLOAD", hiding);
      assert.equal(field("Resume").permittedDisposition, "PROPOSABLE", hiding);
      const finalization = await fill({ documents: [{ question: "Resume", artifactType: "RESUME" }] });
      assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED"], hiding);
      assert.deepEqual(await attached(page, "_systemfield_resume"), expectedFile("RESUME"), hiding);
    });
  }
});

test("Greenhouse-style Attach / Dropbox / Google Drive buttons over a clipped input: the résumé goes to that input, no button is pressed", async () => {
  await withCompanion(GREENHOUSE_URL, greenhouseHtml({ dropZone: true }), async ({ page, field, fill }) => {
    assert.equal(field("Resume/CV").fieldType, "FILE_UPLOAD");
    const finalization = await fill({ documents: [{ question: "Resume/CV", artifactType: "RESUME" }] });
    assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED"]);
    assert.deepEqual(await attached(page, "resume"), expectedFile("RESUME"));
  });
});

test("an input hidden with display:none or opacity:0 is not read, so nothing is attached and the résumé stays the applicant's", async () => {
  for (const hiding of ["display-none", "opacity-zero"] as const) {
    await withCompanion(ASHBY_URL, ashbyHtml({ resumeHiding: hiding, resumeAccept: ".pdf,.docx" }), async ({ page, fields, fill }) => {
      assert.equal(fields.some((candidate) => candidate.question === "Resume"), false, hiding);
      const finalization = await fill({ text: { question: "LinkedIn", value: "https://www.linkedin.com/in/sam-synthetic" }, documents: [] });
      assert.deepEqual(finalization.steps.map((step) => step.result), ["FILLED"], hiding);
      assert.deepEqual(await attached(page, "_systemfield_resume"), { count: 0 }, hiding);
    });
  }
});
