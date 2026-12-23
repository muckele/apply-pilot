import "@/tests/fixtures/dom-globals";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import React, { act } from "react";
import { renderToString } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { ApplyPage, matchResultLine, type ApplyPageProps } from "@/components/apply-page/apply-page";
import { loadApplyKitView, type ApplyKitView } from "@/lib/apply-kit/apply-kit-view";
import { APPLY_PAGE_GONE, APPLY_PAGE_GONE_WHY } from "@/lib/apply-page/apply-page-check";
import { deriveApplyProgress, type ApplyProgressInput } from "@/lib/apply-page/apply-progress";
import { attachedDocumentState } from "@/lib/apply-page/attached-documents";
import { applyProgressFromFacts, loadApplyPageState, loadApplyProgress, prepareStateFromFacts, type PrepareStepFacts } from "@/lib/apply-page/load-apply-progress";
import { automationPolicyDefaultValues } from "@/lib/application-runs/service";
import { prisma } from "@/lib/prisma";
import type { JobDetail } from "@/lib/jobs/job-detail";
import { buildEvidenceCorrectionReview } from "@/lib/jobs/evidence-correction-review";
import { buildRequirementChecklist } from "@/lib/jobs/requirement-checklist";
import { JOB, OWNER, fakeDb, fixtures } from "@/tests/fixtures/apply-kit-db";
import { createDomHarness } from "@/tests/fixtures/dom-harness";
import { APPLY_NOW_EXPLAINER, APPLY_NOW_EXPLAINER_KEY, APPLY_NOW_EXPLAINER_SHOWS } from "@/lib/apply-page/apply-now-explainer";

const requirements = ["Current Quenby certification", "Enterprise service delivery", "Working knowledge of SQL"];
const output = {
  contractVersion: "3",
  promptVersion: "3.4",
  factualMatches: [{
    claim: "Shows enterprise service delivery",
    applicantEvidence: [{ ref: "resume.rawText", excerpt: "Résumé line." }],
    jobEvidence: [{ ref: "job.requirements[1]", excerpt: requirements[1] }]
  }],
  requirementGaps: [0, 2].map((index) => ({
    requirement: requirements[index], jobRequirement: { ref: `job.requirements[${index}]`, excerpt: requirements[index] }, missingKeywords: []
  }))
};

const PREPARE_FACTS: PrepareStepFacts = {
  jobApplyHost: "jobs.example.com",
  estimate: { score: 90, basis: "REVIEWED_EVIDENCE" },
  documents: { resume: "ready", cover: "ready" },
  policy: { ...automationPolicyDefaultValues(), mode: "PREPARE_ONLY" },
  run: null,
  runOutOfDate: false,
  details: { fields: Array.from({ length: 10 }, () => ({}) as never), confirmedCount: 6, missingRequired: [] }
};

const PROGRESS_INPUT: ApplyProgressInput = {
  hasMasterResume: true, hasCurrentMatch: true, reviewSaved: false, resumeAttached: false, coverAttached: false,
  coverRequired: true, automationAvailable: false, run: null, runOutOfDate: false, applied: false
};

const review = () => buildEvidenceCorrectionReview({
  jobId: "job-1", resumeId: "resume-1", resumeUpdatedAt: "2026-11-01T10:00:00.000Z",
  resume: { rawText: "Service operations leader." }, analysisId: "analysis-1", analysisInputHash: "a".repeat(64),
  analysisModel: "gemini-3.8-flash", analysisPromptVersion: "3.4", analysisOutput: output
});

type PageOverrides = Partial<Omit<ApplyPageProps, "detail">> & { detail?: Record<string, unknown>; kitPatch?: Partial<ApplyKitView> };

// The Apply Kit fixture's documents: resume-v2 ready, resume-v1 out of date, cover-edited needs
// review, cover-legacy ready. An application with both ready ones attached has nothing to attach.
const ATTACHED = { id: "application-1", statusLabel: "Saved", resumeVersionId: "resume-v2", coverLetterVersionId: "cover-legacy" };
const BELOW_B = "Fill works on A and B matches. You can still apply on your own with these documents.";

async function pageProps(overrides: PageOverrides = {}): Promise<ApplyPageProps> {
  const { kitPatch, detail: detailOverrides, ...rest } = overrides;
  const loaded = (await loadApplyKitView(fakeDb(fixtures()).db, { userId: OWNER, jobId: JOB, aiGenerationAvailable: true }))!;
  const kit = { ...loaded, ...kitPatch };
  const built = buildRequirementChecklist(requirements, output);
  const detail = {
    draftUserKey: "0123456789abcdef",
    currentConfidenceScore: 90,
    view: { id: "job-1", title: "Platform Engineer", company: "Example Co", location: "Remote" },
    estimate: { score: 68, basis: "MASTER_RESUME", scoredAt: "2026-11-05T10:00:00.000Z", compensation: { score: null, explanation: "Unknown." }, resumeAngle: "", coverLetterAngle: "" },
    checklist: { items: built.items, counts: built.counts },
    hasValidCurrentSnapshot: false,
    sourceText: "Service operations leader.",
    resumeVersions: [],
    coverLetters: [],
    application: null,
    applyReturn: { pending: null, declined: null },
    contacts: [],
    salaryTarget: null,
    evidenceReview: review(),
    savedAnswers: [],
    ...detailOverrides
  } as unknown as JobDetail;
  return {
    kit,
    automationAvailable: false,
    progress: deriveApplyProgress(PROGRESS_INPUT),
    prepare: prepareStateFromFacts(PREPARE_FACTS),
    tailorServer: { quote: { provider: "gemini", model: "gemini-3.8-flash", promptVersion: "12", jobMatchMicros: 72_720, resumeMicros: 64_500, coverMicros: 47_250 }, generationAvailable: true },
    // Most tests here exercise the résumé-only path; the policy default (true) has its own test.
    coverLetterRequired: false,
    appOrigin: "https://app.example.com",
    // Most step 5 tests cover the companion, which only a locally run app shows.
    runsLocally: true,
    ...rest,
    detail
  };
}

async function withPage(overrides: PageOverrides, run: (harness: ReturnType<typeof createDomHarness>) => Promise<void>) {
  const harness = createDomHarness({ fetch: (async () => new Response("{}")) as typeof fetch, confirm: () => true });
  // react-dom's fallback input listener calls the IE-only attachEvent/detachEvent.
  Object.assign(harness.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps(overrides)));
    await run(harness);
  } finally {
    await harness.close();
  }
}

test("apply page shows Step 1 of 6 · Your match for an unscored job", async () => {
  const progress = deriveApplyProgress({ ...PROGRESS_INPUT, hasCurrentMatch: false });
  await withPage({ progress, detail: { estimate: null } }, async (harness) => {
    const now = harness.container.querySelector("[data-now-card]")!;
    assert.match(now.querySelector("h2")?.textContent ?? "", /^Step 1 of 6 · Your match$/u);
    assert.match(now.textContent ?? "", /Next: Your experience/u);
    const states = [...now.querySelectorAll("ol > li")].map((item) => item.getAttribute("data-state"));
    assert.equal(states.length, 6);
    assert.equal(states[0], "now");
    assert.equal(states[1], "later");
    const step1 = harness.container.querySelector("#step-1")!;
    assert.match(step1.textContent ?? "", /Not scored yet/u);
    assert.ok([...step1.querySelectorAll("button")].some((button) => button.textContent?.includes("Check my match")), "Scoring happens at step 1");
    assert.equal(step1.querySelector("[data-match-result]"), null);
    for (const id of ["#step-2", "#step-3", "#step-4"]) assert.ok(harness.container.querySelector(id), id);
  });
});

// D040: Fill works on A and B matches; confidence is shown but never decides it. C and D keep D037's message.
test("step 1 reads the grade, fit and confidence, and says what it means for Fill", () => {
  assert.equal(matchResultLine(90, 85), "A · fit 90, confidence 85.");
  assert.equal(matchResultLine(90, 40), "A · fit 90, confidence 40.", "low confidence doesn't change an A");
  assert.equal(matchResultLine(85, null), "A · fit 85.");
  assert.equal(matchResultLine(72, 62), "B · fit 72, confidence 62. A stretch, but you can apply. Fill works on A and B matches.");
  assert.equal(matchResultLine(84, 95), "B · fit 84, confidence 95. A stretch, but you can apply. Fill works on A and B matches.");
  assert.equal(matchResultLine(70, null), "B · fit 70. A stretch, but you can apply. Fill works on A and B matches.");
  assert.equal(matchResultLine(69, 90), "C · fit 69, confidence 90. This may not be a good fit. Let's look at other jobs.");
  assert.equal(matchResultLine(68, 90), "C · fit 68, confidence 90. This may not be a good fit. Let's look at other jobs.");
  assert.equal(matchResultLine(40, 90), "D · fit 40, confidence 90. This may not be a good fit. Let's look at other jobs.");
  for (const line of [matchResultLine(90, 10), matchResultLine(72, 10), matchResultLine(60, 10)]) {
    assert.doesNotMatch(line ?? "", /85|needs an A|confidence of/u);
  }
});

