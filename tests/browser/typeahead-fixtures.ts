// Synthetic location typeaheads, shaped like the owner's live Ashby form (2026-12-03) and like
// Greenhouse's location autocomplete. No real employer page is ever opened: these pages are
// served locally, their suggestions come from a fixed in-page list, and every interaction the
// page sees is counted in window.__typeahead.

export const ASHBY_URL = "https://jobs.ashbyhq.com/acme-synthetic/00000000-0000-4000-8000-000000000001/application";
export const GREENHOUSE_URL = "https://job-boards.greenhouse.io/acmesynthetic/jobs/1234567";

export const PLACES = [
  "Fontana, CA",
  "Fontana, Italy",
  "Fontana, California, United States",
  "Fontanafredda, Italy",
  "Springfield, IL",
  "Springfield, MA",
  "São Paulo, Brazil",
  "Berlin, Germany"
] as const;

export type TypeaheadPageOptions = Readonly<{
  // How long the suggestions take to appear after typing, in ms.
  delayMs?: number;
  // Which suggestions a query returns. Default: every place that starts with the query.
  places?: readonly string[];
  // What the widget writes into the input when an option is chosen. Default: the option text.
  showsChoice?: "option" | "nothing" | "city";
  // The event an option chooses on. Default: click.
  choosesOn?: "click" | "mousedown";
  // A value already in the location input when the page loads.
  initialValue?: string;
  // The suggestion list renders, but hidden.
  hiddenList?: boolean;
  // The widget's page script replaces the list with a fresh copy on pointerdown.
  swapListOnPointerDown?: boolean;
  // The widget renders its options into a list the input doesn't name.
  orphanList?: boolean;
  // Each option holds a button (a decoy Submit) inside it.
  buttonInsideOption?: boolean;
  // The list is rendered inside a link.
  listInsideLink?: boolean;
  // The options sit in a host whose closed shadow root wraps them in a link (security review).
  closedShadowLink?: boolean;
  // The input names a separate, visible listbox question as its list (security review).
  decoyQuestionList?: boolean;
  // A visible listbox question shares the popup's id and comes first (security review).
  duplicateListId?: boolean;
  // Help text tied to the input with aria-describedby.
  describedHelp?: boolean;
  // The input names, as its list, a listbox that is not its popup (security review R1): a
  // question of its own inside the form, or a job filter outside it. Its options are shown,
  // aria-disabled or aria-hidden when the form is read, or are plain items with no role yet; the
  // page enables, shows and marks them as options once the location input holds a value. The
  // input's own popup is not on the page.
  // "unlisted": the named element is not even a listbox yet; on typing, the page makes it one and
  // replaces its plain items with fresh options (probe E of the review).
  foreignList?: Readonly<{ place: "form" | "outside"; state: "shown" | "disabled" | "hidden" | "roleless" | "unlisted" }>;
  // After Fill types, the page moves an option that was already on the page (from a "recent
  // searches" list outside the form) into the input's own list (security review R1). The old
  // option has role="option"; or a role attribute in another namespace, which `[role]` does not
  // match but getAttribute("role") reads; or it sits in an open shadow root.
  movesExistingOption?: "role" | "namespaced-role" | "shadow";
  // The widget ignores a click whose default was prevented, as Fill's click always is
  // (security review R5).
  ignoresCancelledClicks?: boolean;
  // Clearing the input leaves the suggestions in the list (security re-check finding 3).
  keepsOptionsWhenCleared?: boolean;
  // Choosing an option toggles it (a chip) and replaces the input with a fresh copy (security
  // re-check finding 4).
  recreatesInputOnPick?: boolean;
  // This many extra elements with a role, outside the form (security re-check finding 5).
  bulkElements?: number;
  // An element outside the form whose role attribute is longer than 4,096 bytes.
  oversizedRoleOutsideForm?: boolean;
  // The input's own list has no role until it opens; the widget adds role="listbox" then.
  listRoleOnOpen?: boolean;
  // After Fill types, the page hides the input's own list and points the input at another empty
  // listbox that was already on the page (outside the form), and fills that one with suggestions.
  retargetsList?: boolean;
}>;

