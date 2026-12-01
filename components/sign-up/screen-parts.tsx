"use client";

import { Loader2, Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** One sign-up screen: the question, its body, and Back / Skip / Continue. */
export type FrameControls = {
  onBack?: () => void;
  onSkip?: () => void;
  skipLabel?: string;
  busy?: boolean;
  error?: string | null;
};

export function ScreenFrame({
  question,
  hint,
  lead,
  children,
  primary,
  onBack,
  onSkip,
  skipLabel = "Skip",
  busy = false,
  error
}: FrameControls & {
  question: string;
  hint?: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
  primary?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [question]);
  return (
    <section className="signup-card" aria-labelledby="signup-question" aria-busy={busy}>
      {lead ? <p className="signup-lead">{lead}</p> : null}
      <h1 id="signup-question" ref={heading} tabIndex={-1}>{question}</h1>
      {hint ? <p className="signup-hint">{hint}</p> : null}
      {children ? <div className="signup-body">{children}</div> : null}
      {error ? <p className="signup-error" role="alert">{error}</p> : null}
      <div className="signup-actions">
        {onBack ? (
          <button type="button" className="signup-link" onClick={onBack} disabled={busy}>Back</button>
        ) : <span />}
        <div className="signup-actions-end">
          {onSkip ? (
            <button type="button" className="signup-link" onClick={onSkip} disabled={busy}>{skipLabel}</button>
          ) : null}
          {primary ? (
            <button
              type="button"
              className="public-button public-button-primary"
              onClick={primary.onClick}
              disabled={busy || primary.disabled}
            >
              {busy ? <Loader2 className="signup-spin" aria-hidden="true" /> : null}
              {primary.label}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export type ChoiceOption<V extends string> = Readonly<{ value: V; label: string }>;

export function asOptions<V extends string>(values: readonly V[]): ChoiceOption<V>[] {
  return values.map((value) => ({ value, label: value }));
}

/** Big tap targets. On a single-choice screen, tapping one answers the question. */
export function SingleChoice<V extends string>({
  options,
  value,
  onChoose,
  disabled
}: {
  options: readonly ChoiceOption<V>[];
  value?: V;
  onChoose: (value: V) => void;
  disabled?: boolean;
}) {
  return (
    <div className="signup-options">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="signup-option"
          aria-pressed={value === option.value}
          onClick={() => onChoose(option.value)}
          disabled={disabled}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function MultiChoice<V extends string>({
  options,
  values,
  onChange,
  max
}: {
  options: readonly ChoiceOption<V>[];
  values: readonly V[];
  onChange: (values: V[]) => void;
  max?: number;
}) {
  function toggle(value: V) {
    if (values.includes(value)) onChange(values.filter((entry) => entry !== value));
    else if (max === undefined || values.length < max) onChange([...values, value]);
  }
  return (
    <>
      <div className="signup-options">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="signup-option"
            aria-pressed={values.includes(option.value)}
            onClick={() => toggle(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {max !== undefined ? (
        <p className="signup-note">Pick up to {max}.</p>
      ) : null}
    </>
  );
}

/** Typed entries shown as chips, with optional one-tap suggestions. Order is kept as entered. */
export function ChipsInput({
  label,
  values,
  onChange,
  suggestions = [],
  placeholder,
  max = 16
}: {
  label: string;
  values: readonly string[];
  onChange: (values: string[]) => void;
  suggestions?: readonly string[];
  placeholder?: string;
  max?: number;
}) {
  const [draft, setDraft] = useState("");
  const has = (value: string) => values.some((entry) => entry.toLowerCase() === value.toLowerCase());
  function add(value: string) {
    const clean = value.trim().replace(/\s+/gu, " ").slice(0, 120);
    if (clean.length < 2 || has(clean) || values.length >= max) return;
    onChange([...values, clean]);
    setDraft("");
  }
  const open = suggestions.filter((suggestion) => !has(suggestion));
  return (
    <div className="signup-chips">
      {values.length ? (
        <ul className="signup-chip-list" aria-label={`Chosen: ${label}`}>
          {values.map((value) => (
            <li key={value} className="signup-chip signup-chip-selected">
              {value}
              <button type="button" aria-label={`Remove ${value}`} onClick={() => onChange(values.filter((entry) => entry !== value))}>
                <X aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="signup-chip-entry">
        <label className="signup-field">
          <span>{label}</span>
          <input
            value={draft}
            placeholder={placeholder}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add(draft);
              }
            }}
          />
        </label>
        <button type="button" className="public-button public-button-secondary signup-add" onClick={() => add(draft)} disabled={draft.trim().length < 2}>
          Add
        </button>
      </div>
      {open.length ? (
        <div className="signup-suggestions" aria-label="Suggestions">
          {open.map((suggestion) => (
            <button key={suggestion} type="button" className="signup-chip" onClick={() => add(suggestion)}>
              <Plus aria-hidden="true" />
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  name,
  type = "text",
  placeholder,
  multiline = false,
  inputMode,
  autoComplete
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  name?: string;
  type?: string;
  placeholder?: string;
  multiline?: boolean;
  inputMode?: "numeric" | "text" | "email" | "tel" | "url";
  autoComplete?: string;
}) {
  return (
    <label className="signup-field">
      <span>{label}</span>
      {multiline ? (
        <textarea name={name} value={value} placeholder={placeholder} rows={5} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          name={name}
          type={type}
          value={value}
          placeholder={placeholder}
          inputMode={inputMode}
          autoComplete={autoComplete}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}