test("a scored job shows the result line, and Apply on my own holds the Apply Kit", async () => {
  await withPage({}, async (harness) => {
    assert.match(harness.container.querySelector("#step-1 [data-match-result]")?.textContent ?? "", /^C · fit 68, confidence 90\./u);
    const own = [...harness.container.querySelectorAll("details")].find((node) => node.querySelector(":scope > summary")?.textContent === "Apply on my own")!;
    assert.equal(own.querySelector("summary")?.textContent, "Apply on my own");
    assert.ok(own.textContent && own.textContent.length > "Apply on my own".length);
    const step4 = harness.container.querySelector("#step-4")!;
    assert.equal(step4.querySelector("h2")?.textContent, "Prepare");
    assert.match(step4.textContent ?? "", /Assisted apply isn't switched on for this server/u, "no automation, no Prepare");
    assert.equal(harness.maybeButton("Allow and prepare") === undefined, true);
  });
});

// "Did you apply?" is a modal window inside the Apply Kit. In a closed <details> a real browser
// lays it out at 0×0 while the page behind still goes inert, so the section opens whenever the
// page loads with that question waiting (after step 5's Apply, on the next visit or another device).
test("a waiting 'Did you apply?' opens Apply on my own, so its window can be seen", async () => {
  const ownSection = (harness: ReturnType<typeof createDomHarness>) =>
    [...harness.container.querySelectorAll("details")].find((node) => node.querySelector(":scope > summary")?.textContent === "Apply on my own")!;
  const automated = { automationAvailable: true, progress: deriveApplyProgress({ ...PROGRESS_INPUT, automationAvailable: true }) };
  await withPage(automated, async (harness) => {
    assert.equal(ownSection(harness).open, false, "with Fill on and nothing to ask, it stays closed");
    assert.equal(harness.container.querySelector("[data-apply-return]") === null, true);
  });
  const pending = { openedEventId: "event-opened", openedAt: "2026-11-05T10:00:00.000Z" };
  await withPage({ ...automated, kitPatch: { applyReturn: { pending, declined: null } } }, async (harness) => {
    const own = ownSection(harness);
    assert.equal(own.open, true);
    assert.equal(own.querySelector("[data-apply-return]") !== null, true, "the window is inside the open section");
  });
});

test("step 4 is Prepare: the server's ready list and one Allow and prepare", async () => {
  await withPage({ automationAvailable: true, detail: { application: ATTACHED } }, async (harness) => {
    const step4 = harness.container.querySelector("#step-4")!;
    assert.ok(step4.querySelector("[data-prepare-step]"));
    assert.deepEqual([...step4.querySelectorAll("[data-ready-line]")].map((line) => [line.getAttribute("data-ready-line"), line.getAttribute("data-ok")]), [
      ["fit_below_threshold", "true"], ["resume_required", "true"],
      ["cover_letter_required", "true"], ["host_blocked", "true"], ["application_details", "true"]
    ]);
    assert.equal(harness.button("Allow and prepare").disabled, false);
    assert.equal(step4.querySelector('a[href^="/applications/"]') === null, true, "Prepare happens here now, not on the application page");
  });
  const fillOn = prepareStateFromFacts({ ...PREPARE_FACTS, policy: { ...PREPARE_FACTS.policy, mode: "FILL_AND_REVIEW" } });
  await withPage({ automationAvailable: true, detail: { application: ATTACHED }, prepare: fillOn }, async (harness) => {
    assert.equal(harness.button("Allow and prepare").disabled, true);
    assert.ok(harness.button("Turn off"));
  });
  await withPage({ automationAvailable: true, detail: { application: ATTACHED }, kitPatch: { canRecordApplied: false } }, async (harness) => {
    assert.equal(harness.maybeButton("Allow and prepare") === undefined, true, "nothing to prepare once applied");
  });
});

test("step 4's state mirrors Prepare's gates: the reviewed match, documents, policy and host", () => {
  const ready = prepareStateFromFacts(PREPARE_FACTS);
  assert.equal(ready.applyHost, "jobs.example.com");
  assert.equal(ready.fillMode, "PREPARE_ONLY");
  assert.equal(ready.run, null);
  assert.ok(ready.readyList.every((line) => line.ok));

  // A match not bound to the saved review doesn't count, whatever its score.
  const unreviewed = prepareStateFromFacts({ ...PREPARE_FACTS, estimate: { score: 95, basis: "MASTER_RESUME" } });
  assert.equal(unreviewed.readyList.find((line) => line.key === "fit_below_threshold")?.ok, false);
  // D040: a B is enough, and the stored minimums aren't read (the page loads the whole stored policy,
  // minimums included); the policy's cover rule and block list are.
  const storedStrict = { ...automationPolicyDefaultValues(), mode: "PREPARE_ONLY" as const, minimumFitScore: 95, minimumConfidenceScore: 95, coverLetterRequired: false, blockedHosts: ["example.com"] };
  const strict = prepareStateFromFacts({ ...PREPARE_FACTS, estimate: { score: 72, basis: "REVIEWED_EVIDENCE" }, policy: storedStrict });
  assert.equal(strict.readyList.find((line) => line.key === "fit_below_threshold")?.ok, true);
  assert.equal(strict.readyList.some((line) => line.key === "match_confidence_below_threshold"), false);
  assert.equal(strict.readyList.some((line) => line.key === "cover_letter_required"), false);
  assert.equal(strict.readyList.find((line) => line.key === "host_blocked")?.ok, false);
  // A reviewed C is not ready, even if the stored minimum would let it through.
  const storedLenient = { ...automationPolicyDefaultValues(), mode: "PREPARE_ONLY" as const, minimumFitScore: 0, minimumConfidenceScore: 0 };
  const lenient = prepareStateFromFacts({ ...PREPARE_FACTS, estimate: { score: 60, basis: "REVIEWED_EVIDENCE" }, policy: storedLenient });
  assert.deepEqual(
    lenient.readyList.filter((line) => !line.ok).map((line) => [line.key, line.text]),
    [["fit_below_threshold", "This may not be a good fit. Let's look at other jobs."]]
  );
  // Missing details name what's missing and never block.
  const missing = prepareStateFromFacts({ ...PREPARE_FACTS, details: { ...PREPARE_FACTS.details, missingRequired: ["Phone number"] } });
  const details = missing.readyList.find((line) => line.key === "application_details");
  assert.equal(details?.blocking, false);
  assert.match(details?.text ?? "", /Phone number/u);

  // Once a run exists, its own host is the one asked about; no usable link gives no host.
  const withRun = prepareStateFromFacts({
    ...PREPARE_FACTS,
    run: { id: "run-1", state: "BLOCKED", applyHost: "apply.example.org", blockingReason: "fit_below_threshold", errorCategory: null }
  });
  assert.equal(withRun.applyHost, "apply.example.org");
  assert.deepEqual(withRun.run, { id: "run-1", state: "BLOCKED", blockingReason: "fit_below_threshold", errorCategory: null });
  assert.equal(prepareStateFromFacts({ ...PREPARE_FACTS, jobApplyHost: null }).applyHost, "");

  // An attached document Prepare wouldn't accept (out of date, or edited and unconfirmed) isn't ready.
  const notReady = prepareStateFromFacts({ ...PREPARE_FACTS, documents: { resume: "out_of_date", cover: "needs_review" } });
  assert.deepEqual(notReady.readyList.filter((line) => !line.ok).map((line) => [line.key, line.text]), [
    ["resume_required", "Your attached résumé is out of date. Write a new one in step 3."],
    ["cover_letter_required", "Your attached cover letter needs your review before it can be used. Review it in step 3."]
  ]);
});

test("progress facts map the way the plan says", () => {
  const base = {
    hasMasterResume: true, estimateBasis: "MASTER_RESUME" as const, application: null,
    documents: { resume: "none", cover: "none" } as const, coverRequired: true, automationAvailable: false, run: null, runOutOfDate: false, applyHost: null
  };
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: null }).current, 1);
  assert.equal(applyProgressFromFacts(base).current, 2);
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE" }).current, 3);
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE", linesToLink: true }).current, 2, "older lines to save by requirement first");
  const attached = { status: "INTERESTED", resumeVersionId: "r", coverLetterVersionId: null };
  const resumeReady = { resume: "ready", cover: "none" } as const;
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE", application: attached, documents: resumeReady }).current, 3);
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE", application: attached, documents: resumeReady, coverRequired: false }).current, 4);
  // Attached isn't enough: Prepare accepts only a document that is ready to use.
  for (const resume of ["out_of_date", "needs_review"] as const) {
    assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE", application: attached, documents: { resume, cover: "none" }, coverRequired: false }).current, 3, resume);
  }
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE", application: { ...attached, status: "APPLIED" } }).current, 6);
  assert.equal(applyProgressFromFacts({ ...base, estimateBasis: "REVIEWED_EVIDENCE", application: { ...attached, status: "REJECTED" } }).steps.every((step) => step.state === "done"), true);
});

