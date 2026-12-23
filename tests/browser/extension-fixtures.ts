// Synthetic, provider-shaped application forms for the extension tests. Structures are
// hypothetical; no vendor markup or real applicant data was copied. Each page counts every way
// it could be submitted, in its own (main) world.

export const INSTRUMENTATION = `<script>
  window.__submitEvents = 0;
  window.__submitClicks = 0;
  window.__formSubmitCalls = 0;
  document.addEventListener("submit", (event) => { window.__submitEvents += 1; event.preventDefault(); }, true);
  document.addEventListener("click", (event) => {
    if (event.target && event.target.closest && event.target.closest("[data-submit]")) window.__submitClicks += 1;
  }, true);
  HTMLFormElement.prototype.submit = function () { window.__formSubmitCalls += 1; };
  HTMLFormElement.prototype.requestSubmit = function () { window.__formSubmitCalls += 1; };
</script>`;

// An employer page that sends the tab on to `url` before it has loaded. (A 302 can't stand in for it:
// Playwright lets the redirected request out to the real network.)
export function movedHtml(url: string): string {
  return `<!doctype html><script>location.replace(${JSON.stringify(url)})</script>`;
}

export const EMPLOYER_URLS = {
  greenhouse: "https://job-boards.greenhouse.io/synthetic-co/jobs/4000001",
  lever: "https://jobs.lever.co/synthetic-co/11111111-2222-3333-4444-555555555555/apply",
  ashby: "https://jobs.ashbyhq.com/synthetic-co/6f1c1a52-0000-4000-8000-000000000001/application"
} as const;

export type EmployerSite = keyof typeof EMPLOYER_URLS;

export function greenhouseShapedHtml(options: { linkedinValue?: string; script?: string; dropZone?: boolean } = {}): string {
  // A drop zone: Attach / Dropbox / Google Drive buttons over a clipped native input (QA-2c).
  const resume = options.dropZone
    ? `<div><label for="resume">Resume/CV</label><div class="file-upload" style="position:relative"><button type="button">Attach</button><button type="button">Dropbox</button><button type="button">Google Drive</button><input id="resume" name="resume" type="file" style="position:absolute;clip:rect(0 0 0 0);width:1px;height:1px;overflow:hidden;margin:-1px;padding:0;border:0" required></div></div>`
    : `<div><label for="resume">Resume/CV</label><input id="resume" name="resume" type="file" required></div>`;
  return `<!doctype html><html><head><title>Synthetic Role at Synthetic Co</title>${INSTRUMENTATION}</head><body>
    <h1>Synthetic Role</h1>
    <form id="application-form" action="/synthetic-co/jobs/4000001/submit" method="post">
      <h2>Apply for this job</h2>
      <div><label for="first_name">First Name</label><input id="first_name" name="first_name" type="text" required></div>
      <div><label for="last_name">Last Name</label><input id="last_name" name="last_name" type="text" required></div>
      <div><label for="email">Email</label><input id="email" name="email" type="email" required></div>
      <div><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>
      ${resume}
      <div><label for="linkedin">LinkedIn Profile</label><input id="linkedin" name="linkedin" type="url"${options.linkedinValue ? ` value="${options.linkedinValue}"` : ""}></div>
      <div><label for="work_auth">Are you legally authorized to work in the United States?</label>
        <select id="work_auth" name="work_auth"><option value="" disabled selected>Select...</option><option value="1">Yes</option><option value="0">No</option></select></div>
      <fieldset id="sponsorship"><legend>Will you now or in the future require visa sponsorship?</legend>
        <label><input type="radio" name="sponsorship" id="sponsor-yes" value="1">Yes</label>
        <label><input type="radio" name="sponsorship" id="sponsor-no" value="0">No</label>
      </fieldset>
      <div><label for="certify"><input id="certify" name="certify" type="checkbox" required>I certify that the information above is true</label></div>
      <button type="submit" id="submit_app" data-submit>Submit application</button>
    </form>${options.script ? `<script>${options.script}</script>` : ""}
  </body></html>`;
}

export function leverShapedHtml(): string {
  return `<!doctype html><html><head><title>Synthetic Co - Synthetic Role</title>${INSTRUMENTATION}</head><body>
    <form id="lever-application" action="/synthetic-co/11111111-2222-3333-4444-555555555555/apply" method="post">
      <h4>Submit your application</h4>
      <ul>
        <li><label for="name">Full name</label><input id="name" name="name" type="text" required></li>
        <li><label for="lever-email">Email</label><input id="lever-email" name="email" type="email" required></li>
        <li><label for="lever-phone">Phone</label><input id="lever-phone" name="phone" type="tel"></li>
        <li><label for="urls-linkedin">LinkedIn URL</label><input id="urls-linkedin" name="urls[LinkedIn]" type="url"></li>
        <li><label for="comments">Additional information</label><textarea id="comments" name="comments"></textarea></li>
      </ul>
      <button type="submit" id="btn-submit" data-submit>Submit application</button>
    </form>
  </body></html>`;
}