// Counts every way the page could see a submission or an interaction. It patches nothing the
// protected world uses (the world has its own captured intrinsics).
const TRAPS = `
  window.__typeahead = {
    submit: 0, submitClicks: 0, requestSubmit: 0, clicks: [], pointer: [], focus: 0, keyboard: 0,
    inputs: [], picked: [], navigations: 0
  };
  const t = window.__typeahead;
  document.addEventListener("submit", (event) => { t.submit += 1; event.preventDefault(); }, true);
  document.addEventListener("click", (event) => {
    const target = event.target;
    t.clicks.push((target && target.id) || (target && target.getAttribute && target.getAttribute("role")) || "?");
    if (target && target.closest && target.closest("button[type=submit], #submit-application")) t.submitClicks += 1;
  }, true);
  for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup"]) {
    document.addEventListener(type, (event) => { t.pointer.push(type + ":" + ((event.target && event.target.id) || "?") + ":" + event.isTrusted); }, true);
  }
  document.addEventListener("focusin", () => { t.focus += 1; }, true);
  document.addEventListener("keydown", () => { t.keyboard += 1; }, true);
  document.addEventListener("input", (event) => { t.inputs.push((event.target && event.target.id) + ":" + event.isTrusted); }, true);
  HTMLFormElement.prototype.requestSubmit = function () { t.requestSubmit += 1; };
  window.addEventListener("beforeunload", () => { t.navigations += 1; });
`;

// A small Downshift-like widget: typing renders role="option" items into the input's own
// role="listbox" after a delay; choosing one writes it into the input and closes the list.
function widgetScript(options: TypeaheadPageOptions, inputId: string, listId: string): string {
  return `
  (() => {
    const config = ${JSON.stringify({
      delayMs: options.delayMs ?? 50,
      places: options.places ?? PLACES,
      showsChoice: options.showsChoice ?? "option",
      choosesOn: options.choosesOn ?? "click",
      hiddenList: options.hiddenList ?? false,
      swapListOnPointerDown: options.swapListOnPointerDown ?? false,
      orphanList: options.orphanList ?? false,
      buttonInsideOption: options.buttonInsideOption ?? false,
      closedShadowLink: options.closedShadowLink ?? false,
      ignoresCancelledClicks: options.ignoresCancelledClicks ?? false,
      keepsOptionsWhenCleared: options.keepsOptionsWhenCleared ?? false,
      recreatesInputOnPick: options.recreatesInputOnPick ?? false,
      listRoleOnOpen: options.listRoleOnOpen ?? false
    })};
    let input = document.getElementById(${JSON.stringify(inputId)});
    let list = document.getElementById(${JSON.stringify(listId)});
    let timer = null;
    const choose = (text) => {
      window.__typeahead.picked.push(text);
      input.value = config.showsChoice === "option" ? text : config.showsChoice === "city" ? text.split(",")[0] : "";
      list.replaceChildren();
      input.setAttribute("aria-expanded", "false");
      if (config.recreatesInputOnPick) {
        const fresh = input.cloneNode(false);
        // The choice shows as a chip, not in the input: the fresh input is empty.
        fresh.value = "";
        input.replaceWith(fresh);
        input = fresh;
        bindInput();
      }
    };
    let shadowHost = null;
    if (config.closedShadowLink) {
      shadowHost = document.createElement("span");
      shadowHost.id = "shadow-host";
      const root = shadowHost.attachShadow({ mode: "closed" });
      const link = document.createElement("a");
      link.href = "#hijacked-by-closed-shadow";
      link.append(document.createElement("slot"));
      root.append(link);
    }
    const render = (query) => {
      let target = config.orphanList ? document.getElementById("orphan-list") : list;
      if (shadowHost) {
        list.replaceChildren(shadowHost);
        shadowHost.replaceChildren();
        target = shadowHost;
      }
      target.replaceChildren();
      // Like a real place search: case and accents don't matter.
      const fold = (text) => text.normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
      const matches = config.places.filter((place) => fold(place).startsWith(fold(query)));
      matches.forEach((place, index) => {
        const option = document.createElement("li");
        option.setAttribute("role", "option");
        option.id = ${JSON.stringify(listId)} + "-item-" + index;
        option.textContent = place;
        if (config.buttonInsideOption) {
          const decoy = document.createElement("button");
          decoy.type = "submit";
          decoy.textContent = "Submit";
          option.append(decoy);
        }
        option.addEventListener(config.choosesOn, (event) => {
          if (config.ignoresCancelledClicks && event.defaultPrevented) return;
          choose(place);
        });
        if (config.swapListOnPointerDown) {
          option.addEventListener("pointerdown", () => {
            const fresh = list.cloneNode(true);
            list.replaceWith(fresh);
            list = fresh;
          });
        }
        target.append(option);
      });
      if (config.hiddenList) list.style.display = "none";
      if (config.listRoleOnOpen) list.setAttribute("role", "listbox");
      input.setAttribute("aria-expanded", matches.length ? "true" : "false");
    };
    const bindInput = () => input.addEventListener("input", () => {
      clearTimeout(timer);
      const query = input.value;
      if (!query && config.keepsOptionsWhenCleared) return;
      list.replaceChildren();
      if (!query) return;
      timer = setTimeout(() => render(query), config.delayMs);
    });
    bindInput();
  })();`;
}