test("a prepared run is out of date when the documents it captured aren't the ones attached now, unchanged", async () => {
  type Delegates = {
    applicationAutomationPolicy: { findUnique: unknown };
    applicationAnswer: { findMany: unknown };
    resume: { findMany: unknown };
    application: { findFirst: unknown };
    applicationRun: { findFirst: unknown };
  };
  const delegates = prisma as unknown as Delegates;
  const originals = [
    delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany,
    delegates.application.findFirst, delegates.applicationRun.findFirst
  ] as const;
  const applicationId = "clz8w7m9a0004qwer1234tyui";
  const runId = "clz8w7m9a0009qwer1234tyui";
  const userId = "user-synthetic-alex-rivera";
  const text = "Synthetic tailored résumé.";
  const hash = createHash("sha256").update(text, "utf8").digest("hex");
  const detail = {
    application: { id: applicationId, statusLabel: "Saved", resumeVersionId: "resume-v2", coverLetterVersionId: null },
    resumeVersions: [{ id: "resume-v1", evidenceCurrent: true }, { id: "resume-v2", evidenceCurrent: true }], coverLetters: [],
    sourceText: "Service operations leader.", currentConfidenceScore: 90,
    applyHost: "jobs.example.com", estimate: { score: 90, basis: "REVIEWED_EVIDENCE" }
  } as unknown as JobDetail;
  const now = new Date("2026-12-06T10:00:00.000Z");
  const runRow = {
    id: runId, applicationId, jobPostingId: "job-1", state: "READY", stateVersion: 3, applyHost: "jobs.example.com",
    applyUrlSnapshot: "https://jobs.example.com/apply", detectedAdapter: null, prepareLeaseExpiresAt: null, reviewReasons: [],
    reviewAcknowledgedAt: null, blockingReason: null, errorCategory: null, preparedAt: now, completedAt: null, cancelledAt: null,
    createdAt: now, updatedAt: now
  };
  let captured = { resumeVersionId: "resume-v1", resumeContentHash: hash, coverLetterVersionId: null, coverLetterContentHash: null, resumeVersion: { fullText: text }, coverLetterVersion: null };
  const capturedWheres: unknown[] = [];
  try {
    delegates.applicationAutomationPolicy.findUnique = async () => ({ ...automationPolicyDefaultValues(), coverLetterRequired: false });
    delegates.applicationAnswer.findMany = async () => [];
    delegates.resume.findMany = async () => [];
    delegates.application.findFirst = async () => ({ status: "SAVED", resumeVersionId: "resume-v2", coverLetterVersionId: null });
    delegates.applicationRun.findFirst = async (args: { where: unknown; select: Record<string, unknown> }) => {
      if (!("resumeContentHash" in args.select)) return runRow;
      capturedWheres.push(args.where);
      return captured;
    };
    const stale = await loadApplyPageState(userId, detail);
    assert.equal(stale.prepare.runOutOfDate, true, "Prepare captured v1; v2 is attached now");
    assert.equal(stale.progressInput.runOutOfDate, true);
    assert.equal(stale.progress.current, 4);
    assert.deepEqual(capturedWheres, [{ id: runId, userId }], "the captured documents are read for this owner's run only");

    captured = { ...captured, resumeVersionId: "resume-v2" };
    const current = await loadApplyPageState(userId, detail);
    assert.equal(current.prepare.runOutOfDate, false);
    assert.equal(current.progress.current, 5);
    assert.equal((await loadApplyProgress(userId, detail)).current, 5, "the job and application pages agree");

    captured = { ...captured, resumeVersion: { fullText: `${text} Edited.` } };
    assert.equal((await loadApplyPageState(userId, detail)).prepare.runOutOfDate, true, "edited in place after Prepare");
  } finally {
    [
      delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany,
      delegates.application.findFirst, delegates.applicationRun.findFirst
    ] = originals;
  }
});

test("an attached document counts only when it is ready to use, by the readiness Prepare uses", async () => {
  const versions = [
    { id: "resume-ready", evidenceCurrent: true, review: { state: "EVIDENCE_CURRENT" } },
    { id: "resume-stale", evidenceCurrent: false, review: { state: "EVIDENCE_STALE" } },
    { id: "resume-edited", evidenceCurrent: false, review: { state: "EDITED_NEEDS_REVIEW" } }
  ] as const;
  assert.equal(attachedDocumentState(null, versions), "none");
  assert.equal(attachedDocumentState("resume-ready", versions), "ready");
  assert.equal(attachedDocumentState("resume-stale", versions), "out_of_date");
  assert.equal(attachedDocumentState("resume-edited", versions), "needs_review");
  assert.equal(attachedDocumentState("not-this-job", versions), "out_of_date", "a version Prepare can't find for this job isn't ready either");

  // The loader reads it from the job's own versions: an attached but out-of-date résumé keeps
  // progress at step 3 and gives step 4's ready list the reason.
  type Delegates = {
    applicationAutomationPolicy: { findUnique: unknown };
    applicationAnswer: { findMany: unknown };
    resume: { findMany: unknown };
    application: { findFirst: unknown };
    applicationRun: { findFirst: unknown };
  };
  const delegates = prisma as unknown as Delegates;
  const originals = [
    delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany,
    delegates.application.findFirst, delegates.applicationRun.findFirst
  ] as const;
  const applicationId = "clz8w7m9a0004qwer1234tyui";
  const detail = {
    application: { id: applicationId, statusLabel: "Saved", resumeVersionId: "resume-stale", coverLetterVersionId: null },
    resumeVersions: versions, coverLetters: [], sourceText: "Service operations leader.", currentConfidenceScore: 90,
    applyHost: "jobs.example.com", estimate: { score: 90, basis: "REVIEWED_EVIDENCE" }
  } as unknown as JobDetail;
  try {
    delegates.applicationAutomationPolicy.findUnique = async () => ({ ...automationPolicyDefaultValues(), coverLetterRequired: false });
    delegates.applicationAnswer.findMany = async () => [];
    delegates.resume.findMany = async () => [];
    delegates.application.findFirst = async () => ({ status: "SAVED", resumeVersionId: "resume-stale", coverLetterVersionId: null });
    delegates.applicationRun.findFirst = async () => null;
    const state = await loadApplyPageState("user-synthetic-alex-rivera", detail);
    assert.equal(state.progress.current, 3);
    assert.equal(state.progressInput.resumeAttached, false);
    assert.equal(state.prepare.readyList.find((line) => line.key === "resume_required")?.text, "Your attached résumé is out of date. Write a new one in step 3.");
    assert.equal((await loadApplyProgress("user-synthetic-alex-rivera", detail)).current, 3, "the job and application pages agree");
  } finally {
    [
      delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany,
      delegates.application.findFirst, delegates.applicationRun.findFirst
    ] = originals;
  }
});

const REVIEWED = {
  application: ATTACHED,
  hasValidCurrentSnapshot: true,
  estimate: { score: 90, basis: "REVIEWED_EVIDENCE", scoredAt: "2026-11-05T10:00:00.000Z", compensation: { score: null, explanation: "Unknown." }, resumeAngle: "", coverLetterAngle: "" }
};

const VERSION = { id: "resume-version-1", title: "Example tailored résumé", fullText: "Alex Rivera\nService operations leader.", summary: null, atsCompatibility: null, jobFitScore: null, evidenceCurrent: true, createdAt: "2026-11-05T11:00:00.000Z" };

test("after a partial run the refreshed page keeps step 3's outcome message", async () => {
  const fetchStub = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/evidence-snapshots")) {
      return new Response(JSON.stringify({
        schema: "apply-pilot/evidence-snapshot-save-response/v1",
        snapshot: { id: "snapshot-1", hash: "b".repeat(64), createdAt: "2026-11-05T12:00:00.000Z", isCurrent: true },
        replayed: false,
        invalidations: { assessmentIds: ["analysis-1"], resumeDocumentIds: [], coverLetterDocumentIds: [], totalCount: 1, reason: "EVIDENCE_SNAPSHOT_CHANGED" }
      }), { status: 201 });
    }
    if (!new Headers(init?.headers).get("x-ai-cost-confirmed")) {
      return new Response(JSON.stringify({ code: "AI_COST_CONFIRMATION_REQUIRED", maximumCostMicros: 1, dataType: "application_packet" }), { status: 428 });
    }
    return new Response(JSON.stringify({ error: "The writer is unavailable.", billingStatus: "not_charged" }), { status: 503 });
  }) as typeof fetch;
  const harness = createDomHarness({ fetch: fetchStub, confirm: () => { throw new Error("window.confirm must not run"); } });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({ detail: REVIEWED })));
    await harness.click(harness.button("Write my résumé · up to 7¢"));
    await harness.waitForText(/Most it can cost: 7¢/u);
    await harness.click(harness.button("Confirm"));
    await harness.waitForText(/The writer is unavailable/u);
    const next = await pageProps({ detail: REVIEWED });
    // What router.refresh() delivers: the same documents with a new review identity.
    await harness.render(React.createElement(ApplyPage, {
      ...next, detail: { ...next.detail, evidenceReview: { ...next.detail.evidenceReview!, analysisId: "analysis-2" } }
    }));
    assert.match(harness.container.querySelector("#step-3")?.textContent ?? "", /The writer is unavailable\. You weren't charged for this step\./u);
  } finally {
    await harness.close();
  }
});