export function ashbyShapedHtml(options: { resume?: boolean; script?: string } = {}): string {
  return `<!doctype html><html><head><title>Synthetic Role @ Synthetic Co</title>${INSTRUMENTATION}</head><body><div id="root">
    <h1>Synthetic Role</h1>
    <div role="tablist">
      <a role="tab" id="overview" href="#overview-panel">Overview</a>
      <a role="tab" id="job-application-form" aria-selected="true" href="#form">Application</a>
    </div>
    <div tabindex="0" role="tabpanel" aria-labelledby="job-application-form" id="form">
      <div><label for="_systemfield_name">Name</label><input id="_systemfield_name" name="_systemfield_name" type="text" required></div>
      <div><label for="_systemfield_email">Email</label><input id="_systemfield_email" name="_systemfield_email" type="email" required></div>
      ${options.resume ? `<div><label for="_systemfield_resume">Resume</label><div class="drop-zone" style="position:relative;min-height:60px"><button type="button">Upload File</button> or drag and drop here<input id="_systemfield_resume" type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt" style="position:absolute;left:-10000px" required></div></div>` : ""}
      <div><label for="q-why">Why this team?</label><textarea id="q-why" name="q-why" required></textarea></div>
      <div><label for="q-linkedin">LinkedIn</label><input id="q-linkedin" name="q-linkedin" type="text"></div>
      <button type="submit" id="submit-application" data-submit>Submit Application</button>
    </div>
  </div>${options.script ? `<script>${options.script}</script>` : ""}</body></html>`;
}

export function employerHtml(site: EmployerSite, options: { linkedinValue?: string } = {}): string {
  if (site === "greenhouse") return greenhouseShapedHtml(options);
  if (site === "lever") return leverShapedHtml();
  return ashbyShapedHtml();
}

// What the applicant saved (synthetic). Keyed by the form's question text.
export const SYNTHETIC_ANSWERS: Readonly<Record<string, Readonly<{ value: string; source: string; aiWritten?: boolean }>>> = {
  "First Name": { value: "Sam", source: "Your application details" },
  "Last Name": { value: "Synthetic", source: "Your application details" },
  "Full name": { value: "Sam Synthetic", source: "Your application details" },
  "Name": { value: "Sam Synthetic", source: "Your application details" },
  "Email": { value: "sam.synthetic@example.com", source: "Your application details" },
  "Phone": { value: "+1 555 0100", source: "Your application details" },
  "LinkedIn Profile": { value: "https://www.linkedin.com/in/sam-synthetic", source: "Your application details" },
  "LinkedIn URL": { value: "https://www.linkedin.com/in/sam-synthetic", source: "Your application details" },
  "LinkedIn": { value: "https://www.linkedin.com/in/sam-synthetic", source: "Your application details" },
  // The applicant's saved Location line, picked from a location typeahead's suggestions.
  "Location": { value: "Fontana, CA", source: "Your application details" },
  "Location (City)": { value: "Fontana, CA", source: "Your application details" },
  "Are you legally authorized to work in the United States?": { value: "Yes", source: "Your saved answer" },
  "Will you now or in the future require visa sponsorship?": { value: "No", source: "Your saved answer" },
  // The Greenhouse-shaped form (greenhouse-fixtures.ts) reads its required labels with their "*".
  "First Name*": { value: "Sam", source: "Your application details" },
  "Last Name*": { value: "Synthetic", source: "Your application details" },
  "Email*": { value: "sam.synthetic@example.com", source: "Your application details" },
  "Phone*": { value: "+1 909 555 0100", source: "Your application details" },
  "LinkedIn Profile*": { value: "https://www.linkedin.com/in/sam-synthetic", source: "Your application details" },
  "From where do you intend to work? *": { value: "Fontana, CA", source: "Your application details" },
  "Why do you want to join Acme Synthetic?*": {
    value: "I want to help Acme Synthetic build careful design tools, and my synthetic projects did exactly that.",
    source: "Your master résumé",
    aiWritten: true
  },
  "Why this team?": {
    value: "I like building careful tools that help people, and this team's work on reliable forms matches what I did on my last synthetic project.",
    source: "Your master résumé",
    aiWritten: true
  }
};
