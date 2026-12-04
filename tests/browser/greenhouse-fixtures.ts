// A synthetic application form shaped like Greenhouse's current job board (job-boards.greenhouse.io,
// 2026-12): the element structure, roles, aria wiring and hiding styles follow the public job
// page's server-rendered form, read once with a plain GET on 2026-12-03. Every question, label,
// company and value here is synthetic. Nothing from a real applicant is used, and no page here is
// ever served from, or sent to, the network.
//
// What the real page does that matters for Fill:
// - Phone is a <fieldset class="phone-input"> with a visually hidden legend. It holds a
//   react-select "Country" combobox and the <input type="tel">, which intl-tel-input (v25)
//   decorates: its own flag picker is hidden (.iti__country-container{display:none}). On every
//   input event intl-tel-input picks the country from a leading "+1" (firing "countrychange",
//   which the page turns into the Country combobox's value) and reformats the number as you type.
// - Résumé/CV is a <div role="group" aria-labelledby="upload-label-resume">. Its native
//   <input type="file" id="resume"> is .visually-hidden (clip, 1px, absolute: not display:none),
//   and its own <label for="resume"> says "Attach", the text of the button beside it. Dropbox,
//   Google Drive and "Enter manually" are plain buttons.
// - Questions with help text name a "<id>-description" element with aria-describedby.

export const GREENHOUSE_FORM_URL = "https://job-boards.greenhouse.io/acmesynthetic/jobs/5000001";

// How the phone widget reacts to Fill's input event.
export type PhoneReaction =
  // intl-tel-input: "+1 909 555 0100" shows as "+1 909-555-0100", and Country becomes United States.
  | "reformat"
  // Also shows a validation note the phone names with aria-describedby (its own help text).
  | "error-note"
  // Reformats to a national number, dropping the country code's digit.
  | "drops-country-code"
  // Also rewrites another question's help text: a change outside the phone's own box.
  | "touches-email-help"
  // Also adds a new field inside the phone's fieldset.
  | "adds-field"
  // Does nothing.
  | "none";

export type GreenhouseFormOptions = Readonly<{
  phoneReaction?: PhoneReaction;
  // The phone fieldset also holds a field Fill may write ("Extension"), so it is not the phone's
  // own box.
  phoneGroupHoldsWritableField?: boolean;
  // The Country combobox's placeholder text, which it names with aria-describedby until a country
  // is set (the real page leaves it empty). The reader never reads a react-select's own
  // placeholder as help, so this alone no longer changes the reading.
  countryPlaceholder?: string;
  // When the phone widget sets the Country, the page also shows an error note under the Country
  // and names it as the Country's help: a change to the Country's own reading.
  countryErrorOnChange?: boolean;
  coverLetter?: boolean;
  // How the résumé widget reacts when a file is set: keeps it (default), or empties the input
  // (as many upload widgets do after taking the file).
  resumeWidget?: "keeps" | "empties";
  script?: string;
}>;

export type GreenhouseTraps = Readonly<{
  submit: number;
  requestSubmit: number;
  formSubmit: number;
  clicks: readonly string[];
  focus: number;
  keyboard: number;
  countryChanges: number;
  navigations: number;
}>;

const STYLES = `
  .visually-hidden{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
  .phone-input{max-width:600px;display:flex;gap:16px;border:0;margin:0;padding:0}
  .phone-input__country{width:135px}
  .phone-input__phone{flex:1}
  .iti{position:relative;width:100%}
  .iti__country-container{display:none}
  .select-shell{position:relative}
  .a11y-text{z-index:9999;border:0;clip:rect(1px,1px,1px,1px);height:1px;width:1px;position:absolute;overflow:hidden;padding:0;white-space:nowrap}
  .required-input{opacity:0;pointer-events:none;position:absolute;bottom:0;left:0;right:0;width:100%}
  .file-upload__wrapper{display:flex;align-items:center;flex-wrap:wrap;width:100%}
`;

