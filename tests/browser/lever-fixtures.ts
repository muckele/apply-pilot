// A synthetic Lever application form with the markup jobs.lever.co really serves (checked against
// public Lever pages on 2026-12-18; every name, question and answer here is made up). Lever ties
// almost no question to its control: a question is the .application-label beside the field, in the
// same .application-question, with no <label for>, no fieldset and no ARIA group. The script stands
// in for Lever's own: the résumé upload fills the boxes nobody has touched, and the location box
// clears itself when it is left without a pick.

import { INSTRUMENTATION } from "./extension-fixtures";

const STAR = '<span class="required">✱</span>';

const STYLE = `<style>
  ul { list-style: none; padding: 0 }
  .application-question { position: relative; margin-bottom: 14px }
  .application-question .visible-resume-upload { position: relative; display: inline-block; padding: 8px 41px; border: 1px solid #999 }
  .application-question input.invisible-resume-upload { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0 }
  .resume-upload-failure, .resume-upload-working, .resume-upload-success { display: none }
  .dropdown-container { display: none; position: absolute }
  .dropdown-no-results, .dropdown-loading-results { display: none }
  input[type=radio], input[type=checkbox] { appearance: none; width: 17px; height: 17px; border: 1px solid #999 }
  .hidden { display: none }
</style>`;

const native = (label: string, control: string, required = false, attributes = "") =>
  `<li class="application-question"${attributes}><label><div class="application-label">${label}${required ? STAR : ""}</div><div class="application-field">${control}</div></label></li>`;

const card = (kind: string, question: string, field: string, required = false) =>
  `<li class="application-question custom-question"><div><div class="application-label full-width ${kind}"><div class="text">${question}${required ? STAR : ""}</div></div><div class="application-field full-width${required ? " required-field" : ""}">${field}</div></div></li>`;

const choices = (kind: "radio" | "checkbox", name: string, options: readonly string[], required = false) =>
  `<ul data-qa="${kind === "radio" ? "multiple-choice" : "checkboxes"}">${options.map((option) =>
    `<li><label><input type="${kind}" name="${name}" value="${option}"${required && kind === "radio" ? ' required="required"' : ""} /><span class="application-answer-alternative">${option}</span></label></li>`).join("")}</ul>`;

const dropdown = (name: string, options: readonly string[], required = false) =>
  `<div class="application-dropdown"><select name="${name}"${required ? " required" : ""}><option value="">Select...</option>${options.map((option) =>
    `<option value="${option}">${option}</option>`).join("")}</select></div>`;

const CARD = "cards[00000000-0000-4000-8000-00000000000a]";

export type LeverFormOptions = Readonly<{
  /** Options in "Which school do you attend?" (real Lever forms list about 3,000). */
  schools?: number;
  /** Extra questions, as this file's own markup. */
  extra?: string;
  /** What Lever reads out of the attached résumé. */
  parsed?: Readonly<Record<string, string>>;
}>;

export const leverCard = { card, choices, dropdown, CARD } as const;

