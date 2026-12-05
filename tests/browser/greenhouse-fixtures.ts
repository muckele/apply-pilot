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
// - The upload widget is React (18.3.1) and its own (read once from the page's own script bundle
//   with a plain GET on 2026-12-04). On the input's change it sets "uploading"; React flushes that
//   update before the change event returns (a change event queues a controlled-state restore, and
//   React flushes synchronous work for it). So, before Fill's change event returns, the whole
//   button container (the Attach, Dropbox, Google Drive and "Enter manually" buttons, the native
//   input and the accepted-types note) is gone, and a progress bar (role="progressbar",
//   aria-valuenow 0..100) stands in its place. The page then POSTs the file to storage with an
//   XMLHttpRequest. When it has gone, the progress bar gives way to a chip: an icon, a
//   <p class="body body__secondary"> holding the file's own name, and an icon button labelled
//   "Remove file". The input never comes back while a file is chosen. A refused upload ("too
//   large") brings the buttons back, with a new empty input and an error note; any other failed
//   request leaves the progress bar for good. Every change stays inside the upload's own
//   role="group".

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
  // (as many upload widgets do after taking the file), or does what Greenhouse's own upload widget
  // does ("greenhouse", see greenhouseUploadScript): swaps its buttons and input for a progress
  // bar at once, uploads the file, then shows a chip with the file's name.
  resumeWidget?: "keeps" | "empties" | "greenhouse";
  // With resumeWidget "greenhouse", how the upload ends (default "completes").
  upload?: GreenhouseUpload;
  // With resumeWidget "greenhouse", how long the upload takes, in milliseconds (default 120).
  uploadMs?: number;
  script?: string;
}>;

// How the "greenhouse" upload widget's upload ends.
export type GreenhouseUpload =
  // The chip shows the file's name, as on the real page.
  | "completes"
  // The upload never finishes (the real widget ignores a failed request): the progress bar stays.
  | "hangs"
  // The storage refuses the file as too large: the widget shows its buttons again, with a new
  // empty input, and an error note.
  | "refused"
  // The chip shows another name than the file's.
  | "other-name"
  // The chip shows the name, and the page also changes something outside the upload's group.
  | "touches-outside"
  // While the file uploads, the page rewrites an earlier answer and fires its input event (as a
  // résumé-parsing autofill might); the chip then shows the name.
  | "rewrites-answer"
  // The chip shows the name beside an error the widget raised (security review F2).
  | "error-beside-name"
  // The chip shows the name beside "Uploading…" (security review F2).
  | "uploading-beside-name"
  // The widget held an error note hidden in its group before the write and shows it beside the
  // name afterwards, with no role and no aria-invalid (security re-check R9).
  | "reveals-hidden-error"
  // The rest are changes at the end of the form while the file uploads (see FORM_END_CHANGES): the
  // page also renders Cloudflare Turnstile there, and a Submit button disabled until it completes.
  // Turnstile completes: Submit's disabled, aria-disabled and class flip.
  | "turnstile-enables-submit"
  // Turnstile's widget renders as Cloudflare's api.js draws it (see RENDER_TURNSTILE): the box gets
  // a style, a plain wrapper holds a closed-shadow iframe host and the hidden response input, and
  // the token is set.
  | "turnstile-renders"
  // Both: the widget renders while the file uploads, and Submit flips as the chip shows.
  | "turnstile-completes"
  // Shown text in Turnstile's box.
  | "turnstile-shows-text"
  // A text input, or a <select>, in Turnstile's box.
  | "turnstile-adds-input"
  | "turnstile-adds-select"
  // Another attribute on Submit (formaction, hidden, style), or its text.
  | "submit-formaction"
  | "submit-hidden"
  | "submit-style"
  | "submit-text"
  // A plain button (type="button") beside Submit is disabled.
  | "plain-button-disables"
  // A text-free wrapper around a field's input gets an attribute.
  | "field-shell-attribute"
  // A submit button inside the form that belongs to another form (form="..."), or one outside
  // every form, is disabled.
  | "other-form-submit-disables"
  | "loose-submit-disables"
  // The upload's own label is hidden, and the wrapper around the upload's group (no shown text
  // left, no control) gets an attribute.
  | "silent-box-holds-upload"
  // The security review's repros of 8dc2e54 (N1–N5), in or around Turnstile's box:
  // a light-DOM iframe; text in a custom element; an image's alt text; ::after text a page rule
  // shows for an attribute; text added hidden that a CSS animation shows later; a <slot> added in
  // an open shadow tree that shows its host's text; a busy spinner (role, aria-busy); a hidden
  // input named like an answer.
  | "turnstile-light-iframe"
  | "turnstile-custom-element-text"
  | "turnstile-image-alt"
  | "turnstile-after-text"
  | "turnstile-revealed-text"
  | "turnstile-slot"
  | "turnstile-busy-spinner"
  | "turnstile-answer-name"
  // A typeless button (a submit button) in another field's own part changes its class; an enabled
  // Submit's class shows ::after text; an enabled Submit is disabled.
  | "field-part-button-class"
  | "submit-after-text"
  | "submit-disables"
  // A text change that leaves only white space in Turnstile's box (a text change never counts as
  // silent); a second, enabled submit button after Submit changes its class (only the form's
  // default button is excused).
  | "turnstile-text-cleared"
  | "second-submit-class"
  // The security re-review's repros of faf23ea (M1–M3): a plain <div> in Turnstile's box, with no
  // text node and no ::before/::after, styled to draw something: a list-item marker string, a
  // background image of text, an image of text as the element's own content, a list style image,
  // a border image. A hidden input in that box named like a non-field hidden input of the upload's
  // own group. A text-free <span> inside Submit restyled as a spinner. And an empty ::before a
  // page rule makes a list item, whose marker shows a string.
  | "turnstile-list-marker"
  | "turnstile-background-image"
  | "turnstile-content-image"
  | "turnstile-list-style-image"
  | "turnstile-border-image"
  | "turnstile-group-name"
  | "submit-spinner"
  | "turnstile-before-marker";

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

