// The in-page half of tests/browser/react-select-fixtures.ts: real react-select (5.10.2, a
// dev-only dependency) mounted the way Greenhouse's job board mounts it (2026-12). esbuild bundles
// this file into the synthetic page at test time; nothing here is ever served from, or sent to,
// the network. Every label, option and value is synthetic.
//
// What it copies from Greenhouse's own Select wrapper (its public entry bundle, read once with a
// plain GET on 2026-12-03):
// - classNamePrefix "select", className "select-shell", instanceId and inputId = the field id,
//   aria-labelledby "<id>-label", and the field's "<id>-error" appended to aria-describedby;
// - a controlled menuIsOpen: the menu opens on a keyup whose code is not Escape, Tab or Enter
//   (wired on a <div> around the control), toggles on mouseup, closes on blur, on keyup Escape or
//   Tab, and when an option is chosen;
// - no indicator separator; a "Toggle flyout" icon button as the dropdown indicator (hidden for the
//   location search); a "Clear selection" button as the clear indicator;
// - the phone's Country: options "<Country> +<code>" with a flag, the chosen value shown as the
//   flag and "+<code>"; choosing one sets the phone widget's country and focuses the phone input;
//   the phone widget's countrychange sets the Country value.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createRoot } from "react-dom/client";
import Select, {
  components,
  type ControlProps,
  type GroupBase,
  type InputProps,
  type MenuListProps,
  type SingleValue,
  type SingleValueProps
} from "react-select";
import AsyncSelect from "react-select/async";

type Option = { label: string; value: string };

export type ReactSelectFieldConfig = {
  id: string;
  // "fixed": the options are known; "async": they come from a search, late.
  kind: "fixed" | "async";
  options: Option[];
  placeholder?: string;
  required?: boolean;
  searchable?: boolean;
  hideDropdownIndicator?: boolean;
  clearable?: boolean;
  // The value of an option already chosen when the page loads.
  initial?: string | null;
  // The menu renders in a portal at the end of <body>, outside the form.
  portal?: boolean;
  // Async: how long the search takes, in ms.
  delayMs?: number;
  // This long after the menu opens, the page replaces the list element (same id) with these
  // options.
  swapMenuAfterMs?: number;
  swapOptions?: Option[];
  // Greenhouse's controlled menu (default). Without it, react-select manages its own menu.
  greenhouse?: boolean;
  // The Country inside the phone fieldset.
  phoneCountry?: boolean;
};

export type ReactSelectAppConfig = {
  fields: ReactSelectFieldConfig[];
  // Choosing a phone Country focuses the phone input, as Greenhouse's page does.
  countryFocusesPhone?: boolean;
};

type Counters = {
  pageFocusCalls: number;
  selections: Array<{ id: string; value: string | null }>;
  menuSwaps: number;
};

declare global {
  interface Window {
    __reactSelectApp: ReactSelectAppConfig;
    __reactSelectCounters: Counters;
    __setPhoneCountry?: (iso2: string, name: string) => void;
  }
}

const counters: Counters = { pageFocusCalls: 0, selections: [], menuSwaps: 0 };
window.__reactSelectCounters = counters;

// Greenhouse's Control: the control inside a <div> that carries the wrapper's keyup and mouseup.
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

function ClearSelection(props: { innerProps: Record<string, unknown>; clearValue: () => void }) {
  const { ref: _ref, ...rest } = props.innerProps as { ref?: unknown };
  void _ref;
  return (
    <div {...rest} aria-hidden={false} onKeyDown={(event) => { if (event.key === "Enter") props.clearValue(); }}>
      <button type="button" className="icon-button" aria-label="Clear selection" data-testid="clear-selection" onClick={(event) => event.preventDefault()}>&times;</button>
    </div>
  );
}

function Flag({ iso2 }: { iso2: string }) {
  return <div className={`iti__flag iti__${iso2}`} />;
}

const DIAL_CODES: Record<string, string> = { us: "1", ca: "1", gb: "44", ie: "353", de: "49", in: "91", au: "61", um: "1" };

function countryOptionLabel(option: Option) {
  return <><Flag iso2={option.value} />{option.label}</>;
}

function CountryValue(props: SingleValueProps<Option, false, GroupBase<Option>>) {
  return (
    <components.SingleValue {...props}>
      <Flag iso2={props.data.value} />
      <span>+{DIAL_CODES[props.data.value] ?? "0"}</span>
    </components.SingleValue>
  );
}

// The list element, re-created (same id, new element) each time the page swaps the menu.
function swappableMenuList(swapKey: number) {
  return function SwappableMenuList(props: MenuListProps<Option, false, GroupBase<Option>>) {
    return <components.MenuList key={swapKey} {...props} />;
  };
}

