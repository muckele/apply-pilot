// The in-page half of tests/browser/greenhouse-react-fixtures.ts: a synthetic job application
// rendered the way Greenhouse's job board renders it (2026-12), as one React app with the real
// react-select (5.10.2, a dev-only dependency). esbuild bundles this file into the synthetic page at
// test time; nothing here is ever served from, or sent to, the network. Every label, option, value
// and file is synthetic.
//
// What it copies from Greenhouse's own code (its public entry bundle, entry.client-eqm882EX.js,
// read with a plain GET on 2026-12-04; nothing was opened in a browser and nothing was submitted):
// - One form component holds every answer in one state object. Text answers and dropdowns update
//   it as `setAnswers({ ...answers, [name]: value })` from the render's own copy; a file updates it
//   with a functional update; the location writes its place. Every change re-renders the whole
//   form, so every field re-renders.
// - Its Select wrapper around react-select: classNamePrefix "select", instanceId and inputId = the
//   field id, aria-labelledby "<id>-label", a controlled menuIsOpen (opened on a keyup other than
//   Escape, Tab or Enter, toggled on mouseup, closed on blur or a pick), the "Toggle flyout"
//   indicator, and an effect with no dependencies that, after every render, appends the field's
//   "<id>-error" to its input's aria-describedby when missing.
// - The phone: a <fieldset class="phone-input"> with the Country Select and the tel input, which
//   intl-tel-input decorates (see TelInput below: its input handler, countrychange, as-you-type
//   format, getNumber and setNumber), the page's countrychange handler setting the Country, and the
//   page's effect that calls setNumber when the form's saved number differs from the widget's.
// - The location: a Select whose options come from a search the page runs for each new text (no
//   debounce), shows isLoading while it runs, and, on a pick, waits for the place's details before
//   it sets the form's location and its own value.
// - The upload: React state for uploading, progress and the file's name. On the input's change it
//   sets uploading at once (React renders that before the change event returns), uploads the file
//   with progress callbacks, then sets the name and tells the form; an effect ends "uploading" once
//   progress reaches 100 with a name, and the chip (icon, name, "Remove file") replaces the bar.
//
// The switches in GreenhouseAppConfig stand in for the reactions this repository's hypotheses name
// (see greenhouse-react-fixtures.ts). With none set, the page does only what Greenhouse's code does.
//
// Greenhouse's own components set state in effects, pass a ref through props and put aria-required
// on a role="group"; this synthetic copy keeps those patterns on purpose, so the lint rules against
// them are off for this file only.
/* eslint-disable react-hooks/refs, react-hooks/set-state-in-effect, jsx-a11y/role-supports-aria-props */

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from "react";
import { createRoot } from "react-dom/client";
import Select, {
  components,
  type ControlProps,
  type GroupBase,
  type InputProps,
  type SingleValue,
  type SingleValueProps
} from "react-select";

type Option = { label: string; value: string };

export type GreenhouseAppConfig = {
  // How long the synthetic upload takes, in ms, and in how many progress steps.
  uploadMs: number;
  uploadSteps: number;
  // The location search and its details request, in ms.
  locationSearchMs: number;
  locationDetailsMs: number;
  // Hypothesis (b'): the place's details (fetched after the pick, as the Mapbox provider does) name
  // it differently from the search result, so the shown value changes when they arrive.
  locationDetailsName: string | null;
  // Hypothesis (b): the location reloads its options this long after its text changes, as
  // react-select-async-paginate does with debounceTimeout (Greenhouse's async Select uses 300 ms).
  // A pick clears the text, so a reload with the cleared text lands after the pick.
  locationDebounceMs: number | null;
  // Hypothesis (c): when a file is set, the form validates every required answer and shows an
  // error note under each one still empty.
  revalidateOnFile: boolean;
  // Hypothesis (d): intl-tel-input settles this long after Fill's input event: it then formats the
  // number, sets its maxlength and fires countrychange (as when its utilities load late).
  phoneSettleMs: number | null;
  // A third-party script the page loads late (Google Drive picker, Dropbox chooser, reCAPTCHA):
  // halfway through the résumé's upload, an inert <script> is added to <head>.
  headScriptDuringUpload: boolean;
  // Cloudflare Turnstile on (2026-12-05, the Figma run's OUTSIDE_CHANGE_FORM), as the form renders
  // it: Turnstile's box after Submit, and Submit `disabled: turnstileEnabled && !turnstileComplete`.
  // Tests drive it through window.__greenhouseTurnstile. render() draws the widget's light DOM as
  // Cloudflare's api.js does: the box gets a style, and a plain wrapper <div> holds a plain <div>
  // hosting a closed shadow root (the iframe) and <input type="hidden" name="cf-turnstile-response">.
  // complete() sets the token by property, restyles the box and calls the page's callback, which
  // sets the form's state.
  turnstile: boolean;
};

