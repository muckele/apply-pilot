"use client";

import { useMemo, useState } from "react";
import { Loader2, Save } from "lucide-react";

import { PrimaryButton, SecondaryButton } from "@/components/ui";
import { splitListInput } from "@/lib/profile/list-input";
import {
  LEVEL_OPTIONS,
  MAX_PRIORITIES,
  PAIN_POINT_OPTIONS,
  PRIORITY_OPTIONS,
  SEARCH_STATUS_OPTIONS,
  WORK_STATUS_OPTIONS
} from "@/lib/sign-up/answers";

export type ProfileSettingsData = {
  name: string;
  email: string;
  location: string;
  careerGoals: string;
  preferredRoles: string[];
  preferredLocations: string[];
  remotePreference: "REMOTE" | "HYBRID" | "ONSITE" | "FLEXIBLE";
  salaryTargetMin: number | null;
  salaryTargetMax: number | null;
  industriesOfInterest: string[];
  dealBreakers: string[];
  skillsToEmphasize: string[];
  skillsNotToExaggerate: string[];
  workAuthorizationNotes: string;
  availabilityNotes: string;
  preferredResumeTone: string;
  // The sign-up's own answers; "" when not answered.
  employmentStatus: string;
  searchStatus: string;
  nextMovePriorities: string[];
  experienceLevel: string;
  applicationPainPoints: string[];
};

type FormState = Omit<
  ProfileSettingsData,
  | "preferredRoles"
  | "preferredLocations"
  | "industriesOfInterest"
  | "dealBreakers"
  | "skillsToEmphasize"
  | "skillsNotToExaggerate"
> & {
  preferredRoles: string;
  preferredLocations: string;
  industriesOfInterest: string;
  dealBreakers: string;
  skillsToEmphasize: string;
  skillsNotToExaggerate: string;
};

function toLines(values: string[]) {
  return values.join("\n");
}