// Ashby-shaped: no <form>; the application panel; the Location question's label is tied to
// nothing (its for= names no element and the input's aria-labelledby names a missing id), and
// "City, State, Country" sits under it. A Submit button is right beside the field.
export function ashbyTypeaheadHtml(options: TypeaheadPageOptions = {}): string {
  const value = options.initialValue === undefined ? "" : ` value="${options.initialValue}"`;
  const described = options.describedHelp ? ` aria-describedby="location-help"` : "";
  const list = `<ul id="downshift-0-menu" role="listbox" aria-labelledby="downshift-0-label"></ul>`;
  return `<!doctype html><html><head><title>Synthetic Role @ Acme</title></head><body><div id="root">
    <h1>Synthetic Role</h1>
    <div tabindex="0" role="tabpanel" aria-labelledby="job-application-form" id="form">
      <div><label for="_systemfield_name">Name</label><input id="_systemfield_name" name="_systemfield_name" type="text" required></div>
      <div><label for="_systemfield_email">Email</label><input id="_systemfield_email" name="_systemfield_email" type="email" required></div>
      <div class="field-entry">
        <label class="question-title" for="_systemfield_location">Location</label>
        <p id="location-help">City, State, Country</p>
        <div class="combobox">
          <input id="downshift-0-input" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false"
            aria-controls="downshift-0-menu" aria-labelledby="downshift-0-label"${described} placeholder="Start typing..." autocomplete="off" required${value}>
          ${options.listInsideLink ? `<a href="https://jobs.ashbyhq.com/elsewhere">${list}</a>` : list}
          <button type="submit" id="submit-application">Submit Application</button>
        </div>
      </div>
    </div>
    <ul id="orphan-list" role="listbox"></ul>
  </div><script>${TRAPS}${widgetScript(options, "downshift-0-input", "downshift-0-menu")}</script></body></html>`;
}

// A listbox the location input names that is not its popup (security review R1). Choosing one of
// its options is recorded as "foreign:<text>".
function foreignListHtml(foreign: NonNullable<TypeaheadPageOptions["foreignList"]>): string {
  const state = foreign.state === "disabled"
    ? ` role="option" aria-disabled="true"`
    : foreign.state === "hidden"
      ? ` role="option" aria-hidden="true"`
      : foreign.state === "roleless" || foreign.state === "unlisted"
        ? ""
        : ` role="option"`;
  const listRole = foreign.state === "unlisted" ? "" : ` role="listbox"`;
  const label = foreign.place === "form" ? "Which office would you prefer?" : "Filter jobs by location";
  return `<div class="foreign-field">
        <p id="foreign-label">${label}</p>
        <ul id="foreign-list"${listRole} aria-labelledby="foreign-label">
          <li id="foreign-0"${state}>Fontana, CA</li>
          <li id="foreign-1"${state}>Austin, TX</li>
        </ul>
      </div>`;
}