type Counters = {
  uploads: Array<{ id: string; name: string; size: number }>;
  uploadFiles: File[];
  setNumberCalls: number;
  phoneInputEvents: number;
  selections: Array<{ id: string; value: string | null }>;
  validations: number;
};

declare global {
  interface Window {
    __greenhouseApp: GreenhouseAppConfig;
    __greenhouseCounters: Counters;
    __greenhouseTurnstile?: { render(): void; complete(): void };
  }
}

const config = window.__greenhouseApp;
const counters: Counters = { uploads: [], uploadFiles: [], setNumberCalls: 0, phoneInputEvents: 0, selections: [], validations: 0 };
window.__greenhouseCounters = counters;

const COUNTRIES: Option[] = [
  { label: "United States +1", value: "us" },
  { label: "Canada +1", value: "ca" },
  { label: "United Kingdom +44", value: "gb" },
  { label: "Germany +49", value: "de" }
];
const DIAL_CODES: Record<string, string> = { us: "1", ca: "1", gb: "44", de: "49" };
const COUNTRY_NAMES: Record<string, string> = { us: "United States", ca: "Canada", gb: "United Kingdom", de: "Germany" };
const PLACES: Option[] = [
  { label: "Fontana, California, United States", value: "fontana-ca" },
  { label: "Fontana, Lazio, Italy", value: "fontana-it" },
  { label: "Fontana Dam, North Carolina, United States", value: "fontana-dam" },
  { label: "Springfield, Illinois, United States", value: "springfield-il" }
];
const YES_NO: Option[] = [{ label: "Yes", value: "1" }, { label: "No", value: "0" }];

// ---------------------------------------------------------------------------------------------
// intl-tel-input v25's behaviour on the tel input, as the page's bundle runs it (with its
// utilities bundled): on each input event it picks the country from a leading "+<code>" and fires
// "countrychange", then formats the number as you type; getNumber gives E.164; setNumber formats,
// may fire countrychange, and fires its own "input" event (detail.isSetNumber).
class TelInput {
  iso2: string | null = null;

  constructor(readonly input: HTMLInputElement) {
    input.setAttribute("data-intl-tel-input-id", "0");
    input.addEventListener("input", this.onInput);
  }

  private digits(value: string): string {
    return value.replace(/[^0-9]/g, "");
  }

  private countryFromNumber(value: string): boolean {
    const digits = this.digits(value);
    const next = value.trim().startsWith("+") && digits.startsWith("1") ? "us" : value.trim().startsWith("+44") ? "gb" : this.iso2;
    if (next === this.iso2) return false;
    this.iso2 = next;
    return true;
  }

  private format(value: string): string {
    const digits = this.digits(value);
    if (value.trim().startsWith("+") && digits.length === 11 && digits.startsWith("1")) {
      return `+1 ${digits.slice(1, 4)}-${digits.slice(4, 7)}-${digits.slice(7)}`;
    }
    return (value.trim().startsWith("+") ? "+" : "") + digits;
  }

  private settle(isSetNumber: boolean): void {
    if (this.countryFromNumber(this.input.value)) this.trigger("countrychange");
    if (!isSetNumber) {
      const formatted = this.format(this.input.value);
      this.input.value = formatted;
      this.input.setSelectionRange(formatted.length, formatted.length);
    }
  }

