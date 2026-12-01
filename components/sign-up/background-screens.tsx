"use client";

import { useRef, useState } from "react";

import { ChipsInput, ScreenFrame, SingleChoice, TextField, type FrameControls } from "@/components/sign-up/screen-parts";
import type { ApplicationDetailKey, ApplicationDetailsView } from "@/lib/application-details";
import { fetchWithAiCostConfirmation } from "@/lib/ai/browser-request";
import { LEVEL_OPTIONS, type ExperienceLevel, type SignUpAnswers } from "@/lib/sign-up/answers";
import {
  composeResumeText,
  levelForYears,
  suggestSkills,
  type BuilderEducation,
  type BuilderJob,
  type ResumeBuilderAnswers
} from "@/lib/sign-up/resume-builder";
import type { ResumeSummary } from "@/lib/sign-up/store";

/** Chapter 3, "Your background": the résumé (upload, keep or build), contact details, experience. */

export type ParseResult = { ok: true } | { ok: false; error: string };

// The existing master-résumé parse, with its AI cost and data question. Nothing new is sent to AI.
export async function parseMasterResume(source: { file: File } | { text: string }): Promise<ParseResult> {
  const form = new FormData();
  form.set("submissionId", crypto.randomUUID());
  form.set("title", "Master Resume");
  form.set("isMaster", "true");
  if ("file" in source) form.set("file", source.file);
  else form.set("pastedText", source.text);
  try {
    const response = await fetchWithAiCostConfirmation("/api/resumes/parse", { method: "POST", body: form });
    if (response.ok) return { ok: true };
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    return { ok: false, error: typeof body?.error === "string" ? body.error : "Your résumé couldn't be read." };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error && /canceled before any provider charge/iu.test(error.message)
        ? error.message
        : "We couldn't confirm whether your résumé was read. Check the Résumés page before trying again."
    };
  }
}

export function ResumeForkScreen({
  hasResume,
  onChoose,
  controls
}: {
  hasResume: boolean;
  onChoose: (choice: "keep" | "upload" | "build") => void;
  controls: FrameControls;
}) {
  const options = [
    ...(hasResume ? [{ value: "keep" as const, label: "Keep my current résumé" }] : []),
    { value: "upload" as const, label: "I have one" },
    { value: "build" as const, label: "I don't, help me build it" }
  ];
  return (
    <ScreenFrame {...controls} question="Got a résumé?">
      <SingleChoice options={options} onChoose={onChoose} />
    </ScreenFrame>
  );
}