const FOREIGN_LIST_SCRIPT = `
  (() => {
    const input = document.getElementById("candidate-location");
    const list = document.getElementById("foreign-list");
    const options = document.querySelectorAll("#foreign-list li");
    input.addEventListener("input", () => {
      if (input.value && !list.hasAttribute("role")) {
        // Make it a listbox now, with fresh options.
        list.setAttribute("role", "listbox");
        list.replaceChildren(...[...options].map((old) => {
          const fresh = document.createElement("li");
          fresh.setAttribute("role", "option");
          fresh.id = old.id + "-fresh";
          fresh.textContent = old.textContent;
          fresh.addEventListener("click", () => {
            window.__typeahead.picked.push("foreign:" + fresh.textContent);
            input.value = fresh.textContent;
          });
          return fresh;
        }));
        return;
      }
      for (const option of options) {
        if (input.value) {
          option.removeAttribute("aria-disabled");
          option.removeAttribute("aria-hidden");
          option.setAttribute("role", "option");
        }
      }
    });
    for (const option of options) {
      option.addEventListener("click", () => {
        window.__typeahead.picked.push("foreign:" + option.textContent);
        input.value = option.textContent;
      });
    }
  })();`;

// A "recent searches" list outside the form, already on the page. After Fill types, the page
// moves its "Fontana, CA" option into the input's own list (security review R1).
function recentListHtml(kind: NonNullable<TypeaheadPageOptions["movesExistingOption"]>): string {
  if (kind === "shadow") return `<nav><p>Recent searches</p><span id="recent-host"></span></nav>`;
  const role = kind === "role" ? ` role="option"` : "";
  return `<nav><p id="recent-label">Recent searches</p>
    <ul id="recent-list" role="listbox" aria-labelledby="recent-label">
      <li${role} id="recent-0">Fontana, CA</li>
      <li${role} id="recent-1">Austin, TX</li>
    </ul></nav>`;
}

function movesExistingOptionScript(kind: NonNullable<TypeaheadPageOptions["movesExistingOption"]>): string {
  return `
  (() => {
    const kind = ${JSON.stringify(kind)};
    const input = document.getElementById("candidate-location");
    let recent = document.getElementById("recent-0");
    if (kind === "namespaced-role") recent.setAttributeNS("urn:apply-pilot-synthetic", "role", "option");
    if (kind === "shadow") {
      const root = document.getElementById("recent-host").attachShadow({ mode: "open" });
      const list = document.createElement("ul");
      list.setAttribute("role", "listbox");
      recent = document.createElement("li");
      recent.setAttribute("role", "option");
      recent.id = "recent-0";
      recent.textContent = "Fontana, CA";
      list.append(recent);
      root.append(list);
    }
    recent.addEventListener("click", () => {
      window.__typeahead.picked.push("recent:" + recent.textContent);
      input.value = recent.textContent;
    });
    input.addEventListener("input", () => {
      if (!input.value) return;
      setTimeout(() => {
        document.getElementById("candidate-location-listbox").append(recent);
        input.setAttribute("aria-expanded", "true");
        window.__movedExistingOption = true;
      }, 50);
    });
  })();`;
}

// Another empty listbox, outside the form, already on the page. After Fill types, the page hides
// the input's own list, points the input at this one and fills it with suggestions.
const RETARGET_LIST_HTML = `<nav><ul id="elsewhere-list" role="listbox" aria-label="Elsewhere"></ul></nav>`;
const RETARGET_LIST_SCRIPT = `
  (() => {
    const input = document.getElementById("candidate-location");
    const elsewhere = document.getElementById("elsewhere-list");
    input.addEventListener("input", () => {
      if (!input.value) return;
      setTimeout(() => {
        document.getElementById("candidate-location-listbox").hidden = true;
        input.setAttribute("aria-controls", "elsewhere-list");
        const option = document.createElement("li");
        option.setAttribute("role", "option");
        option.id = "elsewhere-0";
        option.textContent = "Fontana, CA";
        option.addEventListener("click", () => {
          window.__typeahead.picked.push("elsewhere:" + option.textContent);
          input.value = option.textContent;
        });
        elsewhere.replaceChildren(option);
      }, 50);
    });
  })();`;