// Counts every way the page could be submitted, clicked, focused or navigated, in its own world.
const TRAPS = `
  window.__greenhouse = { submit: 0, requestSubmit: 0, formSubmit: 0, clicks: [], focus: 0, keyboard: 0, countryChanges: 0, navigations: 0 };
  window.__submitEvents = 0; window.__submitClicks = 0; window.__formSubmitCalls = 0;
  (() => {
    const t = window.__greenhouse;
    document.addEventListener("submit", (event) => { t.submit += 1; window.__submitEvents += 1; event.preventDefault(); }, true);
    document.addEventListener("click", (event) => {
      const target = event.target;
      t.clicks.push((target && (target.id || target.textContent)) || "?");
      if (target && target.closest && target.closest("[data-submit]")) window.__submitClicks += 1;
    }, true);
    document.addEventListener("focusin", () => { t.focus += 1; }, true);
    document.addEventListener("keydown", () => { t.keyboard += 1; }, true);
    HTMLFormElement.prototype.requestSubmit = function () { t.requestSubmit += 1; window.__formSubmitCalls += 1; };
    HTMLFormElement.prototype.submit = function () { t.formSubmit += 1; window.__formSubmitCalls += 1; };
    window.addEventListener("beforeunload", () => { t.navigations += 1; });
  })();
`;

function textQuestion(id: string, label: string, options: { autocomplete?: string; description?: string } = {}): string {
  const description = options.description
    ? `<div class="body body__secondary"><div id="${id}-description" class="question-description"><p>${options.description}</p></div></div>`
    : "";
  return `<div class="field-wrapper"><div class="text-input-wrapper"><div class="input-wrapper">
      <label id="${id}-label" for="${id}" class="label label">${label}<span aria-hidden="true">*</span></label>
      <input id="${id}" class="input input__single-line" aria-label="${label}" aria-describedby="${id}-description ${id}-error ${id}-help" aria-invalid="false" aria-errormessage="${id}-error" aria-required="true" type="text" maxlength="255"${options.autocomplete ? ` autocomplete="${options.autocomplete}"` : ""} value="">
    </div></div>${description}</div>`;
}

// react-select, closed and empty: a text input with role="combobox" that names no list until it
// opens, a "Toggle flyout" button, and a hidden input that only carries "required".
function selectQuestion(id: string, label: string, options: { placeholder?: string; required?: boolean } = {}): string {
  const required = options.required ?? true;
  return `<div class="select"><div class="select__container">
      <label id="${id}-label" for="${id}" class="label select__label">${label}${required ? `<span aria-hidden="true">*</span>` : ""}</label>
      <div class="select-shell">
        <span id="react-select-${id}-live-region" class="a11y-text"></span>
        <span aria-live="polite" aria-atomic="false" aria-relevant="additions text" role="log" class="a11y-text"></span>
        <div><div class="select__control"><div class="select__value-container">
          <div class="select__placeholder" id="react-select-${id}-placeholder">${options.placeholder ?? ""}</div>
          <div class="select__input-container" data-value=""><input class="select__input" autocapitalize="none" autocomplete="off" id="${id}" spellcheck="false" tabindex="0" type="text" aria-autocomplete="list" aria-expanded="false" aria-haspopup="true" aria-errormessage="${id}-error" aria-invalid="false" aria-labelledby="${id}-label" aria-required="${required}" role="combobox" aria-activedescendant="" aria-describedby="react-select-${id}-placeholder" value=""></div>
        </div><div class="select__indicators"><button type="button" class="icon-button icon-button--sm" aria-label="Toggle flyout" tabindex="-1">&#9662;</button></div></div></div>
        ${required ? `<input required tabindex="-1" aria-hidden="true" class="required-input" value="">` : ""}
      </div></div></div>`;
}

function uploadGroup(id: string, label: string): string {
  return `<div class="field-wrapper"><div role="group" aria-labelledby="upload-label-${id}" aria-required="true" class="file-upload" data-allow-s3="false">
      <div id="upload-label-${id}" class="label upload-label">${label}<span class="required">*</span></div>
      <div class="file-upload__wrapper"><div class="button-container">
        <div class="secondary-button"><div>
          <button type="button" class="btn btn--pill" id="${id}-attach">Attach</button>
          <label class="visually-hidden" for="${id}">Attach</label>
          <input id="${id}" class="visually-hidden" type="file" accept=".pdf,.doc,.docx,.txt,.rtf">
        </div></div>
        <div class="secondary-button"><button type="button" class="btn btn--pill" data-testid="${id}-dropbox">Dropbox</button></div>
        <div class="secondary-button"><button type="button" class="btn btn--pill">Google Drive</button></div>
        <div class="secondary-button"><div>
          <button type="button" class="btn btn--pill" data-testid="${id}-text">Enter manually</button>
          <label class="visually-hidden" for="${id}_text">Enter manually</label>
        </div></div>
        <p id="accepted-filetypes-${id}" class="file-upload__filetypes">Accepted file types: pdf, doc, docx, txt, rtf</p>
      </div></div>
    </div></div>`;
}