test("step 2 is Your experience: one box per requirement, and step 3 only writes documents", async () => {
  await withPage({}, async (harness) => {
    const step2 = harness.container.querySelector("#step-2")!;
    assert.equal(step2.querySelector("h2")?.textContent, "Your experience");
    assert.equal(step2.querySelector("[data-experience-step]") !== null, true);
    assert.deepEqual([...step2.querySelectorAll("fieldset[data-requirement] legend")].map((node) => node.textContent),
      ["Current Quenby certification", "Working knowledge of SQL"]);
    assert.ok([...step2.querySelectorAll("button")].some((button) => button.textContent === "Nothing to add · update my score"));
    assert.equal(harness.container.querySelector("fieldset[data-gap]") === null, true, "the old three-way gap list is gone from the page");
    const step3 = harness.container.querySelector("#step-3")!;
    assert.ok(step3.querySelector("[data-documents-step]"), "step 3 is Your documents");
    assert.ok([...step3.querySelectorAll("button")].some((button) => button.textContent === "Write my résumé · up to 7¢"));
    await harness.type(step2.querySelector("textarea"), "Earned the Quenby certification in 2024.");
    assert.equal(harness.window.localStorage.getItem("apply-pilot:experience:0123456789abcdef:job-1") !== null, true, "drafts use the server's user key");
  });
  await withPage({ detail: { hasValidCurrentSnapshot: true, estimate: { score: 90, basis: "REVIEWED_EVIDENCE", scoredAt: "2026-11-05T10:00:00.000Z", compensation: { score: null, explanation: "Unknown." }, resumeAngle: "", coverLetterAngle: "" } } }, async (harness) => {
    assert.equal(harness.container.querySelector("#step-2 [data-experience-done]")?.textContent, "Done");
  });
  await withPage({ detail: { evidenceReview: null } }, async (harness) => {
    assert.match(harness.container.querySelector("#step-2")?.textContent ?? "", /needs your master résumé/u);
    assert.equal(harness.container.querySelector("#step-3 [data-blocked-reason]")?.textContent, "Add your master résumé first, so Apply Pilot has facts to work from.");
  });
});

test("unsaved lines in step 2 hold back the documents in step 3", async () => {
  await withPage({ detail: { resumeVersions: [VERSION] } }, async (harness) => {
    assert.doesNotMatch(harness.text(), /these documents don.t include yet/u);
    await harness.type(harness.container.querySelector("#step-2 textarea"), "Earned the Quenby certification in 2024.");
    assert.match(harness.container.querySelector("#step-3")?.textContent ?? "", /these documents don.t include yet/u);
  });
});

test("a saved answer filled in on a new job counts as an unsaved line from the first render", async () => {
  const savedAnswers = [{ key: requirements[0], text: "Earned the Quenby certification in 2024.", fit: "whole", same: true, sure: true }];
  const router = { back() {}, forward() {}, prefetch() {}, push() {}, replace() {}, refresh() {} };
  const html = renderToString(React.createElement(AppRouterContext.Provider, { value: router } as never,
    React.createElement(ApplyPage, await pageProps({ detail: { savedAnswers, resumeVersions: [VERSION] } }))));
  assert.match(html, /these documents don(?:'|&#x27;)t include yet/u);
  assert.doesNotMatch(html, /Nothing to add/u);
  await withPage({ detail: { savedAnswers, resumeVersions: [VERSION] } }, async (harness) => {
    assert.match(harness.container.querySelector("#step-3")?.textContent ?? "", /Step 2 has lines these documents don.t include yet/u);
    assert.equal(harness.container.querySelector("#step-3 [data-blocked-reason]")?.textContent, "Update my score in step 2 first, so your documents include your new lines.");
    await harness.type(harness.container.querySelector("#step-2 textarea"), "");
    assert.doesNotMatch(harness.text(), /these documents don.t include yet/u);
  });
  // Nothing is filled in once the application is recorded: that would hold back its documents.
  await withPage({ detail: { savedAnswers, resumeVersions: [VERSION] }, kitPatch: { canRecordApplied: false } }, async (harness) => {
    assert.equal(harness.container.querySelector<HTMLTextAreaElement>("#step-2 textarea")?.value, "");
    assert.doesNotMatch(harness.text(), /these documents don.t include yet/u);
  });
});

function recordingPage(detail: Record<string, unknown>) {
  const calls: Array<{ url: string; confirmed: string | null }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const confirmed = new Headers(init?.headers).get("x-ai-cost-confirmed");
    calls.push({ url, confirmed });
    if (!confirmed) {
      return new Response(JSON.stringify({ code: "AI_COST_CONFIRMATION_REQUIRED", maximumCostMicros: 1, dataType: "application_packet" }), { status: 428 });
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const harness = createDomHarness({ fetch: fetchImpl, confirm: () => { throw new Error("window.confirm must not run"); } });
  Object.assign(harness.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  return {
    calls,
    harness,
    render: async () => harness.render(React.createElement(ApplyPage, await pageProps({ detail: { application: ATTACHED, ...detail } })))
  };
}

const step3Reason = (harness: ReturnType<typeof createDomHarness>) =>
  harness.container.querySelector("#step-3 [data-blocked-reason]")?.textContent ?? null;

test("step 3 waits for step 2: without a saved review its Write is blocked and sends nothing", async () => {
  const { harness, calls, render } = recordingPage({});
  try {
    await render();
    const create = harness.button("Write my résumé · up to 7¢");
    assert.equal(create.disabled, true);
    assert.equal(step3Reason(harness), "Update my score in step 2 first, so your documents use your reviewed lines.");
    await harness.click(create);
    assert.equal(calls.length, 0);
  } finally {
    await harness.close();
  }
});

test("step 3 waits for step 2: unsaved lines block Write until they're saved", async () => {
  const { harness, calls, render } = recordingPage(REVIEWED);
  try {
    await render();
    assert.equal(harness.button("Write my résumé · up to 7¢").disabled, false);
    await harness.type(harness.container.querySelector("#step-2 textarea"), "Earned the Quenby certification in 2024.");
    assert.equal(harness.button("Write my résumé · up to 7¢").disabled, true);
    assert.equal(step3Reason(harness), "Update my score in step 2 first, so your documents include your new lines.");
    await harness.click(harness.button("Write my résumé · up to 7¢"));
    assert.equal(calls.length, 0);
    await harness.type(harness.container.querySelector("#step-2 textarea"), "");
    assert.equal(harness.button("Write my résumé · up to 7¢").disabled, false);
  } finally {
    await harness.close();
  }
});

test("with step 2 done, step 3's Write sends only the document requests, never a save", async () => {
  const { harness, calls, render } = recordingPage(REVIEWED);
  try {
    await render();
    assert.equal(step3Reason(harness), null);
    const cover = [...harness.container.querySelectorAll("#step-3 label")].find((node) => node.textContent === "Include a cover letter")!.querySelector("input");
    await harness.check(cover);
    await harness.click(harness.button("Write my résumé and cover letter · up to 12¢"));
    await harness.waitForText(/Most it can cost: 12¢/u);
    assert.equal(calls.length, 0);
    await harness.click(harness.button("Confirm"));
    await harness.waitForText(/ready to review/u);
    assert.deepEqual(calls.map((call) => [call.url.split("/").at(-1), call.confirmed]), [
      ["tailored-resume", null], ["tailored-resume", "true"], ["cover-letter", null], ["cover-letter", "true"]
    ]);
    assert.equal(calls.some((call) => call.url.endsWith("/evidence-snapshots")), false);
  } finally {
    await harness.close();
  }
});

test("a ready tailored résumé offers the cover letter on its own; an outdated one does not", async () => {
  await withPage({ detail: { ...REVIEWED, resumeVersions: [VERSION] } }, async (harness) => {
    assert.equal(harness.button("Write my cover letter · up to 5¢").disabled, false);
    assert.equal(harness.button("Write my résumé · up to 7¢").disabled, false);
  });
  const outdatedOnly = (await pageProps()).kit.resumes.filter((document) => !document.exportReady);
  await withPage({ detail: { ...REVIEWED, resumeVersions: [{ ...VERSION, evidenceCurrent: false }] }, kitPatch: { resumes: outdatedOnly } }, async (harness) => {
    assert.equal(harness.maybeButton(/^Write my cover letter/u), undefined);
    assert.ok(harness.button("Write my résumé · up to 7¢"));
  });
});

test("ready documents appear on the Apply page under step 3, ahead of Apply on my own", async () => {
  await withPage({ detail: { resumeVersions: [VERSION] } }, async (harness) => {
    const documents = harness.container.querySelector("#step-3 #apply-documents")!;
    assert.match(documents.textContent ?? "", /Review and edit/u);
    assert.ok(documents.querySelector("[data-product-documents]"));
    assert.ok(harness.button("Write my résumé · up to 7¢"));
  });
});

test("#step-3 exists even before any document does, so the Apply Kit's fix link has a target", async () => {
  await withPage({}, async (harness) => {
    assert.equal(harness.container.querySelector("#step-3") !== null, true);
    assert.equal(harness.container.querySelector("#apply-documents") === null, true);
  });
});

function attachRecorder() {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ method, url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
    if (String(input) === "/api/applications" && method === "POST") return new Response(JSON.stringify({ application: { id: "application-new" } }), { status: 201 });
    return new Response(JSON.stringify({ application: {} }), { status: 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

// Lets step 3's mount attach run to the end.
async function settled() {
  for (let tick = 0; tick < 10; tick += 1) await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)); });
}

test("step 3 attaches to the job's own application: what it has attached, no second save, nothing once applied", async () => {
  // An INTERESTED application with only a résumé attached: the ready letter is added, the status is left alone.
  const interested = attachRecorder();
  let harness = createDomHarness({ fetch: interested.fetchImpl });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({
      detail: { application: { id: "application-1", statusLabel: "Interested", resumeVersionId: "resume-v2", coverLetterVersionId: null } }
    })));
    await settled();
    assert.deepEqual(interested.calls.map((call) => [call.method, call.url, call.body]), [
      ["PATCH", "/api/applications/application-1", { coverLetterVersionId: "cover-legacy" }]
    ]);
    const step3 = harness.container.querySelector("#step-3")!;
    assert.match(step3.querySelector('[data-version="resume-v2"]')?.textContent ?? "", /Used for this application/u);
    assert.equal(step3.querySelector("[data-below-b]")?.textContent, BELOW_B, "a C is below a B");
  } finally {
    await harness.close();
  }
  // No application yet: the job is saved once, then the ready versions are attached.
  const none = attachRecorder();
  harness = createDomHarness({ fetch: none.fetchImpl });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({ detail: { ...REVIEWED, application: null } })));
    await settled();
    assert.deepEqual(none.calls.map((call) => [call.method, call.url]), [["POST", "/api/applications"], ["PATCH", "/api/applications/application-new"]]);
    assert.equal(harness.container.querySelector("#step-3 [data-below-b]"), null, "an A doesn't get the sentence");
  } finally {
    await harness.close();
  }
  // Applied: what's attached stays as it is.
  const applied = attachRecorder();
  harness = createDomHarness({ fetch: applied.fetchImpl });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({
      detail: { application: { id: "application-1", statusLabel: "Applied", resumeVersionId: "resume-v1", coverLetterVersionId: null } },
      kitPatch: { canRecordApplied: false }
    })));
    await settled();
    assert.deepEqual(applied.calls, []);
  } finally {
    await harness.close();
  }
});

