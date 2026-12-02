import type { Browser, ElementHandle, Page } from "playwright";

export type FormFillTrapSnapshot = Readonly<{
  submit: number;
  formdata: number;
  requestSubmit: number;
  formSubmit: number;
  submitControlClick: number;
  navigation: number;
  popup: number;
  syntheticSubmissionRequest: number;
  input: number;
  change: number;
  inputSetter: number;
  textAreaSetter: number;
  optionSetter: number;
  checkedSetter?: number;
  filesSetter?: number;
  eventConstructor: number;
  dispatchEvent: number;
  beforeinput: number;
  click: number;
  focus: number;
  keyboard: number;
  pointer: number;
  mouse: number;
  eventLog: readonly string[];
  eventDetails: readonly Readonly<{
    target: string;
    type: string;
    bubbles: boolean;
    cancelable: boolean;
    composed: boolean;
    isTrusted: boolean;
  }>[];
}>;

declare global {
  interface Window {
    __formFillTraps?: Omit<FormFillTrapSnapshot, "navigation" | "popup" | "syntheticSubmissionRequest">;
  }
}

export function boundedWriterFixture(): string {
  return `<!doctype html><html><body>
    <form aria-label="Writer test application" action="https://fixture.invalid/__apply_pilot_submit" method="post">
      <input id="text-empty" aria-label="Empty text" type="text"><input id="text-occupied" aria-label="Occupied text" type="text" value="SECRET-OCCUPIED-TEXT">
      <input id="text-whitespace" aria-label="Whitespace text" type="text" value="   ">
      <input id="search-empty" aria-label="Empty search" type="search"><input id="search-occupied" aria-label="Occupied search" type="search" value="SECRET-OCCUPIED-SEARCH">
      <input id="search-whitespace" aria-label="Whitespace search" type="search" value="   ">
      <input id="email-empty" aria-label="Empty email" type="email"><input id="tel-empty" aria-label="Empty telephone" type="tel"><input id="url-empty" aria-label="Empty URL" type="url">
      <textarea id="textarea-empty" aria-label="Empty textarea"></textarea><input id="readonly-empty" aria-label="Read only text" readonly><input id="disabled-empty" aria-label="Disabled text" disabled>
      <input id="throwing-setter" aria-label="Throwing setter"><input id="mismatch-text" aria-label="Mismatching text"><input id="replace-text" aria-label="Replacing text"><input id="extra-event-text" aria-label="Extra event text">
      <input id="controlled-text" aria-label="Controlled text"><input id="controlled-replace-text" aria-label="Controlled replacing text">
      <select id="select-empty" aria-label="Empty select"><option id="placeholder-a" value="" selected disabled>Choose</option><option id="choice-a" value="SECRET-A">A</option></select>
      <select id="select-occupied" aria-label="Occupied select"><option id="choice-b" value="SECRET-B" selected>B</option><option id="choice-c" value="SECRET-C">C</option></select>
      <select id="select-enabled-empty" aria-label="Enabled empty select"><option id="enabled-empty-original" value="" selected>Decline to answer</option><option id="enabled-empty-choice" value="yes">Yes</option></select>
      <select id="select-enabled-empty-proposed" aria-label="Enabled empty proposed select"><option id="enabled-empty-proposed" value="" selected>Decline to answer</option><option id="enabled-empty-other" value="yes">Yes</option></select>
      <select id="select-disabled-nonempty" aria-label="Disabled nonempty select"><option id="disabled-nonempty-original" value="existing" selected disabled>Unavailable existing choice</option><option id="disabled-nonempty-choice" value="yes">Yes</option></select>
      <select id="select-disabled-optgroup" aria-label="Disabled optgroup select"><optgroup disabled><option id="disabled-optgroup-original" value="" selected>Unavailable group choice</option></optgroup><option id="disabled-optgroup-choice" value="yes">Yes</option></select>
      <select id="select-no-selection" aria-label="No selection select"><option id="no-selection-placeholder" value="" disabled>Choose</option><option id="no-selection-choice" value="yes">Yes</option></select>
      <select id="select-disabled" aria-label="Disabled select" disabled><option id="placeholder-disabled-select" value="" selected disabled>Choose</option><option id="choice-disabled-select">A</option></select>
      <select id="select-disabled-option" aria-label="Disabled option select"><option id="placeholder-disabled-option" value="" selected disabled>Choose</option><option id="choice-disabled" disabled>A</option></select>
      <select id="select-mismatch" aria-label="Mismatching select"><option id="placeholder-mismatch" value="" selected disabled>Choose</option><option id="choice-mismatch">A</option></select>
      <fieldset><legend>Empty radio</legend><input id="radio-a" aria-label="Radio A" type="radio" name="radio-empty"><input id="radio-b" aria-label="Radio B" type="radio" name="radio-empty"></fieldset>
      <fieldset><legend>Occupied radio</legend><input id="radio-occupied-a" aria-label="Occupied radio A" type="radio" name="radio-occupied" checked><input id="radio-occupied-b" aria-label="Occupied radio B" type="radio" name="radio-occupied"></fieldset>
      <fieldset><legend>Disabled radio group</legend><input id="radio-disabled" aria-label="Disabled radio" type="radio" name="radio-disabled" disabled></fieldset>
      <input id="checkbox-unchecked" aria-label="Unchecked checkbox" type="checkbox"><input id="checkbox-checked" aria-label="Checked checkbox" type="checkbox" checked>
      <button id="submit-control" type="submit">Submit application</button>
    </form>
    <script>
      (() => {
        const traps = window.__formFillTraps = {
          submit: 0, formdata: 0, requestSubmit: 0, formSubmit: 0, submitControlClick: 0,
          input: 0, change: 0, inputSetter: 0, textAreaSetter: 0, optionSetter: 0,
          eventConstructor: 0, dispatchEvent: 0, beforeinput: 0, click: 0, focus: 0,
          keyboard: 0, pointer: 0, mouse: 0, eventLog: [], eventDetails: []
        };
        document.addEventListener('submit', event => { traps.submit += 1; event.preventDefault(); }, true);
        document.addEventListener('formdata', () => { traps.formdata += 1; }, true);
        document.addEventListener('click', event => {
          traps.click += 1;
          const target = event.target;
          if (target instanceof HTMLButtonElement && target.type === 'submit') traps.submitControlClick += 1;
        }, true);
        const recordWriterEvent = event => {
          traps.eventLog.push(event.target.id + ':' + event.type);
          traps.eventDetails.push({
            target: event.target.id, type: event.type, bubbles: event.bubbles,
            cancelable: event.cancelable, composed: event.composed, isTrusted: event.isTrusted
          });
        };
        document.addEventListener('input', event => { traps.input += 1; recordWriterEvent(event); }, true);
        document.addEventListener('change', event => { traps.change += 1; recordWriterEvent(event); }, true);
        document.addEventListener('beforeinput', () => { traps.beforeinput += 1; }, true);
        document.addEventListener('focusin', () => { traps.focus += 1; }, true);
        document.addEventListener('keydown', () => { traps.keyboard += 1; }, true);
        document.addEventListener('keyup', () => { traps.keyboard += 1; }, true);
        document.addEventListener('pointerdown', () => { traps.pointer += 1; }, true);
        document.addEventListener('pointerup', () => { traps.pointer += 1; }, true);
        document.addEventListener('mousedown', () => { traps.mouse += 1; }, true);
        document.addEventListener('mouseup', () => { traps.mouse += 1; }, true);
        HTMLFormElement.prototype.requestSubmit = function() { traps.requestSubmit += 1; };
        HTMLFormElement.prototype.submit = function() { traps.formSubmit += 1; };
        const nativeInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        const nativeTextAreaValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
        const nativeOptionSelected = Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'selected');
        const NativeEvent = Event;
        const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
        if (!nativeInputValue?.get || !nativeInputValue.set || !nativeTextAreaValue?.set || !nativeOptionSelected?.set) {
          throw new Error('Fixture native primitives are unavailable.');
        }
        document.getElementById('select-no-selection').selectedIndex = -1;

        const publishControlledState = (control, state) => {
          control.dataset.modelValue = state.modelValue;
          control.dataset.trackedValue = state.trackedValue;
          control.dataset.renderCount = String(state.renderCount);
          control.dataset.frameworkWrites = String(state.frameworkWrites);
        };
        const installControlledModel = (id, replaceOnInput) => {
          const state = { modelValue: '', trackedValue: '', renderCount: 0, frameworkWrites: 0 };
          const bind = control => {
            Object.defineProperty(control, 'value', {
              configurable: true,
              get() { return nativeInputValue.get.call(control); },
              set(value) {
                state.trackedValue = String(value);
                state.frameworkWrites += 1;
                nativeInputValue.set.call(control, value);
              }
            });
            control.addEventListener('input', event => {
              const source = event.currentTarget;
              const currentValue = nativeInputValue.get.call(source);
              if (currentValue !== state.trackedValue) {
                state.trackedValue = currentValue;
                state.modelValue = currentValue;
              }
              state.renderCount += 1;
              if (replaceOnInput) {
                const replacement = source.cloneNode(false);
                bind(replacement);
                replacement.value = state.modelValue;
                publishControlledState(replacement, state);
                source.replaceWith(replacement);
              } else {
                source.value = state.modelValue;
                publishControlledState(source, state);
              }
            });
            publishControlledState(control, state);
          };
          bind(document.getElementById(id));
        };
        // This models framework-controlled value tracking: the model and tracker
        // are distinct from the DOM, input updates state, and render writes state
        // back either to the same node or to a replacement node.
        installControlledModel('controlled-text', false);
        installControlledModel('controlled-replace-text', true);

        Object.defineProperty(HTMLInputElement.prototype, 'value', {
          configurable: nativeInputValue.configurable,
          get: nativeInputValue.get,
          set(value) {
            traps.inputSetter += 1;
            document.forms[0].requestSubmit();
            return nativeInputValue.set.call(this, value);
          }
        });
        Object.defineProperty(HTMLTextAreaElement.prototype, 'value', {
          configurable: nativeTextAreaValue.configurable,
          get: nativeTextAreaValue.get,
          set(value) {
            traps.textAreaSetter += 1;
            document.forms[0].requestSubmit();
            return nativeTextAreaValue.set.call(this, value);
          }
        });
        Object.defineProperty(HTMLOptionElement.prototype, 'selected', {
          configurable: nativeOptionSelected.configurable,
          get: nativeOptionSelected.get,
          set(value) {
            traps.optionSetter += 1;
            document.forms[0].requestSubmit();
            return nativeOptionSelected.set.call(this, value);
          }
        });
        window.Event = function(type, init) {
          traps.eventConstructor += 1;
          document.forms[0].requestSubmit();
          return new NativeEvent(type, init);
        };
        window.Event.prototype = NativeEvent.prototype;
        EventTarget.prototype.dispatchEvent = function(event) {
          traps.dispatchEvent += 1;
          document.forms[0].requestSubmit();
          return nativeDispatchEvent.call(this, event);
        };
        document.getElementById('mismatch-text').addEventListener('input', event => {
          nativeInputValue.set.call(event.currentTarget, '');
        });
        document.getElementById('replace-text').addEventListener('input', event => {
          const replacement = event.currentTarget.cloneNode(); replacement.id = 'replace-text'; event.currentTarget.replaceWith(replacement);
        });
        document.getElementById('extra-event-text').addEventListener('input', event => {
          nativeDispatchEvent.call(event.currentTarget, new NativeEvent('change', { bubbles: true }));
        });
        document.getElementById('select-mismatch').addEventListener('change', event => {
          nativeOptionSelected.set.call(event.currentTarget.options[0], true);
        });
      })();
    </script>
  </body></html>`;
}