export function leverApplicationHtml(options: LeverFormOptions = {}): string {
  const schools = Array.from({ length: options.schools ?? 3 }, (_, index) => `Synthetic University ${index + 1}`);
  return `<!doctype html><html><head><title>Synthetic Co - Synthetic Role</title>${INSTRUMENTATION}${STYLE}</head><body class="application">
    <form id="application-form" enctype="multipart/form-data" method="POST">
      <div class="section page-centered application-form"><h4>Submit your application</h4><ul>
        <li class="application-question resume"><label><div class="application-label">Resume/CV ${STAR}</div><div class="application-field"><a href="#" class="postings-btn template-btn-utility visible-resume-upload"><span class="filename"></span><span class="default-label">ATTACH RESUME/CV</span><input class="application-file-input invisible-resume-upload" data-qa="input-resume" id="resume-upload-input" name="resume" tabindex="-1" type="file"></a><span class="resume-upload-failure"><div class="resume-upload-label">Couldn't auto-read resume.</div></span><span class="resume-upload-working"><div class="resume-upload-label">Analyzing resume...</div></span><span class="resume-upload-success"><div class="resume-upload-label">Success!</div></span></div></label></li>
        ${native("Full name", '<input type="text" data-qa="name-input" name="name" required>', true)}
        <li class="application-question"><div class="application-label multiple-select">Pronouns</div><div class="application-field"><ul data-qa="candidatePronounsCheckboxes" id="candidatePronounsCheckboxes"><div class="column-wrapper"><div class="table-row">${["He/him", "She/her", "They/them"].map((option) =>
          `<li class="column"><label><input type="checkbox" name="pronouns" value="${option}" class="standardPronounsOption" /><span class="application-answer-alternative">${option}</span></label></li>`).join("")}</div></div><hr><li><label><input type="checkbox" value="Custom" id="customPronounsOption" /><span class="application-answer-alternative">Custom</span></label><input class="card-field-input" style="display:none;" id="customPronounsTextField" type="text" maxlength="40" name="pronouns" /></li></ul></div></li>
        ${native("Email", '<input name="email" data-qa="email-input" type="email" required>', true)}
        ${native("Phone ", '<input type="text" data-qa="phone-input" name="phone" required>', true)}
        ${native("Current location ", '<input class="location-input" data-qa="location-input" id="location-input" type="text" maxlength="100" name="location"><input id="selected-location" type="hidden" name="selectedLocation"><div class="dropdown-container"><div class="dropdown-results"></div><div class="dropdown-no-results">No location found. Try entering a different location</div><div class="dropdown-loading-results"><span>Loading</span></div></div>', false, ' data-qa="structured-contact-location-question"')}
        ${native("Current company ", '<input type="text" data-qa="org-input" name="org">')}
      </ul></div>
      <div class="section page-centered application-form"><h4>Links</h4><ul>
        ${native("LinkedIn URL", '<input type="text" name="urls[LinkedIn]">')}
        ${native("Other website", '<input type="text" name="urls[Other]">')}
      </ul></div>
      <div class="section page-centered application-form" data-qa="additional-cards"><h4 data-qa="card-name">A few questions</h4><input type="hidden" value="{}" name="${CARD}[baseTemplate]"><ul>
        ${card("textarea", "Why this team?", `<textarea class="card-field-input" name="${CARD}[field0]" required="required"></textarea>`, true)}
        ${card("multiple-choice", "Are you legally authorized to work in the United States?", choices("radio", `${CARD}[field1]`, ["Yes", "No"], true), true)}
        ${card("multiple-choice", "Will you now or in the future require visa sponsorship?", choices("radio", `${CARD}[field2]`, ["Yes", "No"], true), true)}
        ${card("dropdown", "I acknowledge that interviews must not be recorded.", dropdown(`${CARD}[field3]`, ["Yes, I acknowledge this.", "No, I do not acknowledge this."], true), true)}
        ${card("university", "Which school do you attend?", `<div class="application-university">${dropdown(`${CARD}[field4]`, schools)}</div>`)}
        ${card("multiple-select", "Which languages do you speak?", choices("checkbox", `${CARD}[field5]`, ["English", "Spanish"], true), true)}
        ${options.extra ?? ""}
      </ul></div>
      <div class="section eeo-section page-centered application-form" data-qa="eeo-section"><h4>Synthetic voluntary survey</h4>
        <div class="application-question"><label><div class="application-label">Gender</div><div class="application-field"><div class="application-dropdown"><select name="eeo[gender]"><option value="">Select ...</option><option value="Male">Male</option><option value="Female">Female</option><option value="Decline to self-identify">Decline to self-identify</option></select></div><ul class="eeo-expandable-description"><li><div class="eeo-option-description">${"A long synthetic note inside the same label, as Lever prints for its survey. ".repeat(16)}</div></li></ul></div></label></div>
      </div>
      <button id="hcaptchaSubmitBtn" type="submit" class="hidden"></button>
      <button id="btn-submit" type="button" class="postings-btn" data-submit>Submit application</button>
    </form>
    <script>
      (() => {
        const parsed = ${JSON.stringify(options.parsed ?? { name: "Parsed Name", email: "parsed@example.com", org: "Parsed Co", location: "Parsed City" })};
        const touched = new Set();
        const byName = (name) => document.querySelector('input[name="' + name + '"]');
        for (const name of Object.keys(parsed)) byName(name)?.addEventListener("change", () => touched.add(name));
        const upload = document.getElementById("resume-upload-input");
        const show = (selector, shown) => { document.querySelector(selector).style.display = shown ? "block" : "none"; };
        upload.addEventListener("change", () => {
          if (!upload.files.length) return;
          const button = upload.parentElement;
          button.querySelector(".filename").textContent = upload.files[0].name;
          button.querySelector(".default-label").style.display = "none";
          button.classList.add("has-file");
          show(".resume-upload-working", true);
          setTimeout(() => {
            show(".resume-upload-working", false);
            show(".resume-upload-success", true);
            for (const [name, value] of Object.entries(parsed)) {
              const input = byName(name);
              if (input && !(touched.has(name) && input.value)) input.value = value;
            }
          }, 250);
        });
        const place = document.getElementById("location-input");
        const list = document.querySelector(".dropdown-container");
        place.addEventListener("input", () => { list.style.display = "flex"; });
        place.addEventListener("blur", () => {
          if (list.style.display === "none" || list.style.display === "") return;
          list.style.display = "none";
          place.value = "";
        });
      })();
    </script>
  </body></html>`;
}