function phoneFieldset(options: GreenhouseFormOptions): string {
  const extension = options.phoneGroupHoldsWritableField
    ? `<div class="phone-input__extension"><label for="phone_extension">Extension</label><input id="phone_extension" type="text" aria-describedby="phone_extension-help"></div>`
    : "";
  return `<div><fieldset class="phone-input"><legend class="visually-hidden">Phone</legend>
      <div class="phone-input__country">${selectQuestion("country", "Country", { placeholder: options.countryPlaceholder })}</div>
      <div class="phone-input__phone"><div class="text-input-wrapper"><div class="input-wrapper">
        <label id="phone-label" for="phone" class="label label">Phone<span aria-hidden="true">*</span></label>
        <div class="iti iti--allow-dropdown iti--show-flags">
          <div class="iti__country-container"><button type="button" class="iti__selected-country" aria-label="No country selected" title="No country selected"><div class="iti__flag iti__globe"></div></button></div>
          <input id="phone" class="input input__single-line" aria-label="Phone" aria-describedby="phone-description phone-error phone-help" aria-invalid="false" aria-errormessage="phone-error" aria-required="true" type="tel" maxlength="255" autocomplete="off" data-intl-tel-input-id="0">
        </div>
      </div></div></div>
      ${extension}
    </fieldset></div>`;
}

// intl-tel-input's input handler, as the page runs it, plus the page's own countrychange handler
// that sets the react-select Country value. All synchronous, inside Fill's input event.
function phoneScript(reaction: PhoneReaction, countryErrorOnChange: boolean): string {
  return `
  (() => {
    const reaction = ${JSON.stringify(reaction)};
    const phone = document.getElementById("phone");
    const country = document.getElementById("country");
    phone.addEventListener("countrychange", () => {
      window.__greenhouse.countryChanges += 1;
      const placeholder = document.getElementById("react-select-country-placeholder");
      if (placeholder) {
        const chosen = document.createElement("div");
        chosen.className = "select__single-value";
        chosen.textContent = "United States";
        placeholder.replaceWith(chosen);
      }
      country.removeAttribute("aria-describedby");
      if (${JSON.stringify(countryErrorOnChange)} && !document.getElementById("country-error")) {
        const note = document.createElement("p");
        note.id = "country-error";
        note.className = "helper-text helper-text--error";
        note.textContent = "Check the country for this number.";
        country.closest(".select").append(note);
        country.setAttribute("aria-describedby", "country-error");
      }
      const required = document.querySelector(".phone-input .required-input");
      if (required) required.remove();
    });
    if (reaction === "none") return;
    phone.addEventListener("input", () => {
      const raw = phone.value.trim();
      const digits = raw.replace(/[^0-9]/g, "");
      if (raw.startsWith("+1")) {
        const selected = document.querySelector(".iti__selected-country");
        selected.setAttribute("title", "United States");
        selected.setAttribute("aria-label", "United States: +1");
        selected.firstElementChild.className = "iti__flag iti__us";
        phone.dispatchEvent(new CustomEvent("countrychange", { bubbles: true, cancelable: true }));
      }
      // As intl-tel-input's as-you-type formatting: an international number keeps its "+".
      let formatted = (raw.startsWith("+") ? "+" : "") + digits;
      if (reaction === "drops-country-code" && digits.length === 11 && digits.startsWith("1")) {
        formatted = "(" + digits.slice(1, 4) + ") " + digits.slice(4, 7) + "-" + digits.slice(7);
      } else if (raw.startsWith("+") && digits.length === 11 && digits.startsWith("1")) {
        formatted = "+1 " + digits.slice(1, 4) + "-" + digits.slice(4, 7) + "-" + digits.slice(7);
      }
      phone.value = formatted;
      phone.setSelectionRange(formatted.length, formatted.length);
      if (reaction === "error-note" && !document.getElementById("phone-error")) {
        const note = document.createElement("p");
        note.id = "phone-error";
        note.className = "helper-text helper-text--error";
        note.textContent = "Enter a valid phone number for the selected country.";
        phone.closest(".input-wrapper").append(note);
        phone.setAttribute("aria-invalid", "true");
      }
      if (reaction === "touches-email-help" && !document.getElementById("email-help")) {
        const note = document.createElement("p");
        note.id = "email-help";
        note.textContent = "We will text this number instead.";
        document.getElementById("email").closest(".input-wrapper").append(note);
      }
      if (reaction === "adds-field" && !document.getElementById("phone_ext")) {
        const extra = document.createElement("input");
        extra.id = "phone_ext";
        extra.type = "text";
        extra.setAttribute("aria-label", "Phone extension");
        document.querySelector(".phone-input__phone").append(extra);
      }
    });
  })();`;
}