// The end of Greenhouse's form (read from its public bundle, entry.client's application form, on
// 2026-12-05): a Submit button rendered `disabled` while Cloudflare Turnstile hasn't completed, and
// Turnstile's own box after it. Turnstile completes, and its token expires, on Cloudflare's timing,
// whatever Fill does: Submit's disabled, aria-disabled and class flip, and Turnstile renders its
// widget. Its light DOM, as Cloudflare's api.js draws it (read by the coordinator, 2026-12-05), is
// only: the box (Greenhouse's React <div>) given a style; a plain wrapper <div> with no attributes
// in it; in the wrapper, a plain <div> with no attributes and no light children that hosts a closed
// shadow root (the iframe, here same-origin about:blank), and <input type="hidden"
// name="cf-turnstile-response">, whose value is set by property. There is no light-DOM iframe. The
// upload variants below also make each change while the file uploads: `load` once the page has
// loaded, `uploading` halfway through the upload, `chip` as the chip shows.
const SUBMIT = `document.querySelector(".application--submit [data-submit]")`;
const TURNSTILE_BOX = `document.querySelector(".application--turnstile")`;
const ENABLE_SUBMIT = `const submit = ${SUBMIT};
  submit.disabled = false;
  submit.setAttribute("aria-disabled", "false");
  submit.className = "btn btn--pill";`;
const RENDER_TURNSTILE = `const box = ${TURNSTILE_BOX};
  box.style.width = "300px";
  const wrapper = document.createElement("div");
  const host = document.createElement("div");
  host.attachShadow({ mode: "closed" }).append(Object.assign(document.createElement("iframe"), { src: "about:blank", title: "Widget containing a security challenge" }));
  const response = document.createElement("input");
  response.type = "hidden";
  response.name = "cf-turnstile-response";
  wrapper.append(host, response);
  box.append(wrapper);
  setTimeout(() => { response.value = "synthetic-token"; box.style.height = "65px"; }, 20);`;
// A page style rule added once the page has loaded.
const pageStyle = (css: string): string =>
  `document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css)} }));`;
const UPLOAD_FAILED = "Upload failed. Attach it again.";
// A CSS image of that text (an SVG data URL), and a plain <div> with only an inline style added to
// Turnstile's box (each a script expression).
const TEXT_IMAGE = `'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="20"><text x="0" y="15">${UPLOAD_FAILED}</text></svg>') + '")'`;
const drawInTurnstile = (style: string): string => `const drawn = document.createElement("div");
  drawn.setAttribute("style", ${style});
  ${TURNSTILE_BOX}.append(drawn);`;
