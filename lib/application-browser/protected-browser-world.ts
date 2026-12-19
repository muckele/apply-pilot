import {
  APPLICATION_FORM_AUTOCOMPLETE_VALUES,
  FORM_INSPECTION_SCHEMA_VERSION,
  FORM_INSPECTION_TEXT_LIMITS,
  MAX_CHOICES_PER_FIELD,
  MAX_CHOICES_TOTAL,
  MAX_FIELDS_TOTAL,
  MAX_FORMS,
  MAX_SECTIONS_PER_FORM
} from "@/lib/application-runs/form-inspection";
import {
  FILL_CHIP_CHECKS,
  FILL_DOCUMENT_FILE_NAME_MAX_LENGTH,
  FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE
} from "@/lib/application-runs/fill-document-delivery";

export const PROTECTED_BROWSER_CAPABILITY_PROPERTY = "__applyPilotProtectedBrowserCapabilityV2";

export const PROTECTED_BROWSER_OPERATION_WORK_LIMIT = 131_072;

export const PROTECTED_BROWSER_CAPABILITY_METHODS = [
  "handshake",
  "extract",
  "sealCandidateWriterTargets",
  "verifyCandidate",
  "writeCandidateField",
  "disposeCandidate",
  "snapshot",
  "waitForChange",
  "dispose"
] as const;

export const PROTECTED_WRITABLE_FIELD_TYPES = [
  "TEXT",
  "EMAIL",
  "TEL",
  "URL",
  "TEXTAREA",
  "SELECT_ONE",
  "RADIO_GROUP",
  "CHECKBOX_BOOLEAN",
  "CHECKBOX_GROUP",
  "FILE_UPLOAD"
] as const;

// A checkbox-group proposal names at most this many options (the answer-packet limit).
const PROTECTED_MAX_CHECKBOX_GROUP_OPTION_KEYS = 20;

// D-J attachments: the approved résumé or cover letter, rendered as DOCX by the server.
export const PROTECTED_MAX_ATTACHMENT_BYTES = 2 * 1_024 * 1_024;
export const PROTECTED_ATTACHMENT_MEDIA_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// Attachments are named after the applicant: "<First>-<Last>-Resume.docx",
// "<First>-<Last>-Cover-Letter.docx", or the plain suffix with no confirmed name. The world
// checks the one strict pattern the server, the companion and the extension share (anchored,
// ASCII letters and digits in hyphen-separated runs of at most 80 characters, then one of the
// two fixed suffixes). The no-submit policy test pins its exact text.
export const PROTECTED_ATTACHMENT_FILE_NAME_PATTERN = FILL_DOCUMENT_FILE_NAME_PATTERN_SOURCE;
export const PROTECTED_ATTACHMENT_FILE_NAME_MAX_LENGTH = FILL_DOCUMENT_FILE_NAME_MAX_LENGTH;

// The location typeahead (owner's grant, 2026-12-03). Fill types the saved city into an ARIA
// combobox text input, waits for that input's own suggestion list, and activates the one option
// whose text matches the saved location. Waits are bounded and driven by the page's mutations.
export const PROTECTED_TYPEAHEAD_OPTION_WAIT_MS = 5_000;
export const PROTECTED_TYPEAHEAD_CONFIRM_WAIT_MS = 2_000;
// The longest a caller ever needs to keep asking: both waits, plus slack for its own polling.
export const PROTECTED_TYPEAHEAD_MAX_MS =
  PROTECTED_TYPEAHEAD_OPTION_WAIT_MS + PROTECTED_TYPEAHEAD_CONFIRM_WAIT_MS + 1_000;
// Greenhouse's react-select dropdowns (the owner's grant, "Yes, build all four", 2026-12-03) use
// the same waits: up to PROTECTED_TYPEAHEAD_OPTION_WAIT_MS for the dropdown's own list and the
// one matching option, then up to PROTECTED_TYPEAHEAD_CONFIRM_WAIT_MS for the dropdown to show the
// pick. Leaving the field, Fill closes the list it opened and waits at most this long for it to
// close. All three fit inside PROTECTED_TYPEAHEAD_MAX_MS.
export const PROTECTED_SELECT_CLOSE_WAIT_MS = 500;
// Greenhouse's upload widget (owner, "Yes, build both", 2026-12-04): after Fill attaches the file,
// the widget swaps its input for a progress bar, uploads the file and then shows a chip with the
// file's name. Fill waits at most this long, from the write, for that chip. It fits inside
// PROTECTED_TYPEAHEAD_MAX_MS, which bounds every caller's PENDING loop.
export const PROTECTED_ATTACHMENT_SHOWN_WAIT_MS = 7_000;
// Before a file write, the page settles (2026-12-04, after the Figma run's false failure): an earlier
// answer's widget may still be reacting (a location search's reload, a phone widget that formats
// late), and the chip rule counts any such change during the upload against the file. Fill writes
// the file once the page has made no DOM change and fired no input or change event for this long,
// or once it has waited this long in all; then the chip rule judges as before.
export const PROTECTED_ATTACHMENT_SETTLE_QUIET_MS = 500;
export const PROTECTED_ATTACHMENT_SETTLE_MAX_MS = 3_000;
// The longest a caller ever needs to keep asking about a file write: the settling, the wait for the
// chip, and slack for its own polling.
export const PROTECTED_ATTACHMENT_MAX_MS =
  PROTECTED_ATTACHMENT_SETTLE_MAX_MS + PROTECTED_ATTACHMENT_SHOWN_WAIT_MS + 1_000;
// Why a file write the chip rule judged was not counted as filled, for the server's step record
// and the side panel's developer details: a closed code, never page text.
// - OUTSIDE_CHANGE_HEAD / _WIDGET / _FORM / _PAGE: a DOM change outside the file's own group, in the
//   document's <head>, inside another field's own widget, elsewhere in the form, or elsewhere on
//   the page;
// - OUTSIDE_EVENT: a page input or change event outside the group;
// - NEW_TEXT: new shown text beside the name; BUSY: a progress bar, alert, aria-busy or aria-invalid;
// - NAME_NOT_SHOWN: the group never showed the file's name before the deadline;
// - READING_CHANGED: the form reads differently (beyond the file field leaving it);
// - APPLICANT: the applicant's own hand on the page; CANDIDATE_LOST: the form Fill read is gone;
// - WORK_BUDGET: the world ran out of its work budget.
// The one list lives with the sent-document record that keeps it (fill-document-delivery.ts).
export const PROTECTED_CHIP_CHECKS = FILL_CHIP_CHECKS;
// A suggestion list longer than this is never searched: no unique match is trusted in it.
const PROTECTED_TYPEAHEAD_MAX_OPTIONS = 100;
// Before typing, Fill records every element on the page (see typeaheadPageElements). A page with
// more elements than this is no page Fill types a location into.
const PROTECTED_TYPEAHEAD_MAX_PAGE_ELEMENTS = 50_000;
// Comparison only: a place's other common names, lower-case ASCII as the world normalizes them.
// "CA" and "California" are the same region, "USA" and "United States" the same country.
export const PROTECTED_PLACE_ALIASES: ReadonlyArray<readonly [string, string]> = [
  ["al", "alabama"], ["ak", "alaska"], ["az", "arizona"], ["ar", "arkansas"], ["ca", "california"],
  ["co", "colorado"], ["ct", "connecticut"], ["de", "delaware"], ["fl", "florida"], ["ga", "georgia"],
  ["hi", "hawaii"], ["id", "idaho"], ["il", "illinois"], ["in", "indiana"], ["ia", "iowa"],
  ["ks", "kansas"], ["ky", "kentucky"], ["la", "louisiana"], ["me", "maine"], ["md", "maryland"],
  ["ma", "massachusetts"], ["mi", "michigan"], ["mn", "minnesota"], ["ms", "mississippi"],
  ["mo", "missouri"], ["mt", "montana"], ["ne", "nebraska"], ["nv", "nevada"], ["nh", "new hampshire"],
  ["nj", "new jersey"], ["nm", "new mexico"], ["ny", "new york"], ["nc", "north carolina"],
  ["nd", "north dakota"], ["oh", "ohio"], ["ok", "oklahoma"], ["or", "oregon"], ["pa", "pennsylvania"],
  ["ri", "rhode island"], ["sc", "south carolina"], ["sd", "south dakota"], ["tn", "tennessee"],
  ["tx", "texas"], ["ut", "utah"], ["vt", "vermont"], ["va", "virginia"], ["wa", "washington"],
  ["wv", "west virginia"], ["wi", "wisconsin"], ["wy", "wyoming"], ["dc", "district of columbia"],
  ["ab", "alberta"], ["bc", "british columbia"], ["mb", "manitoba"], ["nb", "new brunswick"],
  ["nl", "newfoundland and labrador"], ["ns", "nova scotia"], ["nt", "northwest territories"],
  ["nu", "nunavut"], ["on", "ontario"], ["pe", "prince edward island"], ["qc", "quebec"],
  ["sk", "saskatchewan"], ["yt", "yukon"],
  ["us", "united states"], ["u s", "united states"], ["usa", "united states"], ["u s a", "united states"],
  ["united states of america", "united states"],
  ["uk", "united kingdom"], ["u k", "united kingdom"], ["gb", "united kingdom"], ["great britain", "united kingdom"]
];

const PROTECTED_WORLD_LIMITS = {
  schemaVersion: FORM_INSPECTION_SCHEMA_VERSION,
  maxForms: MAX_FORMS,
  maxSectionsPerForm: MAX_SECTIONS_PER_FORM,
  maxFieldsTotal: MAX_FIELDS_TOTAL,
  maxChoicesPerField: MAX_CHOICES_PER_FIELD,
  maxChoicesTotal: MAX_CHOICES_TOTAL,
  text: FORM_INSPECTION_TEXT_LIMITS,
  autocomplete: APPLICATION_FORM_AUTOCOMPLETE_VALUES,
  writableFieldTypes: PROTECTED_WRITABLE_FIELD_TYPES,
  maxCheckboxGroupOptionKeys: PROTECTED_MAX_CHECKBOX_GROUP_OPTION_KEYS,
  maxAttachmentBytes: PROTECTED_MAX_ATTACHMENT_BYTES,
  attachmentMediaType: PROTECTED_ATTACHMENT_MEDIA_TYPE,
  attachmentFileNamePattern: PROTECTED_ATTACHMENT_FILE_NAME_PATTERN,
  attachmentFileNameMaxLength: PROTECTED_ATTACHMENT_FILE_NAME_MAX_LENGTH,
  typeaheadOptionWaitMs: PROTECTED_TYPEAHEAD_OPTION_WAIT_MS,
  typeaheadConfirmWaitMs: PROTECTED_TYPEAHEAD_CONFIRM_WAIT_MS,
  selectCloseWaitMs: PROTECTED_SELECT_CLOSE_WAIT_MS,
  attachmentShownWaitMs: PROTECTED_ATTACHMENT_SHOWN_WAIT_MS,
  attachmentSettleQuietMs: PROTECTED_ATTACHMENT_SETTLE_QUIET_MS,
  attachmentSettleMaxMs: PROTECTED_ATTACHMENT_SETTLE_MAX_MS,
  typeaheadMaxOptions: PROTECTED_TYPEAHEAD_MAX_OPTIONS,
  typeaheadMaxPageElements: PROTECTED_TYPEAHEAD_MAX_PAGE_ELEMENTS,
  placeAliases: PROTECTED_PLACE_ALIASES,
  operationWorkLimit: PROTECTED_BROWSER_OPERATION_WORK_LIMIT
} as const;