// The résumé widget: shows the chosen file's name in its group, and with "empties", takes the file
// and clears the native input, as many upload widgets do.
function resumeScript(widget: "keeps" | "empties"): string {
  return `
  (() => {
    for (const id of ["resume", "cover_letter"]) {
      const input = document.getElementById(id);
      if (!input) continue;
      input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const group = input.closest("[role=group]");
        let chip = group.querySelector(".file-upload__filename");
        if (!chip) {
          chip = document.createElement("div");
          chip.className = "file-upload__filename";
          group.append(chip);
        }
        chip.textContent = file.name;
        if (${JSON.stringify(widget)} === "empties") input.value = "";
      });
    }
  })();`;
}

export function greenhouseApplicationHtml(options: GreenhouseFormOptions = {}): string {
  return `<!doctype html><html><head><title>Job Application for Synthetic Designer at Acme Synthetic</title>
    <style>${STYLES}</style><script>${TRAPS}</script></head><body>
    <div class="job-post-container">
      <h1 class="section-header">Synthetic Designer</h1>
      <form method="get" action="/acmesynthetic/jobs/5000001" id="application-form" class="application--form">
        <div class="application--questions">
          ${textQuestion("first_name", "First Name", { autocomplete: "given-name" })}
          ${textQuestion("last_name", "Last Name", { autocomplete: "family-name" })}
          ${textQuestion("email", "Email", { autocomplete: "email" })}
          ${phoneFieldset(options)}
          <div class="field-wrapper">${selectQuestion("candidate-location", "Location (City)")}<button type="button" class="btn--tertiary">Locate me</button></div>
          ${uploadGroup("resume", "Resume/CV")}
          ${options.coverLetter ? uploadGroup("cover_letter", "Cover Letter") : ""}
        </div>
        <div class="application--questions">
          <hr>
          ${textQuestion("question_1001", "LinkedIn Profile")}
          <div class="field-wrapper field-wrapper--multiline"><div class="text-input-wrapper"><div class="input-wrapper input-wrapper__multi-line">
            <label id="question_1002-label" for="question_1002" class="label label">Why do you want to join Acme Synthetic?<span aria-hidden="true">*</span></label>
            <textarea id="question_1002" class="input input__multi-line" aria-label="Why do you want to join Acme Synthetic?" aria-describedby="question_1002-description question_1002-error question_1002-help" aria-invalid="false" aria-errormessage="question_1002-error" aria-required="true" rows="4"></textarea>
          </div></div><div class="body body__secondary"><div id="question_1002-description" class="question-description"><p>Please share 3-4 sentences on why you want to join Acme Synthetic</p></div></div></div>
          ${textQuestion("question_1003", "From where do you intend to work? ", { description: "Please list city and state. (ie: San Francisco, CA)&nbsp;" })}
          <div class="field-wrapper">${selectQuestion("question_1004", "Are you authorized to work in the country for which you applied? ", { placeholder: "Select..." })}</div>
          <div class="field-wrapper">${selectQuestion("question_1005", "Have you ever worked for Acme Synthetic before? ", { placeholder: "Select..." })}</div>
        </div>
        <div class="eeoc__container body">
          <h2 class="section-header font-primary">Voluntary Self-Identification</h2>
          <div class="eeoc__question__wrapper">${selectQuestion("gender", "Gender", { placeholder: "Select...", required: false })}</div>
        </div>
        <div class="application--submit"><button type="submit" class="btn btn--pill" aria-disabled="false" data-submit>Submit application</button></div>
      </form>
    </div>
    <script>${phoneScript(options.phoneReaction ?? "reformat", options.countryErrorOnChange ?? false)}${resumeScript(options.resumeWidget ?? "keeps")}${options.script ?? ""}</script>
  </body></html>`;
}