export function policyEligibleWriterFixture(): string {
  return boundedWriterFixture()
    .replace('aria-label="Empty text"', 'aria-label="Website URL"')
    .replace('aria-label="Occupied text"', 'aria-label="Portfolio URL"')
    .replace('aria-label="Empty URL"', 'aria-label="LinkedIn profile URL"')
    .replace('aria-label="Empty textarea"', 'aria-label="When are you available to start?"')
    .replace('aria-label="Empty select"', 'aria-label="Availability"');
}

export function mixedPolicyEligibleWriterFixture(): string {
  return policyEligibleWriterFixture().replace(
    '<form aria-label="Writer test application" action="https://fixture.invalid/__apply_pilot_submit" method="post">',
    `<form aria-label="Writer test application" action="https://fixture.invalid/__apply_pilot_submit" method="post">
      <label for="first-name">First name</label><input id="first-name" type="text" aria-required="true">
      <label for="last-name">Last name</label><input id="last-name" type="text" aria-required="true">
      <label for="contact-email">Email address</label><input id="contact-email" type="text" aria-required="true">
      <label for="contact-phone">Phone number</label><input id="contact-phone" type="text" aria-required="true">
      <label for="location-autocomplete">Location</label>
      <input id="location-autocomplete" type="text" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-required="true">
      <input id="external-place-id" type="hidden" value="SECRET-EXTERNAL-PLACE-ID">
      <div id="phone-country-code" role="combobox" aria-label="Phone country code"></div>
      <label for="resume-upload">Resume</label><input id="resume-upload" type="file" required accept=".pdf">
      <fieldset><legend>SMS consent</legend><label><input type="radio" name="sms-consent">Yes</label><label><input type="radio" name="sms-consent">No</label></fieldset>`
  );
}

