// A synthetic Greenhouse job application built as Greenhouse builds its own (see
// greenhouse-react-app.tsx): one React app whose dropdowns are the real react-select, with the
// form's single state object, the phone widget, the location search and the upload widget as the
// job board's own code runs them. The page is built here and bundled by esbuild at test time;
// tests serve it locally with page.route and block every other request, so nothing reaches the
// network. Every question, option, value and file is synthetic.
//
// Besides the traps every Greenhouse fixture has (submits, clicks, pointer events, focus, keys,
// navigations), the page records, in its own world, every DOM change and every input or change
// event outside the résumé's own group from the moment the résumé's input changes: exactly what
// the protected world's file-chip rule watches. Tests read it with `outsideRecords`.

import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { GreenhouseAppConfig } from "./greenhouse-react-app";

export type { GreenhouseAppConfig } from "./greenhouse-react-app";

export const GREENHOUSE_REACT_FORM_URL = "https://job-boards.greenhouse.io/acmesynthetic/jobs/5000003";

const APP_PATH = join(dirname(fileURLToPath(import.meta.url)), "greenhouse-react-app.tsx");

let bundle: Promise<string> | null = null;

// The page's own script: React, react-dom and react-select, bundled once per test process.
export function greenhouseReactBundle(): Promise<string> {
  bundle ??= build({
    entryPoints: [APP_PATH],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "chrome120",
    minify: true,
    jsx: "automatic",
    legalComments: "none",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    logLevel: "silent"
  }).then((result) => {
    const output = result.outputFiles[0]?.text;
    if (!output) throw new Error("Greenhouse React fixture bundle is empty");
    return output.replace(/<\/script/giu, "<\\/script");
  });
  return bundle;
}

export const DEFAULT_GREENHOUSE_APP: GreenhouseAppConfig = {
  uploadMs: 600,
  uploadSteps: 3,
  locationSearchMs: 400,
  locationDetailsMs: 0,
  locationDetailsName: null,
  locationDebounceMs: null,
  revalidateOnFile: false,
  phoneSettleMs: null,
  headScriptDuringUpload: false,
  turnstile: false
};

export type GreenhouseReactTraps = Readonly<{
  submit: number;
  submitClicks: number;
  requestSubmit: number;
  formSubmit: number;
  clicks: readonly string[];
  pointer: number;
  focus: number;
  keys: ReadonlyArray<Readonly<{ type: string; key: string; target: string; trusted: boolean }>>;
  navigations: number;
}>;

// One DOM change or page event outside the résumé's group, after the résumé's input changed. Test
// diagnostics only: a short description of where, never a value.
export type OutsideRecord = Readonly<{ atMs: number; kind: string; where: string; detail: string }>;

const STYLES = `
  body{font-family:sans-serif}
  .visually-hidden{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
  .phone-input{max-width:600px;display:flex;gap:16px;border:0;margin:0;padding:0}
  .phone-input__country{width:200px}
  .phone-input__phone{flex:1}
  .field-wrapper{margin:12px 0}
  .iti__flag{display:inline-block;width:16px;height:11px;background:#ccc;margin-right:4px}
  .file-upload__wrapper{display:flex;align-items:center;flex-wrap:wrap;width:100%}
`;

// Greenhouse's page runs React 18.3.1; the dev dependency here is React 19, which re-writes every
// input's name and type on every re-render (React 18 writes them at mount only, and only a
// changed value or default value on update). Those no-op writes would be DOM changes the real page
// never makes, so the page drops them: a type set to the type it already has, and an empty name
// set on an input that has none (React 19 then removes the name it just set).
const REACT_18_INPUTS = `
  (() => {
    const type = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "type");
    const name = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "name");
    Object.defineProperty(HTMLInputElement.prototype, "type", {
      configurable: true,
      enumerable: type.enumerable,
      get() { return type.get.call(this); },
      set(value) { if (this.getAttribute("type") !== String(value)) type.set.call(this, value); }
    });
    Object.defineProperty(HTMLInputElement.prototype, "name", {
      configurable: true,
      enumerable: name.enumerable,
      get() { return name.get.call(this); },
      set(value) { if (!(String(value) === "" && !this.hasAttribute("name"))) name.set.call(this, value); }
    });
  })();
`;