type FormEndChange = Readonly<{ load?: string; uploading?: string; chip?: string }>;
const FORM_END_CHANGES: Partial<Record<GreenhouseUpload, FormEndChange>> = {
  "turnstile-enables-submit": { uploading: ENABLE_SUBMIT },
  "turnstile-renders": { uploading: RENDER_TURNSTILE },
  "turnstile-completes": { uploading: RENDER_TURNSTILE, chip: ENABLE_SUBMIT },
  "turnstile-shows-text": {
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("p"), { textContent: "Upload failed" }));`
  },
  "turnstile-adds-input": {
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("input"), { type: "text", name: "challenge_answer" }));`
  },
  "turnstile-adds-select": {
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("select"), { name: "challenge_choice" }));`
  },
  "submit-formaction": { uploading: `${SUBMIT}.setAttribute("formaction", "/acmesynthetic/jobs/5000001/elsewhere");` },
  "submit-hidden": { uploading: `${SUBMIT}.hidden = true;` },
  "submit-style": { uploading: `${SUBMIT}.style.opacity = "0.5";` },
  "submit-text": { uploading: `${SUBMIT}.textContent = "Submit now";` },
  "plain-button-disables": {
    load: `document.querySelector(".application--submit").append(Object.assign(document.createElement("button"), { type: "button", id: "save-for-later", textContent: "Save for later" }));`,
    uploading: `document.getElementById("save-for-later").disabled = true;`
  },
  "field-shell-attribute": {
    load: `const input = document.getElementById("question_1001");
      const shell = document.createElement("div");
      shell.className = "input-shell";
      input.replaceWith(shell);
      shell.append(input);`,
    uploading: `document.querySelector(".input-shell").setAttribute("data-focused", "true");`
  },
  "other-form-submit-disables": {
    load: `const alerts = document.createElement("form");
      alerts.id = "job-alerts";
      document.querySelector(".job-post-container").append(alerts);
      const button = Object.assign(document.createElement("button"), { type: "submit", id: "job-alerts-submit", textContent: "Get job alerts" });
      button.setAttribute("form", "job-alerts");
      document.querySelector(".application--submit").append(button);`,
    uploading: `document.getElementById("job-alerts-submit").disabled = true;`
  },
  "loose-submit-disables": {
    load: `document.body.append(Object.assign(document.createElement("button"), { type: "submit", id: "loose-submit", textContent: "Apply later" }));`,
    uploading: `document.getElementById("loose-submit").disabled = true;`
  },
  "silent-box-holds-upload": {
    uploading: `document.getElementById("upload-label-resume").style.display = "none";
      document.querySelector('[aria-labelledby="upload-label-resume"]').parentElement.setAttribute("data-uploading", "true");`
  },
  "turnstile-light-iframe": {
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("iframe"), { src: "about:blank" }));`
  },
  "turnstile-custom-element-text": {
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("x-upload-status"), { textContent: ${JSON.stringify(UPLOAD_FAILED)} }));`
  },
  "turnstile-image-alt": {
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("img"), { alt: ${JSON.stringify(UPLOAD_FAILED)} }));`
  },
  "turnstile-after-text": {
    load: pageStyle(`.application--turnstile[data-state="error"]::after{content:"${UPLOAD_FAILED}"}`),
    uploading: `${TURNSTILE_BOX}.setAttribute("data-state", "error");`
  },
  "turnstile-revealed-text": {
    load: pageStyle("@keyframes reveal{to{opacity:1}} .late{opacity:0;animation:reveal 0s 60ms forwards}"),
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("span"), { className: "late", textContent: ${JSON.stringify(UPLOAD_FAILED)} }));`
  },
  "turnstile-slot": {
    load: `const host = document.createElement("div");
      host.id = "turnstile-slot-host";
      host.append(Object.assign(document.createElement("span"), { textContent: ${JSON.stringify(UPLOAD_FAILED)} }));
      host.attachShadow({ mode: "open" }).append(document.createElement("div"));
      ${TURNSTILE_BOX}.append(host);`,
    uploading: `document.getElementById("turnstile-slot-host").shadowRoot.firstElementChild.append(document.createElement("slot"));`
  },
  "turnstile-busy-spinner": {
    uploading: `const spinner = document.createElement("div");
      spinner.setAttribute("role", "progressbar");
      spinner.setAttribute("aria-busy", "true");
      spinner.setAttribute("aria-label", "Uploading");
      spinner.style.width = "20px";
      spinner.style.height = "20px";
      ${TURNSTILE_BOX}.append(spinner);`
  },
  "turnstile-answer-name": {
    load: `document.getElementById("question_1002").setAttribute("name", "job_application[answers][1002]");`,
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("input"), { type: "hidden", name: "job_application[answers][1002]", value: "Another answer" }));`
  },
  "field-part-button-class": {
    load: `const pair = document.createElement("div");
      pair.innerHTML = '<button class="choice selected" id="choice-yes">Yes</button><button class="choice" id="choice-no">No</button>';
      document.getElementById("question_1002").parentElement.append(pair);`,
    // Only the first button (the form's default button now) changes: Yes is no longer selected.
    uploading: `document.getElementById("choice-yes").className = "choice";`
  },
  "submit-after-text": {
    load: `${ENABLE_SUBMIT}
      ${pageStyle('button.btn__failed::after{content:" (upload failed)"}')}`,
    uploading: `${SUBMIT}.classList.add("btn__failed");`
  },
  "turnstile-text-cleared": {
    load: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("span"), { id: "turnstile-note", textContent: "Verifying" }));`,
    uploading: `document.getElementById("turnstile-note").firstChild.data = " ";`
  },
  "second-submit-class": {
    load: `document.querySelector(".application--submit").append(Object.assign(document.createElement("button"), { id: "second-submit", className: "btn", textContent: "Submit and save" }));`,
    uploading: `document.getElementById("second-submit").className = "btn btn--pill";`
  },
  "turnstile-list-marker": {
    uploading: drawInTurnstile(JSON.stringify(`display:list-item;list-style-type:"${UPLOAD_FAILED}";list-style-position:inside`))
  },
  "turnstile-background-image": {
    uploading: drawInTurnstile(`"width:300px;height:20px;background-image:" + ${TEXT_IMAGE}`)
  },
  "turnstile-content-image": {
    uploading: drawInTurnstile(`"content:" + ${TEXT_IMAGE}`)
  },
  // Not a list item itself: drawn once anything makes it one.
  "turnstile-list-style-image": {
    uploading: drawInTurnstile(`"list-style-image:" + ${TEXT_IMAGE}`)
  },
  "turnstile-border-image": {
    uploading: drawInTurnstile(`"width:300px;border:10px solid transparent;border-image-slice:10;border-image-source:" + ${TEXT_IMAGE}`)
  },
  "turnstile-group-name": {
    load: `document.querySelector('[aria-labelledby="upload-label-resume"]').append(Object.assign(document.createElement("input"), { type: "hidden", name: "job_application[resume_url]" }));`,
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("input"), { type: "hidden", name: "job_application[resume_url]", value: "synthetic-other-file" }));`
  },
  "turnstile-before-marker": {
    load: pageStyle(`.turnstile-note::before{content:"";display:list-item;list-style-type:"${UPLOAD_FAILED}";list-style-position:inside}`),
    uploading: `${TURNSTILE_BOX}.append(Object.assign(document.createElement("div"), { className: "turnstile-note" }));`
  },
  "submit-spinner": {
    load: `${SUBMIT}.append(Object.assign(document.createElement("span"), { id: "submit-spinner" }));`,
    uploading: `document.getElementById("submit-spinner").setAttribute("style", "display:inline-block;width:12px;height:12px;border:2px solid gray;border-radius:50%");`
  },
  "submit-disables": {
    load: ENABLE_SUBMIT,
    uploading: `const submit = ${SUBMIT};
      submit.disabled = true;
      submit.setAttribute("aria-disabled", "true");
      submit.className = "btn btn--pill btn__disabled";`
  }
};