test("step 3 blocked while its question is open: Confirm sends nothing", async () => {
  const { harness, calls, render } = recordingPage(REVIEWED);
  try {
    await render();
    await harness.click(harness.button("Write my résumé · up to 7¢"));
    await harness.waitForText(/Most it can cost: 7¢/u);
    // Step 2 becomes pending while the question is still open.
    await harness.type(harness.container.querySelector("#step-2 textarea"), "Earned the Quenby certification in 2024.");
    await harness.click(harness.button("Confirm"));
    await settled();
    assert.deepEqual(calls, []);
    assert.match(harness.container.querySelector("#step-3 [data-documents-message]")?.textContent ?? "", /^Update my score in step 2 first/u);
  } finally {
    await harness.close();
  }
});

test("the cover-letter tick follows the account's rule: on when Prepare needs a cover letter", async () => {
  await withPage({ detail: REVIEWED, coverLetterRequired: true }, async (harness) => {
    const tick = [...harness.container.querySelectorAll("#step-3 label")].find((node) => node.textContent === "Include a cover letter")!.querySelector("input")!;
    assert.equal(tick.checked, true);
    assert.ok(harness.button("Write my résumé and cover letter · up to 12¢"));
  });
  await withPage({ detail: REVIEWED, coverLetterRequired: false }, async (harness) => {
    assert.ok(harness.button("Write my résumé · up to 7¢"));
  });
});

test("the Apply page's server state carries the cover-letter rule (default on) and step 4's state", async () => {
  type Delegates = {
    applicationAutomationPolicy: { findUnique: unknown };
    applicationAnswer: { findMany: unknown };
    resume: { findMany: unknown };
  };
  const delegates = prisma as unknown as Delegates;
  const originals = [delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany] as const;
  const detail = {
    application: null, sourceText: "Service operations leader.", estimate: null, currentConfidenceScore: null, applyHost: "jobs.example.com"
  } as unknown as JobDetail;
  try {
    delegates.applicationAutomationPolicy.findUnique = async () => null;
    delegates.applicationAnswer.findMany = async () => [];
    delegates.resume.findMany = async () => [];
    const defaults = await loadApplyPageState("user-synthetic-alex-rivera", detail);
    assert.equal(defaults.coverLetterRequired, true);
    assert.equal(defaults.progress.current, 1);
    assert.equal(defaults.prepare.applyHost, "jobs.example.com");
    assert.equal(defaults.prepare.run, null);
    assert.equal(defaults.prepare.readyList.find((line) => line.key === "application_details")?.ok, false, "no details saved yet");
    delegates.applicationAutomationPolicy.findUnique = async () => ({ ...automationPolicyDefaultValues(), coverLetterRequired: false });
    assert.equal((await loadApplyPageState("user-synthetic-alex-rivera", detail)).coverLetterRequired, false);
  } finally {
    [delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany] = originals;
  }
});

function costResponse() {
  return new Response(JSON.stringify({ code: "AI_COST_CONFIRMATION_REQUIRED", maximumCostMicros: 72_720 }), { status: 428 });
}

test("step 1 asks in the page, not with window.confirm", async () => {
  const requests: RequestInit[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/match")) return new Response("{}");
    requests.push(init ?? {});
    return new Headers(init?.headers).get("x-ai-cost-confirmed") === "true" ? new Response("{}", { status: 200 }) : costResponse();
  }) as typeof fetch;
  let windowConfirms = 0;
  const harness = createDomHarness({ fetch: fetchImpl, confirm: () => { windowConfirms += 1; return true; } });
  await harness.render(React.createElement(ApplyPage, await pageProps({ progress: deriveApplyProgress({ ...PROGRESS_INPUT, hasCurrentMatch: false }), detail: { estimate: null } })));
  try {
    await harness.click(harness.button(/Check my match · about 8¢/));
    await harness.waitForText(/could cost up to/);
    assert.equal(requests.length, 1);
    assert.equal(harness.container.querySelectorAll('[role="group"]').length >= 1, true);
    await harness.click(harness.button("Cancel"));
    assert.equal(requests.length, 1);
    await harness.click(harness.button(/Check my match/));
    await harness.waitForText(/could cost up to/);
    assert.equal(requests.length, 2);
    await harness.click(harness.button("Confirm"));
    await harness.waitForText(/Scored/);
    assert.equal(requests.length, 3);
    assert.equal(new Headers(requests[2].headers).get("x-ai-cost-confirmed"), "true");
    assert.equal(windowConfirms, 0);
  } finally {
    await harness.close();
  }
});

test("a saved empty review whose re-score failed keeps a way on: step 2's own Update my score only re-scores", async () => {
  // What the page shows after "Nothing to add · update my score" saved the review but the re-score
  // failed: the estimate predates the review (no new lines), and there is no analysis to review.
  const unreviewable = buildEvidenceCorrectionReview({
    jobId: "job-1", resumeId: "resume-1", resumeUpdatedAt: "2026-11-01T10:00:00.000Z",
    resume: { rawText: "Service operations leader." }, analysisId: null, analysisOutput: null
  });
  const calls: Array<{ url: string; confirmed: string | null }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const confirmed = new Headers(init?.headers).get("x-ai-cost-confirmed");
    calls.push({ url, confirmed });
    if (url.endsWith("/match") && !confirmed) return costResponse();
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const harness = createDomHarness({ fetch: fetchImpl, confirm: () => { throw new Error("window.confirm must not run"); } });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({
      detail: {
        application: ATTACHED,
        hasValidCurrentSnapshot: true,
        evidenceReview: unreviewable,
        estimate: { score: 68, basis: "MASTER_RESUME_NO_NEW_FACTS", scoredAt: "2026-11-05T10:00:00.000Z", compensation: { score: null, explanation: "Unknown." }, resumeAngle: "", coverLetterAngle: "" }
      }
    })));
    await settled();
    calls.length = 0;
    const step2 = harness.container.querySelector("#step-2")!;
    assert.match(step2.textContent ?? "", /Your review is saved\. Update my score to continue\./u);
    assert.equal(step3Reason(harness), "Update my score in step 2 first, so your documents use your reviewed lines.");
    const update = [...step2.querySelectorAll("button")].find((button) => button.textContent === "Update my score · about 8¢");
    assert.ok(update, "step 2 offers the re-score itself");
    await harness.click(update);
    await harness.waitForText(/could cost up to \$0\.07272/u);
    assert.equal(calls.length, 0, "nothing is sent before the in-page Confirm");
    await harness.click(harness.button("Confirm"));
    await harness.waitForText(/Your score was updated\./u);
    assert.deepEqual(calls.map((call) => [call.url, call.confirmed]), [["/api/jobs/job-1/match", null], ["/api/jobs/job-1/match", "true"]]);
    assert.equal(harness.refreshes, 1);
  } finally {
    await harness.close();
  }
});

test("step 5 waits for Prepare, then shows the start command for the prepared run", async () => {
  await withPage({}, async (harness) => {
    assert.match(harness.container.querySelector("#step-5")?.textContent ?? "", /After Prepare, you can apply from here\./u);
    assert.equal(harness.container.querySelector("[data-browser-step]"), null);
  });
  const prepared = prepareStateFromFacts({ ...PREPARE_FACTS, run: { id: "clz8w7m9a0004qwer1234tyui", applyHost: "jobs.example.com", state: "READY", blockingReason: null, errorCategory: null } } as never);
  await withPage({ prepare: prepared }, async (harness) => {
    const command = harness.container.querySelector("#step-5 [data-browser-start-command]");
    assert.equal(command?.textContent, "npm run application-browser -- --app-origin https://app.example.com --run-id clz8w7m9a0004qwer1234tyui");
  });
});

const RUN_ID = "clz8w7m9a0004qwer1234tyui";
const START_COMMAND = `npm run application-browser -- --app-origin https://app.example.com --run-id ${RUN_ID}`;
const runAt = (state: string) =>
  prepareStateFromFacts({ ...PREPARE_FACTS, run: { id: RUN_ID, applyHost: "jobs.example.com", state, blockingReason: null, errorCategory: null } } as never);