function toNumberOrNull(value: string | number | null) {
  if (value === null || value === "") {
    return null;
  }

  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function fieldClass(className = "") {
  return `mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100 ${className}`;
}

function labelClass() {
  return "block text-sm font-medium text-slate-700";
}

export function ProfileSettingsForm({ initialProfile }: { initialProfile: ProfileSettingsData }) {
  const initialState = useMemo<FormState>(
    () => ({
      ...initialProfile,
      preferredRoles: toLines(initialProfile.preferredRoles),
      preferredLocations: toLines(initialProfile.preferredLocations),
      industriesOfInterest: toLines(initialProfile.industriesOfInterest),
      dealBreakers: toLines(initialProfile.dealBreakers),
      skillsToEmphasize: toLines(initialProfile.skillsToEmphasize),
      skillsNotToExaggerate: toLines(initialProfile.skillsNotToExaggerate)
    }),
    [initialProfile]
  );
  const [form, setForm] = useState<FormState>(initialState);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");

  function updateField<Field extends keyof FormState>(field: Field, value: FormState[Field]) {
    setForm((current) => ({ ...current, [field]: value }));
    setStatus("idle");
    setMessage("");
  }

  async function saveProfile() {
    setStatus("saving");
    setMessage("");

    const payload = {
      name: form.name || null,
      location: form.location,
      careerGoals: form.careerGoals || null,
      preferredRoles: splitListInput(form.preferredRoles, "commas"),
      preferredLocations: splitListInput(form.preferredLocations, "lines"),
      remotePreference: form.remotePreference,
      salaryTargetMin: toNumberOrNull(form.salaryTargetMin),
      salaryTargetMax: toNumberOrNull(form.salaryTargetMax),
      industriesOfInterest: splitListInput(form.industriesOfInterest, "commas"),
      dealBreakers: splitListInput(form.dealBreakers, "commas"),
      skillsToEmphasize: splitListInput(form.skillsToEmphasize, "commas"),
      skillsNotToExaggerate: splitListInput(form.skillsNotToExaggerate, "commas"),
      workAuthorizationNotes: form.workAuthorizationNotes || null,
      availabilityNotes: form.availabilityNotes || null,
      preferredResumeTone: form.preferredResumeTone,
      employmentStatus: form.employmentStatus || null,
      searchStatus: form.searchStatus || null,
      nextMovePriorities: form.nextMovePriorities,
      experienceLevel: form.experienceLevel || null,
      applicationPainPoints: form.applicationPainPoints
    };

    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const error = (await response.json().catch(() => null)) as { error?: string } | null;
      setStatus("error");
      setMessage(error?.error ?? "Profile could not be saved.");
      return;
    }

    setStatus("saved");
    setMessage("Profile saved. Future matching and document drafts will use these preferences.");
  }

  return (
    <div className="space-y-6 p-5">
      <div className="grid gap-4 md:grid-cols-2">
        <label className={labelClass()}>
          Name
          <input
            value={form.name}
            onChange={(event) => updateField("name", event.target.value)}
            className={fieldClass()}
          />
        </label>
        <label className={labelClass()}>
          Sign-in email
          <input readOnly value={form.email} className={fieldClass("bg-slate-50 text-slate-500")} />
        </label>
        <label className={labelClass()}>
          Location
          <input
            value={form.location}
            onChange={(event) => updateField("location", event.target.value)}
            placeholder="Los Angeles, CA"
            className={fieldClass()}
          />
        </label>
        <label className={labelClass()}>
          Work style
          <select
            value={form.remotePreference}
            onChange={(event) => updateField("remotePreference", event.target.value as FormState["remotePreference"])}
            className={fieldClass()}
          >
            <option value="FLEXIBLE">Flexible</option>
            <option value="REMOTE">Remote</option>
            <option value="HYBRID">Hybrid</option>
            <option value="ONSITE">On-site</option>
          </select>
        </label>
      </div>

      <label className={labelClass()}>
        Career goals
        <textarea
          rows={4}
          value={form.careerGoals}
          onChange={(event) => updateField("careerGoals", event.target.value)}
          className={fieldClass("leading-6")}
        />
      </label>

      <div className="grid gap-4 md:grid-cols-2">
        <label className={labelClass()}>
          Preferred roles
          <span className="ml-1 font-normal text-slate-500">Separate with commas or new lines.</span>
          <textarea
            rows={6}
            value={form.preferredRoles}
            onChange={(event) => updateField("preferredRoles", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
        <label className={labelClass()}>
          Preferred locations
          <span className="ml-1 font-normal text-slate-500">One per line, e.g. New York, NY or Remote.</span>
          <textarea
            rows={6}
            value={form.preferredLocations}
            onChange={(event) => updateField("preferredLocations", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className={labelClass()}>
          Salary minimum
          <input
            type="number"
            min={0}
            step={1000}
            value={form.salaryTargetMin ?? ""}
            onChange={(event) => updateField("salaryTargetMin", toNumberOrNull(event.target.value))}
            className={fieldClass()}
          />
        </label>
        <label className={labelClass()}>
          Salary maximum
          <input
            type="number"
            min={0}
            step={1000}
            value={form.salaryTargetMax ?? ""}
            onChange={(event) => updateField("salaryTargetMax", toNumberOrNull(event.target.value))}
            className={fieldClass()}
          />
        </label>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <label className={labelClass()}>
          Industries of interest
          <span className="ml-1 font-normal text-slate-500">Separate with commas or new lines.</span>
          <textarea
            rows={5}
            value={form.industriesOfInterest}
            onChange={(event) => updateField("industriesOfInterest", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
        <label className={labelClass()}>
          Deal-breakers
          <span className="ml-1 font-normal text-slate-500">Separate with commas or new lines.</span>
          <textarea
            rows={5}
            value={form.dealBreakers}
            onChange={(event) => updateField("dealBreakers", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <label className={labelClass()}>
          Skills to emphasize
          <span className="ml-1 font-normal text-slate-500">Separate with commas or new lines.</span>
          <textarea
            rows={6}
            value={form.skillsToEmphasize}
            onChange={(event) => updateField("skillsToEmphasize", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
        <label className={labelClass()}>
          Skills not to exaggerate
          <span className="ml-1 font-normal text-slate-500">Separate with commas or new lines.</span>
          <textarea
            rows={6}
            value={form.skillsNotToExaggerate}
            onChange={(event) => updateField("skillsNotToExaggerate", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className={labelClass()}>
          Work authorization notes
          <textarea
            rows={4}
            value={form.workAuthorizationNotes}
            onChange={(event) => updateField("workAuthorizationNotes", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
        <label className={labelClass()}>
          Availability notes
          <textarea
            rows={4}
            value={form.availabilityNotes}
            onChange={(event) => updateField("availabilityNotes", event.target.value)}
            className={fieldClass("leading-6")}
          />
        </label>
      </div>

      <label className={labelClass()}>
        Preferred resume tone
        <input
          value={form.preferredResumeTone}
          onChange={(event) => updateField("preferredResumeTone", event.target.value)}
          className={fieldClass()}
        />
      </label>

      <fieldset className="space-y-4 border-t border-slate-200 pt-5">
        <legend className="text-sm font-semibold text-slate-900">Your sign-up answers</legend>
        <div className="grid gap-4 md:grid-cols-3">
          <label className={labelClass()}>
            Work status
            <select value={form.employmentStatus} onChange={(event) => updateField("employmentStatus", event.target.value)} className={fieldClass()}>
              <option value="">Not answered</option>
              {WORK_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            Job search
            <select value={form.searchStatus} onChange={(event) => updateField("searchStatus", event.target.value)} className={fieldClass()}>
              <option value="">Not answered</option>
              {SEARCH_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <label className={labelClass()}>
            Level
            <select value={form.experienceLevel} onChange={(event) => updateField("experienceLevel", event.target.value)} className={fieldClass()}>
              <option value="">Not answered</option>
              {LEVEL_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        </div>
        <CheckboxGroup
          label={`Next move (up to ${MAX_PRIORITIES})`}
          options={PRIORITY_OPTIONS}
          values={form.nextMovePriorities}
          max={MAX_PRIORITIES}
          onChange={(values) => updateField("nextMovePriorities", values)}
        />
        <CheckboxGroup
          label="What slows your applications down"
          options={PAIN_POINT_OPTIONS}
          values={form.applicationPainPoints}
          onChange={(values) => updateField("applicationPainPoints", values)}
        />
        <a href="/signup?again=1" className="inline-block text-sm font-medium text-brand-700 hover:underline">
          Go through the sign-up questions again
        </a>
      </fieldset>

      <div className="flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
        <p
          className={`min-h-5 text-sm ${
            status === "error" ? "text-red-700" : status === "saved" ? "text-emerald-700" : "text-slate-500"
          }`}
        >
          {message}
        </p>
        <div className="flex gap-2">
          <SecondaryButton type="button" onClick={() => setForm(initialState)} disabled={status === "saving"}>
            Reset
          </SecondaryButton>
          <PrimaryButton type="button" onClick={saveProfile} disabled={status === "saving"}>
            {status === "saving" ? <Loader2 className="mr-2 animate-spin" size={15} /> : <Save className="mr-2" size={15} />}
            Save profile
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}

function CheckboxGroup({
  label,
  options,
  values,
  onChange,
  max
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  values: string[];
  onChange: (values: string[]) => void;
  max?: number;
}) {
  return (
    <div>
      <p className={labelClass()}>{label}</p>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
        {options.map((option) => {
          const checked = values.includes(option.value);
          return (
            <label key={option.value} className="inline-flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && max !== undefined && values.length >= max}
                onChange={(event) =>
                  onChange(event.target.checked ? [...values, option.value] : values.filter((value) => value !== option.value))
                }
              />
              {option.label}
            </label>
          );
        })}
      </div>
    </div>
  );
}
