"use client";

import { useState } from "react";

import { ScreenFrame, SingleChoice, asOptions, type FrameControls } from "@/components/sign-up/screen-parts";
import {
  OTHER_WORK_AUTH_STATUSES,
  RELOCATE_OPTIONS,
  START_OPTIONS,
  US_WORK_AUTH_STATUSES,
  WORK_AUTH_COUNTRIES
} from "@/lib/sign-up/answers";

/**
 * Chapter 4, "Questions employers ask". Every answer here is the person's own, saved exactly as
 * tapped. These answers are never sent to AI, never guessed, and never used for matching.
 */

export function EmployerIntroScreen({ onChoose, controls }: { onChoose: (choice: "now" | "later") => void; controls: FrameControls }) {
  return (
    <ScreenFrame
      {...controls}
      question="Questions employers ask"
      hint="Work authorization, sponsorship, start date, and the voluntary questions. Answer once and they're ready for every application. Your answers go only into employer forms, exactly as you give them, never to our AI."
    >
      <SingleChoice
        options={[{ value: "now", label: "Answer now (about 2 minutes)" }, { value: "later", label: "Later" }]}
        onChoose={onChoose}
      />
    </ScreenFrame>
  );
}

export function WorkAuthScreen({
  country: savedCountry,
  status,
  onSubmit,
  controls
}: {
  country?: string;
  status?: string;
  onSubmit: (country: string, status: string) => void;
  controls: FrameControls;
}) {
  const [country, setCountry] = useState(savedCountry ?? "United States");
  const statuses = country === "United States" ? US_WORK_AUTH_STATUSES : OTHER_WORK_AUTH_STATUSES;
  const countries: readonly string[] = WORK_AUTH_COUNTRIES.some((entry) => entry === country)
    ? WORK_AUTH_COUNTRIES
    : [...WORK_AUTH_COUNTRIES, country];
  return (
    <ScreenFrame {...controls} question="Where are you authorized to work?" hint="Employer forms ask this, so you'll only answer it once.">
      <label className="signup-field">
        <span>Country</span>
        <select name="country" value={country} onChange={(event) => setCountry(event.target.value)}>
          {countries.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
        </select>
      </label>
      <SingleChoice
        options={asOptions(statuses)}
        value={savedCountry === country ? status : undefined}
        onChoose={(chosen) => onSubmit(country, chosen)}
      />
    </ScreenFrame>
  );
}

export function StartScreen({
  relocate: savedRelocate,
  startDate: savedStart,
  onSubmit,
  controls
}: {
  relocate?: string;
  startDate?: string;
  onSubmit: (relocate: string | null, startDate: string | null) => void;
  controls: FrameControls;
}) {
  const [relocate, setRelocate] = useState(savedRelocate);
  const [startDate, setStartDate] = useState(savedStart);
  return (
    <ScreenFrame
      {...controls}
      question="Would you relocate? When can you start?"
      primary={{ label: "Continue", onClick: () => onSubmit(relocate ?? null, startDate ?? null), disabled: !relocate && !startDate }}
    >
      <p className="signup-note">Would you move for the right job?</p>
      <SingleChoice options={asOptions(RELOCATE_OPTIONS)} value={relocate} onChoose={setRelocate} />
      <p className="signup-note">When could you start?</p>
      <SingleChoice options={asOptions(START_OPTIONS)} value={startDate} onChoose={setStartDate} />
    </ScreenFrame>
  );
}

export function VoluntaryScreen({
  question,
  options,
  value,
  onChoose,
  controls
}: {
  question: string;
  options: readonly string[];
  value?: string;
  onChoose: (answer: string) => void;
  controls: FrameControls;
}) {
  return (
    <ScreenFrame {...controls} skipLabel="Skip these questions" question={question} hint="Voluntary. Never used to match or recommend jobs.">
      <SingleChoice options={asOptions(options)} value={value} onChoose={onChoose} />
    </ScreenFrame>
  );
}