  private onInput = (event: Event): void => {
    const detail = (event as CustomEvent<{ isSetNumber?: boolean }>).detail;
    const isSetNumber = Boolean(detail && typeof detail === "object" && detail.isSetNumber);
    if (!isSetNumber) counters.phoneInputEvents += 1;
    if (config.phoneSettleMs !== null && !isSetNumber) {
      // Hypothesis (d): the widget settles later.
      setTimeout(() => {
        this.input.setAttribute("maxlength", "15");
        this.settle(false);
      }, config.phoneSettleMs);
      return;
    }
    this.settle(isSetNumber);
  };

  private trigger(name: string, detail?: Record<string, unknown>): void {
    this.input.dispatchEvent(new CustomEvent(name, { bubbles: true, cancelable: true, detail }));
  }

  getNumber(): string {
    const digits = this.digits(this.input.value);
    if (this.iso2 === null || digits.length === 0) return "";
    const code = DIAL_CODES[this.iso2];
    return digits.startsWith(code) && this.input.value.trim().startsWith("+") ? `+${digits}` : `+${code}${digits}`;
  }

  isValidNumber(): boolean {
    return this.getNumber().length === 12;
  }

  setCountry(iso2: string): void {
    if (iso2 === this.iso2) return;
    this.iso2 = iso2;
    this.trigger("countrychange");
  }

  setNumber(value: string): void {
    counters.setNumberCalls += 1;
    const changed = this.countryFromNumber(value);
    this.input.value = value ? this.format(value) : "";
    if (changed) this.trigger("countrychange");
    this.trigger("input", { isSetNumber: true });
  }

  destroy(): void {
    this.input.removeEventListener("input", this.onInput);
  }
}

// ---------------------------------------------------------------------------------------------
// Greenhouse's Select wrapper.

function GreenhouseControl(props: ControlProps<Option, false, GroupBase<Option>>) {
  const selectProps = props.selectProps as unknown as {
    onKeyUp?: (event: ReactKeyboardEvent) => void;
    onMouseUp?: () => void;
  };
  return (
    <div onKeyUp={selectProps.onKeyUp} onMouseUp={selectProps.onMouseUp}>
      <components.Control {...props} />
    </div>
  );
}

function GreenhouseInput(props: InputProps<Option, false, GroupBase<Option>>) {
  return <components.Input {...props} enterKeyHint="done" />;
}

function ToggleFlyout() {
  return (
    <button type="button" className="icon-button icon-button--sm" aria-label="Toggle flyout" tabIndex={-1} onClick={(event) => event.preventDefault()}>
      &#9662;
    </button>
  );
}

function Flag({ iso2 }: { iso2: string }) {
  return <div className={`iti__flag iti__${iso2}`} />;
}

function CountryValue(props: SingleValueProps<Option, false, GroupBase<Option>>) {
  return (
    <components.SingleValue {...props}>
      <Flag iso2={props.data.value} />
      <span>+{DIAL_CODES[props.data.value] ?? "0"}</span>
    </components.SingleValue>
  );
}

type SelectFieldProps = {
  id: string;
  label: string;
  options: Option[];
  required?: boolean;
  error?: string | null;
  selected?: Option | null;
  isLoading?: boolean;
  isClearable?: boolean;
  hideDropdownIndicator?: boolean;
  hideNoOptionsMessage?: boolean;
  placeholderText?: string;
  onSelect: (value: SingleValue<Option>) => void;
  onInputChange?: (value: string) => void;
  phoneCountry?: boolean;
};

