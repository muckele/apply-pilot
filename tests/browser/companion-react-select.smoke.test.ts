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
import { internationalPhone } from "@/lib/application-runs/phone-line";

import {
  COUNTRIES,
  LOCATIONS,
  REACT_SELECT_FORM_URL,
  YES_NO,
  reactSelectFormHtml,
  type ReactSelectFormOptions,
  type ReactSelectTraps
} from "./react-select-fixtures";

// The companion fills Greenhouse's react-select dropdowns through the real protected session,
// inspection controller and Fill orchestration, on a synthetic Greenhouse-shaped form whose
// dropdowns are the real react-select. The server is simulated; every page request is answered
// locally, so nothing reaches the internet.

const RUN_ID = "clz8w7m9a0002qwer1234tyui";
const ATTEMPT_ID = "550e8400-e29b-41d4-a716-446655440000";
const WORK_AUTH = "Are you authorized to work in the country for which you applied?";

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
  html: string,
  fills: readonly Fill[]
): Promise<Readonly<{
  finalization: BrowserFillFinalizeInput;
  traps: ReactSelectTraps;
  shown: Record<string, string | null>;
  phone: string | null;
}>> {
  const url = REACT_SELECT_FORM_URL;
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
    const page = targetController.page() as Page | null;
    const protectedTarget = targetController.formInspectionTarget();
    assert.ok(page);
    assert.ok(protectedTarget);
    await page.route("**/*", async (route, request) => {
      if (request.isNavigationRequest()) { await route.fallback(); return; }
      outbound.push(request.url());
      await route.abort("blockedbyclient");
    });
    await page.waitForFunction(() =>
      Array.from(document.querySelectorAll("[data-react-select]")).every((mount) => mount.querySelector("input[role=combobox]") !== null)
    );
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
        fieldType: field.fieldType as "TEXT" | "TEL",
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
    const traps = await page.evaluate(() => {
      const scope = window as unknown as {
        __reactSelect: ReactSelectTraps;
        __reactSelectCounters: Pick<ReactSelectTraps, "pageFocusCalls" | "selections" | "menuSwaps">;
      };
      return { ...scope.__reactSelect, ...scope.__reactSelectCounters };
    });
    const phone = await page.evaluate(() => (document.getElementById("phone") as HTMLInputElement | null)?.value ?? null);
    const shown = await page.evaluate(() => Object.fromEntries(
      Array.from(document.querySelectorAll("input[role=combobox]")).map((input) => [
        input.id,
        input.closest(".select__value-container")?.querySelector(".select__single-value")?.textContent ?? null
      ])
    ));
    return { finalization, traps, shown, phone };
  } finally {
    await controller?.close();
    await targetController.close();
    await context.close();
  }
}

function form(): ReactSelectFormOptions {
  return {
    fields: [
      { kind: "text", id: "first_name", label: "First Name" },
      { kind: "phone", country: { id: "country", kind: "fixed", options: [...COUNTRIES], placeholder: "" } },
      {
        kind: "select",
        label: "Location (City)",
        locateMe: true,
        field: { id: "candidate-location", kind: "async", options: [...LOCATIONS], placeholder: "", hideDropdownIndicator: true, clearable: true, delayMs: 900 }
      },
      { kind: "select", label: WORK_AUTH, field: { id: "question_1004", kind: "fixed", options: [...YES_NO] } }
    ]
  };
}

function assertNothingElse(traps: ReactSelectTraps): void {
  assert.equal(traps.submit, 0);
  assert.equal(traps.submitClicks, 0);
  assert.equal(traps.requestSubmit + traps.formSubmit, 0);
  assert.equal(traps.pointer, 0);
  assert.equal(traps.navigations, 0);
  for (const key of traps.keys) {
    assert.ok(["ArrowDown", "Escape"].includes(key.key) && !key.trusted, JSON.stringify(key));
  }
}

test("the companion fills the text field, then picks the saved location and work authorization, and leaves an empty phone Country", async () => {
  const result = await companionFill(await reactSelectFormHtml({ ...form(), countryFocusesPhone: true }), [
    { question: "First Name*", value: "Sam" },
    { question: "Location (City)*", value: "Fontana, CA" },
    { question: `${WORK_AUTH}*`, value: "Yes" },
    { question: "Country*", value: "United States" }
  ]);
  assert.equal(result.finalization.outcome, "COMPLETED", JSON.stringify(result.finalization));
  assert.deepEqual(result.finalization.steps.map((step) => step.result), ["FILLED", "FILLED", "FILLED", "MANUAL"]);
  assert.equal(result.shown["candidate-location"], "Fontana, California, United States");
  assert.equal(result.shown.question_1004, "Yes");
  // No phone was typed here, so the phone widget never set the Country; Fill leaves it (picking it
  // would make the page move the cursor into the phone box).
  assert.equal(result.shown.country, null);
  assert.deepEqual(result.traps.selections, [
    { id: "candidate-location", value: "fontana-ca" },
    { id: "question_1004", value: "yes" }
  ]);
  assert.equal(result.traps.focus, 0, "focus never moved");
  assert.equal(result.traps.pageFocusCalls, 0);
  assertNothingElse(result.traps);
});

test("with no exact option the companion leaves the dropdown empty for the user and finishes the Fill", async () => {
  const result = await companionFill(await reactSelectFormHtml(form()), [
    { question: "First Name*", value: "Sam" },
    { question: `${WORK_AUTH}*`, value: "Maybe" }
  ]);
  assert.equal(result.finalization.outcome, "COMPLETED");
  assert.deepEqual(result.finalization.steps.map((step) => step.result), ["FILLED", "MANUAL"]);
  assert.equal(result.shown.question_1004, null);
  assert.deepEqual(result.traps.clicks, []);
  assert.deepEqual(result.traps.selections, []);
  assertNothingElse(result.traps);
});

// The phone's own Country is never picked (the page moves the cursor into the phone box when one
// is chosen). A saved number with no country code, beside that Country, is typed in international
// form from the saved Country: the phone widget sets the Country itself, and Fill finds it kept.
test("a saved number with no country code is typed as +1 and the phone widget sets the Country, with no focus move", async () => {
  const typed = internationalPhone("(909) 555-0100", "United States");
  assert.equal(typed, "+1 9095550100");
  const result = await companionFill(await reactSelectFormHtml({ ...form(), countryFocusesPhone: true }), [
    { question: "First Name*", value: "Sam" },
    { question: "Phone*", value: typed! },
    { question: "Country*", value: "United States" }
  ]);
  assert.equal(result.finalization.outcome, "COMPLETED", JSON.stringify(result.finalization));
  assert.deepEqual(result.finalization.steps.map((step) => step.result), ["FILLED", "FILLED", "PRESERVED_EXISTING"]);
  // Verified by its digits: the widget reformatted it.
  assert.equal(result.phone, "+1 909-555-0100");
  // Greenhouse shows the chosen phone Country by its dialling code.
  assert.equal(result.shown.country, "+1");
  assert.deepEqual(result.traps.selections, [], "Fill picked nothing: the widget set the Country");
  assert.equal(result.traps.focus, 0, "focus never moved");
  assert.equal(result.traps.pageFocusCalls, 0);
  assert.deepEqual(result.traps.keys, []);
  assertNothingElse(result.traps);
});