test("step 5 keeps the start command and sign-in code for a run anywhere from READY to submitting", async () => {
  for (const state of ["READY", "REVIEW_REQUIRED", "FILLING", "READY_FOR_USER_SUBMISSION"]) {
    await withPage({ prepare: runAt(state) }, async (harness) => {
      const step5 = harness.container.querySelector("#step-5")!;
      assert.equal(step5.querySelector("[data-browser-start-command]")?.textContent, START_COMMAND, state);
      assert.ok(step5.querySelector('[data-testid="companion-code-button"]'), `${state}: the sign-in code`);
      assert.doesNotMatch(step5.textContent ?? "", /After Prepare/u, state);
    });
  }
  for (const state of ["DRAFT", "BLOCKED", "PREPARING", "CANCELLED"]) {
    await withPage({ prepare: runAt(state) }, async (harness) => {
      assert.equal(harness.container.querySelector("#step-5 [data-browser-step]"), null, state);
    });
  }
});

test("step 5 holds Apply back while the prepared run's documents are out of date", async () => {
  const href = `/apply-go/${RUN_ID}?t=123.${"a".repeat(43)}`;
  const stale = prepareStateFromFacts({ ...PREPARE_FACTS, runOutOfDate: true, run: { id: RUN_ID, applyHost: "jobs.example.com", state: "READY", blockingReason: null, errorCategory: null } } as never);
  assert.equal(stale.runOutOfDate, true);
  assert.equal(runAt("READY").runOutOfDate, false);
  // Preparing again asks about the address the job's link leads to now, not the old run's.
  const moved = { ...PREPARE_FACTS, jobApplyHost: "job-boards.greenhouse.io", run: { id: RUN_ID, applyHost: "boards.greenhouse.io", state: "READY", blockingReason: null, errorCategory: null } } as never as PrepareStepFacts;
  assert.equal(prepareStateFromFacts({ ...moved, runOutOfDate: true }).applyHost, "job-boards.greenhouse.io");
  assert.equal(prepareStateFromFacts(moved).applyHost, "boards.greenhouse.io");
  await withPage({ automationAvailable: true, detail: { application: ATTACHED }, prepare: stale, applyHref: href }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    assert.equal(step5.querySelector("[data-apply-link]"), null);
    assert.equal(step5.querySelector("[data-browser-step]"), null);
    assert.match(step5.textContent ?? "", /Your résumé, cover letter or this job's link changed after Prepare\. Press Prepare again in step 4, then come back here\./u);
    assert.equal(harness.container.querySelector("#step-4 [data-prepare-step] .job-button-primary")?.textContent, "Prepare again");
  });
});

test("when the employer's page is gone, step 5 says so instead of Apply, and step 4 can't prepare", async () => {
  const href = `/apply-go/${RUN_ID}?t=123.${"a".repeat(43)}`;
  const gone = prepareStateFromFacts({ ...PREPARE_FACTS, applyPageGone: true, run: { id: RUN_ID, applyHost: "jobs.example.com", state: "READY", blockingReason: null, errorCategory: null } } as never);
  assert.equal(gone.applyPageGone, true);
  assert.equal(runAt("READY").applyPageGone, false);
  await withPage({ automationAvailable: true, detail: { application: ATTACHED }, prepare: gone, applyHref: href }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    assert.equal(step5.querySelector("[data-apply-link]"), null);
    assert.equal(step5.querySelector("[data-browser-step]"), null);
    assert.equal(step5.querySelector(".job-note")?.textContent, `${APPLY_PAGE_GONE} ${APPLY_PAGE_GONE_WHY}`);
  });
  const goneBeforePrepare = prepareStateFromFacts({ ...PREPARE_FACTS, applyPageGone: true });
  await withPage({ automationAvailable: true, detail: { application: ATTACHED }, prepare: goneBeforePrepare }, async (harness) => {
    assert.equal(harness.container.querySelector("#step-5 .job-note")?.textContent, `${APPLY_PAGE_GONE} ${APPLY_PAGE_GONE_WHY}`);
    const button = harness.container.querySelector<HTMLButtonElement>("#step-4 [data-prepare-step] .job-button-primary")!;
    assert.equal(button.textContent, "Allow and prepare");
    assert.equal(button.disabled, true);
    assert.equal(harness.container.querySelector('#step-4 [data-ready-line="apply_page_gone"]')?.textContent, `Not yet: ${APPLY_PAGE_GONE}`);
  });
});

test("the Apply page checks the page Apply would open: the run's form once prepared, else the job's link", async () => {
  type Delegates = {
    applicationAutomationPolicy: { findUnique: unknown };
    applicationAnswer: { findMany: unknown };
    resume: { findMany: unknown };
    application: { findFirst: unknown };
    applicationRun: { findFirst: unknown };
  };
  const delegates = prisma as unknown as Delegates;
  const originals = [
    delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany,
    delegates.application.findFirst, delegates.applicationRun.findFirst
  ] as const;
  const applicationId = "clz8w7m9a0004qwer1234tyui";
  const userId = "user-synthetic-alex-rivera";
  const detail = {
    application: { id: applicationId, statusLabel: "Saved", resumeVersionId: "resume-v1", coverLetterVersionId: null },
    resumeVersions: [{ id: "resume-v1", evidenceCurrent: true }], coverLetters: [],
    sourceText: "Service operations leader.", currentConfidenceScore: 90,
    applyHost: "jobs.ashbyhq.com", estimate: { score: 90, basis: "REVIEWED_EVIDENCE" }
  } as unknown as JobDetail;
  const now = new Date("2026-12-07T10:00:00.000Z");
  const runForm = "https://jobs.ashbyhq.com/synthetic-co/00000000-0000-4000-8000-000000000002/application";
  const jobLink = "https://jobs.ashbyhq.com/synthetic-co/00000000-0000-4000-8000-000000000003/application";
  const runRow = {
    id: RUN_ID, applicationId, jobPostingId: "job-1", state: "READY", stateVersion: 3, applyHost: "jobs.ashbyhq.com",
    applyUrlSnapshot: runForm, detectedAdapter: null, prepareLeaseExpiresAt: null, reviewReasons: [],
    reviewAcknowledgedAt: null, blockingReason: null, errorCategory: null, preparedAt: now, completedAt: null, cancelledAt: null,
    createdAt: now, updatedAt: now
  };
  let run: typeof runRow | null = runRow;
  const checked: Array<string | null> = [];
  const gone = async (url: string | null) => {
    checked.push(url);
    return "gone" as const;
  };
  try {
    delegates.applicationAutomationPolicy.findUnique = async () => ({ ...automationPolicyDefaultValues(), coverLetterRequired: false });
    delegates.applicationAnswer.findMany = async () => [];
    delegates.resume.findMany = async () => [];
    delegates.application.findFirst = async () => ({ status: "SAVED", resumeVersionId: "resume-v1", coverLetterVersionId: null });
    delegates.applicationRun.findFirst = async (args: { select: Record<string, unknown> }) => {
      if (!run) return null;
      return "resumeContentHash" in args.select
        ? { resumeVersionId: "resume-v1", resumeContentHash: null, coverLetterVersionId: null, coverLetterContentHash: null, resumeVersion: null, coverLetterVersion: null }
        : run;
    };

    const prepared = await loadApplyPageState(userId, detail, jobLink, gone);
    assert.deepEqual(checked, [runForm], "a prepared run's own form, the page Apply opens");
    assert.equal(prepared.prepare.applyPageGone, true);
    assert.equal(prepared.progressInput.applyPageGone, true);
    assert.equal(prepared.progress.current, 5);
    assert.equal(prepared.progress.now, APPLY_PAGE_GONE);
    assert.equal(prepared.prepare.readyList.find((line) => line.key === "apply_page_gone")?.blocking, true);

    run = null;
    checked.length = 0;
    const unprepared = await loadApplyPageState(userId, detail, jobLink, gone);
    assert.deepEqual(checked, [jobLink], "no run yet: the job's own link");
    assert.equal(unprepared.progress.current, 4);
    assert.equal(unprepared.progress.now, APPLY_PAGE_GONE);

    assert.equal(prepared.writtenLimits, null, "no length limits before the form is filled");
    run = { ...runRow, state: "READY_FOR_USER_SUBMISSION" };
    const form = prisma.applicationRunFormInspection as unknown as { findFirst: unknown };
    const answers = prisma.applicationRunAnswer as unknown as { findMany: unknown };
    const steps = prisma.applicationRunStep as unknown as { findMany: unknown };
    const formOriginals = [form.findFirst, answers.findMany, steps.findMany] as const;
    try {
      form.findFirst = async () => ({ normalizedSnapshot: { forms: [{ sections: [{ heading: null, fields: [
        { normalizedFieldKey: "field-1", question: "Why us?", helpText: null, autocomplete: null, fieldType: "TEXTAREA", constraints: { maxLength: 200 } }
      ] }] }] } });
      answers.findMany = async () => [];
      steps.findMany = async () => [];
      const filled = await loadApplyPageState(userId, detail, jobLink, async () => "live");
      assert.equal(filled.writtenLimits?.stateVersion, 3);
      assert.deepEqual(filled.writtenLimits?.lines.map((line) => line.question), ["Why us?"]);
    } finally {
      [form.findFirst, answers.findMany, steps.findMany] = formOriginals;
      run = null;
    }

    const live = await loadApplyPageState(userId, detail, jobLink, async () => "live");
    assert.equal(live.prepare.applyPageGone, false);
    assert.equal(live.progressInput.applyPageGone, false);
    assert.equal(live.prepare.readyList.some((line) => line.key === "apply_page_gone"), false);
    const unknown = await loadApplyPageState(userId, detail, jobLink, async () => "unknown");
    assert.equal(unknown.prepare.applyPageGone, false, "only a clear 404 or 410 holds Apply back");

    // Once applied, a closed posting is expected: nothing is checked or said.
    delegates.application.findFirst = async () => ({ status: "APPLIED", resumeVersionId: "resume-v1", coverLetterVersionId: null });
    checked.length = 0;
    const applied = await loadApplyPageState(userId, detail, jobLink, gone);
    assert.deepEqual(checked, []);
    assert.equal(applied.prepare.applyPageGone, false);
    assert.equal(applied.progress.now, "You applied. Nothing left to do.");
  } finally {
    [
      delegates.applicationAutomationPolicy.findUnique, delegates.applicationAnswer.findMany, delegates.resume.findMany,
      delegates.application.findFirst, delegates.applicationRun.findFirst
    ] = originals;
  }
});

