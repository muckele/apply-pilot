"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Save } from "lucide-react";

import { PrimaryButton } from "@/components/ui";
import type {
  ApplicationDetailKey,
  ApplicationDetailStatus,
  ApplicationDetailView,
  ApplicationDetailsView
} from "@/lib/application-details";
import type {
  PlaceKey,
  PlaceStatus,
  PlaceView,
  WorkAnswerStatus,
  WorkEligibilityView,
  YesNo
} from "@/lib/application-details-answers";
import {
  countryInQuestion,
  SPONSORSHIP_OPTIONS,
  WORK_AUTH_COUNTRIES,
  WORK_AUTH_OPTIONS,
  type WorkAuthCountry
} from "@/lib/sign-up/answers";
import { sponsorshipEntry, workAuthorizationEntry } from "@/lib/sign-up/vault";

type Values = Record<ApplicationDetailKey, string>;
type PlaceValues = Record<PlaceKey, string>;
type WorkQuestion = "authorized" | "sponsorship";
type WorkChoices = Partial<Record<WorkAuthCountry, Partial<Record<WorkQuestion, YesNo | null>>>>;
type StatusCopy = { text: string; tone: string };

function valuesOf(details: ApplicationDetailsView): Values {
  return Object.fromEntries(details.fields.map((field) => [field.key, field.value])) as Values;
}

function placeValuesOf(place: PlaceView): PlaceValues {
  return Object.fromEntries(place.fields.map((field) => [field.key, field.value])) as PlaceValues;
}

function choicesOf(work: WorkEligibilityView): WorkChoices {
  return Object.fromEntries(
    work.countries.map((entry) => [entry.country, { authorized: entry.authorized.answer, sponsorship: entry.sponsorship.answer }])
  ) as WorkChoices;
}

const SAVED = { text: "Fill uses this", tone: "text-emerald-700" };
const TURNED_OFF = { text: "Saved but turned off for Fill — save to use it", tone: "text-amber-700" };
const NOT_SAVED = { text: "Not saved yet", tone: "text-amber-700" };

const STATUS_COPY: Record<ApplicationDetailStatus, StatusCopy> = {
  CONFIRMED: SAVED,
  FROM_RESUME: { text: "From your résumé — save to confirm", tone: "text-amber-700" },
  NOT_USED: TURNED_OFF,
  DUPLICATE: { text: "Saved more than once — save to keep one", tone: "text-amber-700" },
  MISSING: { text: "Not added", tone: "text-slate-500" }
};

const PLACE_STATUS_COPY: Record<PlaceStatus, StatusCopy> = {
  CONFIRMED: SAVED,
  FROM_PROFILE: { text: "From your profile — save to confirm", tone: "text-amber-700" },
  FROM_RESUME: STATUS_COPY.FROM_RESUME,
  NOT_USED: TURNED_OFF,
  MISSING: STATUS_COPY.MISSING
};

const WORK_STATUS_COPY: Record<WorkAnswerStatus, StatusCopy> = {
  CONFIRMED: SAVED,
  NOT_USED: TURNED_OFF,
  OTHER: { text: "Saved in your own words — choose Yes or No to replace it", tone: "text-slate-500" },
  MISSING: { text: "Not answered yet", tone: "text-slate-500" }
};

function statusFor(field: ApplicationDetailView, value: string): StatusCopy {
  if (value.trim() !== field.value.trim()) return NOT_SAVED;
  if (field.status === "MISSING" && field.importance === "required") {
    return { text: "Missing — forms ask for this", tone: "text-rose-700" };
  }
  return STATUS_COPY[field.status];
}

// The sign-up's own questions and options, word for word.
const WORK_QUESTIONS: ReadonlyArray<{ key: WorkQuestion; question: (country: WorkAuthCountry) => string; options: readonly YesNo[] }> = [
  { key: "authorized", question: (country) => workAuthorizationEntry(country).question, options: WORK_AUTH_OPTIONS },
  { key: "sponsorship", question: (country) => sponsorshipEntry(country).question, options: SPONSORSHIP_OPTIONS }
];

const slug = (country: string) => country.toLowerCase().replace(/[^a-z]+/g, "-");