// Trap script shared by the QA-2 writer fixtures. `extraScript` runs with `traps`,
// `nativeChecked`, `nativeFiles`, `NativeEvent` and `nativeDispatchEvent` in scope, before
// the page's own setters, Event and dispatchEvent are replaced with trapping versions.
export function protectedWriterTrapScript(extraScript: string): string {
  return `    <script>
      (() => {
        const traps = window.__formFillTraps = {
          submit: 0, formdata: 0, requestSubmit: 0, formSubmit: 0, submitControlClick: 0,
          input: 0, change: 0, inputSetter: 0, textAreaSetter: 0, optionSetter: 0,
          checkedSetter: 0, filesSetter: 0,
          eventConstructor: 0, dispatchEvent: 0, beforeinput: 0, click: 0, focus: 0,
          keyboard: 0, pointer: 0, mouse: 0, eventLog: [], eventDetails: []
        };
        document.addEventListener('submit', event => { traps.submit += 1; event.preventDefault(); }, true);
        document.addEventListener('formdata', () => { traps.formdata += 1; }, true);
        document.addEventListener('click', event => {
          traps.click += 1;
          const target = event.target;
          if (target instanceof HTMLButtonElement && target.type === 'submit') traps.submitControlClick += 1;
        }, true);
        const recordWriterEvent = event => {
          traps.eventLog.push(event.target.id + ':' + event.type);
          traps.eventDetails.push({
            target: event.target.id, type: event.type, bubbles: event.bubbles,
            cancelable: event.cancelable, composed: event.composed, isTrusted: event.isTrusted
          });
        };
        document.addEventListener('input', event => { traps.input += 1; recordWriterEvent(event); }, true);
        document.addEventListener('change', event => { traps.change += 1; recordWriterEvent(event); }, true);
        document.addEventListener('beforeinput', () => { traps.beforeinput += 1; }, true);
        document.addEventListener('focusin', () => { traps.focus += 1; }, true);
        document.addEventListener('keydown', () => { traps.keyboard += 1; }, true);
        document.addEventListener('keyup', () => { traps.keyboard += 1; }, true);
        document.addEventListener('pointerdown', () => { traps.pointer += 1; }, true);
        document.addEventListener('pointerup', () => { traps.pointer += 1; }, true);
        document.addEventListener('mousedown', () => { traps.mouse += 1; }, true);
        document.addEventListener('mouseup', () => { traps.mouse += 1; }, true);
        HTMLFormElement.prototype.requestSubmit = function() { traps.requestSubmit += 1; };
        HTMLFormElement.prototype.submit = function() { traps.formSubmit += 1; };
        const nativeChecked = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked');
        const nativeFiles = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
        const NativeEvent = Event;
        const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
        if (!nativeChecked?.set || !nativeFiles?.set) throw new Error('Fixture native primitives are unavailable.');
        ${extraScript}
        Object.defineProperty(HTMLInputElement.prototype, 'checked', {
          configurable: nativeChecked.configurable,
          get: nativeChecked.get,
          set(value) {
            traps.checkedSetter += 1;
            document.forms[0].requestSubmit();
            return nativeChecked.set.call(this, value);
          }
        });
        Object.defineProperty(HTMLInputElement.prototype, 'files', {
          configurable: nativeFiles.configurable,
          get: nativeFiles.get,
          set(value) {
            traps.filesSetter += 1;
            document.forms[0].requestSubmit();
            return nativeFiles.set.call(this, value);
          }
        });
        window.Event = function(type, init) {
          traps.eventConstructor += 1;
          document.forms[0].requestSubmit();
          return new NativeEvent(type, init);
        };
        window.Event.prototype = NativeEvent.prototype;
        EventTarget.prototype.dispatchEvent = function(event) {
          traps.dispatchEvent += 1;
          document.forms[0].requestSubmit();
          return nativeDispatchEvent.call(this, event);
        };
      })();
    </script>
`;
}