function GreenhouseSelect({ field }: { field: ReactSelectFieldConfig }) {
  const findOption = (value: string | null | undefined) =>
    value ? field.options.find((option) => option.value === value) ?? null : null;
  const [selected, setSelected] = useState<Option | null>(findOption(field.initial));
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[]>(field.options);
  const [swapKey, setSwapKey] = useState(0);
  const shell = useRef<HTMLDivElement>(null);
  const greenhouse = field.greenhouse ?? true;

  // Greenhouse appends the field's error id to the input's aria-describedby after every render.
  useEffect(() => {
    const input = shell.current?.querySelector("input[aria-errormessage]");
    if (!input) return;
    const error = input.getAttribute("aria-errormessage") ?? "";
    const described = input.getAttribute("aria-describedby") ?? "";
    if (!described.split(" ").includes(error)) input.setAttribute("aria-describedby", `${described} ${error}`.trim());
  });

  // The phone widget's countrychange sets the Country value (not through onChange).
  useEffect(() => {
    if (!field.phoneCountry) return;
    window.__setPhoneCountry = (iso2: string, name: string) => setSelected({ value: iso2, label: name });
  }, [field.phoneCountry]);

  // The page swaps the open menu's list for a fresh element holding other options.
  const menuOpen = greenhouse ? open : undefined;
  useEffect(() => {
    if (!(menuOpen ?? true) || field.swapMenuAfterMs === undefined || swapKey > 0) return;
    const timer = setTimeout(() => {
      counters.menuSwaps += 1;
      setSwapKey(1);
      if (field.swapOptions) setOptions(field.swapOptions);
    }, field.swapMenuAfterMs);
    return () => clearTimeout(timer);
  }, [menuOpen, field.swapMenuAfterMs, field.swapOptions, swapKey]);

  const onSelect = useCallback((value: SingleValue<Option>) => {
    setSelected(value);
    if (greenhouse) setOpen(false);
    counters.selections.push({ id: field.id, value: value?.value ?? null });
    if (field.phoneCountry && value) {
      const phone = document.getElementById("phone");
      const flag = document.querySelector(".iti__selected-country");
      flag?.setAttribute("title", value.label);
      if (window.__reactSelectApp.countryFocusesPhone && phone instanceof HTMLInputElement) {
        counters.pageFocusCalls += 1;
        phone.focus();
      }
    }
  }, [field.id, field.phoneCountry, greenhouse]);

  const loadOptions = useCallback((query: string) => new Promise<Option[]>((resolve) => {
    const wanted = query.trim().toLowerCase();
    setTimeout(() => resolve(wanted ? field.options.filter((option) => option.label.toLowerCase().startsWith(wanted)) : []), field.delayMs ?? 400);
  }), [field.options, field.delayMs]);

  const selectComponents = {
    IndicatorSeparator: () => null,
    DropdownIndicator: field.hideDropdownIndicator ? () => null : ToggleFlyout,
    ClearIndicator: ClearSelection as never,
    Input: GreenhouseInput,
    ...(greenhouse ? { Control: GreenhouseControl } : {}),
    ...(field.phoneCountry ? { SingleValue: CountryValue } : {}),
    ...(field.swapMenuAfterMs !== undefined ? { MenuList: swappableMenuList(swapKey) } : {}),
    ...(field.kind === "async" ? { NoOptionsMessage: () => null } : {})
  };
  const common = {
    instanceId: field.id,
    inputId: field.id,
    required: field.required ?? true,
    "aria-labelledby": `${field.id}-label`,
    "aria-errormessage": `${field.id}-error`,
    "aria-invalid": false,
    className: "select-shell",
    classNamePrefix: "select",
    value: selected,
    onChange: onSelect,
    isClearable: field.clearable ?? false,
    isSearchable: field.searchable ?? true,
    placeholder: field.placeholder ?? "Select...",
    components: selectComponents,
    styles: { menu: (base: object) => ({ ...base, zIndex: 9999, margin: 0 }) },
    ...(field.portal ? { menuPortalTarget: document.body } : {}),
    ...(field.phoneCountry ? { formatOptionLabel: countryOptionLabel } : {}),
    ...(greenhouse
      ? {
          menuIsOpen: open,
          onKeyUp: (event: ReactKeyboardEvent) => {
            if (event.code === "Escape" || event.code === "Tab") setOpen(false);
            else if (event.code !== "Enter") setOpen(true);
          },
          onBlur: () => setOpen(false),
          onMouseUp: () => setOpen((current) => !current)
        }
      : {})
  };
  return (
    <div className="select-shell-host" ref={shell}>
      {field.kind === "async"
        ? <AsyncSelect<Option, false> {...common} loadOptions={loadOptions} cacheOptions={false} defaultOptions={false} />
        : <Select<Option, false> {...common} options={options} />}
    </div>
  );
}

for (const field of window.__reactSelectApp.fields) {
  const mount = document.querySelector(`[data-react-select="${field.id}"]`);
  if (mount) createRoot(mount).render(<GreenhouseSelect field={field} />);
}
