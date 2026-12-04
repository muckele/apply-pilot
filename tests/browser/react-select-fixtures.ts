// Synthetic Greenhouse-shaped forms whose dropdowns are the real react-select (5.10.2, a dev-only
// dependency), mounted as Greenhouse's job board mounts it (see react-select-app.tsx). The page is
// built here and bundled by esbuild at test time; tests serve it locally with page.route and
// block every other request, so nothing reaches the network. Every question, option and value is
// synthetic. Every way the page could be submitted, clicked, focused, typed into or navigated is
// counted in window.__reactSelect.

import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ReactSelectAppConfig, ReactSelectFieldConfig } from "./react-select-app";

export type { ReactSelectFieldConfig } from "./react-select-app";

export const REACT_SELECT_FORM_URL = "https://job-boards.greenhouse.io/acmesynthetic/jobs/5000002";

const APP_PATH = join(dirname(fileURLToPath(import.meta.url)), "react-select-app.tsx");

let bundle: Promise<string> | null = null;

// The page's own script: React 19, react-dom and react-select, bundled once per test process.
export function reactSelectBundle(): Promise<string> {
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
    if (!output) throw new Error("react-select fixture bundle is empty");
    // Kept inside an inline <script>: no "</script" may end it early.
    return output.replace(/<\/script/giu, "<\\/script");
  });
  return bundle;
}

export const YES_NO = [
  { label: "Yes", value: "yes" },
  { label: "No", value: "no" }
] as const;

// Decoys around the saved answer: the same word inside a longer option, and a case variant.
export const YES_NO_DECOYS = [
  { label: "Yes, but I will need sponsorship", value: "yes-sponsor" },
  { label: "Not yet, but soon", value: "not-yet" },
  { label: "No", value: "no" },
  { label: "Yes", value: "yes" }
] as const;

export const COUNTRIES = [
  { label: "United States +1", value: "us" },
  { label: "United States Minor Outlying Islands +1", value: "um" },
  { label: "Canada +1", value: "ca" },
  { label: "United Kingdom +44", value: "gb" },
  { label: "Ireland +353", value: "ie" },
  { label: "Germany +49", value: "de" }
] as const;

export const LOCATIONS = [
  { label: "Fontana, California, United States", value: "fontana-ca" },
  { label: "Fontana, Lazio, Italy", value: "fontana-it" },
  { label: "Fontanafredda, Friuli-Venezia Giulia, Italy", value: "fontanafredda" },
  { label: "Fontana Dam, North Carolina, United States", value: "fontana-dam" },
  { label: "Springfield, Illinois, United States", value: "springfield-il" }
] as const;

export type ReactSelectTraps = Readonly<{
  submit: number;
  submitClicks: number;
  requestSubmit: number;
  formSubmit: number;
  clicks: readonly string[];
  pointer: number;
  focus: number;
  focusTargets: readonly string[];
  keys: ReadonlyArray<Readonly<{ type: string; key: string; code: string; target: string; trusted: boolean }>>;
  navigations: number;
  pageFocusCalls: number;
  selections: ReadonlyArray<Readonly<{ id: string; value: string | null }>>;
  menuSwaps: number;
}>;

const STYLES = `
  body{font-family:sans-serif}
  .visually-hidden{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
  .phone-input{max-width:600px;display:flex;gap:16px;border:0;margin:0;padding:0}
  .phone-input__country{width:200px}
  .phone-input__phone{flex:1}
  .iti__country-container{display:none}
  .field-wrapper{margin:12px 0}
  .iti__flag{display:inline-block;width:16px;height:11px;background:#ccc;margin-right:4px}
`;