const TRAPS = `
  window.__greenhouseTraps = { submit: 0, submitClicks: 0, requestSubmit: 0, formSubmit: 0, clicks: [], pointer: 0, focus: 0, keys: [], navigations: 0 };
  window.__outside = [];
  (() => {
    const t = window.__greenhouseTraps;
    const name = (target) => (target && (target.id || (target.getAttribute && target.getAttribute("aria-label")) || target.nodeName)) || "?";
    document.addEventListener("submit", (event) => { t.submit += 1; event.preventDefault(); }, true);
    document.addEventListener("click", (event) => {
      t.clicks.push(String(name(event.target)).slice(0, 60));
      if (event.target && event.target.closest && event.target.closest("[data-submit]")) t.submitClicks += 1;
    }, true);
    for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup"]) {
      document.addEventListener(type, () => { t.pointer += 1; }, true);
    }
    document.addEventListener("focusin", () => { t.focus += 1; }, true);
    for (const type of ["keydown", "keyup"]) {
      document.addEventListener(type, (event) => {
        t.keys.push({ type, key: event.key, target: String(name(event.target)), trusted: event.isTrusted });
      }, true);
    }
    HTMLFormElement.prototype.requestSubmit = function () { t.requestSubmit += 1; };
    HTMLFormElement.prototype.submit = function () { t.formSubmit += 1; };
    window.addEventListener("beforeunload", () => { t.navigations += 1; });

    // What the file-chip rule watches: from the résumé input's change on, every DOM change and
    // page input or change event outside the résumé's own group.
    let started = null;
    let group = null;
    const removedInside = new Set();
    const describe = (node) => {
      const element = node && node.nodeType === 1 ? node : node && node.parentElement;
      if (!element) return node ? node.nodeName : "?";
      const parts = [];
      for (let current = element; current && parts.length < 4; current = current.parentElement) {
        let part = current.nodeName.toLowerCase();
        if (current.id) part += "#" + current.id;
        else if (current.classList && current.classList.length) part += "." + Array.from(current.classList).slice(0, 2).join(".");
        parts.push(part);
        if (current.id) break;
      }
      return parts.join(" < ");
    };
    const inside = (node) => {
      for (let current = node; current; current = current.parentNode) {
        if (current === group || removedInside.has(current)) return true;
      }
      return false;
    };
    const note = (kind, where, detail) => window.__outside.push({ atMs: Math.round(performance.now() - started), kind, where, detail });
    new MutationObserver((records) => {
      if (started === null) return;
      for (const record of records) {
        if (record.type === "childList" && group && group.contains(record.target)) {
          for (const removed of record.removedNodes) removedInside.add(removed);
        }
      }
      for (const record of records) {
        if (inside(record.target)) continue;
        const detail = record.type === "attributes"
          ? record.attributeName
          : record.type === "childList"
            ? "+" + Array.from(record.addedNodes).map((node) => node.nodeName).join(",") + " -" + Array.from(record.removedNodes).map((node) => node.nodeName).join(",")
            : "text";
        note(record.type, describe(record.target), detail);
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    for (const type of ["input", "change"]) {
      window.addEventListener(type, (event) => {
        const target = event.composedPath()[0];
        if (started === null) {
          if (type === "change" && target && target.id === "resume" && target.type === "file") {
            group = target.closest("[role=group]");
            started = performance.now();
          }
          return;
        }
        if (!inside(target)) note("event:" + type + (event.isTrusted ? ":trusted" : ""), describe(target), "");
      }, true);
    }
  })();
`;

export async function greenhouseReactFormHtml(overrides: Partial<GreenhouseAppConfig> = {}): Promise<string> {
  const config: GreenhouseAppConfig = { ...DEFAULT_GREENHOUSE_APP, ...overrides };
  const app = await greenhouseReactBundle();
  return `<!doctype html><html><head><title>Job Application for Synthetic Designer at Acme Synthetic</title>
    <style>${STYLES}</style><script>${REACT_18_INPUTS}${TRAPS}</script></head><body>
    <div class="job-post-container">
      <h1 class="section-header">Synthetic Designer</h1>
      <div id="application-root"></div>
    </div>
    <script>window.__greenhouseApp = ${JSON.stringify(config)};</script>
    <script>${app}</script>
  </body></html>`;
}