// One line, in words, of what is saved for a country (2026-12-04): "You said: authorized to work in
// the United States — Yes; need sponsorship — Yes." Only saved answers, never a choice not yet saved.
function savedWorkSummary(work: WorkEligibilityView, country: WorkAuthCountry): string | null {
  const saved = work.countries.find((entry) => entry.country === country);
  const authorized = saved?.authorized.answer ?? null;
  const sponsorship = saved?.sponsorship.answer ?? null;
  const place = countryInQuestion(country);
  if (authorized && sponsorship) return `You said: authorized to work in ${place} — ${authorized}; need sponsorship — ${sponsorship}.`;
  if (authorized) return `You said: authorized to work in ${place} — ${authorized}.`;
  if (sponsorship) return `You said: need sponsorship to work in ${place} — ${sponsorship}.`;
  return null;
}

const inputClass =
  "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export function ApplicationDetailsForm({
  initialDetails,
  initialPlace,
  initialWorkEligibility
}: {
  initialDetails: ApplicationDetailsView;
  initialPlace: PlaceView;
  initialWorkEligibility: WorkEligibilityView;
}) {
  const [details, setDetails] = useState(initialDetails);
  const [values, setValues] = useState<Values>(() => valuesOf(initialDetails));
  const [place, setPlace] = useState(initialPlace);
  const [placeValues, setPlaceValues] = useState<PlaceValues>(() => placeValuesOf(initialPlace));
  const [work, setWork] = useState(initialWorkEligibility);
  const [countries, setCountries] = useState<WorkAuthCountry[]>(() => initialWorkEligibility.countries.map((entry) => entry.country));
  const [choices, setChoices] = useState<WorkChoices>(() => choicesOf(initialWorkEligibility));
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const total = details.fields.length;
  const otherCountries = WORK_AUTH_COUNTRIES.filter((country) => !countries.includes(country));

  function workStatus(country: WorkAuthCountry, question: WorkQuestion): StatusCopy {
    const saved = work.countries.find((entry) => entry.country === country)?.[question] ?? { answer: null, status: "MISSING" as const };
    if ((choices[country]?.[question] ?? null) !== saved.answer) return NOT_SAVED;
    return WORK_STATUS_COPY[saved.status];
  }

  async function save() {
    setSaving(true);
    setResult(null);
    // Only the questions answered: one left blank is never written or turned off.
    const workEligibility = countries
      .map((country) => {
        const { authorized, sponsorship } = choices[country] ?? {};
        return { country, ...(authorized ? { authorized } : {}), ...(sponsorship ? { sponsorship } : {}) };
      })
      .filter((entry) => "authorized" in entry || "sponsorship" in entry);
    try {
      const response = await fetch("/api/application-details", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, place: placeValues, workEligibility })
      });
      const body = (await response.json().catch(() => null)) as
        | { details?: ApplicationDetailsView; place?: PlaceView; workEligibility?: WorkEligibilityView; error?: string }
        | null;
      if (!response.ok || !body?.details || !body.place || !body.workEligibility) {
        setResult({ ok: false, message: body?.error ?? "Your details could not be saved. Try again." });
        return;
      }
      setDetails(body.details);
      setValues(valuesOf(body.details));
      setPlace(body.place);
      setPlaceValues(placeValuesOf(body.place));
      setWork(body.workEligibility);
      setCountries(body.workEligibility.countries.map((entry) => entry.country));
      setChoices(choicesOf(body.workEligibility));
      setResult({ ok: true, message: "Saved. Fill will use these details on your next application." });
    } catch {
      setResult({ ok: false, message: "Your details could not be saved. Check your connection and try again." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5 p-5">
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700" data-summary>
        <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden />
        <span>
          {details.confirmedCount} of {total} details confirmed for Fill.
        </span>
      </div>

      {details.missingRequired.length > 0 ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-missing role="status">
          Most application forms ask for your {details.missingRequired.join(", ")}. Add{" "}
          {details.missingRequired.length === 1 ? "it" : "them"} below so you don&apos;t have to type{" "}
          {details.missingRequired.length === 1 ? "it" : "them"} on every form.
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        {details.fields.map((field) => {
          const status = statusFor(field, values[field.key]);
          return (
            <label key={field.key} className="block text-sm font-medium text-slate-700">
              {field.label}
              {field.importance === "optional" ? <span className="font-normal text-slate-500"> (optional)</span> : null}
              <input
                name={field.key}
                type={field.inputType}
                value={values[field.key]}
                placeholder={field.placeholder}
                autoComplete="off"
                onChange={(event) => {
                  const value = event.target.value;
                  setValues((current) => ({ ...current, [field.key]: value }));
                  setResult(null);
                }}
                className={inputClass}
              />
              <span className={`mt-1 block text-xs font-normal ${status.tone}`} data-status-for={field.key}>
                {status.text}
              </span>
            </label>
          );
        })}
      </div>

      <section id="location" aria-labelledby="location-heading" className="scroll-mt-24 space-y-3 border-t border-slate-100 pt-5">
        <div>
          <h3 id="location-heading" className="text-sm font-semibold text-slate-950">Where you live</h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Forms ask for your city, country, and where you&apos;ll work from.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {place.fields.map((field) => {
            const status = placeValues[field.key].trim() !== field.value.trim() ? NOT_SAVED : PLACE_STATUS_COPY[field.status];
            return (
              <label key={field.key} className="block text-sm font-medium text-slate-700">
                {field.label}
                <input
                  name={field.key}
                  type="text"
                  value={placeValues[field.key]}
                  autoComplete="off"
                  onChange={(event) => {
                    const value = event.target.value;
                    setPlaceValues((current) => ({ ...current, [field.key]: value }));
                    setResult(null);
                  }}
                  className={inputClass}
                />
                <span className={`mt-1 block text-xs font-normal ${status.tone}`} data-status-for={field.key}>
                  {status.text}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section id="work-eligibility" aria-labelledby="work-eligibility-heading" className="scroll-mt-24 space-y-3 border-t border-slate-100 pt-5">
        <div>
          <h3 id="work-eligibility-heading" className="text-sm font-semibold text-slate-950">Work eligibility</h3>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Your own answers, saved exactly as you choose them and never sent to AI. Fill uses each country&apos;s answers only for
            questions about that country.
          </p>
        </div>
        {countries.map((country) => {
          const summary = savedWorkSummary(work, country);
          return (
            <div key={country} data-work-country={country} className="space-y-3 rounded-lg border border-slate-200 p-4">
              {WORK_QUESTIONS.map(({ key, question, options }) => {
                const name = `${key}-${slug(country)}`;
                const status = workStatus(country, key);
                return (
                  <fieldset key={key}>
                    <legend className="text-sm font-medium text-slate-700">{question(country)}</legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {options.map((option) => (
                        <label key={option} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
                          <input
                            type="radio"
                            name={name}
                            value={option}
                            checked={choices[country]?.[key] === option}
                            onChange={() => {
                              setChoices((current) => ({ ...current, [country]: { ...current[country], [key]: option } }));
                              setResult(null);
                            }}
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                    <span className={`mt-1 block text-xs font-normal ${status.tone}`} data-status-for={name}>
                      {status.text}
                    </span>
                  </fieldset>
                );
              })}
              {summary ? (
                <p className="text-xs text-slate-600" data-work-summary>
                  {summary}
                </p>
              ) : null}
            </div>
          );
        })}
        {otherCountries.length > 0 ? (
          <label className="block text-sm font-medium text-slate-700 md:w-1/2">
            Answer for another country
            <select
              name="add-country"
              value=""
              onChange={(event) => {
                const country = otherCountries.find((entry) => entry === event.target.value);
                if (country) setCountries((current) => [...current, country]);
              }}
              className={inputClass}
            >
              <option value="">Add a country…</option>
              {otherCountries.map((country) => (
                <option key={country} value={country}>{country}</option>
              ))}
            </select>
          </label>
        ) : null}
      </section>

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
        <PrimaryButton type="button" data-action="save" onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Save className="mr-2 h-4 w-4" aria-hidden />}
          Save and use for Fill
        </PrimaryButton>
        <p
          className={`text-sm ${result?.ok === false ? "text-rose-700" : "text-slate-600"}`}
          data-save-status
          role="status"
        >
          {result?.message ??
            "Saving confirms these are yours. Fill types these into matching fields for you to review. Nothing is ever submitted for you."}
        </p>
      </div>
    </div>
  );
}