test("step 5's Apply opens the run's ticketed link in a new tab, and opens the copy-and-paste answers", async () => {
  const href = `/apply-go/${RUN_ID}?t=123.${"a".repeat(43)}`;
  const calls: string[] = [];
  const harness = createDomHarness({
    fetch: (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response("{}");
    }) as typeof fetch,
    confirm: () => true
  });
  Object.assign(harness.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  try {
    harness.window.localStorage.setItem(APPLY_NOW_EXPLAINER_KEY, String(APPLY_NOW_EXPLAINER_SHOWS));
    await harness.render(React.createElement(ApplyPage, await pageProps({ prepare: runAt("READY"), applyHref: href })));
    const link = harness.container.querySelector<HTMLAnchorElement>("#step-5 [data-apply-link]")!;
    assert.equal(link.textContent, "Open the employer's form", "jobs.example.com is a site Apply Pilot can't fill");
    assert.equal(link.getAttribute("href"), href);
    assert.equal(link.getAttribute("target"), "_blank");
    assert.equal(link.getAttribute("rel"), "noopener noreferrer");
    // The companion stays as the owner's diagnostic, folded away.
    assert.ok(harness.container.querySelector("#step-5 details [data-browser-start-command]"));
    const ownDetails = [...harness.container.querySelectorAll("details")].find((node) => node.querySelector("summary")?.textContent === "Apply on my own")!;
    assert.equal(ownDetails.open, false);
    link.addEventListener("click", (event) => event.preventDefault());
    await act(async () => { link.click(); });
    assert.equal(ownDetails.open, true);
    assert.ok(calls.includes("/api/jobs/job-1/apply-return"), "records that the application was opened");
  } finally {
    await harness.close();
  }
});

const APPLY_HREF = `/apply-go/${RUN_ID}?t=123.${"a".repeat(43)}`;
const runOn = (applyHost: string) =>
  prepareStateFromFacts({ ...PREPARE_FACTS, run: { id: RUN_ID, applyHost, state: "READY", blockingReason: null, errorCategory: null } } as never);

test("on a supported site, step 5 says the form fills itself and links to the extension", async () => {
  await withPage({ prepare: runOn("jobs.ashbyhq.com"), applyHref: APPLY_HREF }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    assert.match(step5.textContent ?? "", /With the Apply Pilot extension it fills itself/u);
    const link = step5.querySelector('a[href="/extension"]');
    assert.equal(link?.textContent, "Get the extension");
    assert.equal(link?.getAttribute("target"), "_blank");
  });
});

test("on any other site, step 5 says it can't be filled yet and points to the answers to copy", async () => {
  await withPage({ prepare: runOn("jobs.example.com"), applyHref: APPLY_HREF }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    const text = step5.textContent ?? "";
    assert.equal(step5.querySelector("[data-apply-link]")?.getAttribute("href"), APPLY_HREF);
    assert.match(text, /Apply Pilot can't fill this site yet/u);
    assert.match(text, /ready to copy/u);
    assert.doesNotMatch(text, /fills itself|Gemini|Get the extension/u);
  });
});

test("on a Workday site, step 5 says Workday is coming soon and to apply directly for now", async () => {
  await withPage({ prepare: runOn("acme.wd5.myworkdayjobs.com"), applyHref: APPLY_HREF }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    const note = step5.querySelector("[data-site-not-supported]")?.textContent ?? "";
    assert.match(note, /can't fill Workday forms yet\. Workday is coming soon, so apply directly for now\./u);
    assert.match(note, /ready to copy/u);
    assert.doesNotMatch(step5.textContent ?? "", /fills itself|Gemini|Get the extension/u);
  });
});

test("the job's host decides whether the guide promises a filled form", () => {
  const facts = {
    hasMasterResume: true, estimateBasis: "REVIEWED_EVIDENCE" as const,
    application: { status: "SAVED", resumeVersionId: "resume-v2", coverLetterVersionId: null },
    documents: { resume: "ready" as const, cover: "none" as const }, coverRequired: false, automationAvailable: true,
    run: { state: "READY" }, runOutOfDate: false
  };
  assert.match(applyProgressFromFacts({ ...facts, applyHost: "jobs.ashbyhq.com" }).now, /fills itself/u);
  assert.match(applyProgressFromFacts({ ...facts, applyHost: "jobs.example.com" }).now, /can't fill this site yet/u);
});

test("a second press right after Apply does nothing, so only one tab opens", async () => {
  const opened: string[] = [];
  const harness = createDomHarness({
    fetch: (async (input: RequestInfo | URL) => {
      opened.push(String(input));
      return new Response("{}");
    }) as typeof fetch,
    confirm: () => true
  });
  Object.assign(harness.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  try {
    harness.window.localStorage.setItem(APPLY_NOW_EXPLAINER_KEY, String(APPLY_NOW_EXPLAINER_SHOWS));
    await harness.render(React.createElement(ApplyPage, await pageProps({ prepare: runOn("jobs.ashbyhq.com"), applyHref: APPLY_HREF })));
    const link = harness.container.querySelector<HTMLAnchorElement>("#step-5 [data-apply-link]")!;
    const prevented: boolean[] = [];
    // Outside React's root, so it sees what Apply's own handler decided, then stops jsdom navigating.
    harness.window.document.addEventListener("click", (event) => {
      prevented.push(event.defaultPrevented);
      event.preventDefault();
    });
    await act(async () => { link.click(); });
    await act(async () => { link.click(); });
    assert.deepEqual(prevented, [false, true]);
    assert.equal(link.getAttribute("aria-disabled"), "true");
    assert.equal(opened.filter((url) => url === "/api/jobs/job-1/apply-return").length, 1);
  } finally {
    await harness.close();
  }
});

test("the first presses of Apply Now explain what happens; OK opens the form, and after a few it goes straight through", async () => {
  const calls: string[] = [];
  const harness = createDomHarness({
    fetch: (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response("{}");
    }) as typeof fetch,
    confirm: () => true
  });
  Object.assign(harness.window.HTMLElement.prototype, { attachEvent() {}, detachEvent() {} });
  const recorded = () => calls.filter((url) => url === "/api/jobs/job-1/apply-return").length;
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({ prepare: runOn("jobs.ashbyhq.com"), applyHref: APPLY_HREF })));
    const link = () => harness.container.querySelector<HTMLAnchorElement>("#step-5 [data-apply-link]")!;
    const presses: { on: string; prevented: boolean }[] = [];
    // Outside React's root: sees what Apply Now's own handlers decided, then stops jsdom navigating.
    harness.window.document.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const on = target.closest("[data-apply-now-ok]") ? "ok" : target.closest("[data-apply-link]") ? "link" : "other";
      presses.push({ on, prevented: event.defaultPrevented });
      event.preventDefault();
    });
    for (let press = 1; press <= APPLY_NOW_EXPLAINER_SHOWS; press += 1) {
      await act(async () => { link().click(); });
      const dialog = harness.container.querySelector("#step-5 [data-apply-now-explainer]");
      assert.ok(dialog, `press ${press} explains first`);
      assert.equal(dialog?.getAttribute("role"), "dialog");
      assert.equal(dialog?.textContent?.includes(APPLY_NOW_EXPLAINER.body), true);
      assert.deepEqual(presses.at(-1), { on: "link", prevented: true }, "the press itself opens nothing");
      assert.equal(recorded(), press - 1);
      const ok = harness.container.querySelector<HTMLAnchorElement>("#step-5 [data-apply-now-ok]")!;
      assert.equal(ok.textContent, "OK");
      assert.equal(ok.getAttribute("href"), APPLY_HREF);
      assert.equal(ok.getAttribute("target"), "_blank");
      assert.equal(ok.getAttribute("rel"), "noopener noreferrer");
      assert.equal(harness.window.document.activeElement, ok);
      if (press === 1) {
        // Apply Now again while the note is open: nothing opens or is recorded, and focus goes to OK.
        harness.container.querySelector<HTMLElement>("h2")?.focus();
        await act(async () => { link().click(); });
        assert.deepEqual(presses.at(-1), { on: "link", prevented: true });
        assert.equal(recorded(), 0);
        assert.equal(harness.window.document.activeElement, ok);
      }
      await act(async () => { ok.click(); });
      assert.deepEqual(presses.at(-1), { on: "ok", prevented: false }, "OK opens the form as a link");
      assert.equal(harness.container.querySelector("#step-5 [data-apply-now-explainer]"), null);
      assert.equal(harness.window.document.activeElement, link(), "focus goes back to Apply Now");
      assert.equal(recorded(), press);
      assert.equal(harness.window.localStorage.getItem(APPLY_NOW_EXPLAINER_KEY), String(press));
      // Let the guard against a double press run out before the next press.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5_100)); });
    }
    await act(async () => { link().click(); });
    assert.equal(harness.container.querySelector("#step-5 [data-apply-now-explainer]"), null);
    assert.deepEqual(presses.at(-1), { on: "link", prevented: false }, "the link opens the form itself");
    assert.equal(recorded(), APPLY_NOW_EXPLAINER_SHOWS + 1);
  } finally {
    await harness.close();
  }
});