// Greenhouse's own upload widget (resumeWidget "greenhouse"), as its React component renders it.
// Synchronously inside the change event: the button container goes and the progress bar comes.
// Then, on timers standing in for the upload request's progress events: the bar fills, and the
// chip with the file's name takes its place (or the upload ends as `upload` says).
function greenhouseUploadScript(upload: GreenhouseUpload, uploadMs: number): string {
  const formEnd = FORM_END_CHANGES[upload] ?? {};
  return `
  (() => {
    { ${formEnd.load ?? ""} }
    const upload = ${JSON.stringify(upload)};
    const uploadMs = ${JSON.stringify(uploadMs)};
    window.__greenhouseUploads = [];
    window.__greenhouseUploadFiles = [];
    const iconSvg = '<svg class="svg-icon" fill="none" height="24" width="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><g class="icon--primary-color" stroke-width="1.5" fill="none" fill-rule="evenodd"><path stroke-linecap="round" stroke-linejoin="round" d="M1.037 26.316h19.491V9.29L13 1.684H1z"></path></g></svg>';
    const removeSvg = '<svg class="svg-icon" fill="none" height="20" width="20" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path class="icon--primary-color" d="M16.6 6.2L12.4 10.4L7.3 6.2L6.2 7.2L10.5 11.5L6.2 16.6L7.2 17.7L12 13.3L16.6 17.7L17.7 16.6L13.4 11.9L17.7 7.2Z"></path></svg>';
    for (const id of ["resume", "cover_letter"]) {
      const group = document.querySelector('[role="group"][aria-labelledby="upload-label-' + id + '"]');
      if (!group) continue;
      const wrapper = group.querySelector(".file-upload__wrapper");
      const buttonsHtml = wrapper.querySelector(".button-container").outerHTML;
      const listen = () => document.getElementById(id).addEventListener("change", onChange);
      if (upload === "reveals-hidden-error") {
        const hiddenError = document.createElement("p");
        hiddenError.className = "upload-error";
        hiddenError.hidden = true;
        hiddenError.textContent = "Upload failed. Try again.";
        group.append(hiddenError);
      }
      function onChange(event) {
        const file = event.currentTarget.files && event.currentTarget.files[0];
        // setUploading(true): React renders this before the change event returns.
        wrapper.querySelector(".button-container").remove();
        const bar = document.createElement("div");
        bar.setAttribute("role", "progressbar");
        bar.setAttribute("aria-valuenow", "0");
        bar.setAttribute("aria-valuemin", "0");
        bar.setAttribute("aria-valuemax", "100");
        bar.className = "file-upload__progressbar";
        bar.innerHTML = '<span style="width:0%"></span>';
        wrapper.append(bar);
        if (!file) return;
        window.__greenhouseUploads.push({ id, name: file.name, size: file.size });
        window.__greenhouseUploadFiles.push(file);
        const progress = (percent) => {
          bar.setAttribute("aria-valuenow", String(percent));
          bar.firstElementChild.style.width = percent + "%";
        };
        setTimeout(() => progress(40), Math.round(uploadMs / 3));
        setTimeout(() => { ${formEnd.uploading ?? ""} }, Math.round(uploadMs / 2));
        if (upload === "rewrites-answer") {
          setTimeout(() => {
            const first = document.getElementById("first_name");
            first.value = "Parsed From Resume";
            first.dispatchEvent(new Event("input", { bubbles: true }));
          }, Math.round(uploadMs / 2));
        }
        if (upload === "hangs") return;
        setTimeout(() => {
          if (upload === "refused") {
            bar.remove();
            wrapper.insertAdjacentHTML("afterbegin", buttonsHtml);
            listen();
            group.querySelector(".upload-label").classList.add("upload-label--error");
            const note = document.createElement("p");
            note.id = id + "-error";
            note.className = "helper-text helper-text--error";
            note.setAttribute("aria-live", "polite");
            note.textContent = "File exceeds the maximum upload size of 100MB.";
            group.append(note);
            return;
          }
          progress(100);
          // The file has gone: the chip replaces the progress bar.
          bar.remove();
          const chip = document.createElement("div");
          chip.className = "file-upload__filename";
          chip.innerHTML = iconSvg + '<p class="body body__secondary"></p><button type="button" class="icon-button icon-button--sm" aria-label="Remove file">' + removeSvg + '</button>';
          chip.querySelector("p").textContent = upload === "other-name" ? "Resume-Final-v2.docx" : file.name;
          wrapper.append(chip);
          { ${formEnd.chip ?? ""} }
          if (upload === "error-beside-name") {
            const error = document.createElement("p");
            error.setAttribute("role", "alert");
            error.textContent = "Upload failed. Try again.";
            chip.after(error);
          }
          if (upload === "reveals-hidden-error") {
            group.querySelector(".upload-error").hidden = false;
          }
          if (upload === "uploading-beside-name") {
            const busy = document.createElement("span");
            busy.textContent = "Uploading…";
            chip.append(busy);
          }
          if (upload === "touches-outside") {
            const banner = document.createElement("p");
            banner.className = "flash";
            banner.textContent = "Your file was received.";
            document.querySelector(".job-post-container").prepend(banner);
          }
        }, uploadMs);
      }
      listen();
    }
  })();`;
}

export function greenhouseApplicationHtml(options: GreenhouseFormOptions = {}): string {
  // With one of the form-end upload variants, the form ends as Greenhouse's does with Turnstile on.
  const formEnd = options.resumeWidget === "greenhouse" && FORM_END_CHANGES[options.upload ?? "completes"] !== undefined;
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
        ${formEnd
          ? `<div class="application--submit"><button type="submit" class="btn btn--pill btn__disabled" disabled aria-disabled="true" data-submit>Submit application</button></div>
        <div class="application--turnstile"></div>`
          : `<div class="application--submit"><button type="submit" class="btn btn--pill" aria-disabled="false" data-submit>Submit application</button></div>`}
      </form>
    </div>
    <script>${phoneScript(options.phoneReaction ?? "reformat", options.countryErrorOnChange ?? false)}${
      options.resumeWidget === "greenhouse"
        ? greenhouseUploadScript(options.upload ?? "completes", options.uploadMs ?? 120)
        : resumeScript(options.resumeWidget ?? "keeps")
    }${options.script ?? ""}</script>
  </body></html>`;
}
