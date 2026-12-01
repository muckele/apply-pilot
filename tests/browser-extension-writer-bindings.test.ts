import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import {
  buildNormalizedApplicationFormInspection,
  canonicalizeFormComparisonText,
  deriveChoiceKey,
  sanitizeFormDisplayText
} from "@/lib/application-runs/form-inspection";
import { buildExtensionWriterBindings } from "@/lib/browser-extension/writer-bindings";
import { createExtensionWriterBindingsHandlers } from "@/lib/browser-extension/http/writer-bindings";
import { SYNTHETIC_REPORTS } from "./browser-extension-fixtures";

const RUN = "clz8w7m9a0002qwer1234tyui";

for (const [name, fixture] of Object.entries(SYNTHETIC_REPORTS)) {
  test(`${name}: bindings are the server's own keys for every writable field, by source position`, async () => {
    const result = await buildExtensionWriterBindings({ report: fixture.report, authoritativeApplyHost: fixture.host });
    const normalized = buildNormalizedApplicationFormInspection({ authoritativeApplyHost: fixture.host, report: fixture.report });
    assert.equal(result.formFingerprint, normalized.formFingerprint);

    const writable = normalized.snapshot.forms
      .flatMap((form) => form.sections.flatMap((section) => section.fields))
      .filter((field) => ["TEXT", "EMAIL", "TEL", "URL", "TEXTAREA", "SELECT_ONE"].includes(field.fieldType));
    assert.deepEqual(
      [...result.bindings.map((binding) => binding.normalizedFieldKey)].sort(),
      writable.map((field) => field.normalizedFieldKey).sort()
    );

    const rawFields = fixture.report.forms[0].sections[0].fields;
    for (const binding of result.bindings) {
      const raw = rawFields[binding.sourceOrdinal.field];
      assert.equal(raw.fieldType, binding.fieldType);
      const normalizedField = writable.find((field) => field.normalizedFieldKey === binding.normalizedFieldKey)!;
      assert.equal(binding.fieldFingerprint, normalizedField.fieldFingerprint);
      if (binding.fieldType === "SELECT_ONE") {
        assert.deepEqual(binding.choices.map((choice) => choice.choiceKey), raw.choices.map((choice) => deriveChoiceKey({
          normalizedFieldKey: binding.normalizedFieldKey,
          normalizedLabel: canonicalizeFormComparisonText(sanitizeFormDisplayText(choice.label))
        })));
      } else {
        assert.deepEqual(binding.choices, []);
      }
    }
    assert.ok(!result.bindings.some((binding) => (binding.fieldType as string) === "FILE_UPLOAD"));
  });
}

test("a report the world could not have produced is refused", async () => {
  await assert.rejects(
    buildExtensionWriterBindings({ report: { schemaVersion: 1, forms: [] }, authoritativeApplyHost: "jobs.lever.co" }),
    { status: 422 }
  );
  await assert.rejects(
    buildExtensionWriterBindings({ report: { ...SYNTHETIC_REPORTS.lever.report, extra: true }, authoritativeApplyHost: "jobs.lever.co" }),
    { status: 422 }
  );
});

function handlers(owner: string) {
  return createExtensionWriterBindingsHandlers({
    requireUserId: async (request) => request.headers.get("authorization") === "Bearer jmc_b" ? "user-b" : "user-a",
    checkRateLimit: async () => {},
    prismaClient: {
      applicationRun: {
        async findFirst(args) {
          if (args.where.id !== RUN || args.where.userId !== owner) return null;
          return {
            id: RUN,
            state: "READY",
            stateVersion: 4,
            applyUrlSnapshot: SYNTHETIC_REPORTS.lever.url,
            applyHost: "jobs.lever.co",
            currentFormInspectionVersion: 0,
            currentAnswerPacketVersion: 0,
            jobPosting: { title: "Synthetic Role", company: "Synthetic Co" }
          };
        }
      }
    }
  });
}

function post(token: string, observedUrl: string) {
  return new NextRequest(`http://localhost/api/browser-extension/runs/${RUN}/writer-bindings`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ observedUrl, inspectionReport: SYNTHETIC_REPORTS.lever.report })
  });
}

const context = { params: Promise.resolve({ id: RUN }) };

test("bindings for the owner's run on its exact form", async () => {
  const response = await handlers("user-b").POST(post("jmc_b", `${SYNTHETIC_REPORTS.lever.url}#top`), context);
  assert.equal(response.status, 200);
  const body = await response.json() as { bindings: unknown[]; formFingerprint: string };
  assert.equal(body.bindings.length, 5);
  assert.match(body.formFingerprint, /^[a-f0-9]{64}$/);
});

test("bindings for another user's run are a 404", async () => {
  const response = await handlers("user-b").POST(post("jmc_a", SYNTHETIC_REPORTS.lever.url), context);
  assert.equal(response.status, 404);
});

test("bindings refuse an observedUrl that is not the run's exact target", async () => {
  for (const url of [
    `${SYNTHETIC_REPORTS.lever.url}?lever-source=x`,
    SYNTHETIC_REPORTS.lever.url.replace("/apply", ""),
    SYNTHETIC_REPORTS.lever.url.replace("jobs.lever.co", "jobs.eu.lever.co"),
    SYNTHETIC_REPORTS.lever.url.replace("https:", "http:")
  ]) {
    const response = await handlers("user-b").POST(post("jmc_b", url), context);
    assert.equal(response.status, 409, url);
    assert.equal((await response.json() as { code: string }).code, "RUN_TARGET_MISMATCH");
  }
});