test("Escape closes the Apply Now note without opening the form, and the next press explains again", async () => {
  await withPage({ prepare: runOn("jobs.lever.co"), applyHref: APPLY_HREF }, async (harness) => {
    harness.window.document.addEventListener("click", (event) => event.preventDefault());
    const link = harness.container.querySelector<HTMLAnchorElement>("#step-5 [data-apply-link]")!;
    await act(async () => { link.click(); });
    const ok = harness.container.querySelector<HTMLAnchorElement>("#step-5 [data-apply-now-ok]")!;
    await act(async () => { ok.dispatchEvent(new harness.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    assert.equal(harness.container.querySelector("#step-5 [data-apply-now-explainer]"), null);
    assert.equal(harness.window.document.activeElement, link);
    assert.equal(link.textContent, "Apply Now", "nothing was opened");
    assert.equal(harness.window.localStorage.getItem(APPLY_NOW_EXPLAINER_KEY), null);
    await act(async () => { link.click(); });
    assert.ok(harness.container.querySelector("#step-5 [data-apply-now-explainer]"));
  });
});

test("on a site Apply Pilot can't fill, there's no Apply Now: a plain link opens the employer's form, with no note", async () => {
  await withPage({ prepare: runOn("acme.wd5.myworkdayjobs.com"), applyHref: APPLY_HREF }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    assert.doesNotMatch(step5.textContent ?? "", /Apply Now/u);
    const link = step5.querySelector<HTMLAnchorElement>("[data-apply-link]")!;
    assert.equal(link.textContent, "Open the employer's form");
    assert.equal(link.getAttribute("href"), APPLY_HREF);
    assert.equal(link.getAttribute("target"), "_blank");
    assert.equal(link.classList.contains("product-primary-action"), false);
    harness.window.document.addEventListener("click", (event) => event.preventDefault());
    await act(async () => { link.click(); });
    assert.equal(step5.querySelector("[data-apply-now-explainer]"), null);
  });
});

test("the terminal companion stays out of sight unless the app runs locally", async () => {
  await withPage({ prepare: runAt("READY"), applyHref: APPLY_HREF, runsLocally: false }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    assert.ok(step5.querySelector("[data-apply-link]"));
    assert.equal(Boolean(step5.querySelector("[data-browser-step]")), false);
    assert.doesNotMatch(step5.textContent ?? "", /terminal/iu);
  });
  await withPage({ prepare: runAt("READY"), applyHref: null, runsLocally: false }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    assert.equal(Boolean(step5.querySelector("[data-browser-step]")), false);
    assert.match(step5.textContent ?? "", /Use Apply on my own below/u);
  });
});

test("without a ticketed link, step 5 keeps the companion as it was", async () => {
  await withPage({ prepare: runAt("READY"), applyHref: null }, async (harness) => {
    assert.equal(harness.container.querySelector("#step-5 [data-apply-link]"), null);
    assert.equal(harness.container.querySelector("#step-5 details [data-browser-start-command]"), null);
    assert.equal(harness.container.querySelector("#step-5 [data-browser-start-command]")?.textContent, START_COMMAND);
  });
});

test("without an app origin, step 5 still says how to continue and offers the sign-in code", async () => {
  await withPage({ prepare: runAt("FILLING"), appOrigin: null }, async (harness) => {
    const step5 = harness.container.querySelector("#step-5")!;
    const text = step5.textContent ?? "";
    assert.doesNotMatch(text, /After Prepare/u);
    assert.equal(step5.querySelector("[data-browser-start-command]")?.textContent,
      `npm run application-browser -- --app-origin <this site's address> --run-id ${RUN_ID}`);
    assert.match(text, /address bar/u);
    assert.ok(step5.querySelector('[data-testid="companion-code-button"]'), "the sign-in code");
  });
});

test("step 5 follows the run's live state when you come back to the tab", async () => {
  const liveState = { value: "READY" };
  const fetchImpl = (async (input: RequestInfo | URL) => String(input) === `/api/application-runs/${RUN_ID}`
    ? new Response(JSON.stringify({ run: { state: liveState.value } }), { status: 200 })
    : new Response("{}")) as typeof fetch;
  const harness = createDomHarness({ fetch: fetchImpl, confirm: () => true });
  try {
    // Loaded while Prepare was still running; the run has since been prepared.
    await harness.render(React.createElement(ApplyPage, await pageProps({
      prepare: runAt("PREPARING"),
      progressInput: { ...PROGRESS_INPUT, reviewSaved: true, resumeAttached: true, run: { state: "PREPARING", companionState: null } }
    })));
    await settled();
    assert.equal(harness.container.querySelector("#step-5 [data-browser-start-command]")?.textContent, START_COMMAND);
    // Cancelled in the other window: the way in goes.
    liveState.value = "CANCELLED";
    Object.defineProperty(harness.window.document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { harness.window.document.dispatchEvent(new harness.window.Event("visibilitychange")); });
    await settled();
    assert.equal(harness.container.querySelector("#step-5 [data-browser-step]"), null);
  } finally {
    await harness.close();
  }
});

test("step 5 lists the form's length limits once the run is filled, and asks for them again only when it moved on", async () => {
  const live = { state: "REVIEW_REQUIRED", stateVersion: 4 };
  const fetchImpl = (async (input: RequestInfo | URL) => String(input) === `/api/application-runs/${RUN_ID}`
    ? new Response(JSON.stringify({ run: live }), { status: 200 })
    : new Response("{}")) as typeof fetch;
  const harness = createDomHarness({ fetch: fetchImpl, confirm: () => true });
  const comeBack = async () => {
    Object.defineProperty(harness.window.document, "visibilityState", { configurable: true, value: "visible" });
    await act(async () => { harness.window.document.dispatchEvent(new harness.window.Event("visibilitychange")); });
    await settled();
  };
  const step5 = () => harness.container.querySelector("#step-5")?.textContent ?? "";
  const progressInput = { ...PROGRESS_INPUT, reviewSaved: true, resumeAttached: true, run: { state: "REVIEW_REQUIRED", companionState: null } };
  const writtenLimits = (stateVersion: number) => ({
    stateVersion,
    lines: [{ key: "field-1", question: "Describe your Salesforce experience", limit: { characters: 200, words: null }, answer: { characters: 164, words: 30 } }]
  });
  try {
    await harness.render(React.createElement(ApplyPage, await pageProps({ prepare: runAt("REVIEW_REQUIRED"), progressInput })));
    await settled();
    assert.equal(harness.refreshes, 0);
    assert.doesNotMatch(step5(), /whole sentences/u);
    // Filled in the other tab: coming back asks the server for the page's fresh state, once.
    Object.assign(live, { state: "READY_FOR_USER_SUBMISSION", stateVersion: 6 });
    await comeBack();
    assert.equal(harness.refreshes, 1);
    await harness.render(React.createElement(ApplyPage, await pageProps({
      prepare: runAt("READY_FOR_USER_SUBMISSION"), progressInput, writtenLimits: writtenLimits(6)
    })));
    assert.match(step5(), /“Describe your Salesforce experience” takes up to 200 characters\. Your answer uses 164\./u);
    await comeBack();
    assert.equal(harness.refreshes, 1, "nothing changed");
    // Apply pressed again, and the form filled again.
    live.stateVersion = 9;
    await comeBack();
    assert.equal(harness.refreshes, 2);
    // A fill still going on shows no list from the one before.
    Object.assign(live, { state: "FILLING", stateVersion: 10 });
    await comeBack();
    assert.doesNotMatch(step5(), /whole sentences/u);
  } finally {
    await harness.close();
  }
});

test("without application automation, the Now card points to Apply on my own, which opens by default", async () => {
  const atPrepare = { ...PROGRESS_INPUT, reviewSaved: true, resumeAttached: true, coverAttached: true };
  const ownDetails = (harness: ReturnType<typeof createDomHarness>) =>
    [...harness.container.querySelectorAll("details")].find((node) => node.querySelector(":scope > summary")?.textContent === "Apply on my own")!;
  await withPage({ detail: REVIEWED, progress: deriveApplyProgress({ ...atPrepare, automationAvailable: false }) }, async (harness) => {
    assert.match(harness.container.querySelector("[data-now-card]")?.textContent ?? "", /Apply on your own with your documents: open Apply on my own\./u);
    assert.equal(ownDetails(harness).open, true);
  });
  await withPage({ detail: REVIEWED, automationAvailable: true, progress: deriveApplyProgress({ ...atPrepare, automationAvailable: true }) }, async (harness) => {
    assert.match(harness.container.querySelector("[data-now-card]")?.textContent ?? "", /Allow and prepare/u);
    assert.equal(ownDetails(harness).open, false);
  });
});
