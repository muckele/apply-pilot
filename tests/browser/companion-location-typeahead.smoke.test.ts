import assert from "node:assert/strict";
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
import { buildNormalizedApplicationFormInspection } from "@/lib/application-runs/form-inspection";
import { parseExecutionTargetUrl } from "@/lib/application-runs/host-policy";

import {
  ASHBY_URL,
  GREENHOUSE_URL,
  ashbyTypeaheadHtml,
  greenhouseTypeaheadHtml,
  type TypeaheadPageOptions,
  type TypeaheadTraps
} from "./typeahead-fixtures";

// The companion fills the location typeahead through the real protected session, inspection
// controller and Fill orchestration, on synthetic Ashby- and Greenhouse-shaped forms. The server is
// simulated; every page request is answered locally, so nothing reaches the internet.

const RUN_ID = "clz8w7m9a0002qwer1234tyui";
const ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";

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

type Fill = Readonly<{ question: string; value: string }>;

async function companionFill(
  url: string,
  html: string,
  fills: readonly Fill[]
): Promise<Readonly<{ finalization: BrowserFillFinalizeInput; page: Page; traps: TypeaheadTraps; values: Record<string, string> }>> {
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
    const generation = await controller.inspect();
    const normalized = buildNormalizedApplicationFormInspection({ authoritativeApplyHost: host, report: generation.inspectionReport });
    const fields = normalized.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
    const eligibleFields = fills.map((fill) => {
      const matches = fields.filter((candidate) => candidate.question === fill.question);
      assert.equal(matches.length, 1, `one field for ${fill.question}`);
      const field = matches[0];
      assert.equal(field.permittedDisposition, "PROPOSABLE", fill.question);
      return {
        stepKey: `fill:${ATTEMPT_ID}:${field.normalizedFieldKey}`,
        normalizedFieldKey: field.normalizedFieldKey,
        fieldFingerprint: field.fieldFingerprint,
        fieldType: field.fieldType as "TEXT",
        proposal: { kind: "SCALAR" as const, value: fill.value }
      };
    });
    const acquisition: BrowserFillAcquisition = {
      attemptId: ATTEMPT_ID,
      runStateVersion: 8,
      leaseExpiresAt: "2026-12-03T20:10:00.000Z",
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
      async getFillAttemptDocument(): Promise<never> { throw new Error("no documents in this smoke"); },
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
      now: () => Date.parse("2026-12-03T20:00:00.000Z")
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
    assert.deepEqual(unsafeCodes, []);
    assert.deepEqual(outbound, [], "the page sent nothing anywhere");
    const traps = await page.evaluate(() => (window as unknown as { __typeahead: TypeaheadTraps }).__typeahead);
    const values = await page.evaluate(() => Object.fromEntries(
      Array.from(document.querySelectorAll("input")).map((input) => [input.id, input.value])
    ));
    return { finalization, page, traps, values };
  } finally {
    await controller?.close();
    await targetController.close();
    await context.close();
  }
}

function assertNothingElse(traps: TypeaheadTraps): void {
  assert.equal(traps.submit, 0);
  assert.equal(traps.submitClicks, 0);
  assert.equal(traps.requestSubmit, 0);
  assert.equal(traps.focus, 0);
  assert.equal(traps.keyboard, 0);
  assert.equal(traps.navigations, 0);
}

const cases: ReadonlyArray<readonly [string, string, (options: TypeaheadPageOptions) => string, string, string]> = [
  ["Ashby", ASHBY_URL, ashbyTypeaheadHtml, "Location", "downshift-0"],
  ["Greenhouse", GREENHOUSE_URL, greenhouseTypeaheadHtml, "Location (City)", "candidate-location"]
];

for (const [label, url, html, question, inputPrefix] of cases) {
  test(`${label}-shaped form: the companion fills the text fields, then picks the saved location from late suggestions`, async () => {
    const result = await companionFill(url, html({ delayMs: 1_200 }), [
      { question: "Email", value: "sam@example.test" },
      { question, value: "Fontana, CA" }
    ]);
    assert.equal(result.finalization.outcome, "COMPLETED");
    assert.deepEqual(result.finalization.steps.map((step) => step.result), ["FILLED", "FILLED"]);
    const inputId = inputPrefix === "downshift-0" ? "downshift-0-input" : "candidate-location";
    assert.equal(result.values[inputId], "Fontana, CA");
    assert.deepEqual(result.traps.picked, ["Fontana, CA"]);
    const listId = inputPrefix === "downshift-0" ? "downshift-0-menu" : "candidate-location-listbox";
    assert.deepEqual(result.traps.clicks, [`${listId}-item-0`], "the one click went to the chosen option");
    assertNothingElse(result.traps);
  });
}

test("with no matching suggestion the companion leaves the location empty for the user and finishes the Fill", async () => {
  const result = await companionFill(GREENHOUSE_URL, greenhouseTypeaheadHtml(), [
    { question: "Email", value: "sam@example.test" },
    { question: "Location (City)", value: "Fontana, Texas" }
  ]);
  assert.equal(result.finalization.outcome, "COMPLETED");
  assert.deepEqual(result.finalization.steps.map((step) => step.result), ["FILLED", "MANUAL"]);
  assert.equal(result.values["candidate-location"], "");
  assert.deepEqual(result.traps.clicks, []);
  assert.deepEqual(result.traps.pointer, []);
  assertNothingElse(result.traps);
});