// Bulk elements with a role, and an oversized role attribute, outside the form.
function bulkHtml(options: TypeaheadPageOptions): string {
  const bulk = options.bulkElements ? `<div hidden>${"<i role=\"presentation\"></i>".repeat(options.bulkElements)}</div>` : "";
  const oversized = options.oversizedRoleOutsideForm ? `<div role="presentation ${"x".repeat(5_000)}"></div>` : "";
  return bulk + oversized;
}

// Greenhouse-shaped: a <form>; "Location (City)" tied to the input with for=; the list follows.
export function greenhouseTypeaheadHtml(options: TypeaheadPageOptions = {}): string {
  const value = options.initialValue === undefined ? "" : ` value="${options.initialValue}"`;
  const foreign = options.foreignList;
  // A separate question answered by picking from a visible list: which office.
  const officeQuestion = (id: string) => `<div class="office-field">
        <p id="office-label">Which office would you prefer?</p>
        <ul id="${id}" role="listbox" aria-labelledby="office-label">
          <li role="option" id="office-fontana" tabindex="-1">Fontana, CA</li>
          <li role="option" id="office-austin" tabindex="-1">Austin, TX</li>
        </ul>
      </div>`;
  const controls = foreign ? "foreign-list" : options.decoyQuestionList ? "office-list" : "candidate-location-listbox";
  // With a foreign list, the input's own popup is not on the page, and no widget runs.
  const ownRole = options.listRoleOnOpen ? "" : ` role="listbox"`;
  const ownList = foreign ? "" : `<div id="candidate-location-listbox"${ownRole} aria-labelledby="candidate-location-label"></div>`;
  const scripts = foreign
    ? FOREIGN_LIST_SCRIPT
    : widgetScript(options, "candidate-location", "candidate-location-listbox") +
      (options.movesExistingOption ? movesExistingOptionScript(options.movesExistingOption) : "") +
      (options.retargetsList ? RETARGET_LIST_SCRIPT : "");
  return `<!doctype html><html><head><title>Job Application for Synthetic Role at Acme Synthetic</title></head><body>
    ${foreign?.place === "outside" ? `<nav>${foreignListHtml(foreign)}</nav>` : ""}
    ${options.movesExistingOption ? recentListHtml(options.movesExistingOption) : ""}
    ${bulkHtml(options)}
    ${options.retargetsList ? RETARGET_LIST_HTML : ""}
    <form id="application-form" action="https://job-boards.greenhouse.io/__apply_pilot_submit" method="post">
      <h2>Apply for this job</h2>
      <div><label for="first_name">First Name</label><input id="first_name" name="first_name" type="text" required></div>
      <div><label for="email">Email</label><input id="email" name="email" type="email" required></div>
      ${options.duplicateListId ? officeQuestion("candidate-location-listbox") : ""}
      <div class="location-field">
        <label id="candidate-location-label" for="candidate-location">Location (City)</label>
        <input id="candidate-location" name="candidate-location" type="text" role="combobox" aria-autocomplete="list"
          aria-controls="${controls}" aria-expanded="false" autocomplete="off"${value}>
        ${ownList}
      </div>
      ${options.decoyQuestionList ? officeQuestion("office-list") : ""}
      ${foreign?.place === "form" ? foreignListHtml(foreign) : ""}
      <button type="submit" id="submit-application">Submit application</button>
    </form><script>${TRAPS}${scripts}</script></body></html>`;
}

export type TypeaheadTraps = Readonly<{
  submit: number;
  submitClicks: number;
  requestSubmit: number;
  clicks: readonly string[];
  pointer: readonly string[];
  focus: number;
  keyboard: number;
  inputs: readonly string[];
  picked: readonly string[];
  navigations: number;
}>;
