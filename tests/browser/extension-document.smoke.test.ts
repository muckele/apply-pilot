import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";

import type { Page } from "playwright";

import { EMPLOYER_URLS, ashbyShapedHtml, greenhouseShapedHtml } from "./extension-fixtures";
import { RUN_IDS, startExtensionHarness, type Harness, type StubRun } from "./extension-harness";

// QA-2c through the unpacked extension: pressing Apply attaches the approved résumé to a
// synthetic Greenhouse- and Ashby-shaped form, and a wrong hash, a wrong size, an occupied
// input or a swapped input attaches nothing. Apply Pilot is the local stub; nothing leaves this
// computer, and every page and answer is synthetic.

let harness: Harness;

before(async () => {
  harness = await startExtensionHarness();
});

after(async () => {
  await harness?.close();
});

beforeEach(() => {
  harness.employerOverrides.clear();
  for (const site of ["greenhouse", "ashby"] as const) {
    const run = harness.runs.get(RUN_IDS[site])!;
    Object.assign(run, {
      state: "READY",
      finalize: null,
      attempt: null,
      withResume: true,
      documentOverride: null,
      onDocumentRequested: null
    } satisfies Partial<StubRun>);
  }
});

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Finalize = { outcome: string; errorCode: string | null; steps: Array<{ stepKey: string; result: string }> };

function finalizedRun(runId: string): Promise<Finalize> {
  return harness.waitFor(async () => harness.runs.get(runId)?.finalize ?? null, `finalize of ${runId}`) as Promise<Finalize>;
}

function override(site: "greenhouse" | "ashby", body: string) {
  harness.employerOverrides.set(EMPLOYER_URLS[site], { headers: { "content-type": "text/html; charset=utf-8" }, body });
}

// Test-only read, in the page's own world, of what the employer's form now holds.
async function attached(page: Page, id: string) {
  return page.evaluate(async (inputId) => {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    if (!input?.files) return null;
    if (input.files.length === 0) return { count: 0 };
    const file = input.files[0];
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    const sha = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    return { count: input.files.length, name: file.name, type: file.type, size: file.size, sha };
  }, id);
}

function approvedResume() {
  return {
    count: 1,
    name: "Ada-Example-Resume.docx",
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    size: harness.resumeBytes.length,
    sha: sha256(harness.resumeBytes)
  };
}

async function submitCounters(page: Page) {
  return page.evaluate(() => {
    const scope = window as unknown as Record<string, number>;
    return { events: scope.__submitEvents, clicks: scope.__submitClicks, calls: scope.__formSubmitCalls };
  });
}

function documentRequests(runId: string) {
  return harness.records.filter((record) => record.path.startsWith(`/api/application-runs/${runId}/fill-attempt/documents/`));
}

// The résumé's step and where it came in the Fill: last of all (owner, 2026-12-04: files go after
// every other answer, the phone included, so a file widget's reaction never costs another field).
function resumeStep(runId: string, finalize: Finalize): { result: string; index: number; beforeLast: string } {
  const fields = harness.runs.get(runId)!.normalized!.snapshot.forms.flatMap((form) => form.sections.flatMap((section) => section.fields));
  const fieldOf = (stepKey: string) => fields.find((field) => stepKey.endsWith(`:${field.normalizedFieldKey}`))!;
  const index = finalize.steps.findIndex((step) => fieldOf(step.stepKey).fieldType === "FILE_UPLOAD");
  return { result: finalize.steps[index].result, index, beforeLast: fieldOf(finalize.steps.at(-2)!.stepKey).fieldType };
}

test("Greenhouse-shaped form: Apply attaches the approved résumé, last, after the other answers and the phone, with its exact bytes", async () => {
  const before = documentRequests(RUN_IDS.greenhouse).length;
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(finalize.outcome, "COMPLETED");
  const resume = resumeStep(RUN_IDS.greenhouse, finalize);
  assert.equal(resume.result, "FILLED");
  assert.equal(resume.index, finalize.steps.length - 1, "the résumé goes last");
  assert.equal(resume.beforeLast, "TEL", "the phone, whose widget reacts most, comes just before it");
  assert.deepEqual(await attached(tab, "resume"), approvedResume());
  assert.equal(await tab.inputValue("#first_name"), "Sam");
  assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  const requests = documentRequests(RUN_IDS.greenhouse).slice(before);
  assert.deepEqual(
    requests.map((record) => [record.method, record.status, record.authorization]),
    [["GET", 200, "bearer"]],
    "fetched once, with the extension's own token"
  );
  assert.ok(!harness.employerRequests.some((request) => request.method !== "GET"), "nothing was sent to the employer");
  await tab.close();
});

test("Ashby-shaped form: Apply attaches the approved résumé to the input hidden under the drop zone, whose accept list also names other formats", async () => {
  override("ashby", ashbyShapedHtml({ resume: true }));
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-ashby");
  const finalize = await finalizedRun(RUN_IDS.ashby);
  assert.equal(finalize.outcome, "COMPLETED");
  assert.deepEqual(await attached(tab, "_systemfield_resume"), approvedResume());
  assert.equal(await tab.inputValue("#_systemfield_name"), "Sam Synthetic");
  assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  await tab.close();
});