const TRAPS = `
  window.__reactSelect = { submit: 0, submitClicks: 0, requestSubmit: 0, formSubmit: 0, clicks: [], pointer: 0, focus: 0, focusTargets: [], keys: [], navigations: 0 };
  (() => {
    const t = window.__reactSelect;
    const name = (target) => (target && (target.id || (target.getAttribute && target.getAttribute("aria-label")) || target.textContent || target.nodeName)) || "?";
    document.addEventListener("submit", (event) => { t.submit += 1; event.preventDefault(); }, true);
    document.addEventListener("click", (event) => {
      t.clicks.push(String(name(event.target)).slice(0, 60));
      if (event.target && event.target.closest && event.target.closest("[data-submit]")) t.submitClicks += 1;
    }, true);
    for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup"]) {
      document.addEventListener(type, () => { t.pointer += 1; }, true);
    }
    document.addEventListener("focusin", (event) => { t.focus += 1; t.focusTargets.push(String(name(event.target))); }, true);
    for (const type of ["keydown", "keyup", "keypress"]) {
      document.addEventListener(type, (event) => {
        t.keys.push({ type, key: event.key, code: event.code, target: String(name(event.target)), trusted: event.isTrusted });
      }, true);
    }
    HTMLFormElement.prototype.requestSubmit = function () { t.requestSubmit += 1; };
    HTMLFormElement.prototype.submit = function () { t.formSubmit += 1; };
    window.addEventListener("beforeunload", () => { t.navigations += 1; });
  })();
`;

function textQuestion(id: string, label: string, description?: string): string {
  const help = description
    ? `<div class="body body__secondary"><div id="${id}-description" class="question-description"><p>${description}</p></div></div>`
    : "";
  return `<div class="field-wrapper"><div class="text-input-wrapper"><div class="input-wrapper">
      <label id="${id}-label" for="${id}" class="label label">${label}<span aria-hidden="true">*</span></label>
      <input id="${id}" class="input input__single-line" aria-label="${label}" aria-describedby="${id}-description ${id}-error ${id}-help" aria-invalid="false" aria-errormessage="${id}-error" aria-required="true" type="text" maxlength="255" value="">
    </div></div>${help}</div>`;
}

// A react-select field: Greenhouse's static label beside the element React mounts into.
export function selectMount(field: Pick<ReactSelectFieldConfig, "id" | "required">, label: string): string {
  const required = field.required ?? true;
  return `<div class="select"><div class="select__container">
      <label id="${field.id}-label" for="${field.id}" class="label select__label">${label}${required ? `<span aria-hidden="true">*</span>` : ""}</label>
      <div data-react-select="${field.id}"></div>
    </div></div>`;
}

// The phone: intl-tel-input's input handler as the page runs it. A leading "+1" fires
// "countrychange", which the page turns into the Country value; the number is reformatted.
const PHONE_SCRIPT = `
  (() => {
    const phone = document.getElementById("phone");
    if (!phone) return;
    phone.addEventListener("countrychange", () => {
      if (window.__setPhoneCountry) window.__setPhoneCountry("us", "United States");
    });
    phone.addEventListener("input", () => {
      const raw = phone.value.trim();
      const digits = raw.replace(/[^0-9]/g, "");
      if (raw.startsWith("+1")) phone.dispatchEvent(new CustomEvent("countrychange", { bubbles: true }));
      if (raw.startsWith("+") && digits.length === 11 && digits.startsWith("1")) {
        phone.value = "+1 " + digits.slice(1, 4) + "-" + digits.slice(4, 7) + "-" + digits.slice(7);
      }
    });
  })();
`;

export type ReactSelectFormField =
  | Readonly<{ kind: "text"; id: string; label: string; description?: string }>
  | Readonly<{ kind: "select"; label: string; field: ReactSelectFieldConfig; locateMe?: boolean }>
  // A dropdown with no label of its own, alone in a fieldset whose legend is the question.
  | Readonly<{ kind: "grouped-select"; legend: string; field: ReactSelectFieldConfig }>
  // The phone: Greenhouse's <fieldset class="phone-input">, or the same in a plain <div> (re-check R6).
  | Readonly<{ kind: "phone"; country: ReactSelectFieldConfig; group?: "fieldset" | "div" }>
  | Readonly<{ kind: "heading"; text: string }>;

export type ReactSelectFormOptions = Readonly<{
  fields: readonly ReactSelectFormField[];
  countryFocusesPhone?: boolean;
  // Pretend to be a Windows or Linux browser, where react-select names the focused option with
  // aria-activedescendant. (On a Mac it names none.)
  platform?: "mac" | "other";
  // A page listener that submits the form on any Enter keydown inside it.
  submitsOnEnter?: boolean;
  // One fieldset around every question of the form (re-check R7).
  wrapInFieldset?: boolean;
  script?: string;
}>;