function installProtectedBrowserWorld(input: Readonly<{
  property: string;
  methods: readonly string[];
  limits: typeof PROTECTED_WORLD_LIMITS;
}>): void {
  try {
    if (globalThis.window !== globalThis.top) return;

    const protectedWindow = globalThis.window;
    const NativeError = Error;
    const NativeElement = Element;
    const NativeNode = Node;
    const NativeShadowRoot = ShadowRoot;
    const NativeMutationObserver = MutationObserver;
    const NativeHTMLInputElement = HTMLInputElement;
    const NativeHTMLTextAreaElement = HTMLTextAreaElement;
    const NativeHTMLSelectElement = HTMLSelectElement;
    const NativeHTMLOptionElement = HTMLOptionElement;
    const NativeHTMLFormElement = HTMLFormElement;
    const NativeHTMLButtonElement = HTMLButtonElement;
    const NativeEvent = Event;
    // The location typeahead's one activation (pointerdown, mousedown, mouseup, click) on the
    // one matching option. Nothing else is ever sent a pointer or mouse event.
    const NativeMouseEvent = MouseEvent;
    const NativePointerEvent = PointerEvent;
    // A react-select dropdown's keys, on its own input only: ArrowDown (keydown, keyup) opens its
    // list, Escape (keydown, keyup) closes the list Fill opened. Never Enter, never anywhere else.
    const NativeKeyboardEvent = KeyboardEvent;
    const nativeNow = Date.now;
    const NativeFile = File;
    const NativeDataTransfer = DataTransfer;
    const NativeUint8Array = Uint8Array;
    const NativeUint32Array = Uint32Array;
    const nativeAtob = atob;
    const nativeApply = Reflect.apply;
    const nativeCreate = Object.create;
    const nativeDefineProperty = Object.defineProperty;
    const nativeFreeze = Object.freeze;
    const nativeGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
    const nativeKeys = Object.keys;
    const nativeStringify = JSON.stringify;
    const nativeObserve = NativeMutationObserver.prototype.observe;
    const nativeTakeRecords = NativeMutationObserver.prototype.takeRecords;
    const nativeDisconnect = NativeMutationObserver.prototype.disconnect;
    const nativeAddEventListener = EventTarget.prototype.addEventListener;
    const nativeRemoveEventListener = EventTarget.prototype.removeEventListener;
    const nativeComposedPath = Event.prototype.composedPath;
    const nativePreventDefault = Event.prototype.preventDefault;
    const nativeDispatchEvent = EventTarget.prototype.dispatchEvent;
    const nativeMatches = Element.prototype.matches;
    const inputValueDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "value");
    const inputReadOnlyDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "readOnly");
    const inputDisabledDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "disabled");
    const inputTypeDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "type");
    const inputCheckedDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "checked");
    const inputFilesDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "files");
    const inputMultipleDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLInputElement.prototype, "multiple");
    const dataTransferItemsDescriptor = nativeGetOwnPropertyDescriptor(NativeDataTransfer.prototype, "items");
    const dataTransferFilesDescriptor = nativeGetOwnPropertyDescriptor(NativeDataTransfer.prototype, "files");
    const fileListLengthDescriptor = nativeGetOwnPropertyDescriptor(FileList.prototype, "length");
    const nativeFileListItem = FileList.prototype.item;
    const nativeDataTransferItemListAdd = DataTransferItemList.prototype.add;
    // A form's named controls can shadow `form.elements`, and named elements can shadow
    // `document.forms`; the prototype getters cannot be shadowed.
    const formElementsDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLFormElement.prototype, "elements");
    const documentFormsDescriptor = nativeGetOwnPropertyDescriptor(Document.prototype, "forms");
    const textAreaValueDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLTextAreaElement.prototype, "value");
    const textAreaReadOnlyDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLTextAreaElement.prototype, "readOnly");
    const textAreaDisabledDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLTextAreaElement.prototype, "disabled");
    const selectMultipleDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLSelectElement.prototype, "multiple");
    const selectDisabledDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLSelectElement.prototype, "disabled");
    const optionSelectedDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLOptionElement.prototype, "selected");
    const optionValueDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLOptionElement.prototype, "value");
    const optionDisabledDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLOptionElement.prototype, "disabled");
    // The chip rule's Submit and silent-box exceptions (submitButtonState, silentBox): a <button>'s
    // type as HTML reads it (a missing, empty or invalid type is "submit") and its own disabled
    // state, and an element's ::before and ::after content.
    const buttonTypeDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLButtonElement.prototype, "type");
    const buttonDisabledDescriptor = nativeGetOwnPropertyDescriptor(NativeHTMLButtonElement.prototype, "disabled");
    const nativeGetComputedStyle = protectedWindow.getComputedStyle;
    if (
      typeof inputValueDescriptor?.get !== "function" ||
      typeof inputValueDescriptor.set !== "function" ||
      typeof inputReadOnlyDescriptor?.get !== "function" ||
      typeof inputDisabledDescriptor?.get !== "function" ||
      typeof inputTypeDescriptor?.get !== "function" ||
      typeof inputCheckedDescriptor?.get !== "function" ||
      typeof inputCheckedDescriptor.set !== "function" ||
      typeof inputFilesDescriptor?.get !== "function" ||
      typeof inputFilesDescriptor.set !== "function" ||
      typeof inputMultipleDescriptor?.get !== "function" ||
      typeof dataTransferItemsDescriptor?.get !== "function" ||
      typeof dataTransferFilesDescriptor?.get !== "function" ||
      typeof fileListLengthDescriptor?.get !== "function" ||
      typeof nativeFileListItem !== "function" ||
      typeof nativeDataTransferItemListAdd !== "function" ||
      typeof nativeAtob !== "function" ||
      typeof formElementsDescriptor?.get !== "function" ||
      typeof documentFormsDescriptor?.get !== "function" ||
      typeof textAreaValueDescriptor?.get !== "function" ||
      typeof textAreaValueDescriptor.set !== "function" ||
      typeof textAreaReadOnlyDescriptor?.get !== "function" ||
      typeof textAreaDisabledDescriptor?.get !== "function" ||
      typeof selectMultipleDescriptor?.get !== "function" ||
      typeof selectDisabledDescriptor?.get !== "function" ||
      typeof optionSelectedDescriptor?.get !== "function" ||
      typeof optionSelectedDescriptor.set !== "function" ||
      typeof optionValueDescriptor?.get !== "function" ||
      typeof optionDisabledDescriptor?.get !== "function" ||
      typeof buttonTypeDescriptor?.get !== "function" ||
      typeof buttonDisabledDescriptor?.get !== "function" ||
      typeof nativeGetComputedStyle !== "function" ||
      typeof nativeDispatchEvent !== "function" ||
      typeof nativeMatches !== "function" ||
      typeof NativeMouseEvent !== "function" ||
      typeof NativePointerEvent !== "function" ||
      typeof NativeKeyboardEvent !== "function" ||
      typeof nativeNow !== "function" ||
      typeof nativePreventDefault !== "function"
    ) throw new NativeError("required protected writer intrinsics are unavailable");
    const nativeInputValueGet = inputValueDescriptor.get;
    const nativeInputValueSet = inputValueDescriptor.set;
    const nativeInputReadOnlyGet = inputReadOnlyDescriptor.get;
    const nativeInputDisabledGet = inputDisabledDescriptor.get;
    const nativeInputTypeGet = inputTypeDescriptor.get;
    const nativeInputCheckedGet = inputCheckedDescriptor.get;
    const nativeInputCheckedSet = inputCheckedDescriptor.set;
    const nativeInputFilesGet = inputFilesDescriptor.get;
    const nativeInputFilesSet = inputFilesDescriptor.set;
    const nativeInputMultipleGet = inputMultipleDescriptor.get;
    const nativeDataTransferItemsGet = dataTransferItemsDescriptor.get;
    const nativeDataTransferFilesGet = dataTransferFilesDescriptor.get;
    const nativeFileListLengthGet = fileListLengthDescriptor.get;
    const nativeFormElementsGet = formElementsDescriptor.get;
    const nativeDocumentFormsGet = documentFormsDescriptor.get;
    const nativeTextAreaValueGet = textAreaValueDescriptor.get;
    const nativeTextAreaValueSet = textAreaValueDescriptor.set;
    const nativeTextAreaReadOnlyGet = textAreaReadOnlyDescriptor.get;
    const nativeTextAreaDisabledGet = textAreaDisabledDescriptor.get;
    const nativeSelectMultipleGet = selectMultipleDescriptor.get;
    const nativeSelectDisabledGet = selectDisabledDescriptor.get;
    const nativeOptionSelectedGet = optionSelectedDescriptor.get;
    const nativeOptionSelectedSet = optionSelectedDescriptor.set;
    const nativeOptionValueGet = optionValueDescriptor.get;
    const nativeOptionDisabledGet = optionDisabledDescriptor.get;
    const nativeButtonTypeGet = buttonTypeDescriptor.get;
    const nativeButtonDisabledGet = buttonDisabledDescriptor.get;
    const limits = input.limits;
    // Compiled once at install; a pattern that does not compile exposes no capability.
    const attachmentFileNamePattern = new RegExp(limits.attachmentFileNamePattern, "u");
    type ProtectedWriterFieldType = (typeof limits.writableFieldTypes)[number];
    const classifyNativeWriterFieldType = [(
      control: Element,
      inputType: string | null,
      selectMultiple: boolean | null,
      customCombobox: boolean
    ): ProtectedWriterFieldType | null => {
      if (customCombobox) return null;
      if (control instanceof NativeHTMLInputElement) {
        switch (inputType?.toLowerCase()) {
          case "text":
          case "search":
            return "TEXT";
          case "email":
            return "EMAIL";
          case "tel":
            return "TEL";
          case "url":
            return "URL";
          default:
            return null;
        }
      }
      if (control instanceof NativeHTMLTextAreaElement) return "TEXTAREA";
      if (control instanceof NativeHTMLSelectElement && selectMultiple === false) return "SELECT_ONE";
      return null;
    }][0];
    // One document plus the existing form/field/choice capacity: 1,205 total
    // roots. This shared retention budget does not add shadow control support.
    const maxObservationRoots = 1 + limits.maxForms + limits.maxFieldsTotal + limits.maxChoicesTotal;
    const methodNames = nativeFreeze([...input.methods]);
    const errorCodes = nativeFreeze([
      "FORM_STRUCTURE_UNSUPPORTED",
      "FORM_INSPECTION_OVERSIZE",
      "FORM_INSPECTION_INVALID",
      "EMPLOYER_AUTH_REQUIRED_UNSUPPORTED"
    ]);
    type ErrorCode =
      | "FORM_STRUCTURE_UNSUPPORTED"
      | "FORM_INSPECTION_OVERSIZE"
      | "FORM_INSPECTION_INVALID"
      | "EMPLOYER_AUTH_REQUIRED_UNSUPPORTED";
    type WorkBudget = { remaining: number };
    type OperationContext = {
      work: WorkBudget;
      roleTokens: WeakMap<Element, readonly string[]>;
      customElementNames: WeakMap<Element, boolean>;
      stylesheetRelationships: WeakMap<HTMLLinkElement, boolean>;
      contentEditableStates: WeakMap<HTMLElement, boolean>;
    };
    const safeErrorPrefix = "__APPLY_PILOT_SAFE_FORM_INSPECTION__";
    const workErrorMessage = safeErrorPrefix + "WORK_BUDGET_EXHAUSTED";
    const fail = [(code: ErrorCode): never => {
      throw new NativeError(safeErrorPrefix + code);
    }][0];
    const operationContext = [(): OperationContext => ({
      work: { remaining: limits.operationWorkLimit },
      roleTokens: new WeakMap<Element, readonly string[]>(),
      customElementNames: new WeakMap<Element, boolean>(),
      stylesheetRelationships: new WeakMap<HTMLLinkElement, boolean>(),
      contentEditableStates: new WeakMap<HTMLElement, boolean>()
    })][0];
    const charge = [(context: OperationContext, amount = 1): void => {
      if (!Number.isSafeInteger(amount) || amount < 0 || context.work.remaining < amount) {
        throw new NativeError(workErrorMessage);
      }
      context.work.remaining -= amount;
    }][0];
    const chargeString = [(context: OperationContext, value: string): void => {
      charge(context, value.length);
    }][0];
    const isWorkExhaustion = [(error: unknown): boolean =>
      error instanceof NativeError && error.message.includes(workErrorMessage)
    ][0];
    const roleEncoder = new TextEncoder();
    const emptyRoleTokens = nativeFreeze([] as string[]);
    const roleTokens = [(context: OperationContext, element: Element): readonly string[] => {
      const cached = context.roleTokens.get(element);
      if (cached) return cached;
      const raw = element.getAttribute("role");
      if (raw === null) {
        context.roleTokens.set(element, emptyRoleTokens);
        return emptyRoleTokens;
      }
      if (raw.length > 4_096 || roleEncoder.encode(raw).byteLength > 4_096) {
        fail("FORM_INSPECTION_OVERSIZE");
      }
      const parsed: string[] = [];
      for (const token of raw.trim().toLowerCase().split(/\s+/u)) {
        if (!token) continue;
        charge(context);
        parsed.push(token);
      }
      const frozen = nativeFreeze(parsed);
      context.roleTokens.set(element, frozen);
      return frozen;
    }][0];
    const hasRole = [(context: OperationContext, element: Element, role: string): boolean =>
      roleTokens(context, element).includes(role)
    ][0];
    const ariaTokenFor = [(context: OperationContext, element: Element, name: string): string | null => {
      const raw = element.getAttribute(name);
      if (raw === null) return null;
      if (raw.length > 4_096 || roleEncoder.encode(raw).byteLength > 4_096) {
        fail("FORM_INSPECTION_OVERSIZE");
      }
      chargeString(context, raw);
      const token = raw.trim().toLowerCase();
      return token.length > 0 ? token : null;
    }][0];
    // Lever's hosted application pages. Their markup ties almost no question to its control, so on
    // these hosts only the reader uses Lever's own question boxes (leverQuestion), and the writer
    // sends the change event Lever's own script listens for.
    const isLeverPage = [(): boolean => {
      const location = protectedWindow.location;
      return location.protocol === "https:" &&
        (location.hostname === "jobs.lever.co" || location.hostname === "jobs.eu.lever.co");
    }][0];
    const reportedRequired = [(context: OperationContext, element: Element): boolean =>
      element.hasAttribute("required") || ariaTokenFor(context, element, "aria-required") === "true"][0];
    const isNativeCustomCombobox = [(context: OperationContext, element: Element): boolean => {
      if (!(element instanceof NativeHTMLInputElement)) return false;
      const ariaAutocomplete = ariaTokenFor(context, element, "aria-autocomplete");
      return hasRole(context, element, "combobox") ||
        ariaAutocomplete === "list" ||
        ariaAutocomplete === "both" ||
        ariaTokenFor(context, element, "aria-haspopup") === "listbox";
    }][0];
    // The location typeahead: a native text or search input that is an ARIA combobox with a list
    // (role="combobox", or aria-autocomplete "list" or "both"), names its suggestion list
    // (aria-controls or aria-owns) and can be typed into. Any other combobox stays an
    // unsupported custom combobox. `inputType` is the caller's type read, so the writer can use
    // its sealed native getter.
    const isTypeaheadInput = [(
      context: OperationContext,
      element: Element,
      inputType: (input: HTMLInputElement) => string
    ): boolean => {
      if (!(element instanceof NativeHTMLInputElement)) return false;
      const kind = inputType(element).toLowerCase();
      if (kind !== "text" && kind !== "search") return false;
      const autocomplete = ariaTokenFor(context, element, "aria-autocomplete");
      if (!hasRole(context, element, "combobox") && autocomplete !== "list" && autocomplete !== "both") return false;
      if (element.hasAttribute("readonly")) return false;
      return ariaTokenFor(context, element, "aria-controls") !== null ||
        ariaTokenFor(context, element, "aria-owns") !== null;
    }][0];
    const placeAliasCanonical = new Map<string, string>(limits.placeAliases);
    // A place as comparable parts: accents and case dropped, each comma-separated part reduced to
    // ASCII letters and digits with single spaces, and another common name for the same place
    // replaced by one name ("CA" is "california", "USA" is "united states"). Text longer than a
    // place, or a part with nothing left to compare (a name in another script), has no parts, so
    // it never matches.
    const placeParts = [(context: OperationContext, text: string): string[] => {
      if (text.length > 300) return [];
      chargeString(context, text);
      const parts: string[] = [];
      for (const raw of text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().split(",")) {
        charge(context);
        if (raw.trim().length === 0) continue;
        const part = raw.replace(/[^a-z0-9]+/gu, " ").trim();
        if (!part) return [];
        parts.push(placeAliasCanonical.get(part) ?? part);
      }
      return parts;
    }][0];
    const samePlaceParts = [(left: readonly string[], right: readonly string[]): boolean =>
      left.length === right.length && left.every((part, index) => part === right[index])][0];
    // Laid out and shown, in this document's own tree (no shadow root), nothing hiding it.
    const isRenderedElement = [(context: OperationContext, element: Element): boolean => {
      if (!element.isConnected) return false;
      let last: Element | null = null;
      for (let current: Element | null = element; current; current = current.parentElement) {
        charge(context);
        if (
          current.hasAttribute("hidden") ||
          current.hasAttribute("inert") ||
          ariaTokenFor(context, current, "aria-hidden") === "true"
        ) return false;
        const style = getComputedStyle(current);
        if (
          style.display === "none" ||
          style.visibility === "hidden" ||
          style.visibility === "collapse" ||
          Number.parseFloat(style.opacity) === 0
        ) return false;
        last = current;
      }
      return last === document.documentElement && element.getClientRects().length > 0;
    }][0];
    // The input's own suggestion list: the one role="listbox" element it controls or owns
    // (aria-controls, aria-owns). Its id must be the only element with that id, no other element
    // may name it, and it is never a multi-select list. None, or more than one, is no list.
    const typeaheadListbox = [(context: OperationContext, input: HTMLInputElement): Element | null => {
      const found = new Set<Element>();
      for (const name of ["aria-controls", "aria-owns"]) {
        const raw = input.getAttribute(name);
        if (raw === null) continue;
        if (raw.length > 1_024) return null;
        chargeString(context, raw);
        const ids = raw.trim().split(/\s+/u);
        if (ids.length > 8) return null;
        for (const id of ids) {
          if (!id) continue;
          charge(context);
          chargeString(context, id);
          const element = document.getElementById(id);
          if (!element || !hasRole(context, element, "listbox")) continue;
          const escaped = CSS.escape(id);
          const sameId = document.querySelectorAll(`[id="${escaped}"]`);
          if (sameId.length !== 1) return null;
          // Besides the input, only a plain toggle button (the combobox's own "open" button) may
          // name the list. Another field naming it means it is not this input's popup.
          const naming = document.querySelectorAll(`[aria-controls~="${escaped}"], [aria-owns~="${escaped}"]`);
          charge(context, naming.length);
          for (const namer of naming) {
            charge(context);
            if (namer === input) continue;
            if (!(namer instanceof HTMLButtonElement) || (namer.getAttribute("type") ?? "").toLowerCase() !== "button") return null;
          }
          found.add(element);
        }
      }
      if (found.size !== 1) return null;
      for (const listbox of found) {
        if (listbox.contains(input) || ariaTokenFor(context, listbox, "aria-multiselectable") === "true") return null;
        return listbox;
      }
      return null;
    }][0];
    // An option's own visible text, read node by node. Too long to be a place is no text.
    const typeaheadOptionText = [(context: OperationContext, option: Element): string | null => {
      const walker = document.createTreeWalker(option, NodeFilter.SHOW_TEXT);
      let text = "";
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        let excluded = false;
        for (let parent = node.parentElement; parent && parent !== option; parent = parent.parentElement) {
          charge(context);
          if (parent.matches("script,style,template")) {
            excluded = true;
            break;
          }
        }
        if (excluded) continue;
        text += node.nodeValue ?? "";
        if (text.length > 300) return null;
      }
      return text;
    }][0];
    type TypeaheadOption = Readonly<{ option: Element; parts: readonly string[] }>;
    // The list's shown, enabled options. A list longer than the limit is not searched at all.
    const typeaheadOptions = [(context: OperationContext, listbox: Element): TypeaheadOption[] | null => {
      if (!isRenderedElement(context, listbox)) return [];
      const options: TypeaheadOption[] = [];
      const walker = document.createTreeWalker(listbox, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        if (!(node instanceof NativeElement) || !hasRole(context, node, "option")) continue;
        if (ariaTokenFor(context, node, "aria-disabled") === "true" || !isRenderedElement(context, node)) continue;
        if (options.length >= limits.typeaheadMaxOptions) return null;
        const text = typeaheadOptionText(context, node);
        options.push({ option: node, parts: text === null ? [] : placeParts(context, text) });
      }
      return options;
    }][0];
    // Whether a list holds any option at all, in any state: shown or hidden, enabled or disabled,
    // native or by role. Only a list that holds none is known to be a closed popup, not a
    // question or a filter of its own.
    const typeaheadListHoldsOption = [(context: OperationContext, listbox: Element): boolean => {
      const walker = document.createTreeWalker(listbox, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        if (node instanceof NativeHTMLOptionElement) return true;
        if (node instanceof NativeElement && hasRole(context, node, "option")) return true;
      }
      return false;
    }][0];
    // The elements the input names as its list (aria-controls, aria-owns): every element with each
    // id, whatever its role. Before Fill types, none may hold any element at all. A list that
    // already holds items (options shown, hidden or disabled, or plain items the page may mark as
    // options later) is a question or a filter of its own, not a closed popup. Null means the
    // field is the applicant's.
    const typeaheadNamedLists = [(context: OperationContext, input: HTMLInputElement): ReadonlySet<Element> | null => {
      const named = new Set<Element>();
      for (const name of ["aria-controls", "aria-owns"]) {
        const raw = input.getAttribute(name);
        if (raw === null) continue;
        if (raw.length > 1_024) return null;
        chargeString(context, raw);
        const ids = raw.trim().split(/\s+/u);
        if (ids.length > 8) return null;
        for (const id of ids) {
          if (!id) continue;
          charge(context);
          chargeString(context, id);
          const withId = document.querySelectorAll(`[id="${CSS.escape(id)}"]`);
          charge(context, withId.length);
          for (const element of withId) {
            charge(context);
            if (element.firstElementChild !== null) return null;
            named.add(element);
          }
        }
      }
      return named;
    }][0];
    // Every element on the page before Fill types, in the document and its open shadow trees,
    // whatever its role or attributes. None of them is ever activated, and no list made of them is
    // picked from unless the input named it before typing: only an option the page made in answer
    // to the typed city can be the one Fill picks. The record parses nothing and has its own bound,
    // so it costs the operation's work budget one unit per tree; a larger page is left to the
    // applicant (null). A closed shadow tree is not visible here.
    const typeaheadPageElements = [(context: OperationContext): ReadonlySet<Element> | null => {
      const elements = new Set<Element>();
      const roots: Array<Document | ShadowRoot> = [document];
      for (let index = 0; index < roots.length; index += 1) {
        charge(context);
        const all = roots[index].querySelectorAll("*");
        if (elements.size + all.length > limits.typeaheadMaxPageElements) return null;
        for (const element of all) {
          elements.add(element);
          const shadow = element.shadowRoot;
          if (shadow !== null) roots.push(shadow);
        }
      }
      return elements;
    }][0];
    // Whether anything in the list was on the page before Fill typed (the page moved it in).
    const typeaheadListHoldsExisting = [(
      context: OperationContext,
      listbox: Element,
      existing: ReadonlySet<Element>
    ): boolean => {
      const walker = document.createTreeWalker(listbox, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        if (node instanceof NativeElement && existing.has(node)) return true;
      }
      return false;
    }][0];
    // The one option to pick: the only one whose parts are the saved place's exactly, or else the
    // only one that starts with the saved city and holds every other saved part, in order
    // ("Fontana, CA" is in "Fontana, California, United States"). None, or more than one, means
    // the user picks.
    const matchTypeaheadOption = [(
      context: OperationContext,
      options: readonly TypeaheadOption[],
      savedParts: readonly string[]
    ): TypeaheadOption | null => {
      if (savedParts.length === 0) return null;
      const exact: TypeaheadOption[] = [];
      const containing: TypeaheadOption[] = [];
      for (const candidate of options) {
        charge(context);
        if (candidate.parts.length === 0 || candidate.parts[0] !== savedParts[0]) continue;
        if (samePlaceParts(candidate.parts, savedParts)) {
          exact.push(candidate);
          continue;
        }
        let next = 1;
        for (let index = 1; index < candidate.parts.length && next < savedParts.length; index += 1) {
          charge(context);
          if (candidate.parts[index] === savedParts[next]) next += 1;
        }
        if (next === savedParts.length) containing.push(candidate);
      }
      if (exact.length === 1) return exact[0];
      // A saved city alone never picks a longer suggestion: that would add a region or country
      // the applicant never saved.
      if (exact.length === 0 && containing.length === 1 && savedParts.length >= 2) return containing[0];
      return null;
    }][0];
    // Elements a bubbling click would activate on its own, or that are another control.
    const typeaheadUnsafeRoles = new Set([
      "button", "checkbox", "combobox", "link", "menuitem", "menuitemcheckbox", "menuitemradio",
      "radio", "searchbox", "slider", "spinbutton", "switch", "tab", "textbox", "treeitem"
    ]);
    const hasActivationBehavior = [(context: OperationContext, element: Element): boolean =>
      element instanceof HTMLAnchorElement ||
      element instanceof HTMLAreaElement ||
      element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLLabelElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLOptionElement ||
      element instanceof HTMLIFrameElement ||
      element instanceof HTMLObjectElement ||
      element instanceof HTMLEmbedElement ||
      element.localName === "a" ||
      element.localName === "summary" ||
      element.hasAttribute("popovertarget") ||
      element.hasAttribute("commandfor") ||
      element.shadowRoot !== null ||
      (element instanceof HTMLElement && element.isContentEditable) ||
      roleTokens(context, element).some((role) => typeaheadUnsafeRoles.has(role))][0];
    // The click on the chosen option bubbles from it to the document. Nothing inside the option,
    // and nothing on that way up, may be a link, a button, a label, a form control, a summary or
    // anything else a click would activate; the option must sit inside the list.
    const isSafeTypeaheadActivation = [(
      context: OperationContext,
      option: Element,
      listbox: Element
    ): boolean => {
      if (!option.isConnected || !hasRole(context, option, "option")) return false;
      const walker = document.createTreeWalker(option, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        if (!(node instanceof NativeElement) || hasActivationBehavior(context, node)) return false;
      }
      let insideList = false;
      let last: Element | null = null;
      for (let current: Element | null = option; current; current = current.parentElement) {
        charge(context);
        if (current === listbox) insideList = true;
        if (hasActivationBehavior(context, current)) return false;
        last = current;
      }
      return insideList && last === document.documentElement;
    }][0];
    // Greenhouse's dropdowns are react-select (the owner's Figma trial, 2026-12-03). Closed, its
    // input names no list at all; it names its list (aria-controls "<prefix>-listbox") only while
    // open. So it is recognised by its input and react-select's own structure:
    // - a text input with role="combobox", aria-autocomplete="list" and aria-haspopup="true", not
    //   read-only. Its search input sits alone in a <div data-value> (SEARCHABLE). A dropdown that
    //   can't be typed into has react-select's dummy input instead (aria-readonly="true",
    //   inputmode="none"), straight in the value box (FIXED);
    // - that box and one indicators box are the only children of the control <div>;
    // - within three levels above the control, the select's own container, whose first children are
    //   react-select's live region (id "react-select-…-live-region") and its log (role="log").
    //   That id's "react-select-…" is the dropdown's prefix: its list is "<prefix>-listbox" and its
    //   placeholder "<prefix>-placeholder".
    // `inputType` is the caller's type read, so the writer can use its sealed native getter.
    type ReactSelectParts = Readonly<{
      mode: "SEARCHABLE" | "FIXED";
      prefix: string;
      valueContainer: HTMLDivElement;
      control: HTMLDivElement;
      container: Element;
    }>;
    const reactSelectParts = [(
      context: OperationContext,
      element: Element,
      inputType: (input: HTMLInputElement) => string
    ): ReactSelectParts | null => {
      if (!(element instanceof NativeHTMLInputElement)) return null;
      if (inputType(element).toLowerCase() !== "text") return null;
      const roles = roleTokens(context, element);
      if (roles.length !== 1 || roles[0] !== "combobox") return null;
      if (ariaTokenFor(context, element, "aria-autocomplete") !== "list") return null;
      if (ariaTokenFor(context, element, "aria-haspopup") !== "true") return null;
      if (element.hasAttribute("readonly") || element.hasAttribute("list")) return null;
      const ariaReadOnly = ariaTokenFor(context, element, "aria-readonly") === "true";
      const fixed = ariaReadOnly && ariaTokenFor(context, element, "inputmode") === "none";
      if (ariaReadOnly !== fixed) return null;
      let valueContainer: Element | null = element.parentElement;
      if (!fixed) {
        const inputContainer = valueContainer;
        if (
          !(inputContainer instanceof HTMLDivElement) ||
          !inputContainer.hasAttribute("data-value") ||
          inputContainer.childElementCount !== 1
        ) return null;
        valueContainer = inputContainer.parentElement;
      }
      if (!(valueContainer instanceof HTMLDivElement)) return null;
      const control = valueContainer.parentElement;
      if (
        !(control instanceof HTMLDivElement) ||
        control.childElementCount !== 2 ||
        control.firstElementChild !== valueContainer ||
        !(control.lastElementChild instanceof HTMLDivElement)
      ) return null;
      let container: Element | null = control.parentElement;
      for (let depth = 0; container !== null && depth < 3; depth += 1) {
        charge(context);
        const region = container.firstElementChild;
        const log = region === null ? null : region.nextElementSibling;
        const regionId = region instanceof HTMLSpanElement ? region.getAttribute("id") : null;
        if (regionId !== null && regionId.length <= 256 && log instanceof HTMLSpanElement && hasRole(context, log, "log")) {
          chargeString(context, regionId);
          const prefix = /^(react-select-\S+)-live-region$/u.exec(regionId);
          if (prefix !== null) {
            return nativeFreeze({ mode: fixed ? "FIXED" : "SEARCHABLE", prefix: prefix[1], valueContainer, control, container });
          }
        }
        container = container.parentElement;
      }
      return null;
    }][0];
    // Whether the dropdown is a phone's own Country picker (security review 2). Greenhouse moves
    // the cursor into the phone box when a Country is chosen there, so Fill never picks one: the
    // phone widget sets it from the number Fill typed in international form, and otherwise it is
    // the applicant's. It is one when:
    // - a fieldset or role=group around it, inside its form, holds a phone input and no other
    //   question (Greenhouse's <fieldset class="phone-input">). The walk stops at the first group
    //   that holds another question (re-check R7): one fieldset around the whole form is not the
    //   phone's;
    // - or its question names a country and isn't a yes/no question or about working there
    //   ("Country", "Country of residence"; not "Are you authorized to work in this country?" or
    //   "Legally authorized to work in this country?"), and a phone input is in the same section
    //   of the reading (re-check R6: a phone group with no fieldset; focused review 5).
    // `inputType` is the caller's type read.
    const isPhoneCountryPicker = [(
      context: OperationContext,
      input: HTMLInputElement,
      parts: ReactSelectParts,
      form: Element,
      inputType: (input: HTMLInputElement) => string
    ): boolean => {
      for (let current = input.parentElement; current !== null && current !== form; current = current.parentElement) {
        charge(context);
        if (!(current instanceof HTMLFieldSetElement || hasRole(context, current, "group") || hasRole(context, current, "radiogroup"))) {
          continue;
        }
        const controls = current.querySelectorAll("input, select, textarea");
        charge(context, controls.length);
        let phone = false;
        for (const control of controls) {
          charge(context);
          // The dropdown's own parts.
          if (parts.container.contains(control)) continue;
          if (control instanceof NativeHTMLInputElement) {
            const type = inputType(control).toLowerCase();
            if (type === "hidden") continue;
            if (type === "tel") {
              phone = true;
              continue;
            }
          }
          // Another question: this group is more than the phone's.
          return false;
        }
        if (phone) return true;
      }
      return false;
    }][0];
    const countryWord = /(?:^|[^\p{L}\p{N}])countr(?:y|ies)(?:[^\p{L}\p{N}]|$)/iu;
    const yesNoQuestion = /^[^\p{L}\p{N}]*(?:am|are|is|was|were|do|does|did|will|would|can|could|have|has|had|should|shall|may|must)(?:[^\p{L}\p{N}]|$)/iu;
    const workQuestion = /(?:^|[^\p{L}\p{N}])(?:work|working|authori[sz]\p{L}*|eligib\p{L}*|legal\p{L}*|sponsor\p{L}*|visas?|permit\p{L}*)(?:[^\p{L}\p{N}]|$)/iu;
    const namesCountryPicker = [(context: OperationContext, question: string | null): boolean => {
      if (question === null) return false;
      chargeString(context, question);
      return countryWord.test(question) && !yesNoQuestion.test(question) && !workQuestion.test(question);
    }][0];
    // Closed: react-select names no list until it opens.
    const reactSelectClosed = [(context: OperationContext, input: HTMLInputElement): boolean =>
      ariaTokenFor(context, input, "aria-expanded") === "false" &&
      input.getAttribute("aria-controls") === null &&
      input.getAttribute("aria-owns") === null][0];
    // What the dropdown's value box shows besides its input: EMPTY (react-select's own placeholder,
    // or nothing), one chosen value's text (VALUE), or anything else (OTHER: several values, or
    // markup Fill can't read). Only the atomic writer asks, to keep a value already there and to
    // confirm its own pick; the text is compared, never reported.
    type ReactSelectShown = Readonly<{ kind: "EMPTY" } | { kind: "VALUE"; text: string } | { kind: "OTHER" }>;
    const reactSelectShown = [(
      context: OperationContext,
      parts: ReactSelectParts,
      input: HTMLInputElement
    ): ReactSelectShown => {
      const shown: Element[] = [];
      for (const child of parts.valueContainer.children) {
        charge(context);
        if (child === input || child.contains(input)) continue;
        shown.push(child);
      }
      if (shown.length === 0) return nativeFreeze({ kind: "EMPTY" });
      if (shown.length !== 1) return nativeFreeze({ kind: "OTHER" });
      if (shown[0].getAttribute("id") === `${parts.prefix}-placeholder`) return nativeFreeze({ kind: "EMPTY" });
      const text = typeaheadOptionText(context, shown[0]);
      return text === null || text.trim().length === 0
        ? nativeFreeze({ kind: "OTHER" })
        : nativeFreeze({ kind: "VALUE", text });
    }][0];
    // The dropdown's own open list: what its input names with aria-controls (react-select names it
    // only while open), which must be react-select's "<prefix>-listbox": the only element with that
    // id, named by no other element, with role listbox, never multi-select, never holding the
    // input. Anything else is no list.
    const reactSelectListbox = [(
      context: OperationContext,
      input: HTMLInputElement,
      parts: ReactSelectParts
    ): Element | null => {
      if (input.getAttribute("aria-owns") !== null) return null;
      const raw = input.getAttribute("aria-controls");
      if (raw === null || raw.length > 512) return null;
      chargeString(context, raw);
      const id = raw.trim();
      if (id !== `${parts.prefix}-listbox`) return null;
      const escaped = CSS.escape(id);
      const sameId = document.querySelectorAll(`[id="${escaped}"]`);
      charge(context, sameId.length);
      if (sameId.length !== 1) return null;
      const naming = document.querySelectorAll(`[aria-controls~="${escaped}"], [aria-owns~="${escaped}"]`);
      charge(context, naming.length);
      if (naming.length !== 1 || naming[0] !== input) return null;
      const listbox = sameId[0];
      if (
        !hasRole(context, listbox, "listbox") ||
        ariaTokenFor(context, listbox, "aria-multiselectable") === "true" ||
        listbox.contains(input)
      ) return null;
      return listbox;
    }][0];
    // The list's shown, enabled options, with their text as place parts. react-select marks a
    // disabled option only by its class ("…__option--is-disabled"); aria-disabled counts too. A list
    // longer than the limit is not searched at all.
    const selectDisabledClass = /(?:^|__)option--is-disabled$/u;
    const selectOptions = [(context: OperationContext, listbox: Element): TypeaheadOption[] | null => {
      if (!isRenderedElement(context, listbox)) return [];
      const options: TypeaheadOption[] = [];
      const walker = document.createTreeWalker(listbox, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        if (!(node instanceof NativeElement) || !hasRole(context, node, "option")) continue;
        if (ariaTokenFor(context, node, "aria-disabled") === "true" || !isRenderedElement(context, node)) continue;
        const classes = node.getAttribute("class") ?? "";
        if (classes.length > 4_096) continue;
        chargeString(context, classes);
        if (classes.split(/\s+/u).some((token) => selectDisabledClass.test(token))) continue;
        if (options.length >= limits.typeaheadMaxOptions) return null;
        const text = typeaheadOptionText(context, node);
        options.push(nativeFreeze({ option: node, parts: text === null ? [] : placeParts(context, text) }));
      }
      return options;
    }][0];
    // The one option to pick for a dropdown: the only option whose text is the saved answer, as
    // place parts (case, accents and punctuation aside; "USA" is "United States"); or else, for the
    // saved location ("City, Region": the only answer the server lets have more than one part), the
    // typeahead's own rule (matchTypeaheadOption). None, or more than one, means the applicant picks.
    type SelectMatch = TypeaheadOption;
    const matchSelectOption = [(
      context: OperationContext,
      options: readonly TypeaheadOption[],
      savedParts: readonly string[]
    ): SelectMatch | null => {
      if (savedParts.length === 0) return null;
      const exact: TypeaheadOption[] = [];
      for (const candidate of options) {
        charge(context);
        if (candidate.parts.length > 0 && samePlaceParts(candidate.parts, savedParts)) exact.push(candidate);
      }
      if (exact.length === 1) return exact[0];
      if (exact.length > 1 || savedParts.length < 2) return null;
      return matchTypeaheadOption(context, options, savedParts);
    }][0];
    // Whether the dropdown shows Fill's pick: the chosen option's own text, or, for the saved
    // location, a value that is the saved place by the typeahead's own rule.
    const selectShowsChoice = [(
      context: OperationContext,
      shownText: string,
      chosen: SelectMatch,
      savedParts: readonly string[],
      shownElement: Element
    ): boolean => {
      const shownParts = placeParts(context, shownText);
      if (shownParts.length > 0 && samePlaceParts(shownParts, chosen.parts)) return true;
      return savedParts.length >= 2 &&
        shownParts.length > 0 &&
        matchTypeaheadOption(context, [nativeFreeze({ option: shownElement, parts: shownParts })], savedParts) !== null;
    }][0];
    // Radio groups and checkboxes: the extracted control is the first member, and every
    // member is a plain native input of the same checkable type. `inputType` is the caller's
    // type read, so the writer can use its sealed native getter.
    const classifyCheckableWriterTarget = [(
      context: OperationContext,
      control: Element,
      choices: readonly Element[],
      inputType: (input: HTMLInputElement) => string
    ): ProtectedWriterFieldType | null => {
      if (!(control instanceof NativeHTMLInputElement) || isNativeCustomCombobox(context, control)) return null;
      const kind = inputType(control).toLowerCase();
      if (kind !== "radio" && kind !== "checkbox") return null;
      if (choices.length === 0) return kind === "checkbox" ? "CHECKBOX_BOOLEAN" : null;
      if (choices[0] !== control) return null;
      for (const choice of choices) {
        charge(context);
        if (
          !(choice instanceof NativeHTMLInputElement) ||
          isNativeCustomCombobox(context, choice) ||
          inputType(choice).toLowerCase() !== kind
        ) return null;
      }
      if (kind === "radio") return "RADIO_GROUP";
      return choices.length >= 2 ? "CHECKBOX_GROUP" : null;
    }][0];
    const isCheckableWriterFieldType = [(fieldType: string): boolean =>
      fieldType === "RADIO_GROUP" || fieldType === "CHECKBOX_BOOLEAN" || fieldType === "CHECKBOX_GROUP"][0];
    const isChoiceWriterFieldType = [(fieldType: string): boolean =>
      fieldType === "SELECT_ONE" || fieldType === "RADIO_GROUP" || fieldType === "CHECKBOX_GROUP"][0];
    // A single-file native input. `inputType` and `isMultiple` are the caller's reads, so the
    // writer can use its sealed native getters.
    const classifyFileWriterTarget = [(
      context: OperationContext,
      control: Element,
      choices: readonly Element[],
      inputType: (input: HTMLInputElement) => string,
      isMultiple: (input: HTMLInputElement) => boolean
    ): ProtectedWriterFieldType | null => {
      if (
        !(control instanceof NativeHTMLInputElement) ||
        choices.length !== 0 ||
        isNativeCustomCombobox(context, control) ||
        inputType(control).toLowerCase() !== "file" ||
        isMultiple(control) ||
        control.hasAttribute("webkitdirectory")
      ) return null;
      return "FILE_UPLOAD";
    }][0];
    // Synchronous SHA-256 (FIPS 180-4), so the atomic writer can check an attachment's
    // bytes against the approved hash without awaiting WebCrypto. Callers bound the input
    // to limits.maxAttachmentBytes; 2 MiB hashes in about 50 ms.
    const sha256Constants = new NativeUint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    const sha256Hex = [(bytes: Uint8Array): string => {
      const state = new NativeUint32Array([
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
      ]);
      const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
      const padded = new NativeUint8Array(paddedLength);
      padded.set(bytes);
      padded[bytes.length] = 0x80;
      const bitLength = bytes.length * 8;
      padded[paddedLength - 5] = Math.floor(bitLength / 0x100000000) & 0xff;
      padded[paddedLength - 4] = (bitLength >>> 24) & 0xff;
      padded[paddedLength - 3] = (bitLength >>> 16) & 0xff;
      padded[paddedLength - 2] = (bitLength >>> 8) & 0xff;
      padded[paddedLength - 1] = bitLength & 0xff;
      const schedule = new NativeUint32Array(64);
      for (let offset = 0; offset < paddedLength; offset += 64) {
        for (let index = 0; index < 16; index += 1) {
          const at = offset + index * 4;
          schedule[index] = ((padded[at] << 24) | (padded[at + 1] << 16) | (padded[at + 2] << 8) | padded[at + 3]) >>> 0;
        }
        for (let index = 16; index < 64; index += 1) {
          const early = schedule[index - 15];
          const late = schedule[index - 2];
          const sigma0 = ((early >>> 7) | (early << 25)) ^ ((early >>> 18) | (early << 14)) ^ (early >>> 3);
          const sigma1 = ((late >>> 17) | (late << 15)) ^ ((late >>> 19) | (late << 13)) ^ (late >>> 10);
          schedule[index] = (schedule[index - 16] + sigma0 + schedule[index - 7] + sigma1) >>> 0;
        }
        let a = state[0], b = state[1], c = state[2], d = state[3];
        let e = state[4], f = state[5], g = state[6], h = state[7];
        for (let index = 0; index < 64; index += 1) {
          const sum1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
          const choice = (e & f) ^ (~e & g);
          const temp1 = (h + sum1 + choice + sha256Constants[index] + schedule[index]) >>> 0;
          const sum0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
          const majority = (a & b) ^ (a & c) ^ (b & c);
          const temp2 = (sum0 + majority) >>> 0;
          h = g; g = f; f = e; e = (d + temp1) >>> 0; d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        state[0] = (state[0] + a) >>> 0; state[1] = (state[1] + b) >>> 0;
        state[2] = (state[2] + c) >>> 0; state[3] = (state[3] + d) >>> 0;
        state[4] = (state[4] + e) >>> 0; state[5] = (state[5] + f) >>> 0;
        state[6] = (state[6] + g) >>> 0; state[7] = (state[7] + h) >>> 0;
      }
      let hex = "";
      for (let index = 0; index < 8; index += 1) hex += state[index].toString(16).padStart(8, "0");
      return hex;
    }][0];
    const composedParent = [(node: Node): Node | null | false => {
      const assignedSlot = (node as Node & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
      if (assignedSlot) return assignedSlot;
      const parent = node.parentNode;
      if (!(parent instanceof NativeShadowRoot)) return parent;
      return parent.mode === "open" ? parent.host : false;
    }][0];
    const applicantCurrentTextRoles = new Set(["combobox", "searchbox", "textbox"]);
    const hasCustomElementName = [(context: OperationContext, element: Element): boolean => {
      const cached = context.customElementNames.get(element);
      if (cached !== undefined) return cached;
      const localName = element.localName;
      chargeString(context, localName);
      const result = localName.includes("-");
      context.customElementNames.set(element, result);
      return result;
    }][0];
    const hasInaccessibleCustomComposition = [(
      context: OperationContext,
      element: Element
    ): boolean => hasCustomElementName(context, element) && element.shadowRoot === null][0];
    const meteredContentEditable = [(
      context: OperationContext,
      element: HTMLElement
    ): boolean => {
      const cached = context.contentEditableStates.get(element);
      if (cached !== undefined) return cached;
      let current: Node | null | false = element;
      while (current && current !== document) {
        charge(context);
        current = composedParent(current);
      }
      const result = element.isContentEditable;
      context.contentEditableStates.set(element, result);
      return result;
    }][0];
    const meteredNativeLabelControl = [(
      context: OperationContext,
      label: HTMLLabelElement
    ): HTMLElement | null => {
      const explicitFor = label.getAttribute("for");
      if (explicitFor !== null) {
        chargeString(context, explicitFor);
      } else {
        const walker = document.createTreeWalker(label, NodeFilter.SHOW_ALL);
        for (let current = walker.nextNode(); current; current = walker.nextNode()) {
          charge(context);
        }
      }
      return label.control;
    }][0];
    const isApplicantCurrentContent = [(
      context: OperationContext,
      node: Node,
      nativeOptionLabelRoot: HTMLOptionElement | null,
      nativeOptionOwner: HTMLSelectElement | null
    ): boolean => {
      let current: Node | null | false = node;
      while (current && current !== document) {
        charge(context);
        if (current instanceof NativeElement) {
          if (current instanceof HTMLInputElement || current instanceof HTMLTextAreaElement) return true;
          if (current instanceof HTMLSelectElement) {
            if (nativeOptionLabelRoot !== null && current === nativeOptionOwner) {
              current = composedParent(current);
              continue;
            }
            return true;
          }
          if (current instanceof HTMLElement && meteredContentEditable(context, current)) return true;
          for (const role of roleTokens(context, current)) {
            if (applicantCurrentTextRoles.has(role)) return true;
          }
          if (hasInaccessibleCustomComposition(context, current)) return true;
        }
        const assignedSlot = (current as Node & { assignedSlot?: HTMLSlotElement | null }).assignedSlot;
        const parent = current.parentNode;
        if (
          !assignedSlot &&
          parent instanceof NativeElement &&
          (parent.shadowRoot !== null || hasInaccessibleCustomComposition(context, parent))
        ) {
          return true;
        }
        current = composedParent(current);
      }
      // A connected document ancestry is the only composition we can prove.
      return current !== document;
    }][0];
    const extractGraph = [(context: OperationContext) => {
      type TextLimit = Readonly<{ codePoints: number; utf8Bytes: number }>;
      type RawChoice = { label: string; disabled: boolean };
      type RawConstraints = {
        minLength: number | null;
        maxLength: number | null;
        min: string | null;
        max: string | null;
        step: string | null;
        acceptedFileTypes: Array<"PDF" | "DOC" | "DOCX" | "RTF" | "TXT">;
        multiple: boolean;
        typeahead?: true;
        customSelect?: "SEARCHABLE" | "FIXED";
      };
      type RawField = {
        question: string | null;
        helpText: string | null;
        fieldType: string;
        unsupportedReason: string | null;
        required: boolean;
        autocomplete: string | null;
        constraints: RawConstraints;
        choices: RawChoice[];
      };
      type FieldSource = {
        field: RawField;
        control: Element;
        choices: Element[];
        section: Element | null;
      };

      const encoder = new TextEncoder();
      const semanticReferenceIds = new Set<string>();
      const nativeLabelControls = new Set<Element>();
      // Labels, and on Lever the .application-label that asks the question.
      const nativeLabels = new Set<Element>();
      const documentLabels: HTMLLabelElement[] = [];
      const exceedsCodePointLimit = [(value: string, maximum: number): boolean => {
        let count = 0;
        for (let offset = 0; offset < value.length;) {
          const codePoint = value.codePointAt(offset);
          offset += codePoint !== undefined && codePoint > 0xFFFF ? 2 : 1;
          count += 1;
          if (count > maximum) return true;
        }
        return false;
      }][0];
      const assertBounded = [(value: string, limit: TextLimit): string => {
        if (exceedsCodePointLimit(value, limit.codePoints) || encoder.encode(value).byteLength > limit.utf8Bytes) {
          fail("FORM_INSPECTION_OVERSIZE");
        }
        return value;
      }][0];
      const boundedAttribute = [(element: Element, name: string, limit: TextLimit): string | null => {
        const value = element.getAttribute(name);
        if (value === null) return null;
        const trimmed = assertBounded(value, limit).trim();
        return trimmed.length > 0 ? trimmed : null;
      }][0];
      const boundedElementText = [(element: Element, limit: TextLimit): string | null => {
        const nativeOptionLabelRoot = element instanceof HTMLOptionElement ? element : null;
        let nativeOptionOwner: HTMLSelectElement | null = null;
        if (nativeOptionLabelRoot) {
          for (let current = nativeOptionLabelRoot.parentElement; current; current = current.parentElement) {
            charge(context);
            if (current instanceof HTMLSelectElement) {
              nativeOptionOwner = current;
              break;
            }
          }
        }
        if (isApplicantCurrentContent(context, element, nativeOptionLabelRoot, nativeOptionOwner)) return null;
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_ALL);
        let value = "";
        let codePoints = 0;
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          charge(context);
          if (node.nodeType !== 3) continue;
          const parent = node.parentElement;
          let excluded = false;
          for (let current = parent; current; current = current.parentElement) {
            charge(context);
            if (current.matches("script,style,template")) {
              excluded = true;
              break;
            }
            if (current === element) break;
          }
          if (excluded) continue;
          if (isApplicantCurrentContent(context, node, nativeOptionLabelRoot, nativeOptionOwner)) continue;
          const part = node.nodeValue ?? "";
          for (let offset = 0; offset < part.length;) {
            const codePoint = part.codePointAt(offset);
            offset += codePoint !== undefined && codePoint > 0xFFFF ? 2 : 1;
            codePoints += 1;
            if (codePoints > limit.codePoints) fail("FORM_INSPECTION_OVERSIZE");
          }
          value += part;
          if (encoder.encode(value).byteLength > limit.utf8Bytes) fail("FORM_INSPECTION_OVERSIZE");
        }
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
      }][0];
      const appendJoinedText = [(current: string | null, next: string | null, limit: TextLimit): string | null => {
        if (next === null) return current;
        return assertBounded(current === null ? next : `${current} ${next}`, limit);
      }][0];
      const ariaReferencedText = [(element: Element, attribute: string, limit: TextLimit): string | null => {
        const raw = element.getAttribute(attribute);
        if (!raw) return null;
        const ids = assertBounded(raw, limit).trim().split(/\s+/u);
        let joined: string | null = null;
        for (const id of ids) {
          if (!id) continue;
          charge(context);
          chargeString(context, id);
          semanticReferenceIds.add(id);
          chargeString(context, id);
          const target = document.getElementById(id);
          joined = appendJoinedText(joined, target ? boundedElementText(target, limit) : null, limit);
        }
        return joined;
      }][0];
      const directLegend = [(fieldset: HTMLFieldSetElement | null): HTMLLegendElement | null => {
        if (!fieldset) return null;
        for (const child of fieldset.children) {
          charge(context);
          if (child instanceof HTMLLegendElement) return child;
        }
        return null;
      }][0];
      // `form` is a <form>, or Ashby's application panel on a page with no <form> (see
      // ashbyApplicationPanel), where a fieldset has no owning form.
      const nearestSection = [(control: Element, form: HTMLFormElement | HTMLDivElement): HTMLFieldSetElement | null => {
        const owner = form instanceof HTMLFormElement ? form : null;
        let current = control.parentElement;
        while (current) {
          charge(context);
          if (current instanceof HTMLFieldSetElement) return current.form === owner ? current : null;
          if (current === form) return null;
          current = current.parentElement;
        }
        return null;
      }][0];
      const semanticGroup = [(control: Element): Element | null => {
        let current: Node | null | false = control;
        while (current && current !== document) {
          charge(context);
          if (
            current instanceof NativeElement &&
            (hasRole(context, current, "group") || hasRole(context, current, "radiogroup"))
          ) return current;
          current = composedParent(current);
        }
        return null;
      }][0];
      const groupBoundary = [(control: Element, form: HTMLFormElement | HTMLDivElement): Element | null =>
        nearestSection(control, form) ?? semanticGroup(control)][0];

      const isVisible = [(element: Element): boolean => {
        // No box, no need to look further up: a closed dropdown's options cost one step each. Text that
        // runs over many lines has a box for each, and the browser's work to list them is paid for.
        if (!element.isConnected) return false;
        const boxes = element.getClientRects().length;
        if (boxes === 0) return false;
        charge(context, boxes - 1);
        let current: Node | null | false = element;
        while (current && current !== document) {
          charge(context);
          if (!(current instanceof NativeElement)) {
            current = composedParent(current);
            continue;
          }
          if (current.hasAttribute("hidden") || current.hasAttribute("inert")) return false;
          const style = getComputedStyle(current);
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            style.visibility === "collapse" ||
            Number.parseFloat(style.opacity) === 0
          ) return false;
          current = composedParent(current);
        }
        return current === document;
      }][0];
      const isEffectivelyDisabled = [(element: Element): boolean => element.matches(":disabled")][0];
      const inputKind = [(input: HTMLInputElement): string => input.type.toLowerCase()][0];
      // Read once per reading: every question with choices compares its name with every other choice's.
      const groupingNames = new Map<HTMLInputElement, string>();
      const groupingName = [(input: HTMLInputElement): string => {
        const known = groupingNames.get(input);
        if (known !== undefined) return known;
        const value = input.getAttribute("name") ?? "";
        chargeString(context, value);
        groupingNames.set(input, value);
        return value;
      }][0];
      const isIgnoredInput = [(input: HTMLInputElement): boolean =>
        ["hidden", "submit", "button", "reset", "image"].includes(inputKind(input))][0];
      const isNativeControl = [(element: Element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
        element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement][0];
      const isQuestionLikeNative = [(element: Element): element is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
        isNativeControl(element) && !(element instanceof HTMLInputElement && isIgnoredInput(element))][0];
      const visitElements = [(
        root: Document | Element | ShadowRoot,
        includeRoot: boolean,
        visit: (element: Element) => void
      ): void => {
        if (includeRoot && root instanceof Element) {
          charge(context);
          visit(root);
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          charge(context);
          if (node instanceof Element) visit(node);
          // An option that holds one piece of text is one step, not two: a school list can have
          // thousands. Anything else inside an option is walked as usual.
          const only = node instanceof HTMLOptionElement ? node.firstChild : null;
          if (only !== null && only.nodeType === 3 && only.nextSibling === null) walker.currentNode = only;
        }
      }][0];
      const obviousInteractionRoles = new Set([
        "button", "checkbox", "combobox", "link", "radio", "textbox",
        "searchbox", "spinbutton", "slider", "listbox", "switch"
      ]);
      const isObviousInteraction = [(element: Element): boolean => {
        if (
          element instanceof HTMLInputElement ||
          element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement ||
          element instanceof HTMLButtonElement ||
          (element instanceof HTMLAnchorElement && element.hasAttribute("href"))
        ) return true;
        if (element instanceof HTMLElement && meteredContentEditable(context, element)) return true;
        for (const role of roleTokens(context, element)) {
          if (obviousInteractionRoles.has(role)) return true;
        }
        return element instanceof HTMLElement && element.tabIndex >= 0;
      }][0];
      const isOrdinaryFormAction = [(element: Element): boolean => {
        const roles = roleTokens(context, element);
        const recognized = roles.filter((role) => obviousInteractionRoles.has(role));
        return (
          (element instanceof HTMLButtonElement && (recognized.length === 0 ||
            (recognized.length === 1 && recognized[0] === "button"))) ||
          (element instanceof HTMLAnchorElement && element.hasAttribute("href") && (recognized.length === 0 ||
            (recognized.length === 1 && recognized[0] === "link")))
        );
      }][0];
      const isPassiveInheritedRichTextNode = [(
        element: Element,
        richTextRoot: HTMLElement | null
      ): boolean => {
        if (
          richTextRoot === null ||
          element === richTextRoot ||
          !(element instanceof HTMLElement) ||
          !meteredContentEditable(context, element) ||
          element.hasAttribute("contenteditable") ||
          roleTokens(context, element).length > 0 ||
          element.tabIndex >= 0 ||
          element instanceof HTMLInputElement ||
          element instanceof HTMLTextAreaElement ||
          element instanceof HTMLSelectElement ||
          element instanceof HTMLButtonElement ||
          element instanceof HTMLIFrameElement ||
          (element instanceof HTMLAnchorElement && element.hasAttribute("href"))
        ) return false;
        return true;
      }][0];
      const isRelevantCustomHost = [(element: Element): boolean => {
        if (!hasCustomElementName(context, element)) return false;
        const roles = roleTokens(context, element);
        return (
          "form" in element ||
          roles.some((role) => obviousInteractionRoles.has(role) || role === "group" || role === "radiogroup") ||
          (element instanceof HTMLElement && (meteredContentEditable(context, element) || element.tabIndex >= 0)) ||
          ["aria-label", "aria-labelledby", "aria-describedby", "form", "name", "required"]
            .some((attribute) => element.hasAttribute(attribute))
        );
      }][0];
      const containsStrictInteraction = [(
        root: Element | ShadowRoot,
        richTextRoot: HTMLElement | null = null
      ): boolean => {
        const roots = new Set<Element | ShadowRoot>([root]);
        for (const currentRoot of roots) {
          charge(context);
          const walker = document.createTreeWalker(currentRoot, NodeFilter.SHOW_ALL);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            charge(context);
            if (!(node instanceof Element)) continue;
            if (node.shadowRoot && !roots.has(node.shadowRoot)) {
              if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
              charge(context);
              roots.add(node.shadowRoot);
            }
            if (!isVisible(node)) continue;
            if (isRelevantCustomHost(node) && node.shadowRoot === null) return true;
            if (isPassiveInheritedRichTextNode(node, richTextRoot)) continue;
            if (node instanceof HTMLIFrameElement || isObviousInteraction(node)) return true;
          }
        }
        return false;
      }][0];
      const assertInspectableCustomElement = [(element: Element): void => {
        const shadow = element.shadowRoot;
        if (shadow && containsStrictInteraction(shadow)) fail("FORM_STRUCTURE_UNSUPPORTED");
        if (isRelevantCustomHost(element) && shadow === null) {
          fail("FORM_STRUCTURE_UNSUPPORTED");
        }
      }][0];

      const wrappingLabel = [(control: Element): HTMLLabelElement | null => {
        for (let current = control.parentElement; current; current = current.parentElement) {
          charge(context);
          if (current instanceof HTMLLabelElement) {
            return meteredNativeLabelControl(context, current) === control ? current : null;
          }
        }
        return null;
      }][0];
      // Each <label for> with the control it names, worked out once per reading, after the walk that
      // found every label: asking every label again for every field spent most of a long form's
      // work budget (Stripe and Coinbase, 2026-12-18).
      let labelsByControl: Map<Element, HTMLLabelElement[]> | null = null;
      const explicitLabelsOf = [(control: Element): readonly HTMLLabelElement[] => {
        if (labelsByControl === null) {
          labelsByControl = new Map<Element, HTMLLabelElement[]>();
          for (const label of documentLabels) {
            charge(context);
            const named = label.hasAttribute("for") ? meteredNativeLabelControl(context, label) : null;
            if (named === null) continue;
            const labels = labelsByControl.get(named);
            if (labels) labels.push(label);
            else labelsByControl.set(named, [label]);
          }
        }
        return labelsByControl.get(control) ?? [];
      }][0];
      const questionFor = [(control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): string | null => {
        nativeLabelControls.add(control);
        let explicit: string | null = null;
        for (const label of explicitLabelsOf(control)) {
          charge(context);
          nativeLabels.add(label);
          explicit = appendJoinedText(
            explicit,
            boundedElementText(label, limits.text.question),
            limits.text.question
          );
        }
        if (explicit) return explicit;
        const wrapper = wrappingLabel(control);
        if (wrapper) {
          nativeLabels.add(wrapper);
          const text = boundedElementText(wrapper, limits.text.question);
          if (text) return text;
        }
        return ariaReferencedText(control, "aria-labelledby", limits.text.question) ??
          boundedAttribute(control, "aria-label", limits.text.question);
      }][0];
      // Lever prints a question in the one .application-label beside its field, both inside the
      // smallest .application-question around them, with a trailing star when it must be answered
      // (public Lever forms, 2026-12-18). Only a shown label that holds no control, alone in a box
      // that holds no other box, is a question; anything less clear gives null, and the field is
      // read as on any other page. A label names a text, dropdown or file field only when that field is
      // all its box shows, and a choice only when the box's named choices of that kind share one name.
      // A control's own, different name always wins over it (security review, 2026-12-18).
      type LeverBox = Readonly<{
        box: Element;
        label: Element;
        text: string;
        required: boolean;
        // What an employer's own card says beside the answer, outside the label and the choices.
        note: string | null;
        // The question is the applicant's to read and answer: its label or that note is longer than
        // a reading may hold, or its one field carries a different name of its own.
        leave: boolean;
        // Everything the box shows to answer, and how many names its radios and checkboxes use.
        shown: readonly Element[];
        radioNames: number;
        checkboxNames: number;
      }>;
      const leverPage = isLeverPage();
      const leverBoxes = new Map<Element, LeverBox | null>();
      type LeverCardWords = Readonly<{ title: string | null | undefined; intro: string | null | undefined }>;
      const leverCards = new Map<Element, LeverCardWords>();
      // The words, or undefined when they are longer than a reading may hold. Any other failure, a
      // spent work budget included, still stops the reading.
      const unlessTooLong = [(words: () => string | null): string | null | undefined => {
        try {
          return words();
        } catch (error) {
          if (!(error instanceof NativeError) || error.message !== safeErrorPrefix + "FORM_INSPECTION_OVERSIZE") throw error;
          return undefined;
        }
      }][0];
      // Lever prints an employer's own questions in cards, each under its title ("Professional
      // reference"): the heading of every question in it.
      const leverCard = [(element: Element, form: HTMLFormElement | HTMLDivElement): Element | null => {
        if (!leverPage) return null;
        for (let current = element.parentElement; current && current !== form; current = current.parentElement) {
          charge(context);
          if (current.getAttribute("data-qa") === "additional-cards") return current;
        }
        return null;
      }][0];
      // Anything the applicant answers by typing, picking or attaching, a browser's own or not. The
      // words in or beside it may be theirs.
      const takesAnswer = [(element: Element): boolean => isNativeControl(element)
        ? isQuestionLikeNative(element)
        : (element instanceof HTMLElement && meteredContentEditable(context, element)) ||
          roleTokens(context, element).some((role) =>
            obviousInteractionRoles.has(role) && role !== "button" && role !== "link")][0];
      // The words `root` shows, in order, outside every part `skips` names.
      const looseWords = [(root: Element, skips: (element: Element) => boolean): string | null => {
        let words: string | null = null;
        const visible = new Map<Element, boolean>();
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL, (node) => {
          charge(context);
          return node instanceof Element && (node.matches("script,style,template") || skips(node))
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT;
        });
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (node.nodeType !== 3 || parent === null || !/\S/u.test(node.nodeValue ?? "")) continue;
          let shown = visible.get(parent);
          if (shown === undefined) {
            shown = isVisible(parent);
            visible.set(parent, shown);
          }
          if (!shown) continue;
          chargeString(context, node.nodeValue ?? "");
          words = appendJoinedText(words, (node.nodeValue ?? "").trim(), limits.text.helpText);
        }
        return words;
      }][0];
      // A card's title, and whatever it says outside its questions. Undefined when too long to read,
      // or when something to answer sits outside the question boxes, where no words are surely the card's.
      const leverCardWords = [(card: Element): LeverCardWords => {
        const known = leverCards.get(card);
        if (known !== undefined) return known;
        const title = unlessTooLong(() => {
          let words: string | null = null;
          for (const element of card.querySelectorAll('[data-qa="card-name"]')) {
            charge(context);
            words = appendJoinedText(words, boundedElementText(element, limits.text.formOrSection), limits.text.formOrSection);
          }
          return words;
        });
        let stray = false;
        const read = unlessTooLong(() => looseWords(card, (element) => {
          if (takesAnswer(element)) stray = true;
          // A question's own words are read with its field.
          return stray || element.matches('[data-qa="card-name"], legend, label[for]') ||
            (element.matches(".application-question") && element.querySelector("input, select, textarea") !== null);
        }));
        const intro = stray ? undefined : read;
        const words = { title, intro };
        leverCards.set(card, words);
        return words;
      }][0];
      // Whose question it is may be in the part that can't be read, so every question is the applicant's.
      const leavesLeverCard = [(control: Element, form: HTMLFormElement | HTMLDivElement): boolean => {
        const card = leverCard(control, form);
        if (card === null) return false;
        const { title, intro } = leverCardWords(card);
        return title === undefined || intro === undefined;
      }][0];
      // The nearer of the two: a fieldset around a whole card doesn't hide the card's title.
      const sectionFor = [(control: Element, form: HTMLFormElement | HTMLDivElement): Element | null => {
        const fieldset = nearestSection(control, form);
        const card = leverCard(control, form);
        return card !== null && (fieldset === null || fieldset.contains(card)) ? card : fieldset;
      }][0];
      const sectionHeading = [(section: Element | null, form: HTMLFormElement | HTMLDivElement): string | null => {
        let heading: string | null = null;
        // On Lever every legend and card title around the question counts, the outermost first: any of
        // them may say whose details it asks for.
        for (let at = section; at !== null; at = leverPage ? sectionFor(at, form) : null) {
          charge(context);
          const legend = at instanceof HTMLFieldSetElement ? directLegend(at) : null;
          const words = at instanceof HTMLFieldSetElement
            ? (legend ? boundedElementText(legend, limits.text.formOrSection) : null)
            : leverCardWords(at).title ?? null;
          heading = appendJoinedText(words, heading, limits.text.formOrSection);
        }
        return heading;
      }][0];
      // react-select hides its own input (opacity 0) while it shows a chosen value, and a dropdown
      // that can't be typed into always has a hidden dummy input. Such a dropdown is shown when its
      // control is.
      // Only one in a <form>: a hidden dropdown input anywhere else stays as unseen as before
      // (security review 7).
      const isShownControl = [(element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): boolean => {
        if (isVisible(element)) return true;
        if (!(element instanceof HTMLInputElement) || element.form === null) return false;
        // Lever lays its see-through résumé input over the "Attach résumé" button it sits in, and
        // the button shows the file's name: the field is shown when that button is.
        if (
          leverPage &&
          inputKind(element) === "file" &&
          element.classList.contains("invisible-resume-upload") &&
          element.parentElement !== null &&
          element.parentElement.classList.contains("visible-resume-upload")
        ) {
          return !element.hasAttribute("hidden") && !element.hasAttribute("inert") &&
            getComputedStyle(element).visibility === "visible" &&
            element.getClientRects().length > 0 && isVisible(element.parentElement);
        }
        const parts = reactSelectParts(context, element, inputKind);
        return parts !== null && isVisible(parts.control);
      }][0];
      const readLeverBox = [(box: Element, form: HTMLFormElement | HTMLDivElement): LeverBox | null => {
        const labels: Element[] = [];
        const shown: Element[] = [];
        const radioNames = new Set<string>();
        const checkboxNames = new Set<string>();
        let clear = true;
        let unseen = false;
        // Not a dropdown's options: a list of schools has thousands, and the walk over the whole
        // page has already counted each one.
        const visitShown = [(element: Element): void => {
          if (element.classList.contains("application-question")) clear = false;
          if (element.classList.contains("application-label")) labels.push(element);
          if (!takesAnswer(element)) return;
          if (isNativeControl(element) ? !isShownControl(element) : !isVisible(element)) {
            unseen = true;
            return;
          }
          shown.push(element);
          const kind = element instanceof HTMLInputElement ? inputKind(element) : "";
          if (kind !== "radio" && kind !== "checkbox") return;
          const name = groupingName(element as HTMLInputElement);
          if (name) (kind === "radio" ? radioNames : checkboxNames).add(name);
        }][0];
        for (const element of box.querySelectorAll("*:not(option)")) {
          charge(context);
          visitShown(element);
        }
        if (!clear || labels.length === 0 || (labels.length === 1 && !isVisible(labels[0]))) return null;
        const label = labels[0];
        // Two labels: which one asks is the applicant's to see.
        if (labels.length > 1) {
          return {
            box, label, text: "", required: false, note: null, leave: true,
            shown, radioNames: radioNames.size, checkboxNames: checkboxNames.size
          };
        }
        visitElements(label, false, (element) => {
          if (isNativeControl(element)) clear = false;
        });
        if (!clear) return null;
        const raw = unlessTooLong(() => boundedElementText(label, limits.text.question));
        const text = raw?.replace(/\s*\u2731$/u, "").trim() ?? "";
        if (raw !== undefined && text.length === 0) return null;
        nativeLabels.add(label);
        // Words beside the answer are the employer's only when the box holds one field, or one set of
        // choices, and nothing else to answer, seen or not. A file's button changes its words once a
        // file is chosen, so they are no note.
        const inCard = leverCard(box, form) !== null;
        const kindOf = [(control: Element): string => control instanceof HTMLInputElement ? inputKind(control) : ""][0];
        const choiceKind = shown.length > 0 && ["checkbox", "radio"].includes(kindOf(shown[0])) ? kindOf(shown[0]) : null;
        const settled = !unseen && shown.length > 0 && shown.every(isNativeControl) &&
          (shown.length === 1 || (choiceKind !== null && shown.every((control) => kindOf(control) === choiceKind)));
        const note = !inCard || !settled || kindOf(shown[0]) === "file" ? null : unlessTooLong(() => {
          const named = new Set<Element>([label]);
          for (const control of choiceKind === null ? [] : shown) {
            charge(context);
            for (const own of explicitLabelsOf(control)) named.add(own);
            const wrapper = wrappingLabel(control);
            if (wrapper !== null && !wrapper.contains(label)) named.add(wrapper);
          }
          return looseWords(box, (element) => isNativeControl(element) || named.has(element));
        });
        return {
          box, label, text, required: raw !== undefined && text !== raw, note: note ?? null,
          leave: raw === undefined || note === undefined || (inCard && !settled),
          shown, radioNames: radioNames.size, checkboxNames: checkboxNames.size
        };
      }][0];
      // A name the control carries itself: a label tied to it, a label around it that isn't the
      // one around Lever's own, or an ARIA name. Undefined when it is too long to read.
      const ownName = [(
        control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
        leverLabel: Element
      ): string | null | undefined => unlessTooLong(() => {
        let name: string | null = null;
        for (const label of explicitLabelsOf(control)) {
          charge(context);
          name = appendJoinedText(name, boundedElementText(label, limits.text.question), limits.text.question);
        }
        if (name !== null) return name;
        const wrapper = wrappingLabel(control);
        if (wrapper !== null && !wrapper.contains(leverLabel)) {
          const text = boundedElementText(wrapper, limits.text.question);
          if (text !== null) return text;
        }
        return ariaReferencedText(control, "aria-labelledby", limits.text.question) ??
          boundedAttribute(control, "aria-label", limits.text.question);
      })][0];
      const leverQuestion = [(
        control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
        form: HTMLFormElement | HTMLDivElement
      ): LeverBox | null => {
        if (!leverPage) return null;
        let box: Element | null = null;
        let nested = false;
        let insideForm = false;
        for (let current = control.parentElement; current; current = current.parentElement) {
          charge(context);
          if (current === form) {
            insideForm = true;
            break;
          }
          if (!current.classList.contains("application-question")) continue;
          if (box === null) box = current;
          else nested = true;
        }
        if (box === null || !insideForm) return null;
        let read = leverBoxes.get(box);
        if (read === undefined) {
          read = readLeverBox(box, form);
          leverBoxes.set(box, read);
        }
        // An employer's own question whose box can't be read as one question, or that sits in another
        // question's box: what it shows may say whose details it wants, so it is the applicant's.
        const unsettled: LeverBox | null = leverCard(box, form) === null ? null : {
          box, label: box, text: "", required: read?.required ?? false, note: null, leave: true,
          shown: [], radioNames: 0, checkboxNames: 0
        };
        if (read === null || (nested && unsettled !== null)) return unsettled;
        const kind = control instanceof HTMLInputElement ? inputKind(control) : "";
        if (kind === "radio" || kind === "checkbox") {
          // A choice's own name is its answer, but a group inside the box asks its own question.
          const group = groupBoundary(control, form);
          if (group !== null && box.contains(group)) return unsettled;
          return (kind === "radio" ? read.radioNames : read.checkboxNames) <= 1 ? read : unsettled;
        }
        // One label over several fields: it may say whose they are, whatever each is named.
        if (read.shown.length !== 1 || read.shown[0] !== control) return { ...read, leave: true };
        const name = ownName(control, read.label);
        if (name === null) return read;
        // Two different names ("Your reference's email", "Email address"): either may say whose it is.
        return name !== undefined && name.replace(/\s*\u2731$/u, "").trim() === read.text ? read : { ...read, leave: true };
      }][0];
      // A typeahead whose label is tied to nothing (no for=, no wrapping label, no aria-labelledby
      // that resolves: the owner's live Ashby form): the one label tied to nothing in the smallest
      // box around the input that holds no other question. Anything less clear is no label.
      const typeaheadNeighbourQuestionRoles = new Set([
        "checkbox", "combobox", "group", "radio", "radiogroup", "searchbox", "slider", "spinbutton", "switch", "textbox"
      ]);
      const typeaheadFallbackQuestion = [(
        control: HTMLInputElement,
        form: HTMLFormElement | HTMLDivElement
      ): string | null => {
        let box = control.parentElement;
        for (let depth = 0; box && box !== form && depth < 6; depth += 1) {
          charge(context);
          let otherQuestion = false;
          const looseLabels: HTMLLabelElement[] = [];
          visitElements(box, false, (element) => {
            if (element === control) return;
            if (!isVisible(element)) return;
            // Another question in the box: a native control, anything that presents itself as a
            // field (a custom combobox, textbox or group), or anything editable.
            if (
              isQuestionLikeNative(element) ||
              (element instanceof HTMLElement && meteredContentEditable(context, element)) ||
              roleTokens(context, element).some((role) => typeaheadNeighbourQuestionRoles.has(role))
            ) {
              otherQuestion = true;
            } else if (element instanceof HTMLLabelElement && meteredNativeLabelControl(context, element) === null) {
              // A label another element names with aria-labelledby is that element's label.
              const id = element.getAttribute("id");
              if (id !== null) {
                chargeString(context, id);
                if (document.querySelector(`[aria-labelledby~="${CSS.escape(id)}"]`) !== null) {
                  otherQuestion = true;
                  return;
                }
              }
              looseLabels.push(element);
            }
          });
          if (otherQuestion || looseLabels.length > 1) return null;
          if (looseLabels.length === 1) {
            nativeLabels.add(looseLabels[0]);
            return boundedElementText(looseLabels[0], limits.text.question);
          }
          box = box.parentElement;
        }
        return null;
      }][0];
      // Fix 2 (the owner's Greenhouse run, 2026-12-03): Greenhouse's résumé input sits in a
      // <div role="group" aria-labelledby> whose label is the question ("Resume/CV"), while the
      // input's own <label for> is the text of the button beside it ("Attach"). A file input whose
      // own label is missing, or is only an upload action (a button's text in the same group, or a
      // word such as "Attach" or "Upload"), is named by its nearest group inside its form (a
      // fieldset by its legend, an element with role group by aria-labelledby or aria-label) when
      // that group holds no other field, shown or hidden. Anything less clear keeps the input's
      // own label.
      const fileActionLabels = new Set([
        "attach", "attach file", "attach a file", "upload", "upload file", "upload a file", "browse",
        "choose file", "choose a file", "select file", "select a file", "add file", "add a file"
      ]);
      const actionText = [(text: string | null): string | null => {
        if (text === null) return null;
        chargeString(context, text);
        return text.toLowerCase().replace(/\s+/gu, " ").replace(/[\s*]+$/u, "").trim();
      }][0];
      const fileGroupQuestion = [(
        control: HTMLInputElement,
        form: HTMLFormElement | HTMLDivElement,
        ownQuestion: string | null
      ): string | null => {
        let group: Element | null = null;
        for (let current = control.parentElement; current && current !== form; current = current.parentElement) {
          charge(context);
          if (current instanceof HTMLFieldSetElement || hasRole(context, current, "group")) {
            group = current;
            break;
          }
        }
        if (group === null) return null;
        const ownAction = actionText(ownQuestion);
        let ownIsAction = ownAction === null || ownAction.length === 0 || fileActionLabels.has(ownAction);
        let otherField = false;
        visitElements(group, false, (element) => {
          if (otherField || element === control) return;
          if (
            isQuestionLikeNative(element) ||
            (element instanceof HTMLElement && meteredContentEditable(context, element)) ||
            roleTokens(context, element).some((role) => typeaheadNeighbourQuestionRoles.has(role))
          ) {
            otherField = true;
            return;
          }
          if (
            !ownIsAction &&
            (element instanceof HTMLButtonElement || hasRole(context, element, "button")) &&
            isVisible(element) &&
            actionText(boundedElementText(element, limits.text.question)) === ownAction
          ) ownIsAction = true;
        });
        if (otherField || !ownIsAction) return null;
        if (group instanceof HTMLFieldSetElement) {
          const legend = directLegend(group);
          return legend ? boundedElementText(legend, limits.text.question) : null;
        }
        return ariaReferencedText(group, "aria-labelledby", limits.text.question) ??
          boundedAttribute(group, "aria-label", limits.text.question);
      }][0];
      // A react-select with no label of its own (no for=, no wrapping label, no aria-labelledby
      // that resolves, no aria-label) is named by its nearest fieldset or role=group inside its
      // form, as Fix 2 names a file input, when that group holds no other field, shown or hidden,
      // outside the dropdown's own container.
      const selectGroupQuestion = [(
        control: HTMLInputElement,
        form: HTMLFormElement | HTMLDivElement,
        container: Element
      ): string | null => {
        let group: Element | null = null;
        for (let current = control.parentElement; current && current !== form; current = current.parentElement) {
          charge(context);
          if (current instanceof HTMLFieldSetElement || hasRole(context, current, "group")) {
            group = current;
            break;
          }
        }
        if (group === null) return null;
        let otherField = false;
        visitElements(group, false, (element) => {
          if (otherField || container.contains(element)) return;
          if (
            isQuestionLikeNative(element) ||
            (element instanceof HTMLElement && meteredContentEditable(context, element)) ||
            roleTokens(context, element).some((role) => typeaheadNeighbourQuestionRoles.has(role))
          ) otherField = true;
        });
        if (otherField) return null;
        if (group instanceof HTMLFieldSetElement) {
          const legend = directLegend(group);
          return legend ? boundedElementText(legend, limits.text.question) : null;
        }
        return ariaReferencedText(group, "aria-labelledby", limits.text.question) ??
          boundedAttribute(group, "aria-label", limits.text.question);
      }][0];
      const questionForCustom = [(control: Element): string | null =>
        ariaReferencedText(control, "aria-labelledby", limits.text.question) ??
        boundedAttribute(control, "aria-label", limits.text.question)][0];
      const helpFor = [(control: Element): string | null =>
        ariaReferencedText(control, "aria-describedby", limits.text.helpText)][0];
      // A react-select names its own placeholder ("Select...") with aria-describedby while it is
      // empty, and its live region once a value is chosen. Neither is the question's help, so
      // neither is read: the reading stays the same whether the dropdown is empty, being typed
      // into or chosen. Everything else it names (the field's error) is its help.
      const selectHelpFor = [(control: Element, prefix: string): string | null => {
        const raw = control.getAttribute("aria-describedby");
        if (!raw) return null;
        const ids = assertBounded(raw, limits.text.helpText).trim().split(/\s+/u);
        let joined: string | null = null;
        for (const id of ids) {
          if (!id || id === `${prefix}-placeholder` || id === `${prefix}-live-region`) continue;
          charge(context);
          chargeString(context, id);
          semanticReferenceIds.add(id);
          chargeString(context, id);
          const target = document.getElementById(id);
          joined = appendJoinedText(joined, target ? boundedElementText(target, limits.text.helpText) : null, limits.text.helpText);
        }
        return joined;
      }][0];
      const formTitle = [(form: HTMLFormElement | HTMLDivElement): string | null =>
        ariaReferencedText(form, "aria-labelledby", limits.text.formOrSection) ??
        boundedAttribute(form, "aria-label", limits.text.formOrSection)][0];
      const groupQuestion = [(members: Element[], boundary: Element | null): string | null => {
        const nearestFieldset = [(member: Element): HTMLFieldSetElement | null => {
          for (let current = member.parentElement; current; current = current.parentElement) {
            charge(context);
            if (current instanceof HTMLFieldSetElement) return current;
          }
          return null;
        }][0];
        const section = nearestFieldset(members[0]);
        let sameSection = section !== null;
        for (const member of members) {
          charge(context);
          if (nearestFieldset(member) !== section) sameSection = false;
        }
        if (section instanceof HTMLFieldSetElement && sameSection) {
          const legend = directLegend(section);
          const legendText = legend ? boundedElementText(legend, limits.text.question) : null;
          if (legendText) return legendText;
        }
        const roleGroup = semanticGroup(members[0]);
        let sameRoleGroup = roleGroup !== null;
        for (const member of members) {
          charge(context);
          if (semanticGroup(member) !== roleGroup) sameRoleGroup = false;
        }
        if (roleGroup && sameRoleGroup) {
          return ariaReferencedText(roleGroup, "aria-labelledby", limits.text.question) ??
            boundedAttribute(roleGroup, "aria-label", limits.text.question);
        }
        if (boundary && (hasRole(context, boundary, "group") || hasRole(context, boundary, "radiogroup"))) {
          return ariaReferencedText(boundary, "aria-labelledby", limits.text.question) ??
            boundedAttribute(boundary, "aria-label", limits.text.question);
        }
        return null;
      }][0];

      const emptyConstraints = [(): RawConstraints => ({
        minLength: null,
        maxLength: null,
        min: null,
        max: null,
        step: null,
        acceptedFileTypes: [],
        multiple: false
      })][0];
      const unsupportedField = [(
        question: string | null,
        helpText: string | null,
        reason: "RICH_TEXT" | "CUSTOM_COMBOBOX" | "UNSUPPORTED_CONTROL",
        required: boolean
      ): RawField => ({
        question,
        helpText,
        fieldType: "UNSUPPORTED",
        unsupportedReason: reason,
        required,
        autocomplete: null,
        constraints: emptyConstraints(),
        choices: []
      })][0];
      const autocompleteFor = [(control: Element): string | null => {
        const raw = control.getAttribute("autocomplete");
        if (!raw) return null;
        chargeString(context, raw);
        const candidate = raw.trim().toLowerCase();
        return (limits.autocomplete as readonly string[]).includes(candidate) ? candidate : null;
      }][0];
      const lengthConstraints = [(control: HTMLInputElement | HTMLTextAreaElement): Pick<RawConstraints, "minLength" | "maxLength"> | null => {
        const minLength = control.minLength >= 0 ? control.minLength : null;
        const maxLength = control.maxLength >= 0 ? control.maxLength : null;
        if (
          (minLength !== null && minLength > 4_000) ||
          (maxLength !== null && maxLength > 4_000) ||
          (minLength !== null && maxLength !== null && minLength > maxLength)
        ) return null;
        return { minLength, maxLength };
      }][0];
      const constraintAttribute = [(control: Element, name: string): string | null => {
        const raw = control.getAttribute(name);
        if (raw === null || raw === "") return null;
        if (exceedsCodePointLimit(raw, 64) || encoder.encode(raw).byteLength > 256) {
          fail("FORM_STRUCTURE_UNSUPPORTED");
        }
        return raw;
      }][0];
      const acceptedFileTypes = [(control: HTMLInputElement): {
        accepted: RawConstraints["acceptedFileTypes"];
        unknown: boolean;
      } => {
        const mapping: Record<string, RawConstraints["acceptedFileTypes"][number]> = {
          ".pdf": "PDF",
          "application/pdf": "PDF",
          ".doc": "DOC",
          "application/msword": "DOC",
          ".docx": "DOCX",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "DOCX",
          ".rtf": "RTF",
          "application/rtf": "RTF",
          "text/rtf": "RTF",
          ".txt": "TXT",
          "text/plain": "TXT"
        };
        const raw = control.getAttribute("accept");
        if (!raw) return { accepted: [], unknown: false };
        if (raw.length > 4_096 || encoder.encode(raw).byteLength > 4_096) {
          fail("FORM_INSPECTION_OVERSIZE");
        }
        if (raw.trim() === "") return { accepted: [], unknown: false };
        const accepted: RawConstraints["acceptedFileTypes"] = [];
        let unknown = false;
        let tokenStart = 0;
        let tokenOversize = false;
        for (let index = 0; index <= raw.length; index += 1) {
          if (index < raw.length && raw[index] !== ",") {
            if (index - tokenStart >= 256) tokenOversize = true;
            continue;
          }
          const wasOversize = tokenOversize;
          const token = wasOversize ? "" : raw.slice(tokenStart, index)
            .replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/gu, "").toLowerCase();
          tokenStart = index + 1;
          tokenOversize = false;
          if (wasOversize) unknown = true;
          if (!token) continue;
          charge(context);
          const category = mapping[token];
          if (!category) {
            unknown = true;
          } else if (!accepted.includes(category)) {
            accepted.push(category);
          }
        }
        return { accepted, unknown };
      }][0];
      const optionVisible = [(option: HTMLOptionElement): boolean => {
        const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null;
        if (option.hasAttribute("hidden") || group?.hasAttribute("hidden")) return false;
        const optionStyle = getComputedStyle(option);
        const groupStyle = group ? getComputedStyle(group) : null;
        return optionStyle.display !== "none" && optionStyle.visibility !== "hidden" &&
          optionStyle.visibility !== "collapse" && groupStyle?.display !== "none" &&
          groupStyle?.visibility !== "hidden" && groupStyle?.visibility !== "collapse";
      }][0];
      const optionLabel = [(option: HTMLOptionElement): string | null => {
        const explicit = boundedAttribute(option, "label", limits.text.choiceLabel);
        const own = explicit ?? boundedElementText(option, limits.text.choiceLabel);
        if (!own) return null;
        const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null;
        const groupLabel = group ? boundedAttribute(group, "label", limits.text.choiceLabel) : null;
        return groupLabel ? assertBounded(`${groupLabel}: ${own}`, limits.text.choiceLabel) : own;
      }][0];

      // Ashby's hosted application page (jobs.ashbyhq.com) renders its fields without a <form>,
      // inside one application panel, <div id="form" role="tabpanel"> (live case 2026-11-17).
      // On that host only, and only when the page has no <form> at all, that panel stands in
      // for the form. Anything else (another host, a <form> anywhere, no panel, two panels, a
      // hidden panel) gives null, and a field outside any form stops the reading as before.
      const ashbyPanelPossible = [(): boolean => {
        const location = protectedWindow.location;
        return location.protocol === "https:" && location.hostname === "jobs.ashbyhq.com" &&
          (nativeApply(nativeDocumentFormsGet, document, []) as HTMLCollectionOf<HTMLFormElement>).length === 0;
      }][0];
      // The panel must be a plain <div> whose only role is tabpanel, with no shadow root of its
      // own and not editable: then the ordinary scans below see everything inside it.
      const ashbyApplicationPanel = [(elements: readonly Element[]): HTMLDivElement | null => {
        let panel: HTMLDivElement | null = null;
        for (const element of elements) {
          charge(context);
          if (element instanceof HTMLFormElement) return null;
          if (!(element instanceof HTMLElement) || element.id !== "form") continue;
          const roles = roleTokens(context, element);
          if (roles.length !== 1 || roles[0] !== "tabpanel") continue;
          if (
            panel ||
            !(element instanceof HTMLDivElement) ||
            element.shadowRoot !== null ||
            meteredContentEditable(context, element)
          ) return null;
          panel = element;
        }
        return panel && isVisible(panel) ? panel : null;
      }][0];
      const isWithin = [(element: Element, root: Element): boolean => {
        for (let current: Element | null = element; current; current = current.parentElement) {
          charge(context);
          if (current === root) return true;
        }
        return false;
      }][0];

      const nativeByForm = new Map<HTMLFormElement | HTMLDivElement, Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>>();
      const documentElements: Element[] = [];
      const formlessControls: Array<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement> = [];
      let retainedNativeControls = 0;
      const retainControl = [(
        owner: HTMLFormElement | HTMLDivElement,
        element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      ): void => {
        retainedNativeControls += 1;
        if (retainedNativeControls > limits.maxFieldsTotal + limits.maxChoicesTotal) {
          fail("FORM_INSPECTION_OVERSIZE");
        }
        let controls = nativeByForm.get(owner);
        if (!controls) {
          if (nativeByForm.size >= limits.maxForms) fail("FORM_INSPECTION_OVERSIZE");
          controls = [];
          nativeByForm.set(owner, controls);
        }
        controls.push(element);
      }][0];
      const formlessAllowed = ashbyPanelPossible();
      visitElements(document, false, (element) => {
        documentElements.push(element);
        if (element instanceof HTMLLabelElement) documentLabels.push(element);
        if (!isQuestionLikeNative(element) || !isShownControl(element)) return;
        if (element instanceof HTMLInputElement && inputKind(element) === "password") {
          fail("EMPLOYER_AUTH_REQUIRED_UNSUPPORTED");
        }
        const kind = element instanceof HTMLInputElement ? inputKind(element) : "";
        // Human-Submit MVP: an initially effectively disabled text/select
        // control remains outside the candidate. Radio/checkbox members stay
        // only so their grouped inspection semantics remain truthful.
        const canContribute = !isEffectivelyDisabled(element) || kind === "radio" || kind === "checkbox";
        if (element.form === null) {
          if (!canContribute) return;
          // Only Ashby's panel can own it, decided once the whole page has been seen.
          if (!formlessAllowed) fail("FORM_STRUCTURE_UNSUPPORTED");
          formlessControls.push(element);
          return;
        }
        if (!canContribute) return;
        retainControl(element.form, element);
      });

      const implicitForm = formlessControls.length > 0 ? ashbyApplicationPanel(documentElements) : null;
      if (formlessControls.length > 0) {
        const panel = implicitForm ?? fail("FORM_STRUCTURE_UNSUPPORTED");
        for (const control of formlessControls) {
          charge(context);
          if (!isWithin(control, panel)) fail("FORM_STRUCTURE_UNSUPPORTED");
          retainControl(panel, control);
        }
        // Without a form, radios are grouped by name across the whole page: a same-named radio
        // outside the panel would change along with one inside it.
        const radioNames = new Set<string>();
        for (const control of formlessControls) {
          charge(context);
          if (control instanceof HTMLInputElement && inputKind(control) === "radio") radioNames.add(groupingName(control));
        }
        if (radioNames.size > 0) {
          for (const element of documentElements) {
            charge(context);
            if (
              element instanceof HTMLInputElement &&
              inputKind(element) === "radio" &&
              radioNames.has(groupingName(element)) &&
              !isWithin(element, panel)
            ) fail("FORM_STRUCTURE_UNSUPPORTED");
          }
        }
      }

      let totalFields = 0;
      let totalChoices = 0;
      const reportForms: Array<{ title: string | null; sections: Array<{ heading: string | null; fields: RawField[] }> }> = [];
      const referenceForms: Array<{
        form: HTMLFormElement | HTMLDivElement;
        kind: "FORM" | "ASHBY_PANEL";
        sections: Array<{ fields: Array<{ control: Element; choices: Element[] }> }>;
      }> = [];

      const forms: Array<HTMLFormElement | HTMLDivElement> = [];
      for (const form of nativeApply(nativeDocumentFormsGet, document, []) as HTMLCollectionOf<HTMLFormElement>) {
        charge(context);
        forms.push(form);
        for (const member of nativeApply(nativeFormElementsGet, form, []) as HTMLFormControlsCollection) {
          charge(context);
          if (
            member instanceof NativeElement &&
            hasCustomElementName(context, member) &&
            !isNativeControl(member)
          ) fail("FORM_STRUCTURE_UNSUPPORTED");
        }
      }
      if (implicitForm) {
        // A <form> lists its custom form controls (checked above); the panel lists none, so no
        // custom element may sit anywhere inside it.
        visitElements(implicitForm, true, (member) => {
          if (hasCustomElementName(context, member) && !isNativeControl(member)) fail("FORM_STRUCTURE_UNSUPPORTED");
        });
        forms.push(implicitForm);
      }

      for (const form of forms) {
        charge(context);
        const nativeControls = nativeByForm.get(form) ?? [];
        const nativeControlSet = new Set<Element>(nativeControls);
        const representableCustom = new Set<Element>();
        // The suggestion lists the form's location typeaheads name: open, they are excused from
        // the completeness check below, and nothing in them is a field.
        const typeaheadListboxes = new Set<Element>();
        visitElements(form, false, (candidate) => {
          if (isNativeControl(candidate) || !isVisible(candidate)) return;
          const recognizedRoles = roleTokens(context, candidate)
            .filter((role) => obviousInteractionRoles.has(role));
          if (recognizedRoles.length > 1) fail("FORM_STRUCTURE_UNSUPPORTED");
          const isCombobox = recognizedRoles.length === 1 && recognizedRoles[0] === "combobox";
          let inheritsEditable = false;
          for (let current = candidate.parentElement; current; current = current.parentElement) {
            charge(context);
            if (current instanceof HTMLElement && meteredContentEditable(context, current)) {
              inheritsEditable = true;
              break;
            }
            if (current === form) break;
          }
          const isRichText =
            candidate instanceof HTMLElement &&
            meteredContentEditable(context, candidate) &&
            !inheritsEditable;
          if (!isCombobox && !isRichText) return;
          if (containsStrictInteraction(candidate, isRichText ? candidate : null)) {
            fail("FORM_STRUCTURE_UNSUPPORTED");
          }
          assertInspectableCustomElement(candidate);
          if (!questionForCustom(candidate)) fail("FORM_STRUCTURE_UNSUPPORTED");
          if (representableCustom.size >= limits.maxFieldsTotal) fail("FORM_INSPECTION_OVERSIZE");
          representableCustom.add(candidate);
        });

        const visibleRadios: HTMLInputElement[] = [];
        const visibleCheckboxes: HTMLInputElement[] = [];
        for (const control of nativeControls) {
          charge(context);
          if (!(control instanceof HTMLInputElement)) continue;
          const kind = inputKind(control);
          if (kind === "radio") visibleRadios.push(control);
          if (kind === "checkbox") visibleCheckboxes.push(control);
        }

        const consumed = new Set<Element>();
        const completenessRoots = new Set<Element>([form]);
        const sectionOrder: Array<Element | null> = [];
        const sectionFields = new Map<Element | null, FieldSource[]>();
        let formFieldCount = 0;
        const addCompletenessRoot = [(boundary: Element | null): void => {
          if (!boundary) return;
          let current: Element | null = boundary;
          while (current) {
            charge(context);
            if (current === form) return;
            current = current.parentElement;
          }
          completenessRoots.add(boundary);
        }][0];
        // What a Lever card says above its questions, and beside this one, is part of what every kind
        // of question asks. Too long to read, it leaves the question to the applicant.
        const withCardWords = [(source: FieldSource): FieldSource => {
          const card = source.field.question === null ? null : leverCard(source.control, form);
          if (card === null) return source;
          const lever = isNativeControl(source.control) ? leverQuestion(source.control, form) : null;
          const helpText = unlessTooLong(() => appendJoinedText(
            appendJoinedText(leverCardWords(card).intro ?? null, source.field.helpText, limits.text.helpText),
            lever?.note ?? null,
            limits.text.helpText
          ));
          return helpText === undefined
            ? { ...source, field: unsupportedField(null, null, "UNSUPPORTED_CONTROL", source.field.required), choices: [] }
            : { ...source, field: { ...source.field, helpText } };
        }][0];
        const addField = [(read: FieldSource): void => {
          const source = withCardWords(read);
          if (totalFields >= limits.maxFieldsTotal) fail("FORM_INSPECTION_OVERSIZE");
          let sources = sectionFields.get(source.section);
          if (!sources) {
            if (sectionFields.size >= limits.maxSectionsPerForm) fail("FORM_INSPECTION_OVERSIZE");
            sources = [];
            sectionFields.set(source.section, sources);
            sectionOrder.push(source.section);
          }
          totalFields += 1;
          formFieldCount += 1;
          sources.push(source);
        }][0];
        const commitChoices = [(count: number): void => {
          if (count > limits.maxChoicesPerField || totalChoices > limits.maxChoicesTotal - count) {
            fail("FORM_INSPECTION_OVERSIZE");
          }
          totalChoices += count;
        }][0];

        // A question longer than a reading may hold (a legal notice, say) is the applicant's to read
        // and answer: reported without its words, never written, and no reason to refuse the rest
        // of the form. Any other failure, a spent work budget included, still stops the reading.
        const leavesLongQuestion = [(source: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): boolean => {
          const lever = leverQuestion(source, form);
          // A custom dropdown shows its chosen value among its box's words. Lever draws none in a card.
          const customInCard = isNativeCustomCombobox(context, source) && leverCard(source, form) !== null;
          if (
            !customInCard &&
            !leavesLeverCard(source, form) &&
            (lever !== null ? !lever.leave : unlessTooLong(() => questionFor(source)) !== undefined)
          ) return false;
          addField({
            field: unsupportedField(null, null, "UNSUPPORTED_CONTROL", reportedRequired(context, source)),
            control: source,
            choices: [],
            section: sectionFor(source, form)
          });
          return true;
        }][0];
        for (const source of documentElements) {
          charge(context);
          const includedNative = isNativeControl(source) && nativeControlSet.has(source);
          const includedCustom = representableCustom.has(source);
          if (!includedNative && !includedCustom) continue;
          if (consumed.has(source)) continue;
          if (!isNativeControl(source)) {
            const field = unsupportedField(
              questionForCustom(source),
              helpFor(source),
              source instanceof HTMLElement && meteredContentEditable(context, source) ? "RICH_TEXT" : "CUSTOM_COMBOBOX",
              reportedRequired(context, source)
            );
            completenessRoots.add(source);
            addField({ field, control: source, choices: [], section: sectionFor(source, form) });
            continue;
          }

          // A radio's or a grouped checkbox's label is a choice, judged with its group below.
          const sourceKind = source instanceof HTMLInputElement ? inputKind(source) : "";
          if (sourceKind !== "radio" && sourceKind !== "checkbox" && leavesLongQuestion(source)) continue;

          if (source instanceof NativeHTMLInputElement && isNativeCustomCombobox(context, source)) {
            // A react-select dropdown: a text field marked as one, while closed (or while Fill
            // itself has it open). Open by anyone else, it is the unsupported combobox it always
            // was. It is never a typeahead.
            const selectParts = reactSelectParts(context, source, inputKind);
            if (selectParts !== null) {
              const fillHasItOpen = pendingSelect !== null && pendingSelect.input === source;
              if (fillHasItOpen || reactSelectClosed(context, source)) {
                // The list Fill opened is excused from the completeness check below while Fill waits
                // on it, if the page made it after Fill began.
                const openList = fillHasItOpen ? reactSelectListbox(context, source, selectParts) : null;
                if (openList !== null && pendingSelect !== null && !pendingSelect.existingElements.has(openList)) {
                  typeaheadListboxes.add(openList);
                }
                addField({
                  field: {
                    question: questionFor(source) ?? selectGroupQuestion(source, form, selectParts.container),
                    helpText: selectHelpFor(source, selectParts.prefix),
                    fieldType: "TEXT",
                    unsupportedReason: null,
                    required: reportedRequired(context, source),
                    autocomplete: autocompleteFor(source),
                    constraints: { ...emptyConstraints(), customSelect: selectParts.mode },
                    choices: []
                  },
                  control: source,
                  choices: [],
                  section: sectionFor(source, form)
                });
                continue;
              }
              addField({
                field: unsupportedField(questionFor(source), helpFor(source), "CUSTOM_COMBOBOX", reportedRequired(context, source)),
                control: source,
                choices: [],
                section: sectionFor(source, form)
              });
              continue;
            }
            const typeaheadLengths = isTypeaheadInput(context, source, inputKind) ? lengthConstraints(source) : null;
            if (typeaheadLengths) {
              // Its list is excused from the completeness check only while closed (it holds no
              // option at all, shown or hidden, enabled or disabled), or while Fill itself has
              // typed into this input and waits on that list. A list already holding options when
              // the form is read may be a question of its own, so it is judged as one, as before.
              const listbox = typeaheadListbox(context, source);
              if (
                listbox !== null &&
                (
                  !typeaheadListHoldsOption(context, listbox) ||
                  (
                    pendingTypeahead !== null &&
                    pendingTypeahead.input === source &&
                    isTypeaheadListTrusted(pendingTypeahead, listbox)
                  )
                )
              ) typeaheadListboxes.add(listbox);
              addField({
                field: {
                  question: questionFor(source) ?? typeaheadFallbackQuestion(source, form),
                  helpText: helpFor(source),
                  fieldType: "TEXT",
                  unsupportedReason: null,
                  required: reportedRequired(context, source),
                  autocomplete: autocompleteFor(source),
                  constraints: { ...emptyConstraints(), ...typeaheadLengths, typeahead: true },
                  choices: []
                },
                control: source,
                choices: [],
                section: sectionFor(source, form)
              });
              continue;
            }
            addField({
              field: unsupportedField(
                questionFor(source),
                helpFor(source),
                "CUSTOM_COMBOBOX",
                reportedRequired(context, source)
              ),
              control: source,
              choices: [],
              section: sectionFor(source, form)
            });
            continue;
          }

          if (source instanceof HTMLInputElement && inputKind(source) === "radio") {
            const name = groupingName(source);
            if (!name) fail("FORM_STRUCTURE_UNSUPPORTED");
            const lever = leverQuestion(source, form);
            const boundary = lever?.box ?? groupBoundary(source, form);
            if (lever?.leave || leavesLeverCard(source, form) || (!boundary && form === implicitForm)) {
              // Ashby's consent to text messages is a Yes/No with no group and no question (Vanta
              // and Ramp, 2026-12-18). It is the applicant's to give: never written, and no reason
              // to refuse the rest of the form. So is a Lever question too long to read.
              for (const member of visibleRadios) {
                charge(context);
                if (groupingName(member) === name) consumed.add(member);
              }
              addField({
                field: unsupportedField(null, null, "UNSUPPORTED_CONTROL", lever?.required ?? false),
                control: source,
                choices: [],
                section: sectionFor(source, form)
              });
              continue;
            }
            if (!boundary) fail("FORM_STRUCTURE_UNSUPPORTED");
            const sameName: HTMLInputElement[] = [];
            for (const member of visibleRadios) {
              charge(context);
              if (groupingName(member) !== name || isNativeCustomCombobox(context, member)) continue;
              if ((leverQuestion(member, form)?.box ?? groupBoundary(member, form)) !== boundary) {
                fail("FORM_STRUCTURE_UNSUPPORTED");
              }
              if (sameName.length >= limits.maxChoicesPerField) fail("FORM_INSPECTION_OVERSIZE");
              sameName.push(member);
            }
            for (const member of sameName) {
              charge(context);
              consumed.add(member);
            }
            let hasEnabledRadio = false;
            for (const member of sameName) {
              charge(context);
              if (!isEffectivelyDisabled(member)) hasEnabledRadio = true;
            }
            if (!hasEnabledRadio) continue;
            const question = lever?.text ?? groupQuestion(sameName, boundary);
            if (!question) fail("FORM_STRUCTURE_UNSUPPORTED");
            const choices: RawChoice[] = [];
            for (const member of sameName) {
              charge(context);
              const label = questionFor(member);
              if (!label) fail("FORM_STRUCTURE_UNSUPPORTED");
              choices.push({ label: label as string, disabled: isEffectivelyDisabled(member) });
            }
            commitChoices(choices.length);
            addCompletenessRoot(boundary);
            let required = lever?.required ?? false;
            for (const member of sameName) {
              charge(context);
              if (!isEffectivelyDisabled(member) && reportedRequired(context, member)) required = true;
            }
            addField({
              field: {
                question: question as string,
                helpText: helpFor(boundary as Element),
                fieldType: "RADIO_GROUP",
                unsupportedReason: null,
                required,
                autocomplete: null,
                constraints: emptyConstraints(),
                choices
              },
              control: source,
              choices: sameName,
              section: sectionFor(source, form)
            });
            continue;
          }

          if (source instanceof HTMLInputElement && inputKind(source) === "checkbox") {
            const name = groupingName(source);
            const lever = leverQuestion(source, form);
            if (lever?.leave || leavesLeverCard(source, form)) {
              addField({
                field: unsupportedField(null, null, "UNSUPPORTED_CONTROL", lever?.required ?? false),
                control: source,
                choices: [],
                section: sectionFor(source, form)
              });
              continue;
            }
            const boundary = lever?.box ?? groupBoundary(source, form);
            const sameGroup: HTMLInputElement[] = [];
            if (name) {
              for (const member of visibleCheckboxes) {
                charge(context);
                if (
                  groupingName(member) !== name ||
                  isNativeCustomCombobox(context, member) ||
                  (leverQuestion(member, form)?.box ?? groupBoundary(member, form)) !== boundary
                ) continue;
                if (sameGroup.length >= limits.maxChoicesPerField) fail("FORM_INSPECTION_OVERSIZE");
                sameGroup.push(member);
              }
            }
            let hasActiveMember = false;
            for (const member of sameGroup) {
              charge(context);
              if (!isEffectivelyDisabled(member)) hasActiveMember = true;
            }
            const groupTitle = sameGroup.length >= 2 ? lever?.text ?? groupQuestion(sameGroup, boundary) : null;
            if (sameGroup.length >= 2 && hasActiveMember && groupTitle) {
              // Lever's script takes "required" off its checkboxes as soon as one is ticked: only
              // the question's star says it is, before and after.
              const required = lever?.required ?? reportedRequired(context, sameGroup[0]);
              for (const member of sameGroup) {
                charge(context);
                if (lever === null && reportedRequired(context, member) !== required) {
                  fail("FORM_STRUCTURE_UNSUPPORTED");
                }
              }
              for (const member of sameGroup) {
                charge(context);
                consumed.add(member);
              }
              const choices: RawChoice[] = [];
              for (const member of sameGroup) {
                charge(context);
                const label = questionFor(member);
                if (!label) fail("FORM_STRUCTURE_UNSUPPORTED");
                choices.push({ label: label as string, disabled: isEffectivelyDisabled(member) });
              }
              commitChoices(choices.length);
              addCompletenessRoot(boundary);
              addField({
                field: {
                  question: groupTitle,
                  helpText: helpFor(boundary ?? source),
                  fieldType: "CHECKBOX_GROUP",
                  unsupportedReason: null,
                  required,
                  autocomplete: null,
                  constraints: emptyConstraints(),
                  choices
                },
                control: source,
                choices: sameGroup,
                section: sectionFor(source, form)
              });
              continue;
            }
            if (isEffectivelyDisabled(source) || leavesLongQuestion(source)) continue;
            // A lone Lever checkbox is its question and its own words together.
            const ownWords = questionFor(source);
            const bothTexts = lever === null || ownWords === null || ownWords.includes(lever.text)
              ? ownWords ?? lever?.text ?? null
              : `${lever.text} ${ownWords}`;
            if (
              lever !== null && bothTexts !== null && (
                exceedsCodePointLimit(bothTexts, limits.text.question.codePoints) ||
                encoder.encode(bothTexts).byteLength > limits.text.question.utf8Bytes
              )
            ) {
              addField({
                field: unsupportedField(lever.text, helpFor(source), "UNSUPPORTED_CONTROL", lever.required),
                control: source,
                choices: [],
                section: sectionFor(source, form)
              });
              continue;
            }
            addField({
              field: {
                question: bothTexts,
                helpText: helpFor(source),
                fieldType: "CHECKBOX_BOOLEAN",
                unsupportedReason: null,
                required: lever?.required ?? reportedRequired(context, source),
                autocomplete: autocompleteFor(source),
                constraints: emptyConstraints(),
                choices: []
              },
              control: source,
              choices: [],
              section: sectionFor(source, form)
            });
            continue;
          }

          const lever = leverQuestion(source, form);
          if (lever !== null) nativeLabelControls.add(source);
          const question = lever?.text ?? questionFor(source);
          const helpText = helpFor(source);
          const required = reportedRequired(context, source) || (lever?.required ?? false);
          const autocomplete = autocompleteFor(source);
          const section = sectionFor(source, form);

          // Lever's location box empties itself when it is left without a pick from its own list,
          // which only its own search can offer: the applicant's, or Lever's résumé reading's.
          if (leverPage && source instanceof HTMLInputElement && source.classList.contains("location-input")) {
            addField({
              field: unsupportedField(question, helpText, "CUSTOM_COMBOBOX", required),
              control: source,
              choices: [],
              section
            });
            continue;
          }

          if (source instanceof HTMLSelectElement) {
            const writerFieldType = classifyNativeWriterFieldType(source, null, source.multiple, false);
            const rawChoices: RawChoice[] = [];
            const choiceElements: Element[] = [];
            // Lever's list of schools runs to thousands of options: more than a reading may hold
            // leaves the dropdown to the applicant, unread, instead of refusing the whole form.
            let invalidChoice = leverPage && source.options.length >
              Math.min(limits.maxChoicesPerField, limits.maxChoicesTotal - totalChoices);
            for (const option of invalidChoice ? [] : source.options) {
              charge(context);
              if (!optionVisible(option)) continue;
              const label = optionLabel(option);
              if (!label) {
                invalidChoice = true;
                break;
              }
              const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement : null;
              if (rawChoices.length >= limits.maxChoicesPerField) fail("FORM_INSPECTION_OVERSIZE");
              rawChoices.push({ label, disabled: isEffectivelyDisabled(option) || Boolean(group?.disabled) });
              choiceElements.push(option);
            }
            if (invalidChoice || rawChoices.length === 0) {
              addField({
                field: unsupportedField(question, helpText, "UNSUPPORTED_CONTROL", required),
                control: source,
                choices: [],
                section
              });
            } else {
              commitChoices(rawChoices.length);
              addField({
                field: {
                  question,
                  helpText,
                  fieldType: writerFieldType ?? "SELECT_MANY",
                  unsupportedReason: null,
                  required,
                  autocomplete,
                  constraints: emptyConstraints(),
                  choices: rawChoices
                },
                control: source,
                choices: choiceElements,
                section
              });
            }
            continue;
          }

          if (source instanceof HTMLTextAreaElement) {
            const writerFieldType = classifyNativeWriterFieldType(source, null, null, false);
            if (writerFieldType !== "TEXTAREA") return fail("FORM_INSPECTION_INVALID");
            const lengths = lengthConstraints(source);
            const field: RawField = lengths ? {
              question,
              helpText,
              fieldType: writerFieldType,
              unsupportedReason: null,
              required,
              autocomplete,
              constraints: { ...emptyConstraints(), ...lengths },
              choices: []
            } : unsupportedField(question, helpText, "UNSUPPORTED_CONTROL", required);
            addField({ field, control: source, choices: [], section });
            continue;
          }

          const kind = inputKind(source);
          const writerFieldType = classifyNativeWriterFieldType(
            source,
            kind,
            null,
            isNativeCustomCombobox(context, source)
          );
          if (writerFieldType !== null) {
            const lengths = lengthConstraints(source);
            const field: RawField = lengths ? {
              question,
              helpText,
              fieldType: writerFieldType,
              unsupportedReason: null,
              required,
              autocomplete,
              constraints: { ...emptyConstraints(), ...lengths },
              choices: []
            } : unsupportedField(question, helpText, "UNSUPPORTED_CONTROL", required);
            addField({ field, control: source, choices: [], section });
          } else if (kind === "number" || kind === "date") {
            addField({
              field: {
                question,
                helpText,
                fieldType: kind.toUpperCase(),
                unsupportedReason: null,
                required,
                autocomplete,
                constraints: {
                  ...emptyConstraints(),
                  min: constraintAttribute(source, "min"),
                  max: constraintAttribute(source, "max"),
                  step: constraintAttribute(source, "step")
                },
                choices: []
              },
              control: source,
              choices: [],
              section
            });
          } else if (kind === "file") {
            const restrictions = acceptedFileTypes(source);
            const multiple = source.hasAttribute("multiple");
            if (multiple && restrictions.unknown) fail("FORM_STRUCTURE_UNSUPPORTED");
            // A list that names DOCX takes the approved document whatever else it names (an
            // Ashby résumé input also lists formats such as .odt). Without DOCX an unknown entry
            // could be a wildcard, so the field stays the applicant's (QA-2c).
            const unknownWithoutDocx = restrictions.unknown && !restrictions.accepted.includes("DOCX");
            const fileQuestion = lever?.text ?? fileGroupQuestion(source, form, question) ?? question;
            // A directory picker (webkitdirectory) selects many files: never a single upload.
            const field = unknownWithoutDocx || source.hasAttribute("webkitdirectory") ? unsupportedField(
              fileQuestion, helpText, "UNSUPPORTED_CONTROL", required
            ) : {
              question: fileQuestion,
              helpText,
              fieldType: "FILE_UPLOAD",
              unsupportedReason: null,
              required,
              autocomplete,
              constraints: { ...emptyConstraints(), acceptedFileTypes: restrictions.accepted, multiple },
              choices: []
            };
            addField({ field, control: source, choices: [], section });
          } else {
            addField({
              field: unsupportedField(question, helpText, "UNSUPPORTED_CONTROL", required),
              control: source,
              choices: [],
              section
            });
          }
        }

        // A typeahead's own open list, or a plain option or wrapper inside it: never a control,
        // button, link, frame or anything editable, which the usual rules still judge.
        const isTypeaheadSuggestion = [(element: Element): boolean => {
          for (const listbox of typeaheadListboxes) {
            charge(context);
            if (element === listbox) return true;
            if (!listbox.contains(element)) continue;
            return !(
              isNativeControl(element) ||
              element instanceof HTMLButtonElement ||
              element instanceof HTMLAnchorElement ||
              element instanceof HTMLIFrameElement ||
              (element instanceof HTMLElement && meteredContentEditable(context, element)) ||
              roleTokens(context, element).some((role) => obviousInteractionRoles.has(role))
            );
          }
          return false;
        }][0];
        // Ashby shows notices in its rich-text box switched to read-only: nothing to type in or
        // focus, only words. Everything inside it is still checked on its own.
        const isReadOnlyNotice = [(element: Element): boolean => {
          if (implicitForm === null || !(element instanceof HTMLDivElement)) return false;
          const roles = roleTokens(context, element);
          return roles.length === 1 && roles[0] === "textbox" &&
            element.getAttribute("contenteditable") === "false" &&
            !meteredContentEditable(context, element) && element.tabIndex < 0;
        }][0];
        for (const root of completenessRoots) {
          charge(context);
          visitElements(root, true, (element) => {
            if (!isVisible(element)) return;
            if (element instanceof HTMLIFrameElement) fail("FORM_STRUCTURE_UNSUPPORTED");
            if (isNativeControl(element)) return;
            if (representableCustom.has(element)) return;
            // Ashby's panel is the boundary itself, and as a tab panel it is focusable
            // (tabindex="0"): only that is excused. Everything inside it is still checked.
            if (element === implicitForm) {
              assertInspectableCustomElement(element);
              return;
            }
            let representedRichTextAncestor: HTMLElement | null = null;
            for (let current = element.parentElement; current; current = current.parentElement) {
              charge(context);
              if (
                current instanceof HTMLElement &&
                meteredContentEditable(context, current) &&
                representableCustom.has(current)
              ) {
                representedRichTextAncestor = current;
                break;
              }
              if (current === form) break;
            }
            if (isPassiveInheritedRichTextNode(element, representedRichTextAncestor)) return;
            assertInspectableCustomElement(element);
            if (
              isObviousInteraction(element) &&
              !isReadOnlyNotice(element) &&
              !isOrdinaryFormAction(element) &&
              !isTypeaheadSuggestion(element)
            ) {
              fail("FORM_STRUCTURE_UNSUPPORTED");
            }
          });
        }

        if (formFieldCount === 0) continue;
        if (reportForms.length >= limits.maxForms) fail("FORM_INSPECTION_OVERSIZE");

        const reportSections: Array<{ heading: string | null; fields: RawField[] }> = [];
        const referenceSections: Array<{ fields: Array<{ control: Element; choices: Element[] }> }> = [];
        for (const section of sectionOrder) {
          charge(context);
          const sources = sectionFields.get(section) ?? [];
          const reportFields: RawField[] = [];
          const referenceFields: Array<{ control: Element; choices: Element[] }> = [];
          for (const source of sources) {
            charge(context);
            reportFields.push(source.field);
            referenceFields.push({ control: source.control, choices: source.choices });
          }
          reportSections.push({
            heading: sectionHeading(section, form),
            fields: reportFields
          });
          referenceSections.push({
            fields: referenceFields
          });
        }
        reportForms.push({ title: formTitle(form), sections: reportSections });
        referenceForms.push({ form, kind: form === implicitForm ? "ASHBY_PANEL" : "FORM", sections: referenceSections });
      }

      if (reportForms.length === 0) fail("FORM_STRUCTURE_UNSUPPORTED");
      const retainedSemanticReferenceIds: string[] = [];
      for (const id of semanticReferenceIds) {
        charge(context);
        retainedSemanticReferenceIds.push(id);
      }
      const retainedLabelControls: Element[] = [];
      for (const control of nativeLabelControls) {
        charge(context);
        retainedLabelControls.push(control);
      }
      const retainedLabels: Element[] = [];
      for (const label of nativeLabels) {
        charge(context);
        retainedLabels.push(label);
      }
      return {
        report: { schemaVersion: limits.schemaVersion, forms: reportForms },
        references: {
          forms: referenceForms,
          semanticReferenceIds: retainedSemanticReferenceIds,
          nativeLabelControls: retainedLabelControls,
          nativeLabels: retainedLabels
        }
      };
    }][0];

    type ExtractedGraph = ReturnType<typeof extractGraph>;
    type FlatField = Readonly<{
      sourceOrdinal: Readonly<{ form: number; section: number; field: number }>;
      fieldType: string;
      // A <form>, or Ashby's application panel on a page with no <form>.
      ownerForm: HTMLFormElement | HTMLDivElement;
      control: Element;
      choices: readonly Element[];
    }>;
    type SealedWriterChoice = Readonly<{
      choiceKey: string;
      sourceOrdinal: Readonly<{ form: number; section: number; field: number; choice: number }>;
      // The select's <option>, or the radio/checkbox <input> of a choice group.
      option: HTMLOptionElement | HTMLInputElement;
    }>;
    type SealedWriterTarget = Readonly<{
      normalizedFieldKey: string;
      fieldFingerprint: string;
      fieldType: string;
      sourceOrdinal: Readonly<{ form: number; section: number; field: number }>;
      fieldIndex: number;
      control: Element;
      choices: readonly SealedWriterChoice[];
      choicesByKey: ReadonlyMap<string, SealedWriterChoice>;
    }>;
    // A reading's parts, each as canonical text: the forms and sections with their titles and
    // field counts, and every field's own report (also without its help text), in flattened order.
    type ReadingShape = Readonly<{
      structure: string;
      fields: readonly string[];
      fieldsWithoutHelp: readonly string[];
    }>;
    type Candidate = Readonly<{
      id: number;
      fields: readonly FlatField[];
      nodes: readonly Node[];
      ownerDocument: Document;
    }> & {
      // The reading the candidate stands for. It changes only when a write's own field changed
      // its own reading (see adoptFieldOwnReading); everything else must stay exactly as read.
      reportCanonical: string;
      shape: ReadingShape;
      semanticReferenceIds: readonly string[];
      nativeLabelControls: readonly Element[];
      nativeLabels: readonly Element[];
      stickyDetached: boolean;
      writerTargets: ReadonlyMap<string, SealedWriterTarget> | null;
      writerEpoch: number | null;
    };
    type OwnedWriterEventWindow = {
      readonly expected: ReadonlyArray<Readonly<{ target: EventTarget; type: string }>>;
      index: number;
      unexpected: boolean;
    };

    let semanticRevision = 0;
    let applicantStateEpoch = 0;
    let disposed = false;
    let nextCandidateId = 1;
    let ownedWriterEventWindow: OwnedWriterEventWindow | null = null;
    // The location typeahead between writer calls: Fill typed the saved city and waits for the
    // input's list (TYPED), or activated the chosen option and waits for the input to show it
    // (ACTIVATED). Each call is still synchronous and checks everything again; the page runs only
    // between calls. One at a time, and only for the field and candidate that started it.
    type PendingTypeahead = {
      readonly candidateId: number;
      readonly normalizedFieldKey: string;
      readonly fieldFingerprint: string;
      readonly input: HTMLInputElement;
      readonly saved: string;
      readonly savedParts: readonly string[];
      readonly typed: string;
      readonly trustedEpoch: number;
      // Every element on the page before Fill typed: never activated, never a list picked from
      // unless the input named it then.
      readonly existingElements: ReadonlySet<Element>;
      // The elements the input named as its list before Fill typed (each then empty).
      readonly namedBeforeTyping: ReadonlySet<Element>;
      phase: "TYPED" | "ACTIVATED";
      deadline: number;
      chosenParts: readonly string[] | null;
    };
    let pendingTypeahead: PendingTypeahead | null = null;
    // A react-select dropdown between writer calls, as the typeahead's: Fill typed its search (or,
    // for a dropdown that can't be typed into, typed nothing) and opened its list (OPENING), clicked
    // the one matching option and waits for the dropdown to show it (CHOSEN), or is closing the
    // list it opened before leaving the field to the applicant (CLOSING, then `leaving`). One at a
    // time, only for the field and candidate that started it, and never at once with a typeahead.
    type PendingSelect = {
      readonly candidateId: number;
      readonly normalizedFieldKey: string;
      readonly fieldFingerprint: string;
      readonly input: HTMLInputElement;
      readonly mode: "SEARCHABLE" | "FIXED";
      readonly saved: string;
      readonly savedParts: readonly string[];
      // What Fill typed ("" when it typed nothing).
      readonly typed: string;
      readonly trustedEpoch: number;
      // When Fill began: every wait, closing included, ends within PROTECTED_TYPEAHEAD_MAX_MS of it.
      readonly startedAt: number;
      // Every element on the page before Fill began: never a list picked from, never an option
      // picked (see typeaheadPageElements).
      readonly existingElements: ReadonlySet<Element>;
      phase: "OPENING" | "CHOSEN" | "CLOSING";
      deadline: number;
      chosen: SelectMatch | null;
      closeKeysSent: boolean;
      leaving: "NO_MATCHING_OPTION" | "UNWRITABLE" | "FIELD_UNVERIFIED" | null;
    };
    let pendingSelect: PendingSelect | null = null;
    // Fields (by normalized key) whose option Fill already clicked and never saw confirmed: a later
    // Fill on this page never picks there again (a second pick could undo the first). It lasts as
    // long as this protected world.
    const activatedSelectFields = new Set<string>();
    // Greenhouse's upload widget (owner, "Yes, build both", 2026-12-04). Before Fill's change event
    // returns, the widget swaps its native input for a progress bar; it then uploads the file and
    // shows a chip with the file's name. From just before a file write until its answer, the page's
    // DOM changes (noteAttachmentChanges) and its own input and change events (noteAttachmentEvent)
    // are checked against the written field's own group (attachmentOwnGroup): one anywhere else means
    // a chip can't count. The written input leaving the page is noted here, not as the candidate's
    // detachment (markStickyDetachments): the chip rule decides what it means. Changes that make no
    // DOM record or event (a value set with no event, style sheets, closed shadow roots) are not seen
    // here; the reading comparison guards the fields themselves.
    //
    // Two kinds of change elsewhere don't count (2026-12-04, after the Figma run's false failure),
    // because neither can change an answer, a control or the form's shape, and the reading comparison
    // and the field-by-field identity check still run before a chip counts:
    // - text inside the live regions (the aria-live announcer and its log) of a react-select dropdown
    //   Fill filled on this page, when what is added or removed there holds no control;
    // - an attribute changing on an element that is no control and no field's choice, inside another
    //   field's own widget: its #130 box (fieldOwnBox), or a react-select's own container.
    // Two more (2026-12-05, after the Figma run's OUTSIDE_CHANGE_FORM: Greenhouse's Cloudflare
    // Turnstile, and the Submit button it enables, at the end of the form):
    // - the disabled, aria-disabled or class of the file's form's default button, outside every
    //   field, once it reads enabled (submitButtonState);
    // - a change that is no text change in a silent box of the form: an element outside every field,
    //   inside only <div> and <span> up to the form, whose own light tree is only <div>, <span> and
    //   hidden inputs named like none of the form's controls, with no text, no role, title or
    //   aria-* attribute, no generated text and nothing drawn of its own (silentBox, with its
    //   accepted limits).
    // Everything else outside the group still counts: a text or element change in another widget
    // (its shown value included), anything in <head>, the rest of the form or the page.
    type ChipCheck = (typeof PROTECTED_CHIP_CHECKS)[number];
    type AttachmentWatch = {
      readonly candidateId: number;
      readonly input: HTMLInputElement;
      readonly group: Element;
      // The written field's form: a change outside the group is classed by where it happened.
      readonly form: Element;
      // The other sealed fields' own widgets (each inside the form, around neither the file's group
      // nor any other field), every field's control and choices, and each react-select's shown value.
      readonly widgetBoxes: readonly Element[];
      readonly fieldElements: ReadonlySet<Element>;
      readonly shownValues: readonly Element[];
      // The live region and log of each react-select Fill filled on this page, when they hold only
      // announcements.
      readonly liveRegions: readonly Element[];
      // The group's own text before the write: anything else new beside the file's name means the
      // widget isn't done (security review F2).
      readonly textBefore: ReadonlySet<string>;
      // Whether the page held an image button when the write began (worked out once per write, not
      // per change: security re-review M5). One the page adds while the file uploads is itself a
      // change, judged as any other.
      readonly imageButton: boolean;
      // Nodes a change inside the group took out of it.
      readonly removedInside: Set<Node>;
      // The first change or event outside the group, by kind; null while there is none.
      outside: ChipCheck | null;
      inputDetached: boolean;
    };
    let attachmentWatch: AttachmentWatch | null = null;
    // A file write whose input the widget took away, waiting for the widget to show the file (the
    // chip) between writer calls. One at a time, only for the field, file and candidate that started
    // it, never at once with a typeahead or a dropdown. It keeps the reading from before the write: as
    // it was (a fresh input in the old one's place reads the same), and with the written field taken
    // out (a section or form left empty dropped, as the reader drops them). It outlives its candidate
    // (security review F3): the file may have gone, so the write's own caller always gets
    // WRITE_FAILED, never a reason that says nothing was sent. Any other caller finds it stale once
    // its candidate is gone, and it is dropped (F4).
    //
    // Its answer is final once broken (the first reason the chip can't count is kept: a later
    // reading that looks right again never counts), but Fill still waits, until the deadline, to see
    // whether the widget shows the file's name: that only decides how the failure is worded for the
    // user (chipShown), never whether it failed. `lastWaiting` is why it was still waiting.
    type PendingAttachment = {
      readonly candidateId: number;
      readonly normalizedFieldKey: string;
      readonly fieldFingerprint: string;
      readonly fileName: string;
      readonly sha256: string;
      readonly watch: AttachmentWatch;
      readonly trustedEpoch: number;
      readonly deadline: number;
      readonly fieldIndex: number;
      readonly fieldsBefore: readonly FlatField[];
      readonly canonicalBefore: string;
      readonly canonicalWithout: string;
      broken: ChipCheck | null;
      lastWaiting: ChipCheck;
    };
    let pendingAttachment: PendingAttachment | null = null;
    // A file write waiting for the page to settle before anything is sent (see
    // PROTECTED_ATTACHMENT_SETTLE_QUIET_MS): only for the field, file and candidate that started it.
    // Any other call drops it; nothing was sent.
    type PendingSettle = Readonly<{
      candidateId: number;
      normalizedFieldKey: string;
      fieldFingerprint: string;
      sha256: string;
      startedAt: number;
      // The applicant's own hand on the page when it started (see trustedApplicantEpoch).
      trustedEpoch: number;
    }>;
    let pendingSettle: PendingSettle | null = null;
    // When the page last made a DOM change or fired an input or change event.
    let lastPageActivityAt = nativeNow();
    // The react-select inputs Fill filled on this page, for the chip rule's live-region exception.
    const filledSelectInputs = new Set<HTMLInputElement>();
    // The list Fill may pick from while it waits: one the input named before Fill typed, or one the
    // page made after it. Never an element that was already on the page under another name.
    const isTypeaheadListTrusted = [(pending: PendingTypeahead, listbox: Element): boolean =>
      pending.namedBeforeTyping.has(listbox) || !pending.existingElements.has(listbox)][0];
    // A city Fill typed and never saw confirmed (the caller went away, or the widget never showed
    // the pick), and how far that attempt got. Typed only, it is Fill's own text, not the
    // applicant's: a later Fill undoes it and starts again if nothing else touched the input, and
    // otherwise leaves the field to the applicant rather than calling it theirs. Once an
    // activation was sent, a later Fill never tries that input again: a second pick could turn the
    // first one off (a widget that toggles its choice).
    const unconfirmedTypeahead = new WeakMap<
      HTMLInputElement,
      Readonly<{ typed: string; trustedEpoch: number; phase: "TYPED" | "ACTIVATED" }>
    >();
    // The same memory by field (its normalized key), for a widget that replaces its input after a
    // pick. It lasts as long as this protected world: a reload or a new session starts afresh.
    const activatedTypeaheadFields = new Set<string>();
    // Trusted input and change events only: the applicant's own hand. A typeahead stops for it.
    let trustedApplicantEpoch = 0;
    const candidates = new Map<number, Candidate>();
    const waiters = new Set<{
      resolve(value: Readonly<{ semanticRevision: number; applicantStateEpoch: number }>): void;
      timer: ReturnType<typeof setTimeout>;
    }>();

    const plain = [(entries: ReadonlyArray<readonly [string, unknown]>): Record<string, unknown> => {
      const value = nativeCreate(null) as Record<string, unknown>;
      for (const [key, item] of entries) {
        nativeDefineProperty(value, key, {
          configurable: true,
          enumerable: true,
          value: item,
          writable: true
        });
      }
      return value;
    }][0];
    const snapshotValue = [() => plain([
      ["semanticRevision", semanticRevision],
      ["applicantStateEpoch", applicantStateEpoch]
    ])][0];
    const wake = [() => {
      const value = snapshotValue();
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.resolve(value as Readonly<{ semanticRevision: number; applicantStateEpoch: number }>);
      }
      waiters.clear();
    }][0];
    const bumpSemantic = [() => {
      semanticRevision += 1;
      wake();
    }][0];
    const bumpApplicant = [() => {
      applicantStateEpoch += 1;
      wake();
    }][0];
    const flattened = [(context: OperationContext, graph: ExtractedGraph): FlatField[] | null => {
      const fields: FlatField[] = [];
      if (graph.references.forms.length !== graph.report.forms.length) return null;
      for (let formIndex = 0; formIndex < graph.report.forms.length; formIndex += 1) {
        charge(context);
        const reportForm = graph.report.forms[formIndex];
        const referenceForm = graph.references.forms[formIndex];
        if (
          !referenceForm ||
          !(referenceForm.kind === "FORM"
            ? referenceForm.form instanceof HTMLFormElement
            : referenceForm.kind === "ASHBY_PANEL" && referenceForm.form instanceof HTMLDivElement) ||
          referenceForm.sections.length !== reportForm.sections.length
        ) return null;
        for (let sectionIndex = 0; sectionIndex < reportForm.sections.length; sectionIndex += 1) {
          charge(context);
          const reportSection = reportForm.sections[sectionIndex];
          const referenceSection = referenceForm.sections[sectionIndex];
          if (!referenceSection || referenceSection.fields.length !== reportSection.fields.length) return null;
          for (let fieldIndex = 0; fieldIndex < reportSection.fields.length; fieldIndex += 1) {
            charge(context);
            const reportField = reportSection.fields[fieldIndex];
            const referenceField = referenceSection.fields[fieldIndex];
            if (
              !referenceField ||
              !(referenceField.control instanceof NativeElement) ||
              referenceField.choices.length !== reportField.choices.length
            ) return null;
            const choices: Element[] = [];
            for (const choice of referenceField.choices) {
              charge(context);
              if (!(choice instanceof NativeElement)) return null;
              choices.push(choice);
            }
            fields.push({
              sourceOrdinal: { form: formIndex, section: sectionIndex, field: fieldIndex },
              fieldType: reportField.fieldType,
              ownerForm: referenceForm.form,
              control: referenceField.control,
              choices
            });
          }
        }
      }
      return fields;
    }][0];
    const candidateNodes = [(context: OperationContext, fields: readonly FlatField[]): Node[] => {
      const nodes: Node[] = [];
      for (const field of fields) {
        charge(context);
        nodes.push(field.ownerForm);
        nodes.push(field.control);
        for (const choice of field.choices) {
          charge(context);
          nodes.push(choice);
        }
      }
      return nodes;
    }][0];
    const removedContains = [(context: OperationContext, removed: Node, retained: Node): boolean => {
      let current: Node | null = retained;
      while (current) {
        charge(context);
        if (current === removed) return true;
        current = current.parentNode;
      }
      return false;
    }][0];
    const hasStylesheetRelationship = [(
      context: OperationContext,
      link: HTMLLinkElement
    ): boolean => {
      const cached = context.stylesheetRelationships.get(link);
      if (cached !== undefined) return cached;
      const raw = link.getAttribute("rel") ?? "";
      chargeString(context, raw);
      let result = false;
      for (const token of raw.toLowerCase().split(/[\t\n\f\r ]+/u)) {
        if (!token) continue;
        charge(context);
        if (token === "stylesheet") result = true;
      }
      context.stylesheetRelationships.set(link, result);
      return result;
    }][0];
    const isStructuralSurface = [(context: OperationContext, element: Element): boolean =>
      element instanceof HTMLFormElement ||
      element.hasAttribute("form") ||
      element.matches("style") ||
      (element instanceof HTMLLinkElement && hasStylesheetRelationship(context, element))
    ][0];
    const isStructuralIntroduction = [(context: OperationContext, element: Element): boolean =>
      element instanceof HTMLFormElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLSelectElement ||
      element.hasAttribute("form") ||
      element.matches("style") ||
      (element instanceof HTMLLinkElement && hasStylesheetRelationship(context, element))
    ][0];
    const semanticAttributes = new Set([
      "accept", "aria-describedby", "aria-label", "aria-labelledby", "autocomplete",
      "class", "contenteditable", "disabled", "for", "form", "hidden", "href", "id",
      "inert", "label", "max", "maxlength", "min", "minlength", "multiple", "name", "rel",
      "required", "role", "slot", "step", "style", "tabindex", "type"
    ]);
    const maxSemanticAttributeNameLength = 32;
    const semanticAncestorAttributes = new Set([
      "class", "contenteditable", "hidden", "inert", "name", "role", "slot", "style"
    ]);
    const semanticGroupLabelAttributes = new Set([
      "aria-describedby", "aria-label", "aria-labelledby"
    ]);
    let explicitSemanticNodes = new WeakSet<Node>();
    let semanticAncestors = new WeakSet<Node>();
    let unresolvedSemanticReferenceIds = new Set<string>();
    let retainedNativeLabelControls = new WeakSet<Element>();
    let retainedAriaWinners = new Map<string, Element | null>();
    const rootObservers = new Map<Document | ShadowRoot, MutationObserver>();

    const markStickyDetachments = [(context: OperationContext, record: MutationRecord) => {
      if (candidates.size === 0) return;
      if (record.type !== "childList" || record.removedNodes.length === 0) return;
      const watch = attachmentWatch;
      for (const removed of record.removedNodes) {
        charge(context);
        for (const candidate of candidates.values()) {
          charge(context);
          if (candidate.stickyDetached) continue;
          for (const node of candidate.nodes) {
            charge(context);
            if (!removedContains(context, removed, node)) continue;
            // The input of a file write in flight is the widget's to take away (see
            // AttachmentWatch); everything else of the candidate detaches it, as always.
            if (watch !== null && watch.candidateId === candidate.id && node === watch.input) {
              watch.inputDetached = true;
              continue;
            }
            candidate.stickyDetached = true;
            break;
          }
          if (candidate.stickyDetached) continue;
        }
      }
    }][0];
    // Whether a node is the root or inside it, across open shadow roots and slots.
    const isInsideElement = [(context: OperationContext, node: Node, root: Element): boolean => {
      for (let current: Node | null | false = node; current && current !== document; current = composedParent(current)) {
        charge(context);
        if (current === root) return true;
      }
      return false;
    }][0];
    // While a file write is watched: a page change stayed inside the written field's own group when
    // its target is inside the group now, or is out of the page in a subtree that a change inside the
    // group took out (a progress bar updated, then removed; the records arrive later, together).
    // Anything else did not: a target elsewhere, or out of the page from anywhere else. A node moved
    // into the group from elsewhere is caught by its removal there.
    //
    // The exceptions (see AttachmentWatch): announcements in a filled react-select's live regions;
    // an attribute on an element that is no control, no field's choice and not in a react-select's
    // shown value, inside another field's own widget; the file's form's Submit state; and a silent
    // box of the form. Anything else is classed by where it happened: <head>, another field's
    // widget, the rest of the form, the rest of the page.
    const isControlElement = [(context: OperationContext, node: Node): boolean => {
      charge(context);
      return node instanceof NativeHTMLInputElement ||
        node instanceof NativeHTMLSelectElement ||
        node instanceof NativeHTMLTextAreaElement ||
        node instanceof NativeHTMLOptionElement ||
        node instanceof NativeHTMLFormElement ||
        node instanceof HTMLButtonElement ||
        node instanceof HTMLFieldSetElement;
    }][0];
    // An announcement as react-select writes one into its live regions: text, and <span> elements
    // with no attribute but an id, no open shadow root, holding only the same. Anything else (a
    // control, contenteditable, a role, a style, any other element) is no announcement (security
    // review F3).
    const plainSpan = [(context: OperationContext, node: Node): boolean => {
      charge(context);
      if (!(node instanceof HTMLSpanElement) || node.shadowRoot !== null) return false;
      for (const name of node.getAttributeNames()) {
        charge(context);
        if (name !== "id") return false;
      }
      return true;
    }][0];
    const plainAnnouncement = [(context: OperationContext, node: Node): boolean => {
      const pending: Node[] = [node];
      for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
        charge(context);
        if (current.nodeType === NativeNode.TEXT_NODE) continue;
        if (!plainSpan(context, current)) return false;
        for (const child of current.childNodes) {
          charge(context);
          pending.push(child);
        }
      }
      return true;
    }][0];
    // A filled react-select's live region holding only announcements (checked when the watch starts).
    const announcementsOnly = [(context: OperationContext, region: Element): boolean => {
      for (const child of region.childNodes) {
        charge(context);
        if (!plainAnnouncement(context, child)) return false;
      }
      return true;
    }][0];
    // Text in a filled react-select's live region: the change lands in the region itself or in a
    // plain span inside it, and everything it adds or removes is an announcement.
    const liveRegionText = [(context: OperationContext, watch: AttachmentWatch, record: MutationRecord): boolean => {
      if (record.type !== "childList" && record.type !== "characterData") return false;
      const region = watch.liveRegions.find((candidateRegion) => isInsideElement(context, record.target, candidateRegion));
      if (region === undefined) return false;
      for (
        let current: Node | null = record.type === "characterData" ? record.target.parentNode : record.target;
        current !== region;
        current = current.parentNode
      ) {
        if (current === null || !plainSpan(context, current)) return false;
      }
      if (record.type === "characterData") return record.target.nodeType === NativeNode.TEXT_NODE;
      for (const node of record.addedNodes) {
        charge(context);
        if (!plainAnnouncement(context, node)) return false;
      }
      for (const node of record.removedNodes) {
        charge(context);
        if (!plainAnnouncement(context, node)) return false;
      }
      return true;
    }][0];
    // An attribute on an element that is no control and no field's choice, inside another field's
    // own widget, but never inside a react-select's shown value (its answer is only seen there:
    // review F5) or its live regions (only their announcements are excused).
    const widgetAttributeChurn = [(context: OperationContext, watch: AttachmentWatch, record: MutationRecord): boolean => {
      if (record.type !== "attributes") return false;
      const element = record.target;
      // The element itself is no control (an ancestor's attribute that hides or disables a control
      // changes the reading, which is still compared).
      if (!(element instanceof NativeElement) || watch.fieldElements.has(element) || isControlElement(context, element)) return false;
      if (watch.shownValues.some((shown) => isInsideElement(context, element, shown))) return false;
      if (watch.liveRegions.some((region) => isInsideElement(context, element, region))) return false;
      return watch.widgetBoxes.some((box) => isInsideElement(context, element, box));
    }][0];
    // The part of the file's form an element is in (the element, or its ancestor right below the
    // form, across open shadow roots and slots) holds no field's element and neither is nor holds
    // the upload's group: the element is outside every field and its widget. Greenhouse's form holds
    // every field in its .application--questions parts; Submit and Turnstile sit in their own.
    const inFieldFreePart = [(context: OperationContext, watch: AttachmentWatch, element: Element): boolean => {
      if (element === watch.form) return false;
      let part: Element = element;
      for (let parent = composedParent(element); parent !== watch.form; parent = composedParent(part)) {
        charge(context);
        if (!(parent instanceof NativeElement)) return false;
        part = parent;
      }
      if (isInsideElement(context, watch.group, part)) return false;
      for (const field of watch.fieldElements) {
        charge(context);
        if (isInsideElement(context, field, part)) return false;
      }
      return true;
    }][0];
    // No text a style sheet generates on the element: its ::before and ::after content is none,
    // normal or "", and an empty one is no list item (its marker can be any string: security
    // re-review M1).
    const noGeneratedContent = [(context: OperationContext, element: Element): boolean => {
      for (const pseudo of ["::before", "::after"]) {
        charge(context);
        const style = nativeGetComputedStyle(element, pseudo);
        const content = style.content;
        chargeString(context, content);
        if (content === "none" || content === "normal") continue;
        if (content !== "\"\"" && content !== "") return false;
        const display = style.display;
        chargeString(context, display);
        if (display.includes("list-item")) return false;
      }
      return true;
    }][0];
    // Nothing the element draws of its own beyond its box (security re-review M1): no list item (a
    // marker can be any string), no background, border or list-style image (an image of text), and
    // no content of its own (content: url() replaces the element with an image).
    const drawsNothingOfItsOwn = [(context: OperationContext, element: Element): boolean => {
      charge(context);
      const style = nativeGetComputedStyle(element);
      const display = style.display;
      chargeString(context, display);
      if (display.includes("list-item")) return false;
      for (const image of [style.backgroundImage, style.borderImageSource, style.listStyleImage]) {
        charge(context);
        chargeString(context, image);
        if (image !== "none") return false;
      }
      const content = style.content;
      chargeString(context, content);
      return content === "normal" || content === "none";
    }][0];
    // Submit's own state (2026-12-05, after the Figma run's OUTSIDE_CHANGE_FORM; narrowed after its
    // security review, N2 and N4): Greenhouse renders its Submit button disabled until Cloudflare
    // Turnstile completes, so the button's disabled, aria-disabled and class flip on Cloudflare's
    // timing, whatever Fill does. Excused only: exactly one of those three attributes, with no
    // namespace, on the file's form's default button (the first submit button in tree order among
    // the form's own controls), a <button>, in a part of the form outside every field
    // (inFieldFreePart), that reads enabled when judged (not disabled, itself or by a fieldset, and
    // aria-disabled not "true": Turnstile completing, never Submit turning off) and has no generated
    // text. A page that held an image button anywhere when the write began gets no exception (the
    // form's controls leave image buttons out, so its default button can't be told). Submit's text,
    // any other attribute and any other button still count.
    const submitStateAttributes = new Set(["disabled", "aria-disabled", "class"]);
    const pageHasImageButton = [(context: OperationContext): boolean => {
      const imageButtons = document.querySelectorAll("input[type=\"image\" i]");
      charge(context, imageButtons.length + 1);
      return imageButtons.length > 0;
    }][0];
    const submitButtonState = [(context: OperationContext, watch: AttachmentWatch, record: MutationRecord): boolean => {
      if (
        record.type !== "attributes" ||
        record.attributeNamespace !== null ||
        record.attributeName === null ||
        !submitStateAttributes.has(record.attributeName)
      ) return false;
      const button = record.target;
      if (!(button instanceof NativeHTMLButtonElement) || !(watch.form instanceof NativeHTMLFormElement)) return false;
      charge(context);
      if (watch.imageButton) return false;
      let defaultButton: Element | null = null;
      for (const member of nativeApply(nativeFormElementsGet, watch.form, []) as HTMLFormControlsCollection) {
        charge(context);
        if (
          member instanceof NativeHTMLButtonElement
            ? nativeApply(nativeButtonTypeGet, member, []) === "submit"
            : member instanceof NativeHTMLInputElement && member.type === "submit"
        ) {
          defaultButton = member;
          break;
        }
      }
      if (button !== defaultButton || !inFieldFreePart(context, watch, button)) return false;
      if (
        nativeApply(nativeButtonDisabledGet, button, []) !== false ||
        button.matches(":disabled") ||
        ariaTokenFor(context, button, "aria-disabled") === "true"
      ) return false;
      return noGeneratedContent(context, button);
    }][0];
    // A silent box (2026-12-05, after the Figma run's OUTSIDE_CHANGE_FORM; narrowed after its
    // security review, N1, N3 and N5, and its re-review, M1–M3): Cloudflare Turnstile draws its
    // widget into Greenhouse's box at the end of the form. Its whole light DOM is that box (given a
    // style), a plain wrapper <div>, a plain <div> in it that hosts a closed shadow root (the
    // iframe), and an <input type="hidden" name="cf-turnstile-response">. A change counts as in a
    // silent box when it is no text change (a characterData record never is), its target element B
    // is in a part of the form outside every field (inFieldFreePart), every element from B's parent
    // up to and including that part is a <div> or a <span> (never inside a button, a label, a
    // slot…), and, as the page is when the change is judged, B and every element in its own light
    // tree (never entering a shadow root):
    // - is a <div>, a <span> or an <input type="hidden">, and nothing else (no iframe, image, svg,
    //   custom element, slot, template, style, progress…);
    // - carries no role, no title and no aria-* attribute, and rewires no form owner;
    // - hosts no open shadow root;
    // - has no ::before or ::after text (noGeneratedContent);
    // - draws nothing of its own: no list item, no background, border or list-style image, no
    //   content of its own (drawsNothingOfItsOwn);
    // - as a hidden input, shares no name with any field's control or choice, or with any other of
    //   the form's own controls;
    // and no text node in that tree holds anything but white space, shown or hidden.
    // Accepted limits (the world can't see or stop them, and a hostile page has other ways to the
    // same end): what a closed shadow root holds, as the world can't even tell that an element hosts
    // one (Turnstile's iframe host is such a <div>; a <div> or <span> showing text from a closed
    // root there is excused too); a silent element styled to draw anything beyond those checks (e.g.
    // via other CSS: shadows, coloured boxes, an image on an empty ::before or ::after), in place or
    // over other content (the chip, an answer); text a style rule elsewhere (:has(), sibling
    // selectors) shows because of an excused change; text or elements a change removes from a part
    // of the form outside every field, as B is judged after it (a field removed still breaks the
    // reading); and a custom field inside a closed shadow root, which the reader never sees.
    const silentBox = [(context: OperationContext, watch: AttachmentWatch, record: MutationRecord): boolean => {
      if (record.type === "characterData") return false;
      const box = record.target;
      if (!(box instanceof NativeElement) || !inFieldFreePart(context, watch, box)) return false;
      for (let up = composedParent(box); up !== watch.form; up = composedParent(up)) {
        charge(context);
        if (!(up instanceof HTMLDivElement || up instanceof HTMLSpanElement)) return false;
      }
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node: Node | null = box; node; node = walker.nextNode()) {
        charge(context);
        if (node.nodeType === NativeNode.TEXT_NODE) {
          const text = node.nodeValue ?? "";
          chargeString(context, text);
          if (text.trim().length > 0) return false;
          continue;
        }
        if (!(node instanceof NativeElement)) return false;
        const hiddenInput = node instanceof NativeHTMLInputElement && node.type === "hidden";
        if (!(node instanceof HTMLDivElement || node instanceof HTMLSpanElement || hiddenInput)) return false;
        if (node.shadowRoot !== null || isStructuralSurface(context, node)) return false;
        for (const name of node.getAttributeNames()) {
          charge(context);
          chargeString(context, name);
          if (name === "role" || name === "title" || name.startsWith("aria-")) return false;
        }
        const inputName = hiddenInput ? node.getAttribute("name") : null;
        if (inputName !== null && inputName !== "") {
          chargeString(context, inputName);
          for (const field of watch.fieldElements) {
            charge(context);
            if (field.getAttribute("name") === inputName) return false;
          }
          // Any other of the form's own controls (security re-review M2), read through the native
          // form.elements: the upload's own hidden inputs included.
          if (!(watch.form instanceof NativeHTMLFormElement)) return false;
          for (const member of nativeApply(nativeFormElementsGet, watch.form, []) as HTMLFormControlsCollection) {
            charge(context);
            if (member === node) continue;
            const memberName = member.getAttribute("name");
            if (memberName === null) continue;
            chargeString(context, memberName);
            if (memberName === inputName) return false;
          }
        }
        if (!noGeneratedContent(context, node) || !drawsNothingOfItsOwn(context, node)) return false;
      }
      return true;
    }][0];
    const outsideKind = [(context: OperationContext, watch: AttachmentWatch, target: Node): ChipCheck => {
      const head = document.head;
      if (head !== null && isInsideElement(context, target, head)) return "OUTSIDE_CHANGE_HEAD";
      if (watch.widgetBoxes.some((box) => isInsideElement(context, target, box))) return "OUTSIDE_CHANGE_WIDGET";
      if (isInsideElement(context, target, watch.form)) return "OUTSIDE_CHANGE_FORM";
      return "OUTSIDE_CHANGE_PAGE";
    }][0];
    const noteAttachmentChanges = [(context: OperationContext, records: readonly MutationRecord[]) => {
      const watch = attachmentWatch;
      if (watch === null || watch.outside !== null) return;
      for (const record of records) {
        charge(context);
        if (record.type !== "childList" || !isInsideElement(context, record.target, watch.group)) continue;
        for (const removed of record.removedNodes) {
          charge(context);
          watch.removedInside.add(removed);
        }
      }
      for (const record of records) {
        charge(context);
        if (isInsideElement(context, record.target, watch.group)) continue;
        let takenOutInside = false;
        for (let current: Node | null = record.target; current; current = current.parentNode) {
          charge(context);
          if (current === document) break;
          if (watch.removedInside.has(current)) {
            takenOutInside = true;
            break;
          }
        }
        if (takenOutInside && !record.target.isConnected) continue;
        if (
          liveRegionText(context, watch, record) ||
          widgetAttributeChurn(context, watch, record) ||
          submitButtonState(context, watch, record) ||
          silentBox(context, watch, record)
        ) continue;
        watch.outside = outsideKind(context, watch, record.target);
        return;
      }
    }][0];
    const elementMayIntroduceSemantics = [(context: OperationContext, element: Element): boolean => {
      const roots = new Set<Element | ShadowRoot>([element]);
      for (const root of roots) {
        charge(context);
        if (root instanceof NativeElement && isStructuralIntroduction(context, root)) return true;
        if (root instanceof NativeElement && root.shadowRoot && !roots.has(root.shadowRoot)) {
          if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
          charge(context);
          roots.add(root.shadowRoot);
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
        for (let current = walker.nextNode(); current; current = walker.nextNode()) {
          charge(context);
          if (!(current instanceof NativeElement)) continue;
          if (isStructuralIntroduction(context, current)) return true;
          if (current.shadowRoot && !roots.has(current.shadowRoot)) {
            if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
            charge(context);
            roots.add(current.shadowRoot);
          }
        }
      }
      return false;
    }][0];
    const isCurrentContentText = [(context: OperationContext, node: Node): boolean => {
      let nativeOptionLabelRoot: HTMLOptionElement | null = null;
      for (
        let current = node instanceof NativeElement ? node : node.parentElement;
        current;
        current = current.parentElement
      ) {
        charge(context);
        if (current instanceof HTMLOptionElement) {
          nativeOptionLabelRoot = current;
          break;
        }
        if (current instanceof HTMLSelectElement) break;
      }
      let nativeOptionOwner: HTMLSelectElement | null = null;
      if (nativeOptionLabelRoot) {
        for (let current = nativeOptionLabelRoot.parentElement; current; current = current.parentElement) {
          charge(context);
          if (current instanceof HTMLSelectElement) {
            nativeOptionOwner = current;
            break;
          }
        }
      }
      return isApplicantCurrentContent(context, node, nativeOptionLabelRoot, nativeOptionOwner);
    }][0];
    const isRelated = [(context: OperationContext, node: Node | null): boolean => {
      if (!node) return false;
      if (explicitSemanticNodes.has(node)) return true;
      if (semanticAncestors.has(node)) return true;
      let current: Node | null | false = node instanceof NativeElement ? node : node.parentNode;
      while (current && current !== document) {
        charge(context);
        if (
          explicitSemanticNodes.has(current) ||
          current === document.head ||
          (current instanceof NativeElement && isStructuralSurface(context, current))
        ) return true;
        current = composedParent(current);
      }
      return false;
    }][0];
    const containsExplicitSemanticNode = [(context: OperationContext, node: Node): boolean => {
      // Retained identity survives removal/reinsertion; document lookup and
      // connectivity checks would lose the evidence in pending removal records.
      if (explicitSemanticNodes.has(node)) return true;
      if (!(node instanceof NativeElement)) return false;
      const roots = new Set<Element | ShadowRoot>([node]);
      for (const root of roots) {
        charge(context);
        if (root instanceof NativeElement && root.shadowRoot && !roots.has(root.shadowRoot)) {
          if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
          charge(context);
          roots.add(root.shadowRoot);
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
        for (let current = walker.nextNode(); current; current = walker.nextNode()) {
          charge(context);
          if (explicitSemanticNodes.has(current)) return true;
          if (current instanceof NativeElement && current.shadowRoot && !roots.has(current.shadowRoot)) {
            if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
            charge(context);
            roots.add(current.shadowRoot);
          }
        }
      }
      return false;
    }][0];
    const elementMatchesIntroducedSemanticDependency = [(
      context: OperationContext,
      element: Element
    ): boolean => {
      const id = element.getAttribute("id");
      if (id !== null) {
        chargeString(context, id);
        if (unresolvedSemanticReferenceIds.has(id)) {
          chargeString(context, id);
          if (document.getElementById(id) === element) return true;
        }
      }
      if (element instanceof HTMLLabelElement) {
        const control = meteredNativeLabelControl(context, element);
        if (control !== null && retainedNativeLabelControls.has(control)) return true;
      }
      return false;
    }][0];
    const addedSubtreeIntroducesSemanticDependency = [(context: OperationContext, element: Element): boolean => {
      if (elementMatchesIntroducedSemanticDependency(context, element)) return true;
      const roots = new Set<Element | ShadowRoot>([element]);
      for (const root of roots) {
        charge(context);
        if (root instanceof NativeElement && root.shadowRoot && !roots.has(root.shadowRoot)) {
          if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
          charge(context);
          roots.add(root.shadowRoot);
        }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
        for (let current = walker.nextNode(); current; current = walker.nextNode()) {
          charge(context);
          if (!(current instanceof NativeElement)) continue;
          if (elementMatchesIntroducedSemanticDependency(context, current)) return true;
          if (current.shadowRoot && !roots.has(current.shadowRoot)) {
            if (roots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
            charge(context);
            roots.add(current.shadowRoot);
          }
        }
      }
      return false;
    }][0];
    const refreshSelectedAriaWinners = [(context: OperationContext): boolean => {
      let changed = false;
      for (const [id, selected] of retainedAriaWinners) {
        charge(context);
        chargeString(context, id);
        const current = document.getElementById(id);
        if (current === selected) continue;
        chargeString(context, id);
        retainedAriaWinners.set(id, current);
        changed = true;
      }
      return changed;
    }][0];
    const isSemanticContainerAttribute = [(
      context: OperationContext,
      target: Node,
      attributeName: string
    ): boolean => {
      if (!(target instanceof NativeElement)) return false;
      if (target instanceof HTMLFieldSetElement) {
        if (attributeName === "disabled" || attributeName === "aria-describedby") return true;
      }
      if (target instanceof HTMLOptGroupElement) {
        if (attributeName === "disabled" || attributeName === "label") return true;
      }
      return semanticGroupLabelAttributes.has(attributeName) &&
        (hasRole(context, target, "group") || hasRole(context, target, "radiogroup"));
    }][0];
    const recordIsRelevant = [(context: OperationContext, record: MutationRecord): boolean => {
      if (record.type === "attributes") {
        if (record.attributeName === "value" || record.attributeName === "checked" || record.attributeName === "selected") {
          return false;
        }
        if (
          record.attributeName === null ||
          record.attributeName.length > maxSemanticAttributeNameLength ||
          !semanticAttributes.has(record.attributeName)
        ) return false;
        if (
          record.target instanceof NativeElement &&
          (record.attributeName === "id" || record.attributeName === "for") &&
          elementMatchesIntroducedSemanticDependency(context, record.target)
        ) return true;
        if (
          semanticAncestors.has(record.target) &&
          !explicitSemanticNodes.has(record.target) &&
          !semanticAncestorAttributes.has(record.attributeName) &&
          !isSemanticContainerAttribute(context, record.target, record.attributeName)
        ) return false;
        return isRelated(context, record.target);
      }
      if (record.type === "characterData") {
        return !isCurrentContentText(context, record.target) && isRelated(context, record.target);
      }
      const targetElement = record.target instanceof NativeElement
        ? record.target
        : record.target.parentElement;
      let targetIsDirectSurface = explicitSemanticNodes.has(record.target);
      if (!targetIsDirectSurface && record.target instanceof NativeShadowRoot) {
        targetIsDirectSurface = isRelated(context, record.target.host);
      }
      if (!targetIsDirectSurface && targetElement !== null) {
        let current: Node | null | false = targetElement;
        while (current && current !== document) {
          charge(context);
          if (
            explicitSemanticNodes.has(current) ||
            current === document.head ||
            (current instanceof NativeElement && isStructuralSurface(context, current))
          ) {
            targetIsDirectSurface = true;
            break;
          }
          current = composedParent(current);
        }
      }
      if (targetIsDirectSurface) {
        if (isCurrentContentText(context, record.target)) {
          for (const node of record.addedNodes) {
            charge(context);
            if (node instanceof NativeElement) return true;
          }
          for (const node of record.removedNodes) {
            charge(context);
            if (node instanceof NativeElement) return true;
          }
          return false;
        }
        return true;
      }
      for (const node of record.addedNodes) {
        charge(context);
        if (
          containsExplicitSemanticNode(context, node) ||
          node instanceof NativeElement && (
            elementMayIntroduceSemantics(context, node) ||
            addedSubtreeIntroducesSemanticDependency(context, node)
          )
        ) return true;
      }
      for (const node of record.removedNodes) {
        charge(context);
        if (
          containsExplicitSemanticNode(context, node) ||
          node instanceof NativeElement && elementMayIntroduceSemantics(context, node)
        ) return true;
      }
      return false;
    }][0];
    const onRecords = [(context: OperationContext, records: readonly MutationRecord[]) => {
      // Any DOM change is page activity: a file write waits for the page to settle.
      if (records.length > 0) lastPageActivityAt = nativeNow();
      let relevant = refreshSelectedAriaWinners(context);
      noteAttachmentChanges(context, records);
      for (const record of records) {
        charge(context);
        markStickyDetachments(context, record);
        if (recordIsRelevant(context, record)) relevant = true;
      }
      if (relevant) bumpSemantic();
    }][0];
    const failClosedWorkExhaustion = [() => {
      candidates.clear();
      // A file write's wait outlives its candidate (its own caller hears WRITE_FAILED); its watch
      // has nothing left to watch.
      attachmentWatch = null;
      if (pendingAttachment !== null && pendingAttachment.broken === null) pendingAttachment.broken = "WORK_BUDGET";
      pendingSettle = null;
      explicitSemanticNodes = new WeakSet<Node>();
      semanticAncestors = new WeakSet<Node>();
      unresolvedSemanticReferenceIds = new Set<string>();
      retainedNativeLabelControls = new WeakSet<Element>();
      retainedAriaWinners = new Map<string, Element | null>();
      for (const [root, observer] of rootObservers) {
        if (root === document) continue;
        nativeApply(nativeDisconnect, observer, []);
        rootObservers.delete(root);
      }
      bumpSemantic();
    }][0];
    const observeRoot = [(
      context: OperationContext,
      root: Document | ShadowRoot,
      workPrecharged = false
    ) => {
      if (rootObservers.has(root)) return;
      if (!workPrecharged) charge(context);
      const observer = new NativeMutationObserver((records) => {
        const callbackContext = operationContext();
        try {
          onRecords(callbackContext, records);
        } catch {
          failClosedWorkExhaustion();
        }
      });
      nativeApply(nativeObserve, observer, [root, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true
      }]);
      rootObservers.set(root, observer);
    }][0];
    const discoverOpenRootsIncrementally = [(
      context: OperationContext,
      node: Element | ShadowRoot,
      roots: Set<Document | ShadowRoot>,
      scanned: WeakSet<Node>
    ) => {
      const pending: Array<Element | ShadowRoot> = [];
      const scheduled = new WeakSet<Node>();
      const schedule = [(current: Element | ShadowRoot) => {
        if (scanned.has(current) || scheduled.has(current)) return;
        scheduled.add(current);
        pending.push(current);
      }][0];
      const addProspectiveRoot = [(root: ShadowRoot) => {
        if (!roots.has(root)) {
          if (roots.size >= maxObservationRoots) {
            fail("FORM_INSPECTION_OVERSIZE");
          }
          charge(context);
          roots.add(root);
        }
        schedule(root);
      }][0];
      schedule(node);
      for (let index = 0; index < pending.length; index += 1) {
        const currentRoot = pending[index];
        charge(context);
        if (scanned.has(currentRoot)) continue;
        scanned.add(currentRoot);
        if (currentRoot instanceof NativeElement && currentRoot.shadowRoot) {
          addProspectiveRoot(currentRoot.shadowRoot);
        }
        const walker = document.createTreeWalker(currentRoot, NodeFilter.SHOW_ALL);
        for (let current = walker.nextNode(); current; current = walker.nextNode()) {
          charge(context);
          scanned.add(current);
          if (current instanceof NativeElement && current.shadowRoot) addProspectiveRoot(current.shadowRoot);
        }
      }
    }][0];
    const drainRecords = [(context: OperationContext) => {
      for (const observer of rootObservers.values()) {
        charge(context);
        const records = nativeApply(nativeTakeRecords, observer, []) as MutationRecord[];
        if (records.length > 0) onRecords(context, records);
      }
    }][0];
    const refreshObservation = [(context: OperationContext) => {
      drainRecords(context);
      const prospectiveSemanticNodes = new WeakSet<Node>();
      const prospectiveAncestors = new WeakSet<Node>();
      const prospectiveUnresolvedIds = new Set<string>();
      const prospectiveLabelControls = new WeakSet<Element>();
      const prospectiveAriaWinners = new Map<string, Element | null>();
      const scanSurfaces = new Set<Element>();
      const composedAncestorRoots = new Set<ShadowRoot>();
      const retainNodeAndAncestors = [(node: Node) => {
        prospectiveSemanticNodes.add(node);
        let current: Node | null | false = node;
        while (current && current !== document) {
          charge(context);
          const parent = current.parentNode;
          if (
            parent instanceof NativeShadowRoot &&
            parent.mode === "open" &&
            !composedAncestorRoots.has(parent)
          ) {
            charge(context);
            composedAncestorRoots.add(parent);
          }
          current = composedParent(current);
          if (current && current !== document) prospectiveAncestors.add(current);
        }
        if (current !== document) fail("FORM_STRUCTURE_UNSUPPORTED");
      }][0];
      // What a file write's widget took out of its own group while Fill waits for the chip (the
      // written input, its label, its buttons) is no longer there to observe (see AttachmentWatch).
      const watch = attachmentWatch;
      const takenByWidget = [(candidate: Candidate, node: Node): boolean => {
        if (watch === null || watch.candidateId !== candidate.id || node.isConnected) return false;
        if (node === watch.input) return true;
        for (let current: Node | null = node; current; current = current.parentNode) {
          charge(context);
          if (watch.removedInside.has(current)) return true;
        }
        return false;
      }][0];
      for (const candidate of candidates.values()) {
        charge(context);
        for (const control of candidate.nativeLabelControls) {
          charge(context);
          prospectiveLabelControls.add(control);
        }
        for (const label of candidate.nativeLabels) {
          charge(context);
          if (takenByWidget(candidate, label)) continue;
          retainNodeAndAncestors(label);
        }
        for (const id of candidate.semanticReferenceIds) {
          charge(context);
          chargeString(context, id);
          const referenced = document.getElementById(id);
          chargeString(context, id);
          prospectiveAriaWinners.set(id, referenced);
          if (referenced) {
            retainNodeAndAncestors(referenced);
          } else {
            chargeString(context, id);
            prospectiveUnresolvedIds.add(id);
          }
        }
        for (const node of candidate.nodes) {
          charge(context);
          if (takenByWidget(candidate, node)) continue;
          retainNodeAndAncestors(node);
          if (node instanceof NativeElement) scanSurfaces.add(node);
        }
      }

      const desiredRoots = new Set<Document | ShadowRoot>([document]);
      for (const root of composedAncestorRoots) {
        charge(context);
        if (desiredRoots.has(root)) continue;
        if (desiredRoots.size >= maxObservationRoots) fail("FORM_INSPECTION_OVERSIZE");
        desiredRoots.add(root);
      }
      const scannedObservationNodes = new WeakSet<Node>();
      for (const root of composedAncestorRoots) {
        charge(context);
        discoverOpenRootsIncrementally(context, root, desiredRoots, scannedObservationNodes);
      }
      for (const surface of scanSurfaces) {
        charge(context);
        if (surface.isConnected) {
          discoverOpenRootsIncrementally(context, surface, desiredRoots, scannedObservationNodes);
        }
      }
      // Validate the complete prospective union before changing retained
      // identities or observers. Discovery stops early only to reject overflow.
      const rootsToRemove: Array<readonly [Document | ShadowRoot, MutationObserver]> = [];
      for (const [root, observer] of rootObservers) {
        charge(context);
        if (!desiredRoots.has(root)) rootsToRemove.push([root, observer]);
      }
      const rootsToAdd: Array<Document | ShadowRoot> = [];
      for (const root of desiredRoots) {
        charge(context);
        if (!rootObservers.has(root)) rootsToAdd.push(root);
      }
      charge(context, rootsToRemove.length + rootsToAdd.length);
      for (const [root, observer] of rootsToRemove) {
        nativeApply(nativeDisconnect, observer, []);
        rootObservers.delete(root);
      }
      for (const root of rootsToAdd) observeRoot(context, root, true);
      explicitSemanticNodes = prospectiveSemanticNodes;
      semanticAncestors = prospectiveAncestors;
      unresolvedSemanticReferenceIds = prospectiveUnresolvedIds;
      retainedNativeLabelControls = prospectiveLabelControls;
      retainedAriaWinners = prospectiveAriaWinners;
    }][0];
    const refreshAfterCandidateRemoval = [(context: OperationContext) => {
      try {
        refreshObservation(context);
      } catch {
        failClosedWorkExhaustion();
      }
    }][0];
    observeRoot(operationContext(), document);
    // QA-2c (review S1): once the applicant puts a file into this page themselves, by choosing
    // one (a trusted input or change on a file input, including one in an open shadow root) or
    // dropping one (a trusted drop), Fill attaches no document here and leaves the field to them.
    // Many upload widgets take the file and empty the native input, so the writer could not
    // otherwise tell the applicant's own upload from an empty field.
    let applicantChoseFile = false;
    const isApplicantFileEvent = [(event: Event): boolean => {
      if (!event.isTrusted || (event.type !== "input" && event.type !== "change")) return false;
      const path = nativeApply(nativeComposedPath, event, []) as EventTarget[];
      const origin = path.length > 0 ? path[0] : event.target;
      return origin instanceof NativeHTMLInputElement && origin.type === "file";
    }][0];
    // While a file write is watched and no write of Fill's own is under way: an input or change
    // event from anywhere but the written field's own group (the page rewriting an earlier answer
    // while the file uploads, security review F1) means the change did not stay inside that group.
    const noteAttachmentEvent = [(event: Event) => {
      const watch = attachmentWatch;
      if (watch === null || watch.outside !== null) return;
      try {
        const path = nativeApply(nativeComposedPath, event, []) as EventTarget[];
        const origin = path.length > 0 ? path[0] : event.target;
        if (!(origin instanceof NativeNode) || !isInsideElement(operationContext(), origin, watch.group)) {
          watch.outside = "OUTSIDE_EVENT";
        }
      } catch {
        watch.outside = "OUTSIDE_EVENT";
      }
    }][0];
    const onApplicantState = [(event: Event) => {
      // Any input or change event is page activity: a file write waits for the page to settle.
      lastPageActivityAt = nativeNow();
      if (isApplicantFileEvent(event)) applicantChoseFile = true;
      if (event.isTrusted) trustedApplicantEpoch += 1;
      const owned = ownedWriterEventWindow;
      if (owned) {
        if (
          owned.index >= owned.expected.length ||
          event.target !== owned.expected[owned.index].target ||
          event.type !== owned.expected[owned.index].type
        ) {
          owned.unexpected = true;
        } else {
          owned.index += 1;
        }
      } else {
        noteAttachmentEvent(event);
      }
      bumpApplicant();
    }][0];
    nativeApply(nativeAddEventListener, protectedWindow, ["input", onApplicantState, true]);
    nativeApply(nativeAddEventListener, protectedWindow, ["change", onApplicantState, true]);
    const onApplicantDrop = [(event: Event) => {
      if (event.isTrusted) applicantChoseFile = true;
    }][0];
    nativeApply(nativeAddEventListener, protectedWindow, ["drop", onApplicantDrop, true]);
    // The applicant's own hand anywhere on the page (a trusted press, click, key or paste) stops a
    // location typeahead that is waiting: they may be picking from the list themselves.
    const onApplicantGesture = [(event: Event) => {
      if (event.isTrusted) trustedApplicantEpoch += 1;
    }][0];
    const applicantGestureEvents = nativeFreeze(["pointerdown", "mousedown", "click", "keydown", "paste", "drop"]);
    for (const eventName of applicantGestureEvents) {
      nativeApply(nativeAddEventListener, protectedWindow, [eventName, onApplicantGesture, true]);
    }

    const isStyleRiskRelated = [(context: OperationContext, target: EventTarget | null): boolean => {
      return target instanceof NativeNode && isRelated(context, target);
    }][0];
    const onStyleRisk = [(event: Event) => {
      const context = operationContext();
      try {
        if (event.type === "resize" || isStyleRiskRelated(context, event.target)) bumpSemantic();
      } catch {
        failClosedWorkExhaustion();
      }
    }][0];
    nativeApply(nativeAddEventListener, document, ["load", onStyleRisk, true]);
    const styleRiskEvents = nativeFreeze([
      "resize",
      "animationstart",
      "animationiteration",
      "animationend",
      "animationcancel",
      "transitionrun",
      "transitionstart",
      "transitionend",
      "transitioncancel"
    ]);
    for (const eventName of styleRiskEvents) {
      nativeApply(nativeAddEventListener, protectedWindow, [eventName, onStyleRisk, true]);
    }

    const codeFor = [(error: unknown): string => {
      const rendered = error instanceof NativeError ? error.message : "";
      if (rendered.includes(workErrorMessage)) return "FORM_INSPECTION_OVERSIZE";
      for (const code of errorCodes) {
        if (rendered.includes("__APPLY_PILOT_SAFE_FORM_INSPECTION__" + code)) return code;
      }
      return "FORM_INSPECTION_INVALID";
    }][0];
    const sameGraph = [(
      context: OperationContext,
      candidate: Candidate,
      graph: ExtractedGraph,
      fields: readonly FlatField[]
    ): boolean =>
      candidate.reportCanonical === nativeStringify(graph.report) &&
      sameElements(context, candidate, fields)
    ][0];
    // The candidate's forms, fields and choices are the same elements, all still in this document.
    const sameElements = [(
      context: OperationContext,
      candidate: Candidate,
      fields: readonly FlatField[]
    ): boolean => {
      if (
        candidate.ownerDocument !== document ||
        candidate.stickyDetached ||
        candidate.fields.length !== fields.length
      ) return false;
      for (let index = 0; index < fields.length; index += 1) {
        charge(context);
        const retained = candidate.fields[index];
        const current = fields[index];
        if (
          retained.ownerForm !== current.ownerForm ||
          retained.ownerForm.ownerDocument !== document ||
          !retained.ownerForm.isConnected ||
          retained.control !== current.control ||
          retained.control.ownerDocument !== document ||
          !retained.control.isConnected ||
          retained.choices.length !== current.choices.length
        ) return false;
        for (let choiceIndex = 0; choiceIndex < current.choices.length; choiceIndex += 1) {
          charge(context);
          const retainedChoice = retained.choices[choiceIndex];
          if (
            retainedChoice !== current.choices[choiceIndex] ||
            retainedChoice.ownerDocument !== document ||
            !retainedChoice.isConnected
          ) return false;
        }
      }
      return true;
    }][0];
    const readingShape = [(context: OperationContext, report: ExtractedGraph["report"]): ReadingShape => {
      const forms: unknown[] = [];
      const fields: string[] = [];
      const fieldsWithoutHelp: string[] = [];
      for (const form of report.forms) {
        charge(context);
        const sections: unknown[] = [];
        for (const section of form.sections) {
          charge(context);
          sections.push([section.heading, section.fields.length]);
          // Each field's text is already bounded by the reading's own limits; one charge each.
          for (const field of section.fields) {
            charge(context);
            fields.push(nativeStringify(field));
            fieldsWithoutHelp.push(nativeStringify({ ...field, helpText: null }));
          }
        }
        forms.push([form.title, sections]);
      }
      return nativeFreeze({
        structure: nativeStringify([report.schemaVersion, forms]),
        fields: nativeFreeze(fields),
        fieldsWithoutHelp: nativeFreeze(fieldsWithoutHelp)
      });
    }][0];
    // Fix 1 (the owner's Greenhouse run, 2026-12-03): what a written field owns. A widget's own
    // reaction to Fill's write (a phone field that reformats the number and sets its country
    // picker, a validation note) happens here, and is that field's, not the whole form's. The box
    // is the control itself; the nearest fieldset, or element with role group or radiogroup, around
    // it inside its form, if that holds no other field Fill may write; and each element the control
    // names with aria-controls or aria-owns that holds no such field. fieldOwnRoots returns those
    // elements; fieldOwnBox the flattened indexes of the fields whose controls sit in them, the
    // written field's own always among them.
    const fieldOwnRoots = [(
      context: OperationContext,
      fields: readonly FlatField[],
      fieldIndex: number
    ): Element[] => {
      const written = fields[fieldIndex];
      const isInside = [(node: Node, root: Element): boolean => {
        for (let current: Node | null | false = node; current && current !== document; current = composedParent(current)) {
          charge(context);
          if (current === root) return true;
        }
        return false;
      }][0];
      const otherWritable: Element[] = [];
      for (let index = 0; index < fields.length; index += 1) {
        charge(context);
        if (index === fieldIndex || !(limits.writableFieldTypes as readonly string[]).includes(fields[index].fieldType)) continue;
        otherWritable.push(fields[index].control);
        for (const choice of fields[index].choices) {
          charge(context);
          otherWritable.push(choice);
        }
      }
      const holdsOtherWritable = [(root: Element): boolean =>
        otherWritable.some((element) => isInside(element, root))][0];
      const roots: Element[] = [written.control];
      for (
        let current: Node | null | false = composedParent(written.control);
        current && current !== document && current !== written.ownerForm;
        current = composedParent(current)
      ) {
        charge(context);
        if (!(current instanceof NativeElement)) continue;
        if (
          current instanceof HTMLFieldSetElement ||
          hasRole(context, current, "group") ||
          hasRole(context, current, "radiogroup")
        ) {
          if (!holdsOtherWritable(current)) roots.push(current);
          break;
        }
      }
      for (const attribute of ["aria-controls", "aria-owns"]) {
        charge(context);
        const raw = written.control.getAttribute(attribute);
        if (raw === null || raw.length > 4_096) continue;
        chargeString(context, raw);
        for (const id of raw.trim().split(/\s+/u)) {
          if (!id) continue;
          charge(context);
          chargeString(context, id);
          const named = document.getElementById(id);
          if (named !== null && !holdsOtherWritable(named)) roots.push(named);
        }
      }
      return roots;
    }][0];
    const fieldOwnBox = [(
      context: OperationContext,
      fields: readonly FlatField[],
      fieldIndex: number
    ): ReadonlySet<number> => {
      const roots = fieldOwnRoots(context, fields, fieldIndex);
      const box = new Set<number>([fieldIndex]);
      for (let index = 0; index < fields.length; index += 1) {
        charge(context);
        if (roots.some((root) => isInsideElement(context, fields[index].control, root))) box.add(index);
      }
      return box;
    }][0];
    // For the chip rule (AttachmentWatch): the other sealed fields' own widgets (each one's
    // fieldOwnRoots, and a react-select's own container), every field's control and choices, each
    // react-select's shown value, and the live regions of the react-selects Fill filled on this
    // page. A widget box counts only inside the file's form (never the form itself or <head>), around
    // neither the file's group nor any other field's control or choice (security review F4); a live
    // region only while it holds announcements alone (F3).
    const attachmentSurroundings = [(
      context: OperationContext,
      candidate: Candidate,
      fields: readonly FlatField[],
      fieldIndex: number,
      group: Element
    ): Readonly<{ widgetBoxes: Element[]; fieldElements: Set<Element>; shownValues: Element[]; liveRegions: Element[] }> => {
      const widgetBoxes: Element[] = [];
      const fieldElements = new Set<Element>();
      const shownValues: Element[] = [];
      const liveRegions: Element[] = [];
      const form = fields[fieldIndex].ownerForm;
      for (const field of fields) {
        charge(context);
        fieldElements.add(field.control);
        for (const choice of field.choices) {
          charge(context);
          fieldElements.add(choice);
        }
      }
      const ownBoxOnly = [(root: Element, own: FlatField): boolean => {
        if (root === form || !isInsideElement(context, root, form) || isInsideElement(context, group, root)) return false;
        for (const element of fieldElements) {
          charge(context);
          if (element === own.control || own.choices.includes(element)) continue;
          if (isInsideElement(context, element, root)) return false;
        }
        return true;
      }][0];
      for (const sealed of candidate.writerTargets?.values() ?? []) {
        charge(context);
        const own = fields[sealed.fieldIndex];
        if (sealed.fieldIndex === fieldIndex || own === undefined || own.control !== sealed.control) continue;
        for (const root of fieldOwnRoots(context, fields, sealed.fieldIndex)) {
          charge(context);
          if (root !== sealed.control && ownBoxOnly(root, own)) widgetBoxes.push(root);
        }
        const parts = reactSelectParts(context, sealed.control, (input) => input.type);
        if (parts === null) continue;
        shownValues.push(parts.valueContainer);
        if (!ownBoxOnly(parts.container, own)) continue;
        widgetBoxes.push(parts.container);
        if (!(sealed.control instanceof NativeHTMLInputElement) || !filledSelectInputs.has(sealed.control)) continue;
        const region = parts.container.firstElementChild;
        const log = region === null ? null : region.nextElementSibling;
        for (const candidateRegion of [region, log]) {
          charge(context);
          if (
            candidateRegion !== null &&
            !isInsideElement(context, sealed.control, candidateRegion) &&
            announcementsOnly(context, candidateRegion)
          ) liveRegions.push(candidateRegion);
        }
      }
      return nativeFreeze({ widgetBoxes, fieldElements, shownValues, liveRegions });
    }][0];
    // After a write: the reading is the candidate's everywhere outside the written field's own box
    // (fieldOwnBox). The same forms, sections and fields, the same elements, and every other
    // field's report exactly as it was. Inside the box a field's report may differ only in its help
    // text (a widget's validation note, or the placeholder its own picker named). Returns the
    // reading to adopt (its shape only when it changed), or null when anything else changed.
    type FieldOwnReading = Readonly<{ canonical: string; shape: ReadingShape | null }>;
    const readingOutsideFieldUnchanged = [(
      context: OperationContext,
      candidate: Candidate,
      graph: ExtractedGraph,
      fields: readonly FlatField[],
      box: ReadonlySet<number>
    ): FieldOwnReading | null => {
      if (!sameElements(context, candidate, fields)) return null;
      const canonical = nativeStringify(graph.report);
      if (canonical === candidate.reportCanonical) return { canonical, shape: null };
      const shape = readingShape(context, graph.report);
      if (
        shape.structure !== candidate.shape.structure ||
        shape.fields.length !== candidate.shape.fields.length
      ) return null;
      for (let index = 0; index < shape.fields.length; index += 1) {
        charge(context);
        if (
          box.has(index)
            ? shape.fieldsWithoutHelp[index] !== candidate.shape.fieldsWithoutHelp[index]
            : shape.fields[index] !== candidate.shape.fields[index]
        ) return null;
      }
      return { canonical, shape };
    }][0];
    // Only after readingOutsideFieldUnchanged and every other check: the candidate now stands for
    // the reading as it is, so the next write compares against the field's own new help text.
    const adoptFieldOwnReading = [(candidate: Candidate, reading: FieldOwnReading): void => {
      if (reading.shape === null) return;
      candidate.reportCanonical = reading.canonical;
      candidate.shape = reading.shape;
    }][0];
    // A group's own text, node by node, each trimmed: never script, style or template content, and
    // never the applicant's own current text (an editable region, a chosen option). The text is
    // compared, never reported.
    const groupTextNodes = [(
      context: OperationContext,
      group: Element
    ): Array<Readonly<{ text: string; holder: Element }>> => {
      const found: Array<Readonly<{ text: string; holder: Element }>> = [];
      const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        charge(context);
        const holder = node.parentElement;
        if (
          holder === null ||
          holder.matches("script,style,template,noscript,title") ||
          isCurrentContentText(context, node)
        ) continue;
        const raw = node.nodeValue ?? "";
        chargeString(context, raw);
        const text = raw.trim();
        if (text.length > 0) found.push(nativeFreeze({ text, holder }));
      }
      return found;
    }][0];
    // A file input's own group, for the chip rule: the nearest fieldset or role="group" element
    // around it inside its form, when it holds no other field and no other native control (shown or
    // hidden; a type="hidden" input aside), and doesn't already show the file's name before Fill
    // writes; with the group's text as it reads before the write. Otherwise none, and the file
    // write is judged as before.
    const attachmentOwnGroup = [(
      context: OperationContext,
      fields: readonly FlatField[],
      fieldIndex: number,
      fileName: string
    ): Readonly<{ group: Element; textBefore: ReadonlySet<string> }> | null => {
      const written = fields[fieldIndex];
      for (
        let current: Node | null | false = composedParent(written.control);
        current && current !== document && current !== written.ownerForm;
        current = composedParent(current)
      ) {
        charge(context);
        if (!(current instanceof NativeElement)) continue;
        if (!(current instanceof HTMLFieldSetElement) && !hasRole(context, current, "group")) continue;
        const group = current;
        if (isInsideElement(context, written.ownerForm, group)) return null;
        for (let index = 0; index < fields.length; index += 1) {
          charge(context);
          if (index === fieldIndex) continue;
          if (isInsideElement(context, fields[index].control, group)) return null;
          for (const choice of fields[index].choices) {
            charge(context);
            if (isInsideElement(context, choice, group)) return null;
          }
        }
        const controls = group.querySelectorAll("input, select, textarea");
        charge(context, controls.length);
        for (const control of controls) {
          charge(context);
          if (control === written.control) continue;
          if (
            control instanceof NativeHTMLInputElement &&
            (control.getAttribute("type") ?? "").trim().toLowerCase() === "hidden"
          ) continue;
          return null;
        }
        // Only text shown before the write counts as already there (security re-check R9): a note
        // the widget held hidden and shows beside the name afterwards is new text. The file's name
        // anywhere in the group before the write, shown or not, still rules the chip rule out.
        const textBefore = new Set<string>();
        let nameBefore = false;
        for (const { text, holder } of groupTextNodes(context, group)) {
          charge(context);
          if (text === fileName) nameBefore = true;
          if (isRenderedElement(context, holder)) textBefore.add(text);
        }
        return nameBefore ? null : nativeFreeze({ group, textBefore });
      }
      return null;
    }][0];
    // The reading with one field taken out, as canonical text: its section and form keep their
    // place, and a section or form left with no field is dropped, as the reader drops them.
    const readingWithoutField = [(
      context: OperationContext,
      report: ExtractedGraph["report"],
      ordinal: Readonly<{ form: number; section: number; field: number }>
    ): string => {
      const forms: Array<{ title: string | null; sections: Array<{ heading: string | null; fields: unknown[] }> }> = [];
      for (let formIndex = 0; formIndex < report.forms.length; formIndex += 1) {
        charge(context);
        const form = report.forms[formIndex];
        const sections: Array<{ heading: string | null; fields: unknown[] }> = [];
        for (let sectionIndex = 0; sectionIndex < form.sections.length; sectionIndex += 1) {
          charge(context);
          const section = form.sections[sectionIndex];
          const kept: unknown[] = [];
          for (let fieldIndex = 0; fieldIndex < section.fields.length; fieldIndex += 1) {
            charge(context);
            if (formIndex === ordinal.form && sectionIndex === ordinal.section && fieldIndex === ordinal.field) continue;
            kept.push(section.fields[fieldIndex]);
          }
          if (kept.length > 0) sections.push({ heading: section.heading, fields: kept });
        }
        if (sections.length > 0) forms.push({ title: form.title, sections });
      }
      return nativeStringify({ schemaVersion: report.schemaVersion, forms });
    }][0];
    // The chip rule (owner, "Yes, build both", 2026-12-04), for a file write whose input the widget
    // took away. The answer is SHOWN only when all of these hold, and then the candidate stands for
    // the form as it now reads:
    // - every page change and page event seen since just before the write stayed inside the field's
    //   own group, the applicant's own hand did nothing on the page, and the candidate is otherwise
    //   whole;
    // - the reading is the one from before the write with the written field taken out, or with a
    //   fresh input inside the group in its place, every other field the same element as before;
    // - the group, shown, holds a text node that reads exactly the attached file's name, no other
    //   shown text that wasn't there before the write, and nothing that says it is busy or wrong (a
    //   progress bar, an alert, aria-busy, aria-invalid).
    // WAITING: all but the last hold (the upload may still be under way). BROKEN: anything else.
    // Each answer but SHOWN carries why (a ChipCheck, never page text).
    type ChipJudgment = Readonly<{ state: "SHOWN" | "WAITING" | "BROKEN"; check: ChipCheck | null }>;
    const chipWaiting = [(check: ChipCheck): ChipJudgment => nativeFreeze({ state: "WAITING", check })][0];
    const chipBroken = [(check: ChipCheck): ChipJudgment => nativeFreeze({ state: "BROKEN", check })][0];
    // Whether the group, shown, holds a text node that reads exactly the file's name: only how a
    // failure is worded for the user (chipShown), never whether a chip counts.
    const groupShowsFileName = [(context: OperationContext, group: Element, fileName: string): boolean => {
      if (!group.isConnected || group.ownerDocument !== document || !isRenderedElement(context, group)) return false;
      for (const { text, holder } of groupTextNodes(context, group)) {
        charge(context);
        if (text === fileName && isRenderedElement(context, holder)) return true;
      }
      return false;
    }][0];
    const attachmentSettlement = [(
      context: OperationContext,
      candidate: Candidate,
      waiting: PendingAttachment,
      graph: ExtractedGraph,
      fields: readonly FlatField[] | null
    ): ChipJudgment => {
      const watch = waiting.watch;
      if (watch.outside !== null) return chipBroken(watch.outside);
      if (waiting.trustedEpoch !== trustedApplicantEpoch || applicantChoseFile) return chipBroken("APPLICANT");
      if (
        attachmentWatch !== watch ||
        pendingAttachment !== waiting ||
        candidate.id !== waiting.candidateId ||
        candidate.stickyDetached ||
        candidate.ownerDocument !== document ||
        candidate.writerTargets === null
      ) return chipBroken("CANDIDATE_LOST");
      if (!fields) return chipBroken("READING_CHANGED");
      const before = waiting.fieldsBefore;
      const removed = fields.length === before.length - 1;
      const canonical = nativeStringify(graph.report);
      if (removed ? canonical !== waiting.canonicalWithout : fields.length !== before.length || canonical !== waiting.canonicalBefore) {
        return chipBroken("READING_CHANGED");
      }
      for (let index = 0; index < fields.length; index += 1) {
        charge(context);
        const current = fields[index];
        const expected = before[removed && index >= waiting.fieldIndex ? index + 1 : index];
        if (
          current.ownerForm !== expected.ownerForm ||
          current.ownerForm.ownerDocument !== document ||
          !current.ownerForm.isConnected ||
          current.control.ownerDocument !== document ||
          !current.control.isConnected ||
          current.choices.length !== expected.choices.length
        ) return chipBroken("READING_CHANGED");
        if (!removed && index === waiting.fieldIndex) {
          // A fresh input in the written one's place: the widget's own, inside its group.
          if (current.control === watch.input || !isInsideElement(context, current.control, watch.group)) {
            return chipBroken("READING_CHANGED");
          }
          continue;
        }
        if (current.control === watch.input || current.control !== expected.control) return chipBroken("READING_CHANGED");
        for (let choiceIndex = 0; choiceIndex < current.choices.length; choiceIndex += 1) {
          charge(context);
          const choice = current.choices[choiceIndex];
          if (choice !== expected.choices[choiceIndex] || choice.ownerDocument !== document || !choice.isConnected) {
            return chipBroken("READING_CHANGED");
          }
        }
      }
      if (!watch.group.isConnected || !isRenderedElement(context, watch.group)) return chipWaiting("NAME_NOT_SHOWN");
      if (ariaTokenFor(context, watch.group, "aria-busy") === "true") return chipWaiting("BUSY");
      const busyWalker = document.createTreeWalker(watch.group, NodeFilter.SHOW_ELEMENT);
      for (let node = busyWalker.nextNode(); node; node = busyWalker.nextNode()) {
        charge(context);
        if (!(node instanceof NativeElement)) continue;
        if (
          node instanceof HTMLProgressElement ||
          hasRole(context, node, "progressbar") ||
          hasRole(context, node, "alert") ||
          ariaTokenFor(context, node, "aria-busy") === "true" ||
          ariaTokenFor(context, node, "aria-invalid") === "true"
        ) return chipWaiting("BUSY");
      }
      // The group shows the file's name, and no shown text that wasn't there before the write
      // besides it ("Uploading…", an error: security review F2).
      let named = false;
      let newText = false;
      for (const { text, holder } of groupTextNodes(context, watch.group)) {
        charge(context);
        if (!isRenderedElement(context, holder)) continue;
        if (text === waiting.fileName) {
          named = true;
        } else if (!watch.textBefore.has(text)) {
          newText = true;
        }
      }
      if (!named) return chipWaiting("NAME_NOT_SHOWN");
      if (newText) return chipWaiting("NEW_TEXT");

      // SHOWN: the written field's target goes with its input (a document is sent once); every
      // other target keeps its control and moves to its place in the new reading.
      const targets = new Map<string, SealedWriterTarget>();
      for (const [key, sealed] of candidate.writerTargets) {
        charge(context);
        if (key === waiting.normalizedFieldKey) continue;
        if (sealed.fieldIndex === waiting.fieldIndex) return chipBroken("READING_CHANGED");
        const index = removed && sealed.fieldIndex > waiting.fieldIndex ? sealed.fieldIndex - 1 : sealed.fieldIndex;
        const field = fields[index];
        if (!field || field.control !== sealed.control || field.choices.length !== sealed.choices.length) {
          return chipBroken("READING_CHANGED");
        }
        const choices: SealedWriterChoice[] = [];
        const choicesByKey = new Map<string, SealedWriterChoice>();
        for (const choice of sealed.choices) {
          charge(context);
          const moved: SealedWriterChoice = {
            choiceKey: choice.choiceKey,
            sourceOrdinal: {
              form: field.sourceOrdinal.form,
              section: field.sourceOrdinal.section,
              field: field.sourceOrdinal.field,
              choice: choice.sourceOrdinal.choice
            },
            option: choice.option
          };
          if (field.choices[moved.sourceOrdinal.choice] !== moved.option) return chipBroken("READING_CHANGED");
          choices.push(moved);
          choicesByKey.set(moved.choiceKey, moved);
        }
        targets.set(key, {
          normalizedFieldKey: sealed.normalizedFieldKey,
          fieldFingerprint: sealed.fieldFingerprint,
          fieldType: sealed.fieldType,
          sourceOrdinal: {
            form: field.sourceOrdinal.form,
            section: field.sourceOrdinal.section,
            field: field.sourceOrdinal.field
          },
          fieldIndex: index,
          control: sealed.control,
          choices,
          choicesByKey
        });
      }
      candidates.set(candidate.id, {
        id: candidate.id,
        reportCanonical: canonical,
        shape: readingShape(context, graph.report),
        fields,
        nodes: candidateNodes(context, fields),
        ownerDocument: document,
        semanticReferenceIds: graph.references.semanticReferenceIds,
        nativeLabelControls: graph.references.nativeLabelControls,
        nativeLabels: graph.references.nativeLabels,
        stickyDetached: false,
        writerTargets: targets,
        writerEpoch: applicantStateEpoch
      });
      return nativeFreeze({ state: "SHOWN", check: null });
    }][0];
    // A phone widget may show the number Fill typed in its own format ("+1 909 555 0100" as
    // "+1 909-555-0100"). It is the same number when both hold only digits, spaces and phone
    // punctuation, the digits are the same and in the same order, and a leading "+" is neither added
    // nor dropped.
    const phoneTextPattern = /^\+?[0-9 ().\-/ ]+$/u;
    const samePhoneNumber = [(written: string, shown: string): boolean => {
      if (!phoneTextPattern.test(written) || !phoneTextPattern.test(shown)) return false;
      const writtenDigits = written.replace(/[^0-9]/gu, "");
      return writtenDigits.length > 0 &&
        writtenDigits === shown.replace(/[^0-9]/gu, "") &&
        written.startsWith("+") === shown.startsWith("+");
    }][0];
    const exactInput = [(value: unknown, keys: readonly string[]): value is Record<string, unknown> => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
      const actual = nativeKeys(value).sort();
      const expected = [...keys].sort();
      return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
    }][0];

    const methods = {
      handshake() {
        return plain([["version", 2], ["state", "READY"], ["methods", [...methodNames]]]);
      },
      extract() {
        const context = operationContext();
        let insertedCandidateId: number | null = null;
        try {
          drainRecords(context);
          if (disposed) return plain([["kind", "ERROR"], ["code", "FORM_INSPECTION_INVALID"]]);
          if (candidates.size >= 16 || !Number.isSafeInteger(nextCandidateId)) {
            return plain([["kind", "ERROR"], ["code", "FORM_INSPECTION_OVERSIZE"]]);
          }
          const graph = extractGraph(context);
          const fields = flattened(context, graph);
          if (!fields) return plain([["kind", "ERROR"], ["code", "FORM_INSPECTION_INVALID"]]);
          const id = nextCandidateId;
          nextCandidateId += 1;
          const candidate: Candidate = {
            id,
            reportCanonical: nativeStringify(graph.report),
            shape: readingShape(context, graph.report),
            fields,
            nodes: candidateNodes(context, fields),
            ownerDocument: document,
            semanticReferenceIds: graph.references.semanticReferenceIds,
            nativeLabelControls: graph.references.nativeLabelControls,
            nativeLabels: graph.references.nativeLabels,
            stickyDetached: false,
            writerTargets: null,
            writerEpoch: null
          };
          candidates.set(id, candidate);
          insertedCandidateId = id;
          refreshObservation(context);
          return plain([["kind", "OK"], ["candidateId", id], ["report", graph.report]]);
        } catch (error) {
          if (insertedCandidateId !== null) candidates.delete(insertedCandidateId);
          if (isWorkExhaustion(error)) failClosedWorkExhaustion();
          return plain([["kind", "ERROR"], ["code", codeFor(error)]]);
        }
      },
      sealCandidateWriterTargets(value: unknown) {
        const context = operationContext();
        let candidate: Candidate | undefined;
        const reject = [() => {
          if (candidate) candidates.delete(candidate.id);
          refreshAfterCandidateRemoval(context);
          return "INVALID";
        }][0];
        try {
          drainRecords(context);
          if (
            disposed ||
            !exactInput(value, ["candidateId", "bindings"]) ||
            !Number.isSafeInteger(value.candidateId) ||
            (value.candidateId as number) <= 0 ||
            !Array.isArray(value.bindings) ||
            value.bindings.length > limits.maxFieldsTotal
          ) return reject();
          candidate = candidates.get(value.candidateId as number);
          if (
            !candidate ||
            candidate.stickyDetached ||
            candidate.writerTargets !== null ||
            candidate.writerEpoch !== null
          ) return reject();

          const graph = extractGraph(context);
          const currentFields = flattened(context, graph);
          if (!currentFields || !sameGraph(context, candidate, graph, currentFields)) return reject();

          const seenFieldKeys = new Set<string>();
          const seenFingerprints = new Set<string>();
          const seenFieldOrdinals = new Set<string>();
          const targets = new Map<string, SealedWriterTarget>();
          let choiceCount = 0;
          for (const rawBinding of value.bindings) {
            charge(context);
            if (!exactInput(rawBinding, [
              "normalizedFieldKey",
              "fieldFingerprint",
              "fieldType",
              "sourceOrdinal",
              "choices"
            ])) return reject();
            if (
              typeof rawBinding.normalizedFieldKey !== "string" ||
              !/^[a-f0-9]{64}$/u.test(rawBinding.normalizedFieldKey) ||
              typeof rawBinding.fieldFingerprint !== "string" ||
              !/^[a-f0-9]{64}$/u.test(rawBinding.fieldFingerprint) ||
              typeof rawBinding.fieldType !== "string" ||
              !(limits.writableFieldTypes as readonly string[]).includes(rawBinding.fieldType) ||
              !exactInput(rawBinding.sourceOrdinal, ["form", "section", "field"]) ||
              !Number.isSafeInteger(rawBinding.sourceOrdinal.form) ||
              !Number.isSafeInteger(rawBinding.sourceOrdinal.section) ||
              !Number.isSafeInteger(rawBinding.sourceOrdinal.field) ||
              (rawBinding.sourceOrdinal.form as number) < 0 ||
              (rawBinding.sourceOrdinal.section as number) < 0 ||
              (rawBinding.sourceOrdinal.field as number) < 0 ||
              !Array.isArray(rawBinding.choices) ||
              rawBinding.choices.length > limits.maxChoicesPerField
            ) return reject();
            const fieldOrdinal = `${rawBinding.sourceOrdinal.form}/${rawBinding.sourceOrdinal.section}/${rawBinding.sourceOrdinal.field}`;
            if (
              seenFieldKeys.has(rawBinding.normalizedFieldKey) ||
              seenFingerprints.has(rawBinding.fieldFingerprint) ||
              seenFieldOrdinals.has(fieldOrdinal)
            ) return reject();
            seenFieldKeys.add(rawBinding.normalizedFieldKey);
            seenFingerprints.add(rawBinding.fieldFingerprint);
            seenFieldOrdinals.add(fieldOrdinal);

            let fieldIndex = -1;
            for (let index = 0; index < candidate.fields.length; index += 1) {
              charge(context);
              const source = candidate.fields[index].sourceOrdinal;
              if (
                source.form === rawBinding.sourceOrdinal.form &&
                source.section === rawBinding.sourceOrdinal.section &&
                source.field === rawBinding.sourceOrdinal.field
              ) {
                fieldIndex = index;
                break;
              }
            }
            if (fieldIndex < 0) return reject();
            const field = candidate.fields[fieldIndex];
            if (field.fieldType !== rawBinding.fieldType) return reject();
            const sealedReportField = graph.report.forms[field.sourceOrdinal.form]
              ?.sections[field.sourceOrdinal.section]
              ?.fields[field.sourceOrdinal.field];
            if (!sealedReportField) return reject();
            const sealedSelectMode = sealedReportField.constraints.customSelect;
            const liveFieldType = sealedSelectMode !== undefined
              ? rawBinding.fieldType === "TEXT" &&
                field.control instanceof NativeHTMLInputElement &&
                reactSelectParts(context, field.control, (input) => input.type)?.mode === sealedSelectMode &&
                reactSelectClosed(context, field.control)
                ? "TEXT"
                : null
              : sealedReportField.constraints.typeahead === true
              ? isTypeaheadInput(context, field.control, (input) => input.type) && rawBinding.fieldType === "TEXT"
                ? "TEXT"
                : null
              : isCheckableWriterFieldType(rawBinding.fieldType)
              ? classifyCheckableWriterTarget(context, field.control, field.choices, (input) => input.type)
              : rawBinding.fieldType === "FILE_UPLOAD"
              ? classifyFileWriterTarget(
                context,
                field.control,
                field.choices,
                (input) => input.type,
                (input) => input.multiple
              )
              : classifyNativeWriterFieldType(
                field.control,
                field.control instanceof NativeHTMLInputElement ? field.control.type : null,
                field.control instanceof NativeHTMLSelectElement ? field.control.multiple : null,
                isNativeCustomCombobox(context, field.control)
              );
            if (liveFieldType !== rawBinding.fieldType) return reject();

            const sealedChoices: SealedWriterChoice[] = [];
            const choicesByKey = new Map<string, SealedWriterChoice>();
            if (isChoiceWriterFieldType(rawBinding.fieldType)) {
              if (rawBinding.choices.length !== field.choices.length || rawBinding.choices.length === 0) {
                return reject();
              }
              const choicesByIndex: Array<SealedWriterChoice | undefined> = new Array(field.choices.length);
              for (const rawChoice of rawBinding.choices) {
                charge(context);
                if (
                  !exactInput(rawChoice, ["choiceKey", "sourceOrdinal"]) ||
                  typeof rawChoice.choiceKey !== "string" ||
                  !/^[a-f0-9]{64}$/u.test(rawChoice.choiceKey) ||
                  choicesByKey.has(rawChoice.choiceKey) ||
                  !exactInput(rawChoice.sourceOrdinal, ["form", "section", "field", "choice"]) ||
                  rawChoice.sourceOrdinal.form !== rawBinding.sourceOrdinal.form ||
                  rawChoice.sourceOrdinal.section !== rawBinding.sourceOrdinal.section ||
                  rawChoice.sourceOrdinal.field !== rawBinding.sourceOrdinal.field ||
                  !Number.isSafeInteger(rawChoice.sourceOrdinal.choice) ||
                  (rawChoice.sourceOrdinal.choice as number) < 0 ||
                  (rawChoice.sourceOrdinal.choice as number) >= field.choices.length ||
                  choicesByIndex[rawChoice.sourceOrdinal.choice as number] !== undefined
                ) return reject();
                const option = field.choices[rawChoice.sourceOrdinal.choice as number];
                if (
                  rawBinding.fieldType === "SELECT_ONE"
                    ? !(option instanceof HTMLOptionElement)
                    : !(option instanceof NativeHTMLInputElement)
                ) return reject();
                const sealedChoice: SealedWriterChoice = {
                  choiceKey: rawChoice.choiceKey,
                  sourceOrdinal: {
                    form: rawChoice.sourceOrdinal.form as number,
                    section: rawChoice.sourceOrdinal.section as number,
                    field: rawChoice.sourceOrdinal.field as number,
                    choice: rawChoice.sourceOrdinal.choice as number
                  },
                  option: option as HTMLOptionElement | HTMLInputElement
                };
                choicesByIndex[rawChoice.sourceOrdinal.choice as number] = sealedChoice;
                choicesByKey.set(sealedChoice.choiceKey, sealedChoice);
              }
              if (choicesByIndex.some((choice) => choice === undefined)) return reject();
              sealedChoices.push(...choicesByIndex as SealedWriterChoice[]);
            } else if (rawBinding.choices.length !== 0 || field.choices.length !== 0) {
              return reject();
            }
            choiceCount += sealedChoices.length;
            if (choiceCount > limits.maxChoicesTotal) return reject();

            const target: SealedWriterTarget = {
              normalizedFieldKey: rawBinding.normalizedFieldKey,
              fieldFingerprint: rawBinding.fieldFingerprint,
              fieldType: rawBinding.fieldType,
              sourceOrdinal: {
                form: rawBinding.sourceOrdinal.form as number,
                section: rawBinding.sourceOrdinal.section as number,
                field: rawBinding.sourceOrdinal.field as number
              },
              fieldIndex,
              control: field.control,
              choices: sealedChoices,
              choicesByKey
            };
            targets.set(target.normalizedFieldKey, target);
          }

          candidate.semanticReferenceIds = graph.references.semanticReferenceIds;
          candidate.nativeLabelControls = graph.references.nativeLabelControls;
          candidate.nativeLabels = graph.references.nativeLabels;
          refreshObservation(context);
          candidate.writerTargets = targets;
          candidate.writerEpoch = applicantStateEpoch;
          return "SEALED";
        } catch (error) {
          if (isWorkExhaustion(error)) failClosedWorkExhaustion();
          return reject();
        }
      },
      verifyCandidate(value: unknown) {
        const context = operationContext();
        try {
          drainRecords(context);
        } catch {
          failClosedWorkExhaustion();
          return plain([["status", "INVALID"]]);
        }
        if (!exactInput(value, ["candidateId"]) || !Number.isSafeInteger(value.candidateId)) {
          return plain([["status", "INVALID"]]);
        }
        const candidate = candidates.get(value.candidateId as number);
        if (!candidate || disposed) return plain([["status", "INVALID"]]);
        // A candidate whose file write waits for its chip is mid-write: its reading is in flux (the
        // widget took the input away), so it is not current (security review F4). Its wait stays,
        // so the write's own caller still hears WRITE_FAILED.
        const midAttachment = pendingAttachment !== null && pendingAttachment.candidateId === candidate.id;
        if (candidate.stickyDetached || midAttachment) {
          if (midAttachment) attachmentWatch = null;
          candidates.delete(candidate.id);
          refreshAfterCandidateRemoval(context);
          return plain([["status", "INVALID"]]);
        }
        try {
          const graph = extractGraph(context);
          const fields = flattened(context, graph);
          if (!fields || !sameGraph(context, candidate, graph, fields)) {
            candidates.delete(candidate.id);
            refreshAfterCandidateRemoval(context);
            return plain([["status", "INVALID"]]);
          }
          // A same-looking dependency may have a new identity even when the
          // exact candidate graph is current. Drain history, then track it.
          candidate.semanticReferenceIds = graph.references.semanticReferenceIds;
          candidate.nativeLabelControls = graph.references.nativeLabelControls;
          candidate.nativeLabels = graph.references.nativeLabels;
          refreshObservation(context);
          return plain([["status", "CURRENT"], ["report", graph.report], ["fence", snapshotValue()]]);
        } catch (error) {
          candidates.delete(candidate.id);
          if (isWorkExhaustion(error)) {
            failClosedWorkExhaustion();
          } else {
            refreshAfterCandidateRemoval(context);
          }
          return plain([["status", "INVALID"]]);
        }
      },
      writeCandidateField(value: unknown) {
        const context = operationContext();
        let candidate: Candidate | undefined;
        let mutationStarted = false;
        // This call is a file write's own (it set the attachment watch, or continues its wait).
        let attachmentOwner = false;
        // The typeahead's only value writes: the saved city, or empty to undo it. Each is one
        // native value set and one owned input event, exactly as the text writer sends.
        const typeaheadSetValue = [(input: HTMLInputElement, typeaheadValue: string): boolean => {
          if (ownedWriterEventWindow !== null) return false;
          const owned: OwnedWriterEventWindow = {
            expected: nativeFreeze([nativeFreeze({ target: input, type: "input" })]),
            index: 0,
            unexpected: false
          };
          ownedWriterEventWindow = owned;
          nativeApply(nativeInputValueSet, input, [typeaheadValue]);
          const typeaheadInputEvent = new NativeEvent("input", {
            bubbles: true,
            cancelable: false,
            composed: false
          });
          nativeApply(nativeDispatchEvent, input, [typeaheadInputEvent]);
          ownedWriterEventWindow = null;
          return !owned.unexpected && owned.index === 1;
        }][0];
        // Fill leaves the typeahead: the typed city is undone, but only before an option was
        // activated and only while the input still holds exactly what Fill typed, so nothing the
        // applicant or the page wrote is ever erased.
        const abandonTypeahead = [(): void => {
          const pending = pendingTypeahead;
          pendingTypeahead = null;
          if (
            pending === null ||
            pending.phase !== "TYPED" ||
            // The applicant's own hand since Fill typed: whatever the input shows may be theirs.
            pending.trustedEpoch !== trustedApplicantEpoch ||
            !pending.input.isConnected ||
            (nativeApply(nativeInputValueGet, pending.input, []) as string) !== pending.typed
          ) return;
          if (typeaheadSetValue(pending.input, "")) unconfirmedTypeahead.delete(pending.input);
        }][0];
        const failed = [(reason: "CANDIDATE_INVALID" | "TARGET_INVALID" | "UNEXPECTED_ACTIVITY" | "WRITE_FAILED") => {
          ownedWriterEventWindow = null;
          abandonTypeahead();
          // A react-select in progress is dropped as it is: after a failure Fill sends nothing more.
          pendingSelect = null;
          // A file write's own failure ends its watch and its wait. Any other call's failure leaves
          // them, so the write's own caller still hears WRITE_FAILED (see PendingAttachment).
          if (attachmentOwner) {
            pendingAttachment = null;
            attachmentWatch = null;
          }
          if (candidate) candidates.delete(candidate.id);
          refreshAfterCandidateRemoval(context);
          return plain([["status", "FAILED"], ["reason", reason]]);
        }][0];
        // A file write the chip rule couldn't count: WRITE_FAILED (the file may have gone), with why
        // (a ChipCheck) and whether the group shows the file's name now (chipShown, for the wording
        // only). The name check has its own work budget, so it answers even after the world ran out.
        const chipFailed = [(group: Element, fileName: string, check: ChipCheck): Record<string, unknown> => {
          let chipShown = false;
          try {
            chipShown = groupShowsFileName(operationContext(), group, fileName);
          } catch {
            chipShown = false;
          }
          failed("WRITE_FAILED");
          return plain([["status", "FAILED"], ["reason", "WRITE_FAILED"], ["chipCheck", check], ["chipShown", chipShown]]);
        }][0];
        // A file write waiting on its widget. Before the deadline it answers PENDING; a broken one
        // answers at once when the group shows the file's name (only the wording waits for it).
        // Nothing is answered PENDING after the deadline: a late caller gets the final answer.
        let attachmentWaiting: PendingAttachment | null = null;
        const attachmentWait = [(waiting: PendingAttachment): Record<string, unknown> => {
          const brokenCheck = waiting.broken;
          if (nativeNow() >= waiting.deadline) return chipFailed(waiting.watch.group, waiting.fileName, brokenCheck ?? waiting.lastWaiting);
          if (brokenCheck === null) return plain([["status", "PENDING"]]);
          // Only the wording waits for the name: its look has its own budget, never this call's.
          let shownNow = false;
          try {
            shownNow = groupShowsFileName(operationContext(), waiting.watch.group, waiting.fileName);
          } catch {
            shownNow = false;
          }
          return shownNow ? chipFailed(waiting.watch.group, waiting.fileName, brokenCheck) : plain([["status", "PENDING"]]);
        }][0];
        // A file write waiting for the page to settle continues only on its own caller's next call.
        const settleAtStart = pendingSettle;
        pendingSettle = null;
        try {
          drainRecords(context);
          if (
            disposed ||
            !exactInput(value, ["candidateId", "request"]) ||
            !Number.isSafeInteger(value.candidateId) ||
            (value.candidateId as number) <= 0 ||
            !exactInput(value.request, ["normalizedFieldKey", "fieldFingerprint", "fieldType", "proposal"])
          ) return failed("CANDIDATE_INVALID");
          candidate = candidates.get(value.candidateId as number);
          // A file write waiting for its widget's chip (attachmentSettlement) continues only for its
          // own candidate, field and file. Anything else fails, and the file is never sent again.
          const attachmentAtStart = pendingAttachment;
          const attachmentRequest = value.request;
          const attachmentCaller = attachmentAtStart !== null &&
            value.candidateId === attachmentAtStart.candidateId &&
            attachmentRequest.normalizedFieldKey === attachmentAtStart.normalizedFieldKey &&
            attachmentRequest.fieldFingerprint === attachmentAtStart.fieldFingerprint &&
            attachmentRequest.fieldType === "FILE_UPLOAD" &&
            exactInput(attachmentRequest.proposal, ["kind", "fileName", "mediaType", "byteLength", "sha256", "base64"]) &&
            attachmentRequest.proposal.fileName === attachmentAtStart.fileName &&
            attachmentRequest.proposal.sha256 === attachmentAtStart.sha256;
          if (attachmentAtStart !== null && !attachmentCaller) {
            // Another call while a file write waits: refused, unless that write's candidate is gone
            // (its wait is stale, and is dropped).
            if (candidates.has(attachmentAtStart.candidateId)) return failed("UNEXPECTED_ACTIVITY");
            pendingAttachment = null;
            attachmentWatch = null;
          }
          if (attachmentAtStart !== null && attachmentCaller) {
            // The file went to the page in an earlier call: any failure from here is WRITE_FAILED,
            // even when its candidate is gone (dropped, or the world ran out of work).
            attachmentOwner = true;
            attachmentWaiting = attachmentAtStart;
            mutationStarted = true;
            if (!candidate) {
              return chipFailed(attachmentAtStart.watch.group, attachmentAtStart.fileName, attachmentAtStart.broken ?? "CANDIDATE_LOST");
            }
            // Once broken, the answer is WRITE_FAILED whatever the page does next (see PendingAttachment).
            if (attachmentAtStart.broken === null) {
              const attachmentGraph = extractGraph(context);
              const attachmentShown = attachmentSettlement(
                context,
                candidate,
                attachmentAtStart,
                attachmentGraph,
                flattened(context, attachmentGraph)
              );
              if (attachmentShown.state === "SHOWN") {
                pendingAttachment = null;
                attachmentWatch = null;
                refreshObservation(context);
                return plain([["status", "FILLED"]]);
              }
              if (attachmentShown.state === "BROKEN") attachmentAtStart.broken = attachmentShown.check ?? "CANDIDATE_LOST";
              else if (attachmentShown.check !== null) attachmentAtStart.lastWaiting = attachmentShown.check;
            }
            return attachmentWait(attachmentAtStart);
          }
          // A typeahead in progress continues only for its own candidate and field. Anything else
          // undoes it and fails.
          const pendingAtStart = pendingTypeahead;
          const typeaheadContinues = pendingAtStart !== null &&
            candidate !== undefined &&
            pendingAtStart.candidateId === candidate.id &&
            value.request.normalizedFieldKey === pendingAtStart.normalizedFieldKey;
          if (pendingAtStart !== null && !typeaheadContinues) return failed("UNEXPECTED_ACTIVITY");
          // The same for a react-select dropdown in progress.
          const pendingSelectAtStart = pendingSelect;
          const selectContinues = pendingSelectAtStart !== null &&
            candidate !== undefined &&
            pendingSelectAtStart.candidateId === candidate.id &&
            value.request.normalizedFieldKey === pendingSelectAtStart.normalizedFieldKey;
          if (pendingSelectAtStart !== null && !selectContinues) return failed("UNEXPECTED_ACTIVITY");
          // Between a typeahead's (or a dropdown's) calls the page runs, and its own untrusted events
          // are expected; only the applicant's own (trusted) input stops it.
          const writerEpochCurrent = [(): boolean =>
            typeaheadContinues
              ? pendingAtStart !== null && pendingAtStart.trustedEpoch === trustedApplicantEpoch
              : selectContinues
              ? pendingSelectAtStart !== null && pendingSelectAtStart.trustedEpoch === trustedApplicantEpoch
              : candidate !== undefined && candidate.writerEpoch === applicantStateEpoch][0];
          if (
            !candidate ||
            candidate.stickyDetached ||
            candidate.writerTargets === null ||
            candidate.writerEpoch === null ||
            !writerEpochCurrent()
          ) return failed("CANDIDATE_INVALID");

          const request = value.request;
          if (
            typeof request.normalizedFieldKey !== "string" ||
            !/^[a-f0-9]{64}$/u.test(request.normalizedFieldKey) ||
            typeof request.fieldFingerprint !== "string" ||
            !/^[a-f0-9]{64}$/u.test(request.fieldFingerprint) ||
            typeof request.fieldType !== "string" ||
            !(limits.writableFieldTypes as readonly string[]).includes(request.fieldType)
          ) return failed("TARGET_INVALID");
          const isSelect = request.fieldType === "SELECT_ONE";
          const isCheckable = isCheckableWriterFieldType(request.fieldType);
          // SELECT_ONE and RADIO_GROUP name exactly one option; CHECKBOX_GROUP names 1-20
          // distinct options; CHECKBOX_BOOLEAN may only ask for a tick (unticked is the empty
          // state, so it is never a write); every other type is one non-empty scalar.
          const maxOptionKeys = request.fieldType === "CHECKBOX_GROUP" ? limits.maxCheckboxGroupOptionKeys : 1;
          let validProposal: boolean;
          if (isChoiceWriterFieldType(request.fieldType)) {
            const proposedKeys = exactInput(request.proposal, ["kind", "optionKeys"]) &&
              request.proposal.kind === "OPTIONS" &&
              Array.isArray(request.proposal.optionKeys)
              ? request.proposal.optionKeys as unknown[]
              : null;
            validProposal = proposedKeys !== null &&
              proposedKeys.length >= 1 &&
              proposedKeys.length <= maxOptionKeys;
            if (validProposal && proposedKeys !== null) {
              const seenOptionKeys = new Set<string>();
              for (const optionKey of proposedKeys) {
                charge(context);
                if (
                  typeof optionKey !== "string" ||
                  !/^[a-f0-9]{64}$/u.test(optionKey) ||
                  seenOptionKeys.has(optionKey)
                ) validProposal = false;
                if (typeof optionKey === "string") seenOptionKeys.add(optionKey);
              }
            }
          } else if (request.fieldType === "FILE_UPLOAD") {
            // An attachment carries its own bytes. Everything here is shape and bounds; the
            // bytes are decoded and hashed only after the target is proven current.
            const proposal = exactInput(request.proposal, ["kind", "fileName", "mediaType", "byteLength", "sha256", "base64"])
              ? request.proposal
              : null;
            validProposal = proposal !== null &&
              proposal.kind === "FILE" &&
              proposal.mediaType === limits.attachmentMediaType &&
              typeof proposal.fileName === "string" &&
              proposal.fileName.length <= limits.attachmentFileNameMaxLength &&
              attachmentFileNamePattern.test(proposal.fileName) &&
              Number.isSafeInteger(proposal.byteLength) &&
              (proposal.byteLength as number) >= 1 &&
              (proposal.byteLength as number) <= limits.maxAttachmentBytes &&
              typeof proposal.sha256 === "string" &&
              /^[a-f0-9]{64}$/u.test(proposal.sha256) &&
              typeof proposal.base64 === "string" &&
              proposal.base64.length === 4 * Math.ceil((proposal.byteLength as number) / 3) &&
              /^[A-Za-z0-9+/]*={0,2}$/u.test(proposal.base64);
          } else if (request.fieldType === "CHECKBOX_BOOLEAN") {
            validProposal = exactInput(request.proposal, ["kind", "value"]) &&
              request.proposal.kind === "BOOLEAN" &&
              request.proposal.value === true;
          } else {
            validProposal = exactInput(request.proposal, ["kind", "value"]) &&
              request.proposal.kind === "SCALAR" &&
              typeof request.proposal.value === "string" &&
              request.proposal.value.length > 0 &&
              request.proposal.value.length <= 8_192;
          }
          if (!validProposal) return failed("TARGET_INVALID");

          const graph = extractGraph(context);
          const currentFields = flattened(context, graph);
          if (!currentFields || !sameGraph(context, candidate, graph, currentFields)) {
            return failed("CANDIDATE_INVALID");
          }
          const target = candidate.writerTargets.get(request.normalizedFieldKey);
          if (
            !target ||
            target.normalizedFieldKey !== request.normalizedFieldKey ||
            target.fieldFingerprint !== request.fieldFingerprint ||
            target.fieldType !== request.fieldType ||
            currentFields[target.fieldIndex]?.control !== target.control
          ) return failed("TARGET_INVALID");
          // The sealed reading says whether the field is the location typeahead; the live control
          // must still be one.
          const sealedTargetField = graph.report.forms[target.sourceOrdinal.form]
            ?.sections[target.sourceOrdinal.section]
            ?.fields[target.sourceOrdinal.field];
          if (!sealedTargetField) return failed("TARGET_INVALID");
          const isTypeaheadTarget = sealedTargetField.constraints.typeahead === true;
          if (typeaheadContinues && !isTypeaheadTarget) return failed("TARGET_INVALID");
          // The sealed reading says whether the field is a react-select dropdown, and which kind; the
          // live control must still be one of that kind, closed unless Fill itself has it open.
          const sealedSelectMode = sealedTargetField.constraints.customSelect;
          const isSelectTarget = sealedSelectMode !== undefined;
          if (selectContinues && !isSelectTarget) return failed("TARGET_INVALID");
          const liveSelect = isSelectTarget && target.control instanceof NativeHTMLInputElement
            ? reactSelectParts(context, target.control, (input) => nativeApply(nativeInputTypeGet, input, []) as string)
            : null;
          const liveFieldType = isSelectTarget
            ? target.fieldType === "TEXT" &&
              liveSelect !== null &&
              liveSelect.mode === sealedSelectMode &&
              target.control instanceof NativeHTMLInputElement &&
              (selectContinues || reactSelectClosed(context, target.control))
              ? "TEXT"
              : null
            : isTypeaheadTarget
            ? target.fieldType === "TEXT" &&
              isTypeaheadInput(context, target.control, (input) => nativeApply(nativeInputTypeGet, input, []) as string)
              ? "TEXT"
              : null
            : isCheckable
            ? classifyCheckableWriterTarget(
              context,
              target.control,
              currentFields[target.fieldIndex].choices,
              (input) => nativeApply(nativeInputTypeGet, input, []) as string
            )
            : target.fieldType === "FILE_UPLOAD"
            ? classifyFileWriterTarget(
              context,
              target.control,
              currentFields[target.fieldIndex].choices,
              (input) => nativeApply(nativeInputTypeGet, input, []) as string,
              (input) => Boolean(nativeApply(nativeInputMultipleGet, input, []))
            )
            : classifyNativeWriterFieldType(
              target.control,
              target.control instanceof NativeHTMLInputElement
                ? nativeApply(nativeInputTypeGet, target.control, []) as string
                : null,
              target.control instanceof NativeHTMLSelectElement
                ? Boolean(nativeApply(nativeSelectMultipleGet, target.control, []))
                : null,
              isNativeCustomCombobox(context, target.control)
            );
          if (liveFieldType !== target.fieldType) return failed("TARGET_INVALID");
          candidate.semanticReferenceIds = graph.references.semanticReferenceIds;
          candidate.nativeLabelControls = graph.references.nativeLabelControls;
          candidate.nativeLabels = graph.references.nativeLabels;
          refreshObservation(context);
          if (!writerEpochCurrent()) return failed("CANDIDATE_INVALID");

          if (isTypeaheadTarget) {
            if (!(target.control instanceof NativeHTMLInputElement) || target.choices.length !== 0) {
              return failed("TARGET_INVALID");
            }
            const typeaheadInput = target.control;
            const savedPlace = (request.proposal as Readonly<{ value: string }>).value;
            const settleTypeahead = [(result: Record<string, unknown>): Record<string, unknown> => {
              pendingTypeahead = null;
              if (candidate) candidate.writerEpoch = applicantStateEpoch;
              return result;
            }][0];
            const stillPending = [(): Record<string, unknown> => {
              if (candidate) candidate.writerEpoch = applicantStateEpoch;
              return plain([["status", "PENDING"]]);
            }][0];
            const currentValue = [(): string => nativeApply(nativeInputValueGet, typeaheadInput, []) as string][0];

            let pending = typeaheadContinues ? pendingAtStart : null;
            if (
              pending !== null &&
              (
                pending.input !== typeaheadInput ||
                pending.saved !== savedPlace ||
                pending.fieldFingerprint !== request.fieldFingerprint
              )
            ) return failed("UNEXPECTED_ACTIVITY");

            if (pending === null) {
              if (
                nativeApply(nativeInputReadOnlyGet, typeaheadInput, []) ||
                nativeApply(nativeInputDisabledGet, typeaheadInput, []) ||
                nativeApply(nativeMatches, typeaheadInput, [":disabled"])
              ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              const leftover = unconfirmedTypeahead.get(typeaheadInput);
              // An earlier Fill already sent an activation for this field (to this input, or to one
              // the page has since replaced) and never saw it confirmed. Another could undo that
              // pick: the field is the applicant's.
              if (
                (leftover !== undefined && leftover.phase === "ACTIVATED") ||
                activatedTypeaheadFields.has(target.normalizedFieldKey)
              ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              if (currentValue().length > 0) {
                if (leftover === undefined) return plain([["status", "PRESERVED_EXISTING"]]);
                if (currentValue() !== leftover.typed || leftover.trustedEpoch !== trustedApplicantEpoch) {
                  return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
                }
                // Only Fill's own unconfirmed city is in the input: undo it first.
                mutationStarted = true;
                if (!typeaheadSetValue(typeaheadInput, "")) return failed("UNEXPECTED_ACTIVITY");
                unconfirmedTypeahead.delete(typeaheadInput);
                if (currentValue().length > 0) return failed("UNEXPECTED_ACTIVITY");
              } else if (leftover !== undefined) {
                unconfirmedTypeahead.delete(typeaheadInput);
              }
              // Before anything is typed, every element the input names as its list must be empty
              // (see typeaheadNamedLists), and the page must be small enough to record. Otherwise
              // the field is the applicant's, and nothing is typed.
              const namedBeforeTyping = typeaheadNamedLists(context, typeaheadInput);
              if (namedBeforeTyping === null) {
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              }
              // Type the saved city: the first part of the saved location line.
              const savedParts = placeParts(context, savedPlace);
              const typed = savedPlace.split(",")[0].trim();
              if (savedParts.length === 0 || typed.length === 0) {
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "NO_MATCHING_OPTION"]]));
              }
              // Every element already on the page, recorded before typing.
              const existingElements = typeaheadPageElements(context);
              if (existingElements === null) {
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              }
              pending = {
                candidateId: candidate.id,
                normalizedFieldKey: target.normalizedFieldKey,
                fieldFingerprint: target.fieldFingerprint,
                input: typeaheadInput,
                saved: savedPlace,
                savedParts,
                typed,
                trustedEpoch: trustedApplicantEpoch,
                existingElements,
                namedBeforeTyping,
                phase: "TYPED",
                deadline: nativeNow() + limits.typeaheadOptionWaitMs,
                chosenParts: null
              };
              pendingTypeahead = pending;
              mutationStarted = true;
              unconfirmedTypeahead.set(typeaheadInput, { typed, trustedEpoch: trustedApplicantEpoch, phase: "TYPED" });
              if (!typeaheadSetValue(typeaheadInput, typed)) return failed("UNEXPECTED_ACTIVITY");
              drainRecords(context);
              const typedGraph = extractGraph(context);
              const typedFields = flattened(context, typedGraph);
              if (
                !typedFields ||
                !sameGraph(context, candidate, typedGraph, typedFields) ||
                typedFields[target.fieldIndex]?.control !== typeaheadInput ||
                currentValue() !== typed
              ) return failed("UNEXPECTED_ACTIVITY");
              candidate.semanticReferenceIds = typedGraph.references.semanticReferenceIds;
              candidate.nativeLabelControls = typedGraph.references.nativeLabelControls;
              candidate.nativeLabels = typedGraph.references.nativeLabels;
              refreshObservation(context);
            }

            if (pending.phase === "TYPED") {
              // Someone else changed the input while Fill waited: it is theirs now, untouched.
              if (currentValue() !== pending.typed) {
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              }
              // The wait for suggestions ends at its deadline: nothing is activated after it.
              if (nativeNow() >= pending.deadline) {
                abandonTypeahead();
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "NO_MATCHING_OPTION"]]));
              }
              // Fill picks only from a list the input named before it typed, or one the page made
              // since; any other list the input names now is no list at all.
              const namedList = typeaheadListbox(context, typeaheadInput);
              const listbox = namedList !== null && isTypeaheadListTrusted(pending, namedList) ? namedList : null;
              // Anything in that list that was on the page before Fill typed was not made for the
              // typed city (the page moved it in): the list is not trusted, and the field is the
              // applicant's.
              if (listbox !== null && typeaheadListHoldsExisting(context, listbox, pending.existingElements)) {
                abandonTypeahead();
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              }
              const options = listbox === null ? [] : typeaheadOptions(context, listbox);
              const match = options === null ? null : matchTypeaheadOption(context, options, pending.savedParts);
              if (listbox === null || match === null) return stillPending();
              if (!isSafeTypeaheadActivation(context, match.option, listbox)) {
                abandonTypeahead();
                return settleTypeahead(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              }
              // The one new page action: activate the one matching option in the input's own list,
              // with the fewest untrusted events a widget needs. Before each, the option must still
              // be in that list and safe to click; if it isn't (a widget that chooses on mousedown
              // and closes its list), nothing more is sent and the input is checked below.
              pending.phase = "ACTIVATED";
              pending.chosenParts = match.parts;
              pending.deadline = nativeNow() + limits.typeaheadConfirmWaitMs;
              // From here on, a later Fill never tries this field again (see unconfirmedTypeahead).
              unconfirmedTypeahead.set(typeaheadInput, {
                typed: pending.typed,
                trustedEpoch: pending.trustedEpoch,
                phase: "ACTIVATED"
              });
              activatedTypeaheadFields.add(pending.normalizedFieldKey);
              const typeaheadOption = match.option;
              const optionBox = typeaheadOption.getBoundingClientRect();
              const typeaheadActivationTypes = ["pointerdown", "mousedown", "mouseup", "click"] as const;
              for (const activationType of typeaheadActivationTypes) {
                charge(context);
                if (
                  !typeaheadInput.isConnected ||
                  typeaheadListbox(context, typeaheadInput) !== listbox ||
                  !listbox.contains(typeaheadOption) ||
                  !isSafeTypeaheadActivation(context, typeaheadOption, listbox)
                ) break;
                const activationInit = {
                  bubbles: true,
                  cancelable: true,
                  composed: false,
                  view: protectedWindow,
                  detail: 1,
                  button: 0,
                  buttons: activationType === "pointerdown" || activationType === "mousedown" ? 1 : 0,
                  clientX: optionBox.left + optionBox.width / 2,
                  clientY: optionBox.top + optionBox.height / 2
                };
                const activationEvent = activationType === "pointerdown"
                  ? new NativePointerEvent(activationType, {
                    ...activationInit,
                    pointerId: 1,
                    pointerType: "mouse",
                    isPrimary: true
                  })
                  : new NativeMouseEvent(activationType, activationInit);
                // A click's activation behaviour (a link, label or button the option sits in, even
                // one inside a closed shadow root) runs only for a click nobody cancelled. Fill's
                // click is cancelled before it is sent; the widget's own listeners still see it.
                if (activationType === "click") nativeApply(nativePreventDefault, activationEvent, []);
                nativeApply(nativeDispatchEvent, typeaheadOption, [activationEvent]);
              }
            }

            // ACTIVATED: the input must show the chosen option. Nothing else is touched again.
            if (!typeaheadInput.isConnected) return settleTypeahead(failed("WRITE_FAILED"));
            drainRecords(context);
            const chosenGraph = extractGraph(context);
            const chosenFields = flattened(context, chosenGraph);
            if (
              !chosenFields ||
              !sameGraph(context, candidate, chosenGraph, chosenFields) ||
              chosenFields[target.fieldIndex]?.control !== typeaheadInput
            ) return settleTypeahead(failed("WRITE_FAILED"));
            if (pending.chosenParts !== null && samePlaceParts(placeParts(context, currentValue()), pending.chosenParts)) {
              candidate.semanticReferenceIds = chosenGraph.references.semanticReferenceIds;
              candidate.nativeLabelControls = chosenGraph.references.nativeLabelControls;
              candidate.nativeLabels = chosenGraph.references.nativeLabels;
              refreshObservation(context);
              unconfirmedTypeahead.delete(typeaheadInput);
              activatedTypeaheadFields.delete(pending.normalizedFieldKey);
              return settleTypeahead(plain([["status", "FILLED"]]));
            }
            if (nativeNow() < pending.deadline) return stillPending();
            return settleTypeahead(failed("WRITE_FAILED"));
          }

          // Greenhouse's react-select dropdowns (the owner's grant, "Yes, build all four",
          // 2026-12-03). The page actions, all on this one dropdown and all untrusted:
          // - typing the saved answer's first part into its search input (one native value set and
          //   one input event, exactly as the typeahead types); nothing for a dropdown that can't be
          //   typed into;
          // - keydown and keyup ArrowDown on its input, only if its list is still closed: react-select
          //   opens it (Greenhouse opens it on the keyup);
          // - one click on the one option of the list it opened that is the saved answer, cancelled
          //   before it is sent: react-select picks that option. No pointerdown, mousedown or mouseup
          //   (react-select would move the focus on them), and never Enter (a page listener could
          //   submit the form on it);
          // - leaving the field to the applicant, keydown and keyup Escape on its input, only while
          //   its list is open: react-select closes the list and clears the search Fill typed.
          if (isSelectTarget) {
            if (
              !(target.control instanceof NativeHTMLInputElement) ||
              target.choices.length !== 0 ||
              liveSelect === null ||
              sealedSelectMode === undefined
            ) return failed("TARGET_INVALID");
            const selectInput = target.control;
            const selectParts = liveSelect;
            const savedAnswer = (request.proposal as Readonly<{ value: string }>).value;
            const selectOpenKeys = [["keydown", "ArrowDown"], ["keyup", "ArrowDown"]] as const;
            const selectCloseKeys = [["keydown", "Escape"], ["keyup", "Escape"]] as const;
            const sendSelectKeys = [(closing: boolean): void => {
              const selectKeys = closing ? selectCloseKeys : selectOpenKeys;
              for (const [keyType, keyName] of selectKeys) {
                charge(context);
                const keyEvent = new NativeKeyboardEvent(keyType, {
                  key: keyName,
                  code: keyName,
                  bubbles: true,
                  cancelable: true,
                  composed: false,
                  view: protectedWindow
                });
                nativeApply(nativeDispatchEvent, selectInput, [keyEvent]);
              }
            }][0];
            const selectValue = [(): string => nativeApply(nativeInputValueGet, selectInput, []) as string][0];
            const selectOpen = [(): boolean => ariaTokenFor(context, selectInput, "aria-expanded") === "true"][0];
            const settleSelect = [(result: Record<string, unknown>): Record<string, unknown> => {
              pendingSelect = null;
              if (candidate) candidate.writerEpoch = applicantStateEpoch;
              return result;
            }][0];
            const selectPending = [(): Record<string, unknown> => {
              if (candidate) candidate.writerEpoch = applicantStateEpoch;
              return plain([["status", "PENDING"]]);
            }][0];

            let pending = selectContinues ? pendingSelectAtStart : null;
            if (
              pending !== null &&
              (
                pending.input !== selectInput ||
                pending.saved !== savedAnswer ||
                pending.fieldFingerprint !== request.fieldFingerprint ||
                pending.mode !== selectParts.mode
              )
            ) return failed("UNEXPECTED_ACTIVITY");

            // The final answer once Fill has left the field.
            const leftSelect = [(leaving: PendingSelect["leaving"]): Record<string, unknown> => settleSelect(
              leaving === "FIELD_UNVERIFIED"
                ? plain([["status", "FAILED"], ["reason", "FIELD_UNVERIFIED"]])
                : plain([["status", "MANUAL"], ["reason", leaving ?? "UNWRITABLE"]])
            )][0];
            // Fill leaves the field to the applicant: it closes the list it opened and undoes only
            // its own typing (a search still exactly as Fill typed it), then answers with `leaving`
            // once the list is closed, or after PROTECTED_SELECT_CLOSE_WAIT_MS.
            const leaveSelect = [(
              leaving: "NO_MATCHING_OPTION" | "UNWRITABLE" | "FIELD_UNVERIFIED"
            ): Record<string, unknown> => {
              if (pending === null) return settleSelect(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              pending.phase = "CLOSING";
              pending.leaving = leaving;
              // Never past the longest a caller keeps asking (both waits and this one).
              pending.deadline = Math.min(
                nativeNow() + limits.selectCloseWaitMs,
                pending.startedAt + limits.typeaheadOptionWaitMs + limits.typeaheadConfirmWaitMs + limits.selectCloseWaitMs
              );
              if (pending.typed.length > 0 && !selectOpen() && selectValue() === pending.typed) {
                if (!typeaheadSetValue(selectInput, "")) return failed("UNEXPECTED_ACTIVITY");
              }
              if (!pending.closeKeysSent && selectOpen()) {
                pending.closeKeysSent = true;
                sendSelectKeys(true);
              }
              // Asked after every wait has passed, it answers now, never PENDING (re-check R1): the
              // caller stops asking after PROTECTED_TYPEAHEAD_MAX_MS.
              if (nativeNow() >= pending.deadline) return leftSelect(leaving);
              return selectPending();
            }][0];

            if (pending === null) {
              if (
                nativeApply(nativeInputReadOnlyGet, selectInput, []) ||
                nativeApply(nativeInputDisabledGet, selectInput, []) ||
                nativeApply(nativeMatches, selectInput, [":disabled"])
              ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              // One try per field: a pick Fill sent before was never confirmed.
              if (activatedSelectFields.has(target.normalizedFieldKey)) {
                return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              }
              // A value already chosen (by the applicant, or by the page: the phone widget sets the
              // phone's Country) is kept. Anything else shown is the applicant's too.
              if (reactSelectShown(context, selectParts, selectInput).kind !== "EMPTY") {
                return plain([["status", "PRESERVED_EXISTING"]]);
              }
              // An empty phone Country picker is the applicant's (see isPhoneCountryPicker).
              const readType = [(input: HTMLInputElement): string => nativeApply(nativeInputTypeGet, input, []) as string][0];
              let phoneInSection = false;
              for (const other of currentFields) {
                charge(context);
                if (
                  other.sourceOrdinal.form === target.sourceOrdinal.form &&
                  other.sourceOrdinal.section === target.sourceOrdinal.section &&
                  other.control instanceof NativeHTMLInputElement &&
                  readType(other.control).toLowerCase() === "tel"
                ) phoneInSection = true;
              }
              if (
                isPhoneCountryPicker(context, selectInput, selectParts, currentFields[target.fieldIndex].ownerForm, readType) ||
                (phoneInSection && namesCountryPicker(context, sealedTargetField.question))
              ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              // A search being typed, or a list already open: the applicant is using it.
              if (selectValue().length > 0 || !reactSelectClosed(context, selectInput)) {
                return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              }
              const savedParts = placeParts(context, savedAnswer);
              const typed = selectParts.mode === "SEARCHABLE" ? savedAnswer.split(",")[0].trim() : "";
              if (savedParts.length === 0 || (selectParts.mode === "SEARCHABLE" && typed.length === 0)) {
                return plain([["status", "MANUAL"], ["reason", "NO_MATCHING_OPTION"]]);
              }
              // Every element already on the page, recorded before anything is sent.
              const existingElements = typeaheadPageElements(context);
              if (existingElements === null) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
              pending = {
                candidateId: candidate.id,
                normalizedFieldKey: target.normalizedFieldKey,
                fieldFingerprint: target.fieldFingerprint,
                input: selectInput,
                mode: selectParts.mode,
                saved: savedAnswer,
                savedParts,
                typed,
                trustedEpoch: trustedApplicantEpoch,
                startedAt: nativeNow(),
                existingElements,
                phase: "OPENING",
                deadline: nativeNow() + limits.typeaheadOptionWaitMs,
                chosen: null,
                closeKeysSent: false,
                leaving: null
              };
              pendingSelect = pending;
              mutationStarted = true;
              if (typed.length > 0) {
                if (!typeaheadSetValue(selectInput, typed)) return failed("UNEXPECTED_ACTIVITY");
                drainRecords(context);
                const typedGraph = extractGraph(context);
                const typedFields = flattened(context, typedGraph);
                if (
                  !typedFields ||
                  !sameGraph(context, candidate, typedGraph, typedFields) ||
                  typedFields[target.fieldIndex]?.control !== selectInput ||
                  selectValue() !== typed
                ) return failed("UNEXPECTED_ACTIVITY");
                candidate.semanticReferenceIds = typedGraph.references.semanticReferenceIds;
                candidate.nativeLabelControls = typedGraph.references.nativeLabelControls;
                candidate.nativeLabels = typedGraph.references.nativeLabels;
                refreshObservation(context);
              }
              if (!selectOpen()) sendSelectKeys(false);
              return selectPending();
            }

            if (pending.phase === "CLOSING") {
              // Past its deadline it always answers, list closed or not.
              if (nativeNow() >= pending.deadline || !selectOpen()) return leftSelect(pending.leaving);
              if (!pending.closeKeysSent && selectOpen()) {
                pending.closeKeysSent = true;
                sendSelectKeys(true);
              }
              return selectPending();
            }

            if (pending.phase === "OPENING") {
              // Someone else changed the search Fill typed: it is theirs now, untouched.
              if (pending.typed.length > 0 && selectValue() !== pending.typed) {
                return settleSelect(plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]));
              }
              // The wait for the list ends at its deadline: nothing is picked after it.
              if (nativeNow() >= pending.deadline) return leaveSelect("NO_MATCHING_OPTION");
              const openList = reactSelectListbox(context, selectInput, selectParts);
              // Fill picks only from a list the page made after Fill began, holding nothing that was
              // on the page before.
              if (openList === null || pending.existingElements.has(openList)) return selectPending();
              if (typeaheadListHoldsExisting(context, openList, pending.existingElements)) return leaveSelect("UNWRITABLE");
              const listed = selectOptions(context, openList);
              const selectMatch = listed === null ? null : matchSelectOption(context, listed, pending.savedParts);
              if (selectMatch === null) return selectPending();
              if (!isSafeTypeaheadActivation(context, selectMatch.option, openList)) return leaveSelect("UNWRITABLE");
              // From here on a later Fill never picks in this field again (see activatedSelectFields).
              pending.phase = "CHOSEN";
              pending.chosen = selectMatch;
              pending.deadline = nativeNow() + limits.typeaheadConfirmWaitMs;
              activatedSelectFields.add(pending.normalizedFieldKey);
              const selectOption = selectMatch.option;
              if (
                selectInput.isConnected &&
                reactSelectListbox(context, selectInput, selectParts) === openList &&
                openList.contains(selectOption) &&
                isSafeTypeaheadActivation(context, selectOption, openList)
              ) {
                const optionBox = selectOption.getBoundingClientRect();
                const selectClick = new NativeMouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  composed: false,
                  view: protectedWindow,
                  detail: 1,
                  button: 0,
                  buttons: 0,
                  clientX: optionBox.left + optionBox.width / 2,
                  clientY: optionBox.top + optionBox.height / 2
                });
                // Cancelled before it is sent: no activation behaviour runs anywhere on its way. The
                // dropdown's own listener still sees the click.
                nativeApply(nativePreventDefault, selectClick, []);
                nativeApply(nativeDispatchEvent, selectOption, [selectClick]);
              }
              return selectPending();
            }

            // CHOSEN: the dropdown must show Fill's pick, its list closed and its search cleared.
            const shownNow = reactSelectShown(context, selectParts, selectInput);
            if (
              pending.chosen !== null &&
              shownNow.kind === "VALUE" &&
              !selectOpen() &&
              selectValue().length === 0 &&
              selectShowsChoice(context, shownNow.text, pending.chosen, pending.savedParts, selectParts.valueContainer)
            ) {
              activatedSelectFields.delete(pending.normalizedFieldKey);
              // Its live region may still speak while a later file uploads (the chip rule's exception).
              filledSelectInputs.add(selectInput);
              return settleSelect(plain([["status", "FILLED"]]));
            }
            if (nativeNow() < pending.deadline) return selectPending();
            // The pick can't be confirmed: only this field failed. Fill closes the list if it is
            // still open, and the candidate stays live for the rest.
            return leaveSelect("FIELD_UNVERIFIED");
          }

          // Fix 1: the written field's own box, taken before the write. A reaction that stays in
          // it is the field's; the field is then judged by its own value, and a value that can't be
          // verified fails only this field (FIELD_UNVERIFIED), leaving the candidate live for the
          // rest. Anything outside it still fails the whole Fill.
          const ownBox = fieldOwnBox(context, currentFields, target.fieldIndex);
          const fieldUnverified = [(): Record<string, unknown> => plain([["status", "FAILED"], ["reason", "FIELD_UNVERIFIED"]])][0];

          if (isCheckable) {
            const ownerForm = currentFields[target.fieldIndex].ownerForm;
            const members: HTMLInputElement[] = [];
            if (target.fieldType === "CHECKBOX_BOOLEAN") {
              if (!(target.control instanceof NativeHTMLInputElement) || target.choices.length !== 0) {
                return failed("TARGET_INVALID");
              }
              members.push(target.control);
            } else {
              for (const choice of target.choices) {
                charge(context);
                if (!(choice.option instanceof NativeHTMLInputElement)) return failed("TARGET_INVALID");
                members.push(choice.option);
              }
            }
            // The field's whole group is every input of the same checkable type, name and form
            // owner, including hidden ones the inspection never showed: ticking a radio unticks
            // the rest of its group, and a hidden ticked box is still part of the answer.
            // Without a form, only Ashby's panel can own controls, and inspection already
            // refused any same-named radio outside it. Names compare case-insensitively, a
            // superset of the browser's own radio grouping.
            const checkableKind = target.fieldType === "RADIO_GROUP" ? "radio" : "checkbox";
            const rawGroupName = members[0].getAttribute("name") ?? "";
            chargeString(context, rawGroupName);
            const groupName = rawGroupName.toLowerCase();
            if (target.fieldType === "RADIO_GROUP" && !groupName) return failed("TARGET_INVALID");
            const outsideMembers: HTMLInputElement[] = [];
            if (groupName) {
              const sealedMembers = new Set<Element>(members);
              const consider = [(element: unknown): void => {
                charge(context);
                if (
                  !(element instanceof NativeHTMLInputElement) ||
                  sealedMembers.has(element) ||
                  (nativeApply(nativeInputTypeGet, element, []) as string).toLowerCase() !== checkableKind
                ) return;
                const name = element.getAttribute("name") ?? "";
                chargeString(context, name);
                if (name.toLowerCase() === groupName) outsideMembers.push(element);
              }][0];
              if (ownerForm instanceof NativeHTMLFormElement) {
                const listed = nativeApply(nativeFormElementsGet, ownerForm, []) as HTMLFormControlsCollection;
                for (let index = 0; index < listed.length; index += 1) consider(listed[index]);
              } else {
                const walker = document.createTreeWalker(ownerForm, NodeFilter.SHOW_ELEMENT);
                for (let node = walker.nextNode(); node; node = walker.nextNode()) consider(node);
              }
            }
            // Preserve existing: any tick in the field or its wider group means the applicant
            // or the page already answered, so nothing is written.
            for (const member of members) {
              charge(context);
              if (nativeApply(nativeInputCheckedGet, member, [])) return plain([["status", "PRESERVED_EXISTING"]]);
            }
            for (const other of outsideMembers) {
              charge(context);
              if (nativeApply(nativeInputCheckedGet, other, [])) return plain([["status", "PRESERVED_EXISTING"]]);
            }

            const selected: HTMLInputElement[] = [];
            if (target.fieldType === "CHECKBOX_BOOLEAN") {
              selected.push(members[0]);
            } else {
              for (const optionKey of (request.proposal as Readonly<{ optionKeys: readonly string[] }>).optionKeys) {
                charge(context);
                const choice = target.choicesByKey.get(optionKey);
                if (!choice || !(choice.option instanceof NativeHTMLInputElement)) return failed("TARGET_INVALID");
                selected.push(choice.option);
              }
            }
            for (const control of selected) {
              charge(context);
              if (
                nativeApply(nativeInputDisabledGet, control, []) ||
                nativeApply(nativeMatches, control, [":disabled"])
              ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
            }

            const expectedEvents: Array<Readonly<{ target: EventTarget; type: string }>> = [];
            for (const control of selected) {
              charge(context);
              expectedEvents.push(nativeFreeze({ target: control, type: "input" }));
              expectedEvents.push(nativeFreeze({ target: control, type: "change" }));
            }
            const owned: OwnedWriterEventWindow = {
              expected: nativeFreeze(expectedEvents),
              index: 0,
              unexpected: false
            };
            if (ownedWriterEventWindow !== null) return failed("UNEXPECTED_ACTIVITY");
            const semanticRevisionBeforeTicks = semanticRevision;
            ownedWriterEventWindow = owned;
            mutationStarted = true;
            for (let step = 0; step < selected.length; step += 1) {
              const control = selected[step];
              // A listener on an earlier option may have changed the page: stop before the
              // next tick rather than writing into a moved or replaced control.
              drainRecords(context);
              if (
                ownedWriterEventWindow !== owned ||
                owned.unexpected ||
                owned.index !== step * 2 ||
                candidate.stickyDetached ||
                semanticRevision !== semanticRevisionBeforeTicks ||
                !control.isConnected ||
                (nativeApply(nativeInputTypeGet, control, []) as string).toLowerCase() !== checkableKind ||
                nativeApply(nativeInputCheckedGet, control, []) ||
                nativeApply(nativeInputDisabledGet, control, []) ||
                nativeApply(nativeMatches, control, [":disabled"])
              ) return failed("UNEXPECTED_ACTIVITY");
              nativeApply(nativeInputCheckedSet, control, [true]);
              const checkableInputEvent = new NativeEvent("input", {
                bubbles: true,
                cancelable: false,
                composed: false
              });
              nativeApply(nativeDispatchEvent, control, [checkableInputEvent]);
              const checkableChangeEvent = new NativeEvent("change", {
                bubbles: true,
                cancelable: false,
                composed: false
              });
              nativeApply(nativeDispatchEvent, control, [checkableChangeEvent]);
            }

            drainRecords(context);
            const postGraph = extractGraph(context);
            const postFields = flattened(context, postGraph);
            const checkableReading = postFields
              ? readingOutsideFieldUnchanged(context, candidate, postGraph, postFields, ownBox)
              : null;
            if (
              ownedWriterEventWindow !== owned ||
              owned.unexpected ||
              owned.index !== owned.expected.length ||
              !postFields ||
              checkableReading === null ||
              postFields[target.fieldIndex]?.control !== target.control
            ) return failed("UNEXPECTED_ACTIVITY");
            // Nothing outside the field's group became ticked: that would be outside its box.
            for (const other of outsideMembers) {
              charge(context);
              if (nativeApply(nativeInputCheckedGet, other, [])) return failed("UNEXPECTED_ACTIVITY");
            }
            // Verify the value: exactly the approved members are ticked.
            const selectedSet = new Set<Element>(selected);
            let checkableShown = true;
            for (const member of members) {
              charge(context);
              if (Boolean(nativeApply(nativeInputCheckedGet, member, [])) !== selectedSet.has(member)) {
                checkableShown = false;
              }
            }
            adoptFieldOwnReading(candidate, checkableReading);
            candidate.semanticReferenceIds = postGraph.references.semanticReferenceIds;
            candidate.nativeLabelControls = postGraph.references.nativeLabelControls;
            candidate.nativeLabels = postGraph.references.nativeLabels;
            refreshObservation(context);
            if (owned.unexpected || owned.index !== owned.expected.length) {
              return failed("UNEXPECTED_ACTIVITY");
            }
            candidate.writerEpoch = applicantStateEpoch;
            ownedWriterEventWindow = null;
            return checkableShown ? plain([["status", "FILLED"]]) : fieldUnverified();
          }

          if (target.fieldType === "FILE_UPLOAD") {
            if (!(target.control instanceof NativeHTMLInputElement) || target.choices.length !== 0) {
              return failed("TARGET_INVALID");
            }
            const fileInput = target.control;
            const sealedField = graph.report.forms[target.sourceOrdinal.form]
              ?.sections[target.sourceOrdinal.section]
              ?.fields[target.sourceOrdinal.field];
            if (!sealedField || sealedField.fieldType !== "FILE_UPLOAD" || sealedField.constraints.multiple) {
              return failed("TARGET_INVALID");
            }
            const acceptedTypes = sealedField.constraints.acceptedFileTypes;
            if (
              nativeApply(nativeInputDisabledGet, fileInput, []) ||
              nativeApply(nativeMatches, fileInput, [":disabled"]) ||
              (acceptedTypes.length > 0 && !acceptedTypes.includes("DOCX"))
            ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
            const currentFiles = nativeApply(nativeInputFilesGet, fileInput, []) as FileList | null;
            if (currentFiles === null) return failed("TARGET_INVALID");
            if (nativeApply(nativeFileListLengthGet, currentFiles, []) !== 0) {
              return plain([["status", "PRESERVED_EXISTING"]]);
            }
            // The applicant put a file into this page themselves: this field is theirs to check.
            if (applicantChoseFile) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);

            const attachment = request.proposal as Readonly<{
              fileName: string;
              mediaType: string;
              byteLength: number;
              sha256: string;
              base64: string;
            }>;
            // Nothing is sent until the page has settled: no DOM change and no input or change event
            // for PROTECTED_ATTACHMENT_SETTLE_QUIET_MS, or PROTECTED_ATTACHMENT_SETTLE_MAX_MS since
            // the first call for this file; then the write goes ahead and the chip rule judges. Every
            // check above and below runs again on each call, so a page change that matters while it
            // settles (an input or change event, a field added or replaced) still stops the write. The
            // applicant's own hand on the page while it settles (a trusted press, click, key or paste,
            // as every other wait of Fill's) stops it before anything is sent (security review F2).
            // The file is decoded and hashed only once the wait is over (review F6).
            const settleNow = nativeNow();
            const settleContinues = settleAtStart !== null &&
              settleAtStart.candidateId === candidate.id &&
              settleAtStart.normalizedFieldKey === target.normalizedFieldKey &&
              settleAtStart.fieldFingerprint === target.fieldFingerprint &&
              settleAtStart.sha256 === attachment.sha256;
            if (settleContinues && settleAtStart.trustedEpoch !== trustedApplicantEpoch) return failed("UNEXPECTED_ACTIVITY");
            const settleStartedAt = settleContinues ? settleAtStart.startedAt : settleNow;
            if (
              settleNow - lastPageActivityAt < limits.attachmentSettleQuietMs &&
              settleNow - settleStartedAt < limits.attachmentSettleMaxMs
            ) {
              pendingSettle = nativeFreeze({
                candidateId: candidate.id,
                normalizedFieldKey: target.normalizedFieldKey,
                fieldFingerprint: target.fieldFingerprint,
                sha256: attachment.sha256,
                startedAt: settleStartedAt,
                trustedEpoch: settleContinues ? settleAtStart.trustedEpoch : trustedApplicantEpoch
              });
              return plain([["status", "PENDING"]]);
            }

            // Decode and hash before touching the page: a wrong size or hash attaches nothing.
            let binary: string;
            try {
              binary = nativeAtob(attachment.base64);
            } catch {
              return failed("TARGET_INVALID");
            }
            if (binary.length !== attachment.byteLength) return failed("TARGET_INVALID");
            const bytes = new NativeUint8Array(binary.length);
            for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
            if (sha256Hex(bytes) !== attachment.sha256) return failed("TARGET_INVALID");
            const file = new NativeFile([bytes], attachment.fileName, { type: attachment.mediaType });
            const transfer = new NativeDataTransfer();
            nativeApply(nativeDataTransferItemListAdd, nativeApply(nativeDataTransferItemsGet, transfer, []), [file]);
            const fileList = nativeApply(nativeDataTransferFilesGet, transfer, []) as FileList;
            if (nativeApply(nativeFileListLengthGet, fileList, []) !== 1) return failed("TARGET_INVALID");
            // The field's own group, for the chip rule (attachmentSettlement); none means the write is
            // judged as before.
            const attachmentGroup = attachmentOwnGroup(context, currentFields, target.fieldIndex, attachment.fileName);
            const surroundings = attachmentGroup === null
              ? null
              : attachmentSurroundings(context, candidate, currentFields, target.fieldIndex, attachmentGroup.group);

            const owned: OwnedWriterEventWindow = {
              expected: nativeFreeze([
                nativeFreeze({ target: fileInput, type: "input" }),
                nativeFreeze({ target: fileInput, type: "change" })
              ]),
              index: 0,
              unexpected: false
            };
            if (ownedWriterEventWindow !== null) return failed("UNEXPECTED_ACTIVITY");
            // From here on every page change is checked against that group: what came before the
            // write is drained first.
            drainRecords(context);
            const fileWatch: AttachmentWatch | null = attachmentGroup === null || surroundings === null
              ? null
              : {
                candidateId: candidate.id,
                input: fileInput,
                group: attachmentGroup.group,
                form: currentFields[target.fieldIndex].ownerForm,
                widgetBoxes: surroundings.widgetBoxes,
                fieldElements: surroundings.fieldElements,
                shownValues: surroundings.shownValues,
                liveRegions: surroundings.liveRegions,
                textBefore: attachmentGroup.textBefore,
                imageButton: pageHasImageButton(context),
                removedInside: new Set<Node>(),
                outside: null,
                inputDetached: false
              };
            attachmentWatch = fileWatch;
            attachmentOwner = fileWatch !== null;
            ownedWriterEventWindow = owned;
            mutationStarted = true;
            // From here on the page's listeners may already hold the bytes (an upload handler
            // can send them on change), so every failure is WRITE_FAILED: possibly delivered,
            // never re-attached, and the user is told to check the field.
            nativeApply(nativeInputFilesSet, fileInput, [fileList]);
            const fileInputEvent = new NativeEvent("input", {
              bubbles: true,
              cancelable: false,
              composed: false
            });
            nativeApply(nativeDispatchEvent, fileInput, [fileInputEvent]);
            const fileChangeEvent = new NativeEvent("change", {
              bubbles: true,
              cancelable: false,
              composed: false
            });
            nativeApply(nativeDispatchEvent, fileInput, [fileChangeEvent]);

            drainRecords(context);
            const postGraph = extractGraph(context);
            const postFields = flattened(context, postGraph);
            // The widget took the input away, or put a fresh one in its place (Greenhouse swaps it
            // for a progress bar, then a chip with the file's name): the chip rule decides, now and
            // while Fill waits for the chip between calls.
            if (fileWatch !== null && postFields !== null && postFields[target.fieldIndex]?.control !== fileInput) {
              if (
                ownedWriterEventWindow !== owned ||
                owned.unexpected ||
                owned.index !== owned.expected.length
              ) {
                // An input or change event other than Fill's own two, or theirs not arriving as sent.
                return chipFailed(fileWatch.group, attachment.fileName, "OUTSIDE_EVENT");
              }
              ownedWriterEventWindow = null;
              const waitingAttachment: PendingAttachment = {
                candidateId: candidate.id,
                normalizedFieldKey: target.normalizedFieldKey,
                fieldFingerprint: target.fieldFingerprint,
                fileName: attachment.fileName,
                sha256: attachment.sha256,
                watch: fileWatch,
                trustedEpoch: trustedApplicantEpoch,
                deadline: nativeNow() + limits.attachmentShownWaitMs,
                fieldIndex: target.fieldIndex,
                fieldsBefore: currentFields,
                canonicalBefore: candidate.reportCanonical,
                canonicalWithout: readingWithoutField(context, graph.report, target.sourceOrdinal),
                broken: null,
                lastWaiting: "NAME_NOT_SHOWN"
              };
              pendingAttachment = waitingAttachment;
              attachmentWaiting = waitingAttachment;
              const attachmentNow = attachmentSettlement(context, candidate, waitingAttachment, postGraph, postFields);
              if (attachmentNow.state === "SHOWN") {
                pendingAttachment = null;
                attachmentWatch = null;
                refreshObservation(context);
                return plain([["status", "FILLED"]]);
              }
              if (attachmentNow.state === "BROKEN") waitingAttachment.broken = attachmentNow.check ?? "CANDIDATE_LOST";
              else if (attachmentNow.check !== null) waitingAttachment.lastWaiting = attachmentNow.check;
              return attachmentWait(waitingAttachment);
            }
            // The input is still the field's: judged as before. If it was taken out of the page and
            // put back, the candidate is detached, as it always was.
            attachmentWatch = null;
            if (fileWatch !== null && fileWatch.inputDetached) candidate.stickyDetached = true;
            const fileReading = postFields
              ? readingOutsideFieldUnchanged(context, candidate, postGraph, postFields, ownBox)
              : null;
            if (
              ownedWriterEventWindow !== owned ||
              owned.unexpected ||
              owned.index !== owned.expected.length ||
              !postFields ||
              fileReading === null ||
              postFields[target.fieldIndex]?.control !== target.control
            ) return failed("WRITE_FAILED");
            // Verify the value: the input holds exactly the one File this write built. A widget
            // that took the file and emptied its input fails this field only (possibly delivered,
            // never attached again, and the user is told to check it).
            const postFiles = nativeApply(nativeInputFilesGet, fileInput, []) as FileList | null;
            const fileShown =
              postFiles !== null &&
              nativeApply(nativeFileListLengthGet, postFiles, []) === 1 &&
              nativeApply(nativeFileListItem, postFiles, [0]) === file;
            adoptFieldOwnReading(candidate, fileReading);
            candidate.semanticReferenceIds = postGraph.references.semanticReferenceIds;
            candidate.nativeLabelControls = postGraph.references.nativeLabelControls;
            candidate.nativeLabels = postGraph.references.nativeLabels;
            refreshObservation(context);
            if (owned.unexpected || owned.index !== owned.expected.length) {
              return failed("WRITE_FAILED");
            }
            candidate.writerEpoch = applicantStateEpoch;
            ownedWriterEventWindow = null;
            return fileShown ? plain([["status", "FILLED"]]) : fieldUnverified();
          }

          if (!isSelect) {
            const proposalValue = (request.proposal as Readonly<{ value: string }>).value;
            let currentValue: string;
            let isUnwritable: boolean;
            if (target.fieldType === "TEXTAREA") {
              if (!(target.control instanceof NativeHTMLTextAreaElement)) return failed("TARGET_INVALID");
              currentValue = nativeApply(nativeTextAreaValueGet, target.control, []) as string;
              isUnwritable = Boolean(
                nativeApply(nativeTextAreaReadOnlyGet, target.control, []) ||
                nativeApply(nativeTextAreaDisabledGet, target.control, []) ||
                nativeApply(nativeMatches, target.control, [":disabled"])
              );
            } else {
              if (!(target.control instanceof NativeHTMLInputElement)) return failed("TARGET_INVALID");
              currentValue = nativeApply(nativeInputValueGet, target.control, []) as string;
              isUnwritable = Boolean(
                nativeApply(nativeInputReadOnlyGet, target.control, []) ||
                nativeApply(nativeInputDisabledGet, target.control, []) ||
                nativeApply(nativeMatches, target.control, [":disabled"])
              );
            }
            if (isUnwritable) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
            if (currentValue.length > 0) return plain([["status", "PRESERVED_EXISTING"]]);

            // Lever reads the résumé Fill attaches and overwrites, or empties, every contact box that
            // never had a change event: there the value is committed as leaving the box would.
            const commitsWithChange = isLeverPage();
            const ownedTextEvents: Array<Readonly<{ target: EventTarget; type: string }>> = [
              nativeFreeze({ target: target.control, type: "input" })
            ];
            if (commitsWithChange) ownedTextEvents.push(nativeFreeze({ target: target.control, type: "change" }));
            const owned: OwnedWriterEventWindow = {
              expected: nativeFreeze(ownedTextEvents),
              index: 0,
              unexpected: false
            };
            if (ownedWriterEventWindow !== null) return failed("UNEXPECTED_ACTIVITY");
            ownedWriterEventWindow = owned;
            mutationStarted = true;
            if (target.fieldType === "TEXTAREA") {
              nativeApply(nativeTextAreaValueSet, target.control, [proposalValue]);
            } else {
              nativeApply(nativeInputValueSet, target.control, [proposalValue]);
            }
            const inputEvent = new NativeEvent("input", {
              bubbles: true,
              cancelable: false,
              composed: false
            });
            nativeApply(nativeDispatchEvent, target.control, [inputEvent]);
            if (commitsWithChange) {
              const textChangeEvent = new NativeEvent("change", {
                bubbles: true,
                cancelable: false,
                composed: false
              });
              nativeApply(nativeDispatchEvent, target.control, [textChangeEvent]);
            }

            drainRecords(context);
            const postGraph = extractGraph(context);
            const postFields = flattened(context, postGraph);
            const textReading = postFields
              ? readingOutsideFieldUnchanged(context, candidate, postGraph, postFields, ownBox)
              : null;
            if (
              ownedWriterEventWindow !== owned ||
              owned.unexpected ||
              owned.index !== owned.expected.length ||
              !postFields ||
              textReading === null ||
              postFields[target.fieldIndex]?.control !== target.control
            ) return failed("UNEXPECTED_ACTIVITY");
            const postValue = target.fieldType === "TEXTAREA"
              ? nativeApply(nativeTextAreaValueGet, target.control, []) as string
              : nativeApply(nativeInputValueGet, target.control, []) as string;
            // A phone widget may show the same number in its own format.
            const textShown = postValue === proposalValue ||
              (target.fieldType === "TEL" && samePhoneNumber(proposalValue, postValue));
            adoptFieldOwnReading(candidate, textReading);
            candidate.semanticReferenceIds = postGraph.references.semanticReferenceIds;
            candidate.nativeLabelControls = postGraph.references.nativeLabelControls;
            candidate.nativeLabels = postGraph.references.nativeLabels;
            refreshObservation(context);
            if (owned.unexpected || owned.index !== owned.expected.length) {
              return failed("UNEXPECTED_ACTIVITY");
            }
            candidate.writerEpoch = applicantStateEpoch;
            ownedWriterEventWindow = null;
            return textShown ? plain([["status", "FILLED"]]) : fieldUnverified();
          }

          if (!(target.control instanceof NativeHTMLSelectElement)) return failed("TARGET_INVALID");
          if (
            nativeApply(nativeSelectMultipleGet, target.control, []) ||
            nativeApply(nativeSelectDisabledGet, target.control, []) ||
            nativeApply(nativeMatches, target.control, [":disabled"])
          ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);
          let selectedChoice: SealedWriterChoice | null = null;
          for (const choice of target.choices) {
            charge(context);
            if (!(choice.option instanceof NativeHTMLOptionElement)) return failed("TARGET_INVALID");
            if (nativeApply(nativeOptionSelectedGet, choice.option, [])) {
              if (selectedChoice !== null) return failed("TARGET_INVALID");
              selectedChoice = choice;
            }
          }
          if (selectedChoice === null) return failed("TARGET_INVALID");
          const selectedIsDisabled = Boolean(
            nativeApply(nativeOptionDisabledGet, selectedChoice.option, []) ||
            nativeApply(nativeMatches, selectedChoice.option, [":disabled"])
          );
          const selectedRawValue = nativeApply(nativeOptionValueGet, selectedChoice.option, []) as string;
          if (!selectedIsDisabled || selectedRawValue !== "") {
            return plain([["status", "PRESERVED_EXISTING"]]);
          }

          const proposal = request.proposal as Readonly<{ kind: "OPTIONS"; optionKeys: readonly [string] }>;
          const proposedChoice = target.choicesByKey.get(proposal.optionKeys[0]);
          if (!proposedChoice || !(proposedChoice.option instanceof NativeHTMLOptionElement)) {
            return failed("TARGET_INVALID");
          }
          if (
            nativeApply(nativeOptionDisabledGet, proposedChoice.option, []) ||
            nativeApply(nativeMatches, proposedChoice.option, [":disabled"])
          ) return plain([["status", "MANUAL"], ["reason", "UNWRITABLE"]]);

          const owned: OwnedWriterEventWindow = {
            expected: nativeFreeze([
              nativeFreeze({ target: target.control, type: "input" }),
              nativeFreeze({ target: target.control, type: "change" })
            ]),
            index: 0,
            unexpected: false
          };
          if (ownedWriterEventWindow !== null) return failed("UNEXPECTED_ACTIVITY");
          ownedWriterEventWindow = owned;
          mutationStarted = true;
          nativeApply(nativeOptionSelectedSet, proposedChoice.option, [true]);
          const inputEvent = new NativeEvent("input", {
            bubbles: true,
            cancelable: false,
            composed: false
          });
          nativeApply(nativeDispatchEvent, target.control, [inputEvent]);
          const changeEvent = new NativeEvent("change", {
            bubbles: true,
            cancelable: false,
            composed: false
          });
          nativeApply(nativeDispatchEvent, target.control, [changeEvent]);

          drainRecords(context);
          const postGraph = extractGraph(context);
          const postFields = flattened(context, postGraph);
          const selectReading = postFields
            ? readingOutsideFieldUnchanged(context, candidate, postGraph, postFields, ownBox)
            : null;
          if (
            ownedWriterEventWindow !== owned ||
            owned.unexpected ||
            owned.index !== owned.expected.length ||
            !postFields ||
            selectReading === null ||
            postFields[target.fieldIndex]?.control !== target.control
          ) return failed("UNEXPECTED_ACTIVITY");
          // Verify the value: the approved option, and only it, is selected.
          let selectedCount = 0;
          let proposedSelected = false;
          for (const choice of target.choices) {
            charge(context);
            if (nativeApply(nativeOptionSelectedGet, choice.option, [])) {
              selectedCount += 1;
              if (choice === proposedChoice) proposedSelected = true;
            }
          }
          adoptFieldOwnReading(candidate, selectReading);
          candidate.semanticReferenceIds = postGraph.references.semanticReferenceIds;
          candidate.nativeLabelControls = postGraph.references.nativeLabelControls;
          candidate.nativeLabels = postGraph.references.nativeLabels;
          refreshObservation(context);
          if (owned.unexpected || owned.index !== owned.expected.length) {
            return failed("UNEXPECTED_ACTIVITY");
          }
          candidate.writerEpoch = applicantStateEpoch;
          ownedWriterEventWindow = null;
          return selectedCount === 1 && proposedSelected ? plain([["status", "FILLED"]]) : fieldUnverified();
        } catch (error) {
          const exhausted = isWorkExhaustion(error);
          if (exhausted) failClosedWorkExhaustion();
          // A file write waiting on its widget: the file may have gone, so WRITE_FAILED, with why.
          const waitingOnWidget = attachmentWaiting;
          if (waitingOnWidget !== null) {
            // The first reason the chip couldn't count is kept (failClosedWorkExhaustion sets
            // WORK_BUDGET when there was none).
            return chipFailed(
              waitingOnWidget.watch.group,
              waitingOnWidget.fileName,
              waitingOnWidget.broken ?? (exhausted ? "WORK_BUDGET" : "CANDIDATE_LOST")
            );
          }
          return failed(mutationStarted ? "WRITE_FAILED" : "CANDIDATE_INVALID");
        }
      },
      disposeCandidate(value: unknown) {
        if (!exactInput(value, ["candidateId"]) || !Number.isSafeInteger(value.candidateId)) return "MISSING";
        const context = operationContext();
        const existed = candidates.has(value.candidateId as number);
        try {
          drainRecords(context);
        } catch {
          failClosedWorkExhaustion();
          return existed ? "DISPOSED" : "MISSING";
        }
        if (!candidates.delete(value.candidateId as number)) return "MISSING";
        if (pendingTypeahead !== null && pendingTypeahead.candidateId === value.candidateId) pendingTypeahead = null;
        if (pendingSelect !== null && pendingSelect.candidateId === value.candidateId) pendingSelect = null;
        if (pendingAttachment !== null && pendingAttachment.candidateId === value.candidateId) pendingAttachment = null;
        if (pendingSettle !== null && pendingSettle.candidateId === value.candidateId) pendingSettle = null;
        if (attachmentWatch !== null && attachmentWatch.candidateId === value.candidateId) attachmentWatch = null;
        refreshAfterCandidateRemoval(context);
        return "DISPOSED";
      },
      snapshot() {
        try {
          drainRecords(operationContext());
        } catch {
          failClosedWorkExhaustion();
        }
        return snapshotValue();
      },
      waitForChange(value: unknown) {
        try {
          drainRecords(operationContext());
        } catch {
          failClosedWorkExhaustion();
        }
        if (
          !exactInput(value, ["semanticRevision", "applicantStateEpoch", "timeoutMs"]) ||
          !Number.isSafeInteger(value.semanticRevision) ||
          !Number.isSafeInteger(value.applicantStateEpoch) ||
          !Number.isSafeInteger(value.timeoutMs) ||
          (value.timeoutMs as number) < 0 ||
          (value.timeoutMs as number) > 10_000
        ) return Promise.resolve(snapshotValue());
        if (
          disposed ||
          semanticRevision !== value.semanticRevision ||
          applicantStateEpoch !== value.applicantStateEpoch
        ) return Promise.resolve(snapshotValue());
        return new Promise<Readonly<{ semanticRevision: number; applicantStateEpoch: number }>>((resolve) => {
          const waiter = {
            resolve,
            timer: setTimeout(() => {
              waiters.delete(waiter);
              resolve(snapshotValue() as Readonly<{ semanticRevision: number; applicantStateEpoch: number }>);
            }, value.timeoutMs as number)
          };
          waiters.add(waiter);
        });
      },
      dispose() {
        if (disposed) return "DISPOSED";
        const context = operationContext();
        try {
          drainRecords(context);
          charge(context, rootObservers.size);
        } catch {
          failClosedWorkExhaustion();
        }
        disposed = true;
        candidates.clear();
        pendingTypeahead = null;
        pendingSelect = null;
        pendingAttachment = null;
        pendingSettle = null;
        attachmentWatch = null;
        for (const observer of rootObservers.values()) {
          nativeApply(nativeDisconnect, observer, []);
        }
        rootObservers.clear();
        nativeApply(nativeRemoveEventListener, protectedWindow, ["input", onApplicantState, true]);
        nativeApply(nativeRemoveEventListener, protectedWindow, ["change", onApplicantState, true]);
        nativeApply(nativeRemoveEventListener, protectedWindow, ["drop", onApplicantDrop, true]);
        for (const eventName of applicantGestureEvents) {
          nativeApply(nativeRemoveEventListener, protectedWindow, [eventName, onApplicantGesture, true]);
        }
        nativeApply(nativeRemoveEventListener, document, ["load", onStyleRisk, true]);
        for (const eventName of styleRiskEvents) {
          nativeApply(nativeRemoveEventListener, protectedWindow, [eventName, onStyleRisk, true]);
        }
        wake();
        return "DISPOSED";
      }
    };

    const capability = nativeCreate(null) as Record<string, unknown>;
    nativeDefineProperty(capability, "version", {
      configurable: false,
      enumerable: false,
      value: 2,
      writable: false
    });
    for (const name of methodNames) {
      const implementation = methods[name as keyof typeof methods];
      if (typeof implementation !== "function") throw new NativeError("incomplete protected method table");
      nativeDefineProperty(capability, name, {
        configurable: false,
        enumerable: false,
        value: implementation,
        writable: false
      });
    }
    nativeFreeze(capability);
    nativeDefineProperty(globalThis, input.property, {
      configurable: false,
      enumerable: false,
      value: capability,
      writable: false
    });
  } catch {
    // A partially constructed bootstrap exposes no capability.
  }
}

export function protectedBrowserWorldBootstrapSource(): string {
  return ";(" + installProtectedBrowserWorld.toString() + ")(" + JSON.stringify({
    property: PROTECTED_BROWSER_CAPABILITY_PROPERTY,
    methods: PROTECTED_BROWSER_CAPABILITY_METHODS,
    limits: PROTECTED_WORLD_LIMITS
  }) + ");";
}

export function protectedBrowserCapabilityExpression(): string {
  return "globalThis[" + JSON.stringify(PROTECTED_BROWSER_CAPABILITY_PROPERTY) + "]";
}