function ResumeSummaryView({ resume }: { resume: ResumeSummary }) {
  return (
    <div className="signup-summary">
      {resume.jobs.length ? (
        <section>
          <h2>Experience</h2>
          <ul>
            {resume.jobs.map((job, index) => (
              <li key={`${index}-${job.title}`}>{[job.title, job.company, job.dates].filter(Boolean).join(" · ")}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {resume.education.length ? (
        <section>
          <h2>Education</h2>
          <ul>{resume.education.map((entry) => <li key={entry}>{entry}</li>)}</ul>
        </section>
      ) : null}
      {resume.skills.length ? (
        <section>
          <h2>Skills</h2>
          <p>{resume.skills.join(", ")}</p>
        </section>
      ) : null}
    </div>
  );
}

export function ResumeUploadScreen({
  showSaved,
  resume,
  onParsed,
  onBuildInstead,
  onUploadAnother,
  onContinue,
  controls
}: {
  showSaved: boolean;
  resume: ResumeSummary | null;
  onParsed: () => Promise<void>;
  onBuildInstead: () => void;
  onUploadAnother: () => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (showSaved && resume) {
    return (
      <ScreenFrame
        {...controls}
        onSkip={undefined}
        question="Here's what we read"
        hint="Check it's you. Apply Pilot tailors each résumé from what's here and never invents a fact."
        primary={{ label: "Looks right", onClick: onContinue }}
      >
        <ResumeSummaryView resume={resume} />
        <button type="button" className="signup-link" onClick={onUploadAnother}>Upload a different one</button>
      </ScreenFrame>
    );
  }

  async function read() {
    const chosen = fileFrom(fileInput.current);
    if (!chosen) {
      setError("Choose a PDF, Word or text file first.");
      return;
    }
    setReading(true);
    setError(null);
    const result = await parseMasterResume({ file: chosen });
    if (result.ok) {
      await onParsed();
    } else {
      setError(result.error);
    }
    setReading(false);
  }

  return (
    <ScreenFrame
      {...controls}
      question="Upload your résumé"
      hint="We'll fill in the rest. PDF, Word or text."
      busy={reading}
      error={error}
      primary={{ label: "Read my résumé", onClick: () => void read() }}
    >
      <label className="signup-field">
        <span>Résumé file</span>
        <input ref={fileInput} name="resume" type="file" accept=".pdf,.docx,.txt" onChange={() => setError(null)} />
      </label>
      {error ? <button type="button" className="signup-link" onClick={onBuildInstead}>Build it instead</button> : null}
    </ScreenFrame>
  );
}

function fileFrom(input: HTMLInputElement | null): File | null {
  const files = input?.files;
  return files && files.length ? files[0] : null;
}

const EMPTY_JOB: BuilderJob = { title: "", company: "", start: "", end: "", current: false, did: "" };

export function BuildJobScreen({
  job,
  first,
  onChange,
  onContinue,
  controls
}: {
  job: BuilderJob | undefined;
  first: boolean;
  onChange: (job: BuilderJob) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  const value = job ?? EMPTY_JOB;
  const set = (patch: Partial<BuilderJob>) => onChange({ ...value, ...patch });
  return (
    <ScreenFrame
      {...controls}
      question={first ? "What's your most recent job?" : "Add an earlier job"}
      hint="Any job counts: part-time, internships, volunteering."
      primary={{ label: "Continue", onClick: onContinue, disabled: !value.title.trim() }}
    >
      <TextField label="Job title" name="title" value={value.title} onChange={(title) => set({ title })} />
      <TextField label="Company or organization" name="company" value={value.company} onChange={(company) => set({ company })} />
      <div className="signup-row">
        <TextField label="Started" name="start" placeholder="e.g. 2023 or Mar 2023" value={value.start} onChange={(start) => set({ start })} />
        {value.current ? null : (
          <TextField label="Ended" name="end" placeholder="e.g. 2024" value={value.end} onChange={(end) => set({ end })} />
        )}
      </div>
      <label className="signup-check">
        <input type="checkbox" name="current" checked={value.current} onChange={(event) => set({ current: event.target.checked, end: "" })} />
        <span>I still work here</span>
      </label>
    </ScreenFrame>
  );
}

export function BuildDidScreen({
  job,
  onChange,
  onContinue,
  controls
}: {
  job: BuilderJob | undefined;
  onChange: (job: BuilderJob) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  const value = job ?? EMPTY_JOB;
  return (
    <ScreenFrame
      {...controls}
      question="What did you do there?"
      hint="Tell us in your own words, one thing per line. Your résumé keeps your wording."
      primary={{ label: "Continue", onClick: onContinue }}
    >
      <TextField label="What you did" name="did" multiline value={value.did} onChange={(did) => onChange({ ...value, did })} />
    </ScreenFrame>
  );
}

export function BuildMoreScreen({ onChoose, controls }: { onChoose: (more: boolean) => void; controls: FrameControls }) {
  return (
    <ScreenFrame {...controls} question="Any earlier jobs?">
      <SingleChoice
        options={[{ value: "more", label: "Add another job" }, { value: "done", label: "That's all" }]}
        onChoose={(choice) => onChoose(choice === "more")}
      />
    </ScreenFrame>
  );
}

export function BuildEducationScreen({
  education,
  onChange,
  onContinue,
  controls
}: {
  education: BuilderEducation | null | undefined;
  onChange: (education: BuilderEducation) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  const value = education ?? { school: "", credential: "", year: "" };
  const set = (patch: Partial<BuilderEducation>) => onChange({ ...value, ...patch });
  return (
    <ScreenFrame {...controls} question="Your education" hint="Your most recent school, course or training." primary={{ label: "Continue", onClick: onContinue }}>
      <TextField label="School" name="school" value={value.school} onChange={(school) => set({ school })} />
      <div className="signup-row">
        <TextField label="What you studied" name="credential" placeholder="e.g. High school diploma" value={value.credential} onChange={(credential) => set({ credential })} />
        <TextField label="Year" name="year" value={value.year} onChange={(year) => set({ year })} />
      </div>
    </ScreenFrame>
  );
}

export function BuildSkillsScreen({
  builder,
  onChange,
  onContinue,
  controls
}: {
  builder: ResumeBuilderAnswers;
  onChange: (skills: string[]) => void;
  onContinue: () => void;
  controls: FrameControls;
}) {
  const suggestions = suggestSkills(builder.jobs.flatMap((job) => [job.title, job.did]));
  return (
    <ScreenFrame {...controls} question="Your skills" hint="Tap the ones you use, or add your own." primary={{ label: "Continue", onClick: onContinue }}>
      <ChipsInput label="Skill" values={builder.skills} onChange={onChange} suggestions={suggestions} placeholder="e.g. Customer service" />
    </ScreenFrame>
  );
}

export function BuildReviewScreen({
  builder,
  account,
  onSaved,
  controls
}: {
  builder: ResumeBuilderAnswers;
  account: { name: string | null; email: string | null };
  onSaved: () => Promise<void>;
  controls: FrameControls;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = composeResumeText({ name: account.name ?? undefined, email: account.email ?? undefined, ...builder });
  async function save() {
    setSaving(true);
    setError(null);
    const result = await parseMasterResume({ text });
    if (result.ok) await onSaved();
    else setError(result.error);
    setSaving(false);
  }
  return (
    <ScreenFrame
      {...controls}
      question="Here's your résumé"
      hint="Check it. Saving sends this text to Apply Pilot's AI to sort it into your master résumé, the same way an upload is read."
      busy={saving}
      error={error}
      primary={{ label: "Save my résumé", onClick: () => void save(), disabled: !builder.jobs.length }}
    >
      <pre className="signup-resume-text">{text}</pre>
    </ScreenFrame>
  );
}

const DETAIL_FIELDS: Array<{ key: ApplicationDetailKey; label: string; type: string; autoComplete: string }> = [
  { key: "firstName", label: "First name", type: "text", autoComplete: "given-name" },
  { key: "lastName", label: "Last name", type: "text", autoComplete: "family-name" },
  { key: "email", label: "Email", type: "email", autoComplete: "email" },
  { key: "phone", label: "Phone", type: "tel", autoComplete: "tel" },
  { key: "linkedin", label: "LinkedIn (optional)", type: "url", autoComplete: "url" },
  { key: "github", label: "GitHub (optional)", type: "url", autoComplete: "url" },
  { key: "website", label: "Website (optional)", type: "url", autoComplete: "url" }
];

type Place = { city: string; region: string; country: string };

export function DetailsScreen({
  details,
  place,
  onSubmit,
  controls
}: {
  details: ApplicationDetailsView | undefined;
  place: Place;
  onSubmit: (input: { details: Record<ApplicationDetailKey, string> } & Place) => void;
  controls: FrameControls;
}) {
  const prior = Object.fromEntries((details?.fields ?? []).map((field) => [field.key, field.value])) as Partial<Record<ApplicationDetailKey, string>>;
  const [values, setValues] = useState<Partial<Record<ApplicationDetailKey, string>>>(prior);
  const [where, setWhere] = useState<Place>(place);
  function submit() {
    const first = (values.firstName ?? "").trim();
    const last = (values.lastName ?? "").trim();
    const priorPair = [prior.firstName, prior.lastName].filter(Boolean).join(" ");
    // Keep a full name the person set apart from first + last; otherwise follow the names given.
    const fullName = prior.fullName && prior.fullName !== priorPair ? prior.fullName : [first, last].filter(Boolean).join(" ");
    onSubmit({
      details: {
        firstName: first,
        lastName: last,
        fullName,
        preferredName: prior.preferredName ?? "",
        email: (values.email ?? "").trim(),
        phone: (values.phone ?? "").trim(),
        linkedin: (values.linkedin ?? "").trim(),
        github: (values.github ?? "").trim(),
        website: (values.website ?? "").trim(),
        portfolio: prior.portfolio ?? ""
      },
      city: where.city.trim(),
      region: where.region.trim(),
      country: where.country.trim()
    });
  }
  const setPlace = (patch: Partial<Place>) => setWhere((current) => ({ ...current, ...patch }));
  return (
    <ScreenFrame
      {...controls}
      question="Is this you?"
      hint="Employers' forms ask for these. Check them once and Apply Pilot keeps them ready for every application."
      primary={{ label: "Continue", onClick: submit }}
    >
      <div className="signup-row">
        {DETAIL_FIELDS.slice(0, 2).map((field) => (
          <TextField key={field.key} label={field.label} name={field.key} autoComplete={field.autoComplete} value={values[field.key] ?? ""} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
        ))}
      </div>
      {DETAIL_FIELDS.slice(2).map((field) => (
        <TextField key={field.key} label={field.label} name={field.key} type={field.type} autoComplete={field.autoComplete} value={values[field.key] ?? ""} onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))} />
      ))}
      <div className="signup-row">
        <TextField label="City" name="city" autoComplete="address-level2" value={where.city} onChange={(city) => setPlace({ city })} />
        <TextField label="State or region" name="region" autoComplete="address-level1" value={where.region} onChange={(region) => setPlace({ region })} />
      </div>
      <TextField label="Country" name="country" autoComplete="country-name" value={where.country} onChange={(country) => setPlace({ country })} />
    </ScreenFrame>
  );
}

export function ExperienceScreen({
  answers,
  onSubmit,
  controls
}: {
  answers: SignUpAnswers;
  onSubmit: (years: number | null, level: ExperienceLevel | undefined) => void;
  controls: FrameControls;
}) {
  const [years, setYears] = useState(answers.yearsExperience === undefined || answers.yearsExperience === null ? "" : String(answers.yearsExperience));
  const parsed = /^\d{1,2}$/u.test(years.trim()) ? Number(years.trim()) : null;
  const [level, setLevel] = useState<ExperienceLevel | undefined>(answers.level);
  const shownLevel = level ?? (parsed !== null ? levelForYears(parsed) : undefined);
  return (
    <ScreenFrame
      {...controls}
      question="How much experience do you have?"
      hint={answers.yearsExperience !== undefined ? "Filled in from your résumé. Change it if it's off." : undefined}
      primary={{ label: "Looks right", onClick: () => onSubmit(parsed, shownLevel) }}
    >
      <TextField label="Years of work experience" name="years" inputMode="numeric" value={years} onChange={setYears} />
      <SingleChoice options={LEVEL_OPTIONS} value={shownLevel} onChoose={setLevel} />
    </ScreenFrame>
  );
}

export function ProudScreen({
  answers,
  onSubmit,
  controls
}: {
  answers: SignUpAnswers;
  onSubmit: (proud: string) => void;
  controls: FrameControls;
}) {
  const [proud, setProud] = useState(answers.proud ?? "");
  return (
    <ScreenFrame
      {...controls}
      question="Anything you're proud of that isn't on your résumé?"
      hint="Optional, in your own words: a project, an award, something you fixed. It's kept with your saved answers, and you can change it in Settings."
      primary={{ label: "Continue", onClick: () => onSubmit(proud.trim()), disabled: !proud.trim() && !answers.proud }}
    >
      <TextField label="Something you're proud of" name="proud" multiline value={proud} onChange={setProud} />
    </ScreenFrame>
  );
}