function fieldHtml(entry: ReactSelectFormField): string {
  switch (entry.kind) {
    case "text":
      return textQuestion(entry.id, entry.label, entry.description);
    case "heading":
      return `<h2 class="section-header font-primary">${entry.text}</h2>`;
    case "phone": {
      const [open, close] = entry.group === "div"
        ? [`<div class="phone-input">`, `</div>`]
        : [`<fieldset class="phone-input"><legend class="visually-hidden">Phone</legend>`, `</fieldset>`];
      return `<div>${open}
          <div class="phone-input__country">${selectMount(entry.country, "Country")}</div>
          <div class="phone-input__phone"><div class="text-input-wrapper"><div class="input-wrapper">
            <label id="phone-label" for="phone" class="label label">Phone<span aria-hidden="true">*</span></label>
            <div class="iti"><div class="iti__country-container"><button type="button" class="iti__selected-country" aria-label="No country selected" title="No country selected"><div class="iti__flag iti__globe"></div></button></div>
            <input id="phone" class="input input__single-line" aria-label="Phone" aria-describedby="phone-description phone-error phone-help" aria-invalid="false" aria-errormessage="phone-error" aria-required="true" type="tel" maxlength="255" autocomplete="off"></div>
          </div></div></div>
        ${close}</div>`;
    }
    case "select":
      return `<div class="field-wrapper">${selectMount(entry.field, entry.label)}${entry.locateMe ? `<button type="button" class="btn--tertiary">Locate me</button>` : ""}</div>`;
    case "grouped-select":
      return `<fieldset class="field-wrapper"><legend>${entry.legend}</legend><div data-react-select="${entry.field.id}"></div></fieldset>`;
  }
}

function platformScript(platform: "mac" | "other"): string {
  const value = platform === "mac" ? "MacIntel" : "Win32";
  const data = platform === "mac" ? "macOS" : "Windows";
  return `
    Object.defineProperty(Navigator.prototype, "platform", { get: () => ${JSON.stringify(value)}, configurable: true });
    if ("userAgentData" in navigator) {
      Object.defineProperty(Navigator.prototype, "userAgentData", { get: () => ({ platform: ${JSON.stringify(data)}, brands: [], mobile: false }), configurable: true });
    }
  `;
}

export async function reactSelectFormHtml(options: ReactSelectFormOptions): Promise<string> {
  const selects: ReactSelectFieldConfig[] = [];
  for (const entry of options.fields) {
    if (entry.kind === "select" || entry.kind === "grouped-select") selects.push(entry.field);
    if (entry.kind === "phone") selects.push({ ...entry.country, phoneCountry: true });
  }
  const config: ReactSelectAppConfig = { fields: selects, countryFocusesPhone: options.countryFocusesPhone ?? false };
  const onEnter = options.submitsOnEnter
    ? `document.getElementById("application-form").addEventListener("keydown", (event) => { if (event.key === "Enter") event.currentTarget.requestSubmit(); });`
    : "";
  const app = await reactSelectBundle();
  return `<!doctype html><html><head><title>Job Application for Synthetic Designer at Acme Synthetic</title>
    <style>${STYLES}</style><script>${platformScript(options.platform ?? "mac")}${TRAPS}</script></head><body>
    <div class="job-post-container">
      <h1 class="section-header">Synthetic Designer</h1>
      <form method="get" action="/acmesynthetic/jobs/5000002" id="application-form" class="application--form">
        <div class="application--questions">
          ${options.wrapInFieldset ? `<fieldset class="application--all">` : ""}
          ${options.fields.map(fieldHtml).join("\n")}
          ${options.wrapInFieldset ? `</fieldset>` : ""}
        </div>
        <div class="application--submit"><button type="submit" class="btn btn--pill" aria-disabled="false" data-submit>Submit application</button></div>
      </form>
    </div>
    <script>window.__reactSelectApp = ${JSON.stringify(config)};</script>
    <script>${app}</script>
    <script>${PHONE_SCRIPT}${onEnter}${options.script ?? ""}</script>
  </body></html>`;
}