function SelectField(props: SelectFieldProps) {
  const { id, label, options, required = false, error = null, selected, onSelect } = props;
  const [menuOpen, setMenuOpen] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const pick = useCallback((value: SingleValue<Option>) => {
    onSelect(value);
    setMenuOpen(false);
  }, [onSelect]);

  // After every render: the field's error id joins its input's aria-describedby when missing.
  useEffect(() => {
    const input = shell.current?.querySelector("input[aria-errormessage]");
    if (!input) return;
    const errorId = input.getAttribute("aria-errormessage") || "";
    const described = input.getAttribute("aria-describedby") || "";
    if (!described.split(" ").includes(errorId)) input.setAttribute("aria-describedby", `${described} ${errorId}`.trim());
  });

  const selectComponents = {
    IndicatorSeparator: () => null,
    DropdownIndicator: props.hideDropdownIndicator ? () => null : ToggleFlyout,
    Control: GreenhouseControl,
    Input: GreenhouseInput,
    ...(props.hideNoOptionsMessage ? { NoOptionsMessage: () => null } : {}),
    ...(props.phoneCountry ? { SingleValue: CountryValue } : {})
  };
  const greenhouseProps = {
    onKeyUp: (event: ReactKeyboardEvent) => {
      if (event.code === "Escape" || event.code === "Tab") setMenuOpen(false);
      else if (event.code !== "Enter") setMenuOpen(true);
    },
    onMouseUp: () => setMenuOpen(!menuOpen)
  };
  return (
    <div className="select" ref={shell}>
      <div className="select__container">
        <label id={`${id}-label`} htmlFor={id} className="label select__label">
          {label}
          {required && <span aria-hidden="true">*</span>}
        </label>
        <Select<Option, false>
          instanceId={id}
          inputId={id}
          required={required}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-description ${id}-error`}
          aria-invalid={Boolean(error)}
          aria-errormessage={`${id}-error`}
          className="select-shell"
          classNamePrefix="select"
          {...(selected !== undefined ? { value: selected } : {})}
          onChange={pick}
          isClearable={props.isClearable ?? false}
          isLoading={props.isLoading ?? false}
          options={options}
          components={selectComponents}
          onInputChange={props.onInputChange ? (value: string) => { props.onInputChange?.(value); } : undefined}
          placeholder={props.placeholderText === undefined ? "Select..." : props.placeholderText}
          menuIsOpen={menuOpen}
          onBlur={() => setMenuOpen(false)}
          styles={{ menu: (base) => ({ ...base, zIndex: 9999, margin: 0 }) }}
          {...(props.phoneCountry ? { formatOptionLabel: (option: Option) => <><Flag iso2={option.value} />{option.label}</> } : {})}
          {...(greenhouseProps as object)}
        />
      </div>
      {error && <p id={`${id}-error`} className="helper-text helper-text--error" aria-live="polite">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Text fields, as Greenhouse's text input.

type TextFieldProps = {
  id: string;
  label: string;
  required?: boolean;
  error?: string | null;
  value?: string;
  type?: string;
  multiline?: boolean;
  autoComplete?: string;
  onChange?: (value: string) => void;
  onInput?: () => void;
  innerRef?: React.Ref<HTMLInputElement>;
};

function TextField(props: TextFieldProps) {
  const { id, label, required = false, error = null } = props;
  const common = {
    id,
    className: props.multiline ? "input input__multi-line" : "input input__single-line",
    "aria-label": label,
    "aria-describedby": `${id}-description ${id}-error ${id}-help`,
    "aria-invalid": Boolean(error),
    "aria-errormessage": `${id}-error`,
    "aria-required": required
  };
  return (
    <div className="text-input-wrapper">
      <div className={props.multiline ? "input-wrapper input-wrapper__multi-line" : "input-wrapper"}>
        <label id={`${id}-label`} htmlFor={id} className="label label">
          {label}
          {required && <span aria-hidden="true">*</span>}
        </label>
        {props.multiline
          ? <textarea {...common} rows={4} value={props.value ?? ""} onChange={(event) => props.onChange?.(event.currentTarget.value)} />
          : props.onChange
            ? <input {...common} type={props.type ?? "text"} maxLength={255} autoComplete={props.autoComplete} value={props.value ?? ""} onChange={(event) => props.onChange?.(event.currentTarget.value)} />
            : <input {...common} ref={props.innerRef} type={props.type ?? "text"} maxLength={255} onInput={props.onInput} />}
      </div>
      {error && <p id={`${id}-error`} className="helper-text helper-text--error" aria-live="polite">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The phone, as Greenhouse's phone component.

function PhoneField(props: { value: unknown; onChange: (value: string) => void; onError: (error: string | null) => void; countryError: string | null; phoneError: string | null }) {
  const { value, onChange, onError } = props;
  const [country, setCountry] = useState<Option | null>(null);
  const widget = useRef<TelInput | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (input.current) widget.current = new TelInput(input.current);
    return () => widget.current?.destroy();
  }, []);

  const onPhoneInput = useCallback(() => {
    const number = widget.current?.getNumber() || "";
    onChange(number);
    if (widget.current?.isValidNumber()) onError(null);
    else onError("invalid");
  }, [onChange, onError]);

  const onCountry = useCallback((chosen: SingleValue<Option>) => {
    setCountry(chosen);
    if (chosen) widget.current?.setCountry(chosen.value);
    onPhoneInput();
    input.current?.focus();
  }, [onPhoneInput]);

  const onCountryChange = useCallback(() => {
    const iso2 = widget.current?.iso2;
    setCountry(iso2 ? { value: iso2, label: COUNTRY_NAMES[iso2] ?? iso2 } : null);
  }, []);

  useEffect(() => {
    const element = input.current;
    element?.addEventListener("countrychange", onCountryChange);
    return () => element?.removeEventListener("countrychange", onCountryChange);
  }, [onCountryChange, onPhoneInput]);

  // The form's saved number differs from the widget's: the page sets it (and the widget fires input).
  useEffect(() => {
    if (typeof value === "string" && widget.current && value !== widget.current.getNumber()) widget.current.setNumber(value);
  }, [value]);

  return (
    <fieldset className="phone-input">
      <legend className="visually-hidden">Phone</legend>
      <div className="phone-input__country">
        <SelectField id="country" label="Country" required options={COUNTRIES} selected={country} onSelect={onCountry} error={props.countryError} placeholderText="" phoneCountry />
      </div>
      <div className="phone-input__phone">
        <TextField id="phone" label="Phone" type="tel" required error={props.phoneError} innerRef={input} onInput={onPhoneInput} />
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------------------------
// The location, as Greenhouse's location component.

type Place = { displayName: string; latitude: number; longitude: number; country_short_name: string; label: string; value: string };

function LocationField(props: { location: unknown; onPlace: (place: Place | null) => void; error: string | null }) {
  const [text, setText] = useState("");
  // As Greenhouse's: no initial value, so react-select keeps its own (uncontrolled) value until the
  // place's details arrive and the page sets it.
  const [selected, setSelected] = useState<Option | undefined>();
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);

  const search = useCallback(async (query: string) => {
    setLoading(true);
    const wanted = query.trim().toLowerCase();
    const found = await new Promise<Option[]>((resolve) => {
      setTimeout(() => resolve(wanted ? PLACES.filter((place) => place.label.toLowerCase().startsWith(wanted)) : []), config.locationSearchMs);
    });
    setOptions(found);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (text) void search(text);
  }, [text, search]);

  // Hypothesis (b): react-select-async-paginate reloads, debounced, whenever its text changes,
  // the pick's clearing included.
  useEffect(() => {
    if (config.locationDebounceMs === null) return;
    const timer = setTimeout(() => void search(text), config.locationDebounceMs);
    return () => clearTimeout(timer);
  }, [text, search]);

  const onSelect = async (option: SingleValue<Option>) => {
    if (!option) {
      props.onPlace(null);
      setSelected(undefined);
      return;
    }
    const place = await new Promise<Place>((resolve) => {
      setTimeout(() => resolve({
        // Hypothesis (b'): the details name the place differently from the search result.
        displayName: config.locationDetailsName ?? option.label,
        latitude: 34.09,
        longitude: -117.43,
        country_short_name: "US",
        label: config.locationDetailsName ?? option.label,
        value: option.value
      }), config.locationDetailsMs);
    });
    props.onPlace(place);
    setSelected({ label: place.label, value: place.value });
  };

  const shown = typeof props.location === "string" && props.location ? { value: "0", label: props.location } : selected;
  return (
    <>
      <SelectField
        id="candidate-location"
        label="Location (City)"
        required
        options={options}
        selected={shown}
        isLoading={loading}
        isClearable
        hideDropdownIndicator
        hideNoOptionsMessage
        placeholderText=""
        error={props.error}
        onSelect={(value) => void onSelect(value)}
        onInputChange={setText}
      />
      <button type="button" className="btn--tertiary">Locate me</button>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// The upload, as Greenhouse's upload component.

function FileIcon() {
  return <svg className="svg-icon" fill="none" height="24" width="24" viewBox="0 0 24 24"><g strokeWidth="1.5"><path d="M1 26h19V9L13 1H1z" /></g></svg>;
}

function RemoveIcon() {
  return <svg className="svg-icon" fill="none" height="20" width="20" viewBox="0 0 24 24"><path d="M16 6L12 10L7 6L6 7L10 11L6 16L7 17L12 13L16 17L17 16L13 11L17 7Z" /></svg>;
}

function uploadFile(file: File, progress: (percent: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const steps = Math.max(1, config.uploadSteps);
    for (let step = 1; step <= steps; step += 1) {
      setTimeout(() => {
        progress((step / steps) * 100);
        if (step === steps) resolve();
      }, Math.round((config.uploadMs * step) / steps));
    }
    void file;
  });
}

function UploadField(props: { id: string; label: string; required: boolean; errorMessage: string | null; fileName: string | undefined; onChange: (value: { file?: { name: string; url: string } }) => void }) {
  const { id, label, required, onChange } = props;
  const [name, setName] = useState(props.fileName || "");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState("");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (progress >= 100 && name) setUploading(false);
  }, [name, progress]);
  useEffect(() => {
    setName(props.fileName || "");
  }, [props.fileName]);

  const done = useCallback((fileName: string, url: string) => {
    setName(fileName);
    onChange({ file: { name: fileName, url } });
  }, [onChange]);

  const onFile = async (event: FormEvent<HTMLInputElement>) => {
    setUploading(true);
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    counters.uploads.push({ id, name: file.name, size: file.size });
    counters.uploadFiles.push(file);
    if (config.headScriptDuringUpload) {
      setTimeout(() => {
        const script = document.createElement("script");
        script.type = "application/json";
        script.textContent = "{}";
        document.head.append(script);
      }, Math.round(config.uploadMs / 2));
    }
    await uploadFile(file, setProgress);
    done(file.name, `https://storage.example.invalid/${id}/${file.name}`);
  };

  const shownError = props.errorMessage || uploadError;
  void setUploadError;
  return (
    <div role="group" aria-labelledby={`upload-label-${id}`} aria-required={required} className="file-upload" data-allow-s3="false">
      <div id={`upload-label-${id}`} className={shownError ? "label upload-label upload-label--error" : "label upload-label"}>
        {label}
        {required && <span className="required">*</span>}
      </div>
      <div className="file-upload__wrapper">
        {!uploading && !name && (
          <div className="button-container">
            <div className="secondary-button">
              <div>
                <button type="button" className="btn btn--pill" aria-label={`Attach ${label.toLowerCase()}`} aria-describedby={`accepted-filetypes ${id}-description ${id}-error`} onClick={(event) => event.preventDefault()}>Attach</button>
                <label className="visually-hidden" htmlFor={id}>Attach</label>
                <input id={id} className="visually-hidden" type="file" accept=".pdf,.doc,.docx,.txt,.rtf" ref={input} onChange={(event) => void onFile(event)} />
              </div>
            </div>
            <div className="secondary-button"><button type="button" className="btn btn--pill" data-testid={`${id}-dropbox`}>Dropbox</button></div>
            <div className="secondary-button"><a className="btn btn--pill" href="#" onClick={(event) => event.preventDefault()}>Google Drive</a></div>
            <div className="secondary-button"><div><button type="button" className="btn btn--pill" data-testid={`${id}-text`}>Enter manually</button><label className="visually-hidden" htmlFor={`${id}_text`}>Enter manually</label></div></div>
            <p id="accepted-filetypes" className="file-upload__filetypes">Accepted file types: pdf, doc, docx, txt, rtf</p>
          </div>
        )}
        {!uploading && name && (
          <div className="file-upload__filename">
            <FileIcon />
            <p className="body body__secondary">{name}</p>
            <button type="button" className="icon-button icon-button--sm" aria-label="Remove file"><RemoveIcon /></button>
          </div>
        )}
        {uploading && (
          <div role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="file-upload__progressbar">
            <span style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>
      {shownError && <p id={`${id}-error`} className="helper-text helper-text--error" aria-live="polite">{shownError}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The application form.

type Answers = Record<string, unknown>;

const REQUIRED = ["first_name", "last_name", "email", "phone", "location", "resume", "question_1001", "question_1002", "question_1003", "question_1004", "question_1005"];

function Description({ id, children }: { id: string; children: ReactNode }) {
  return <div className="body body__secondary"><div id={`${id}-description`} className="question-description"><p>{children}</p></div></div>;
}

function ApplicationForm() {
  const [answers, setAnswers] = useState<Answers>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [, setPhoneError] = useState<string | null>(null);

  // On a new set of errors, the page moves the cursor to the first one.
  useEffect(() => {
    const first = document.querySelector('[aria-invalid="true"], [data-error="true"], .helper-text--error');
    if (first instanceof HTMLElement) first.focus();
  }, [errors]);

  // Text answers and dropdowns: from this render's own copy of the answers, as Greenhouse does.
  const setAnswer = (name: string, value: unknown) => setAnswers({ ...answers, [name]: value });
  // A file: a functional update, as Greenhouse does.
  const setFile = (name: string, value: unknown) => {
    setAnswers((current) => ({ ...current, [name]: value, [`${name}_text`]: null }));
    if (config.revalidateOnFile) {
      counters.validations += 1;
      const next: Record<string, string> = {};
      const merged = { ...answers, [name]: value };
      for (const key of REQUIRED) if (merged[key] === undefined || merged[key] === "" || merged[key] === null) next[key] = "This field is required.";
      setErrors(next);
    }
  };
  const setPlace = (place: Place | null) => {
    if (!place) return setAnswers({ ...answers, location: null, latitude: null, longitude: null, country_short_name: null });
    setAnswers({ ...answers, location: place.displayName, latitude: String(place.latitude), longitude: String(place.longitude), country_short_name: place.country_short_name });
  };
  const select = (name: string) => (value: SingleValue<Option>) => {
    counters.selections.push({ id: name, value: value?.value ?? null });
    setAnswer(name, value ? value.value : "");
  };
  const text = (name: string) => (value: string) => setAnswer(name, value);
  const errorFor = (name: string) => errors[name] ?? null;
  const fileName = (name: string) => {
    const value = answers[name] as { name?: string } | null | undefined;
    return value?.name;
  };

  // Turnstile, when on: Cloudflare's script draws into the box and calls back on its own timing.
  const [turnstileComplete, setTurnstileComplete] = useState(false);
  const turnstileBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!config.turnstile) return;
    let wrapper: HTMLDivElement | null = null;
    window.__greenhouseTurnstile = {
      render() {
        const box = turnstileBox.current;
        if (!box || wrapper) return;
        box.style.width = "300px";
        wrapper = document.createElement("div");
        const host = document.createElement("div");
        const frame = document.createElement("iframe");
        frame.src = "about:blank";
        frame.title = "Widget containing a security challenge";
        host.attachShadow({ mode: "closed" }).append(frame);
        const response = document.createElement("input");
        response.type = "hidden";
        response.name = "cf-turnstile-response";
        wrapper.append(host, response);
        box.append(wrapper);
      },
      complete() {
        this.render();
        const response = turnstileBox.current?.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]');
        if (response) response.value = "synthetic-token";
        if (turnstileBox.current) turnstileBox.current.style.height = "65px";
        setTurnstileComplete(true);
      }
    };
  }, []);
  const submitDisabled = config.turnstile && !turnstileComplete;

  const memoYesNo = useMemo(() => YES_NO, []);
  return (
    <form method="get" action="/acmesynthetic/jobs/5000003" id="application-form" className="application--form" onSubmit={(event) => event.preventDefault()}>
      <div className="application--questions">
        <div className="field-wrapper"><TextField id="first_name" label="First Name" required autoComplete="given-name" value={answers.first_name as string} error={errorFor("first_name")} onChange={text("first_name")} /></div>
        <div className="field-wrapper"><TextField id="last_name" label="Last Name" required autoComplete="family-name" value={answers.last_name as string} error={errorFor("last_name")} onChange={text("last_name")} /></div>
        <div className="field-wrapper"><TextField id="email" label="Email" required autoComplete="email" value={answers.email as string} error={errorFor("email")} onChange={text("email")} /></div>
        <div><PhoneField value={answers.phone} onChange={text("phone")} onError={setPhoneError} countryError={errorFor("country")} phoneError={errorFor("phone")} /></div>
        <div className="field-wrapper"><LocationField location={answers.location} onPlace={setPlace} error={errorFor("candidate_location")} /></div>
        <div className="field-wrapper">
          <UploadField id="resume" label="Resume/CV" required errorMessage={errorFor("resume")} fileName={fileName("resume")} onChange={(value) => setFile("resume", value.file ?? null)} />
        </div>
      </div>
      <div className="application--questions">
        <hr />
        <div className="field-wrapper"><TextField id="question_1001" label="LinkedIn Profile" required value={answers.question_1001 as string} error={errorFor("question_1001")} onChange={text("question_1001")} /></div>
        <div className="field-wrapper field-wrapper--multiline">
          <TextField id="question_1002" label="Why do you want to join Acme Synthetic?" required multiline value={answers.question_1002 as string} error={errorFor("question_1002")} onChange={text("question_1002")} />
          <Description id="question_1002">Please share 3-4 sentences on why you want to join Acme Synthetic</Description>
        </div>
        <div className="field-wrapper">
          <TextField id="question_1003" label="From where do you intend to work? " required value={answers.question_1003 as string} error={errorFor("question_1003")} onChange={text("question_1003")} />
          <Description id="question_1003">Please list city and state. (ie: San Francisco, CA)&nbsp;</Description>
        </div>
        <div className="field-wrapper"><SelectField id="question_1004" label="Are you authorized to work in the country for which you applied? " required options={memoYesNo} error={errorFor("question_1004")} onSelect={select("question_1004")} /></div>
        <div className="field-wrapper"><SelectField id="question_1005" label="Have you ever worked for Acme Synthetic before, as an employee or a contractor/consultant? " required options={memoYesNo} error={errorFor("question_1005")} onSelect={select("question_1005")} /></div>
      </div>
      <div className="eeoc__container body">
        <div className="divider" role="separator" />
        <div><h2 className="section-header font-primary">Voluntary Self-Identification</h2></div>
        <div className="eeoc__question__wrapper"><SelectField id="gender" label="Gender" options={[{ label: "Female", value: "1" }, { label: "Male", value: "2" }]} onSelect={select("gender")} /></div>
        <div className="eeoc__question__wrapper"><SelectField id="veteran_status" label="Veteran Status" options={[{ label: "I am not a protected veteran", value: "1" }]} onSelect={select("veteran_status")} /></div>
      </div>
      <div className="application--submit"><button type="submit" className={submitDisabled ? "btn btn--pill btn__disabled" : "btn btn--pill"} disabled={submitDisabled} aria-disabled={submitDisabled ? "true" : "false"} data-submit>Submit application</button></div>
      {config.turnstile && <div className="application--turnstile" ref={turnstileBox} />}
    </form>
  );
}

const mount = document.getElementById("application-root");
if (mount) createRoot(mount).render(createElement(ApplicationForm));