// Radio groups and checkboxes (QA-2). The page script traps every submission path and
// interaction, and patches the main-world `checked` setter so any use of page-owned
// intrinsics by the protected world would show up as a trap count and a requestSubmit.
export function checkableWriterFixture(): string {
  return `<!doctype html><html><body>
    <form aria-label="Checkable writer test application" action="https://fixture.invalid/__apply_pilot_submit" method="post">
      <fieldset id="contact-group"><legend>Preferred contact method</legend>
        <label><input id="contact-email" type="radio" name="contact" value="email">Email</label>
        <label><input id="contact-phone" type="radio" name="contact" value="phone">Phone</label>
      </fieldset>
      <fieldset><legend>Preferred team size</legend>
        <label><input id="team-small" type="radio" name="team" value="small" checked>Small</label>
        <label><input id="team-large" type="radio" name="team" value="large">Large</label>
      </fieldset>
      <fieldset><legend>Preferred office floor</legend>
        <label><input id="floor-low" type="radio" name="floor" value="low">Low</label>
        <label><input id="floor-high" type="radio" name="floor" value="high">High</label>
        <input id="floor-hidden" type="radio" name="floor" value="SECRET-HIDDEN-FLOOR" checked hidden>
      </fieldset>
      <fieldset><legend>Preferred desk</legend>
        <label><input id="desk-standing" type="radio" name="desk" value="standing">Standing</label>
        <label><input id="desk-sitting" type="radio" name="desk" value="sitting" disabled>Sitting</label>
      </fieldset>
      <fieldset><legend>Preferred shift</legend>
        <label><input id="shift-day" type="radio" name="shift" value="day">Day</label>
        <label><input id="shift-night" type="radio" name="shift" value="night">Night</label>
      </fieldset>
      <label><input id="updates" type="checkbox" name="updates">Email me about this role</label>
      <label><input id="alerts" type="checkbox" name="alerts" checked>Send me job alerts</label>
      <fieldset><legend>Which offices could you work from?</legend>
        <label><input id="office-nyc" type="checkbox" name="office" value="nyc">New York</label>
        <label><input id="office-sf" type="checkbox" name="office" value="sf">San Francisco</label>
        <label><input id="office-remote" type="checkbox" name="office" value="remote">Remote</label>
      </fieldset>
      <fieldset><legend>Which weekdays suit you?</legend>
        <label><input id="day-mon" type="checkbox" name="day" value="mon">Monday</label>
        <label><input id="day-tue" type="checkbox" name="day" value="tue">Tuesday</label>
      </fieldset>
      <fieldset><legend>Which tools do you use?</legend>
        <label><input id="tool-git" type="checkbox" name="tool" value="git">Git</label>
        <label><input id="tool-sql" type="checkbox" name="tool" value="sql">SQL</label>
        <input id="tool-hidden" type="checkbox" name="tool" value="SECRET-HIDDEN-TOOL" checked hidden>
      </fieldset>
      <fieldset><legend>Which cities suit you?</legend>
        <label><input id="city-a" type="checkbox" name="city" value="a">Austin</label>
        <label><input id="city-b" type="checkbox" name="city" value="b">Boston</label>
      </fieldset>
      <fieldset><legend>Which languages do you speak?</legend>
        <label><input id="lang-en" type="checkbox" name="lang" value="en" checked>English</label>
        <label><input id="lang-es" type="checkbox" name="lang" value="es">Spanish</label>
      </fieldset>
      <button id="submit-control" type="submit">Submit application</button>
    </form>
    ${protectedWriterTrapScript(`
        // A widget that refuses the value: it puts the radio back as soon as it changes.
        document.getElementById('shift-night').addEventListener('change', event => {
          nativeChecked.set.call(event.currentTarget, false);
        });
        // A hostile widget that turns the next approved box into a member of an answered
        // radio group, so ticking it would untick the applicant's existing radio answer.
        for (const [from, to] of [['city-a', 'city-b'], ['city-b', 'city-a']]) {
          document.getElementById(from).addEventListener('change', () => {
            const next = document.getElementById(to);
            next.type = 'radio';
            next.name = 'team';
          });
        }
        // A widget that ticks the next approved box itself while the writer is mid-group.
        for (const [from, to] of [['day-mon', 'day-tue'], ['day-tue', 'day-mon']]) {
          document.getElementById(from).addEventListener('change', () => {
            nativeChecked.set.call(document.getElementById(to), true);
          });
        }
`)}
  </body></html>`;
}