test("a wrong hash or a wrong size attaches nothing, and nothing else is written either", async () => {
  const cases: Array<[string, (delivery: Record<string, unknown>) => unknown]> = [
    ["wrong hash", (delivery) => ({ ...delivery, sha256: "0".repeat(64) })],
    ["wrong size", (delivery) => {
      const longer = Buffer.concat([harness.resumeBytes, Buffer.from([0, 0, 0])]);
      return { ...delivery, byteLength: longer.length, base64: longer.toString("base64") };
    }]
  ];
  for (const [label, tamper] of cases) {
    const run = harness.runs.get(RUN_IDS.greenhouse)!;
    Object.assign(run, { state: "READY", finalize: null, attempt: null, documentOverride: tamper });
    const applyPage = await harness.openApplyPage();
    const tab = await harness.pressApply(applyPage, "apply-greenhouse");
    const finalize = await finalizedRun(RUN_IDS.greenhouse);
    assert.equal(finalize.outcome, "STOPPED_EARLY", label);
    assert.equal(finalize.errorCode, "FILL_TARGET_TRUST_LOST", label);
    assert.ok(finalize.steps.every((step) => step.result === "NOT_ATTEMPTED"), label);
    assert.deepEqual(await attached(tab, "resume"), { count: 0 }, label);
    assert.equal(await tab.inputValue("#first_name"), "", label);
    await tab.close();
  }
});

test("an input that already holds the applicant's own file is kept", async () => {
  // A draft the page restored before Fill: the applicant's own file, with no event.
  override("greenhouse", greenhouseShapedHtml({
    script: `const transfer = new DataTransfer();
      transfer.items.add(new File(["applicant's own synthetic résumé"], "my-own-resume.pdf", { type: "application/pdf" }));
      document.getElementById("resume").files = transfer.files;`
  }));
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(finalize.outcome, "COMPLETED");
  assert.equal(resumeStep(RUN_IDS.greenhouse, finalize).result, "PRESERVED_EXISTING");
  const kept = await attached(tab, "resume") as { count: number; name: string };
  assert.equal(kept.count, 1);
  assert.equal(kept.name, "my-own-resume.pdf");
  assert.equal(await tab.inputValue("#first_name"), "Sam");
  await tab.close();
});

test("a second Apply press opens the form afresh and attaches the résumé again; a fresh copy that already holds a file keeps it", async () => {
  // Production, 2026-12-04: after an earlier attempt sent the résumé to an earlier copy of the
  // form, the next press never got it. The document goes once per attempt, not once per run.
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  const first = await harness.pressApply(await harness.openApplyPage(), "apply-greenhouse");
  const firstFinalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(resumeStep(RUN_IDS.greenhouse, firstFinalize).result, "FILLED");
  assert.deepEqual(await attached(first, "resume"), approvedResume());
  await first.close();

  // The second press: a fresh copy of the form, with an empty résumé input.
  assert.equal(run.state, "READY_FOR_USER_SUBMISSION");
  run.finalize = null;
  const before = documentRequests(RUN_IDS.greenhouse).length;
  const second = await harness.pressApply(await harness.openApplyPage(), "apply-greenhouse");
  const secondFinalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(secondFinalize.outcome, "COMPLETED");
  assert.equal(resumeStep(RUN_IDS.greenhouse, secondFinalize).result, "FILLED");
  assert.deepEqual(await attached(second, "resume"), approvedResume());
  assert.equal(documentRequests(RUN_IDS.greenhouse).length - before, 1, "fetched once for this attempt");
  assert.deepEqual(await submitCounters(second), { events: 0, clicks: 0, calls: 0 });
  await second.close();

  // A third press on a copy whose input already holds the applicant's own file: it is kept.
  override("greenhouse", greenhouseShapedHtml({
    script: `const transfer = new DataTransfer();
      transfer.items.add(new File(["applicant's own synthetic résumé"], "my-own-resume.pdf", { type: "application/pdf" }));
      document.getElementById("resume").files = transfer.files;`
  }));
  run.finalize = null;
  const third = await harness.pressApply(await harness.openApplyPage(), "apply-greenhouse");
  const thirdFinalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(thirdFinalize.outcome, "COMPLETED");
  assert.equal(resumeStep(RUN_IDS.greenhouse, thirdFinalize).result, "PRESERVED_EXISTING");
  const kept = await attached(third, "resume") as { count: number; name: string };
  assert.equal(kept.count, 1);
  assert.equal(kept.name, "my-own-resume.pdf");
  await third.close();
});

test("an input swapped for another after reading attaches nothing", async () => {
  let tab: Page | null = null;
  const run = harness.runs.get(RUN_IDS.greenhouse)!;
  run.onDocumentRequested = async () => {
    // The page replaces the résumé input with an identical-looking one after the form was read.
    await harness.waitFor(async () => tab, "the employer tab");
    await tab!.evaluate(() => {
      const original = document.getElementById("resume") as HTMLInputElement;
      original.replaceWith(original.cloneNode(true));
    });
  };
  const applyPage = await harness.openApplyPage();
  tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(finalize.outcome, "STOPPED_EARLY");
  assert.equal(finalize.steps.some((step) => step.result === "FILLED"), false);
  assert.deepEqual(await attached(tab, "resume"), { count: 0 });
  await tab.close();
});

test("Greenhouse-style drop zone (Attach / Dropbox / Google Drive over a clipped input): Apply attaches the résumé there and presses nothing", async () => {
  override("greenhouse", greenhouseShapedHtml({
    dropZone: true,
    script: `window.__anyClicks = 0; document.addEventListener("click", () => { window.__anyClicks += 1; }, true);`
  }));
  const applyPage = await harness.openApplyPage();
  const tab = await harness.pressApply(applyPage, "apply-greenhouse");
  const finalize = await finalizedRun(RUN_IDS.greenhouse);
  assert.equal(finalize.outcome, "COMPLETED");
  assert.deepEqual(await attached(tab, "resume"), approvedResume());
  assert.deepEqual(await submitCounters(tab), { events: 0, clicks: 0, calls: 0 });
  assert.equal(await tab.evaluate(() => (window as unknown as { __anyClicks: number }).__anyClicks), 0, "no button in the drop zone was pressed");
  await tab.close();
});
