import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";

import { ApplyKit } from "@/components/apply-kit/apply-kit";
import { JobDocumentWorkspace, type JobCoverLetterOption, type JobResumeVersionOption } from "@/components/job-document-workspace";
import { loadApplyKitView } from "@/lib/apply-kit/apply-kit-view";
import { JOB, OWNER, fakeDb, fixtures } from "@/tests/fixtures/apply-kit-db";
import { typeInto } from "@/tests/fixtures/react-input";

// Live case 2026-12-16: after new documents were written, the page refreshed but the review pane
// and both download pickers stayed on the old version until a reload. They now follow a version
// written while the page is open; a version the user picks holds until then.

type Harness = { container: HTMLElement; show: (element: ReactElement) => Promise<void>; fetched: string[] };

async function mounted(run: (harness: Harness) => Promise<void>) {
  const dom = new JSDOM("<html><body><div id='root'></div></body></html>", { url: `http://localhost/jobs/${JOB}/apply` });
  const prior = new Map<string, PropertyDescriptor | undefined>();
  const fetched: string[] = [];
  const globals = {
    window: dom.window, self: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: () => 0,
    fetch: async (url: string, init?: RequestInit) => {
      fetched.push(`${url} ${String(init?.body ?? "")}`);
      return new Response(JSON.stringify({ error: "Stopped by the test." }), { status: 503, headers: { "content-type": "application/json" } });
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    prior.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const noop = () => {};
  const router = { bfcacheId: "version-follow", back: noop, forward: noop, push: noop, replace: noop, prefetch: noop, refresh: noop };
  try {
    await run({
      container, fetched,
      show: (element) => act(async () => { root.render(createElement(AppRouterContext.Provider, { value: router }, element)); })
    });
  } finally {
    await act(async () => root.unmount());
    for (const [name, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
    dom.window.close();
  }
}

const resume = (version: number): JobResumeVersionOption => ({
  id: `resume-${version}`, title: `Résumé ${version}`, fullText: `Jordan Sample\nVersion ${version} text`, summary: null,
  atsCompatibility: null, jobFitScore: null, evidenceCurrent: true, createdAt: `2026-12-0${version}T00:00:00.000Z`
});
const cover = (version: number): JobCoverLetterOption => ({
  id: `cover-${version}`, title: `Cover ${version}`, content: `Dear Example Co\nLetter ${version} text`, evidenceCurrent: true, createdAt: `2026-12-0${version}T00:00:00.000Z`
});
const workspace = (resumeVersions: JobResumeVersionOption[], coverLetters: JobCoverLetterOption[]) =>
  createElement(JobDocumentWorkspace, { resumeVersions, coverLetters });
const select = (container: HTMLElement) => container.querySelector("select[aria-label$='version']") as HTMLSelectElement;
const editor = (container: HTMLElement) => container.querySelector("textarea") as HTMLTextAreaElement;
const button = (container: HTMLElement, text: string) => [...container.querySelectorAll("button")].find((item) => item.textContent === text)!;

async function choose(element: HTMLSelectElement, value: string) {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new (globalThis.window as unknown as { Event: typeof Event }).Event("change", { bubbles: true }));
  });
}

test("the review pane and its downloads move to a version written while the page is open", async () => mounted(async ({ container, show, fetched }) => {
  await show(workspace([resume(1)], [cover(1)]));
  assert.equal(select(container).value, "resume-1");
  await show(workspace([resume(2), resume(1)], [cover(2), cover(1)]));
  assert.equal(select(container).value, "resume-2");
  assert.match(editor(container).value, /Version 2 text/u);
  await act(async () => { button(container, "Download PDF").click(); });
  assert.equal(fetched.length, 1);
  assert.ok(fetched[0]!.includes("resume-2") && !fetched[0]!.includes("resume-1"), fetched[0]);
  await act(async () => { button(container, "Review cover letter").click(); });
  assert.equal(select(container).value, "cover-2");
}));

test("a version the user picked stays open through a refresh, until a newer one is written", async () => mounted(async ({ container, show }) => {
  await show(workspace([resume(2), resume(1)], []));
  await choose(select(container), "resume-1");
  await show(workspace([resume(2), resume(1)], []));
  assert.equal(select(container).value, "resume-1");
  await show(workspace([resume(3), resume(2), resume(1)], []));
  assert.equal(select(container).value, "resume-3");
}));

test("unsaved edits to the old version are still there after a new one is written", async () => mounted(async ({ container, show }) => {
  await show(workspace([resume(1)], []));
  await typeInto(editor(container), "Jordan Sample\nMy unsaved edit");
  await show(workspace([resume(2), resume(1)], []));
  assert.match(editor(container).value, /Version 2 text/u);
  await choose(select(container), "resume-1");
  assert.equal(editor(container).value, "Jordan Sample\nMy unsaved edit");
}));

async function kit(attached: { resume: string; cover: string | null }) {
  const data = fixtures();
  data.application.push({ id: "application-1", userId: OWNER, jobPostingId: JOB, status: "SAVED", dateApplied: null,
    resumeVersionId: attached.resume, coverLetterVersionId: attached.cover, events: [] });
  const view = (await loadApplyKitView(fakeDb(data).db, { userId: OWNER, jobId: JOB, aiGenerationAvailable: true }))!;
  return createElement(ApplyKit, { view });
}
const slot = (container: HTMLElement, slug: string) => container.querySelector(`[data-kit-document='${slug}'] select`) as HTMLSelectElement;
const included = (container: HTMLElement) => (container.querySelector("[data-include-cover]") as HTMLInputElement).checked;

test("the Apply on my own pickers move to the version just attached to the application", async () => mounted(async ({ container, show }) => {
  await show(await kit({ resume: "resume-v1", cover: null }));
  assert.equal(slot(container, "resume").value, "resume-v1");
  assert.equal(included(container), false);
  await show(await kit({ resume: "resume-v2", cover: "cover-legacy" }));
  assert.equal(slot(container, "resume").value, "resume-v2");
  assert.equal(slot(container, "cover-letter").value, "cover-legacy");
  assert.equal(included(container), true);
}));

test("a version picked in Apply on my own holds while the attached one is unchanged", async () => mounted(async ({ container, show }) => {
  await show(await kit({ resume: "resume-v2", cover: "cover-legacy" }));
  await choose(slot(container, "resume"), "resume-v1");
  await show(await kit({ resume: "resume-v2", cover: "cover-legacy" }));
  assert.equal(slot(container, "resume").value, "resume-v1");
}));

// PR #152 review: the confirmation records exactly what it showed when the user ticked it.
const tick = async (container: HTMLElement, selector: string) =>
  act(async () => { (container.querySelector(selector) as HTMLInputElement).click(); });
const attested = (container: HTMLElement) => (container.querySelector("[data-attest]") as HTMLInputElement).checked;

test("another version attached under an open I applied confirmation does not change what it records", async () => mounted(async ({ container, show, fetched }) => {
  await show(await kit({ resume: "resume-v2", cover: null }));
  await tick(container, "[data-start-applied]");
  await tick(container, "[data-attest]");
  await show(await kit({ resume: "resume-v1", cover: "cover-legacy" }));
  assert.equal(slot(container, "resume").value, "resume-v2");
  assert.equal(included(container), false);
  assert.equal(attested(container), true);
  await tick(container, "[data-confirm-applied]");
  assert.equal(fetched.length, 1);
  assert.ok(fetched[0]!.includes("resume-v2") && !fetched[0]!.includes("resume-v1") && !fetched[0]!.includes("cover-legacy"), fetched[0]);
  await act(async () => { button(container, "Cancel").click(); });
  assert.equal(slot(container, "resume").value, "resume-v1");
  assert.equal(included(container), true);
}));

test("changing the résumé, the cover letter or whether it is included clears the I applied tick", async () => mounted(async ({ container, show }) => {
  await show(await kit({ resume: "resume-v2", cover: "cover-legacy" }));
  await tick(container, "[data-start-applied]");
  await tick(container, "[data-attest]");
  await choose(slot(container, "resume"), "resume-v1");
  assert.equal(attested(container), false);
  await tick(container, "[data-attest]");
  await tick(container, "[data-include-cover]");
  assert.equal(attested(container), false);
  await tick(container, "[data-attest]");
  await choose(slot(container, "cover-letter"), "cover-edited");
  assert.equal(attested(container), false);
}));