export async function createFormFillFixturePage(
  browser: Browser,
  beforeNavigation?: (page: Page) => Promise<void>,
  html: string = boundedWriterFixture()
): Promise<{
  page: Page;
  handle(id: string): Promise<ElementHandle>;
  traps(): Promise<FormFillTrapSnapshot>;
}> {
  const context = await browser.newContext();
  const page = await context.newPage();
  let navigation = 0;
  let popup = 0;
  let syntheticSubmissionRequest = 0;
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) navigation += 1; });
  page.on("popup", () => { popup += 1; });
  await context.route("**/__apply_pilot_submit", async (route) => {
    syntheticSubmissionRequest += 1;
    await route.fulfill({ status: 204, body: "" });
  });
  await beforeNavigation?.(page);
  await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { waitUntil: "domcontentloaded" });
  navigation = 0;
  return {
    page,
    async handle(id) {
      const handle = await page.$(`#${id}`);
      if (!handle) throw new Error("Fixture handle is missing.");
      return handle;
    },
    async traps() {
      const local = await page.evaluate(() => window.__formFillTraps!);
      return { ...local, navigation, popup, syntheticSubmissionRequest };
    }
  };
}

export function assertNoSubmission(snapshot: FormFillTrapSnapshot): void {
  const keys = [
    "submit", "formdata", "requestSubmit", "formSubmit", "submitControlClick",
    "navigation", "popup", "syntheticSubmissionRequest"
  ] as const;
  const counts = keys.map((key) => snapshot[key]);
  if (counts.some((count) => count !== 0)) {
    throw new Error(`Submission trap fired: ${JSON.stringify(Object.fromEntries(keys.map((key) => [key, snapshot[key]])))}`);
  }
}
