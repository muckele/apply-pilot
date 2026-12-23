"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { GoogleMark } from "@/components/google-mark";
import { PublicBrand } from "@/components/public-brand";
import {
  BuildDidScreen,
  BuildEducationScreen,
  BuildJobScreen,
  BuildMoreScreen,
  BuildReviewScreen,
  BuildSkillsScreen,
  DetailsScreen,
  ExperienceScreen,
  ProudScreen,
  ResumeForkScreen,
  ResumeUploadScreen
} from "@/components/sign-up/background-screens";
import { EmployerIntroScreen, StartScreen, VoluntaryScreen, WorkAuthScreen } from "@/components/sign-up/employer-screens";
import {
  ChromeScreen,
  FindingScreen,
  JobsScreen,
  MatchCountScreen,
  PainPointsScreen
} from "@/components/sign-up/payoff-screens";
import {
  ChipsInput,
  MultiChoice,
  ScreenFrame,
  SingleChoice,
  TextField,
  asOptions,
  type FrameControls
} from "@/components/sign-up/screen-parts";
import {
  DISABILITY_OPTIONS,
  GENDER_OPTIONS,
  MAX_PRIORITIES,
  PRIORITY_OPTIONS,
  RACE_OPTIONS,
  SPONSORSHIP_OPTIONS,
  VETERAN_OPTIONS,
  SEARCH_STATUS_OPTIONS,
  SUGGESTED_ROLES,
  WORK_STATUS_OPTIONS,
  WORK_STYLE_OPTIONS,
  countryInQuestion,
  echoLine,
  type SignUpAnswers,
  type SignUpSave,
  type WorkStyle
} from "@/lib/sign-up/answers";
import { LEGAL_DETAILS } from "@/lib/legal-details";
import { readSignUpLocal, writeSignUpLocal, type SignUpLocal } from "@/lib/sign-up/local-store";
import type { BuilderJob, ResumeBuilderAnswers } from "@/lib/sign-up/resume-builder";
import {
  SIGN_UP_CHAPTERS,
  SIGN_UP_SCREEN_KEYS,
  nextScreen,
  previousScreen,
  progressFor,
  type NavContext,
  type SignUpScreenKey
} from "@/lib/sign-up/screens";
import type { SignUpServerState } from "@/lib/sign-up/store";

type Props = {
  initial: SignUpServerState | null;
  signedIn: boolean;
  googleConfigured: boolean;
  startGoogle: () => Promise<void>;
  // "Go through it again" from Settings: start at the first question, answers kept.
  restart?: boolean;
};

const order = (key: SignUpScreenKey) => SIGN_UP_SCREEN_KEYS.indexOf(key);
const VOLUNTARY = {
  gender: { question: "What's your gender?", options: GENDER_OPTIONS },
  race: { question: "What's your race or ethnicity?", options: RACE_OPTIONS },
  veteran: { question: "Are you a protected veteran?", options: VETERAN_OPTIONS },
  disability: { question: "Do you have a disability?", options: DISABILITY_OPTIONS }
} as const;

const EMPTY_BUILDER: ResumeBuilderAnswers = { jobs: [], education: null, skills: [] };
const EMPTY_JOB: BuilderJob = { title: "", company: "", start: "", end: "", current: false, did: "" };
const isEmptyJob = (job: BuilderJob | undefined) => !job || (!job.title.trim() && !job.company.trim() && !job.did.trim());

function ProgressBar({ step }: { step: SignUpScreenKey }) {
  const { chapter, done } = progressFor(step);
  return (
    <ol className="signup-progress" aria-label="Sign-up progress">
      {SIGN_UP_CHAPTERS.map((label, index) => (
        <li
          key={label}
          className={done[index] ? "is-done" : index === chapter ? "is-current" : undefined}
          aria-current={index === chapter ? "step" : undefined}
        >
          {label}
        </li>
      ))}
    </ol>
  );
}

async function patchSignUp(body: SignUpSave): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const response = await fetch("/api/sign-up", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    if (response.ok) return { ok: true };
    const reply = (await response.json().catch(() => null)) as { error?: unknown } | null;
    return { ok: false, error: typeof reply?.error === "string" ? reply.error : "That didn't save. Please try again." };
  } catch {
    return { ok: false, error: "That didn't save. Check your connection and try again." };
  }
}

const subscribeNever = () => () => {};

// False on the server and while hydrating, so the first client render matches the server's.
function useHydrated() {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

function Page({ signedIn, children }: { signedIn: boolean; children: React.ReactNode }) {
  return (
    <div className="signup-page">
      <header className="signup-header public-container">
        <PublicBrand />
        {signedIn ? null : <a href="/login">Sign in</a>}
      </header>
      <main id="public-main" className="signup-main public-container">{children}</main>
    </div>
  );
}

export function SignUpFlow(props: Props) {
  // The step and early answers live in this browser, so the flow renders once it can read them.
  return useHydrated() ? (
    <Flow {...props} />
  ) : (
    <Page signedIn={props.signedIn}>
      <div className="signup-card" aria-busy="true" />
    </Page>
  );
}

function startStep(
  local: SignUpLocal,
  { signedIn, termsAccepted, resumeStep, restart }: { signedIn: boolean; termsAccepted: boolean; resumeStep?: SignUpScreenKey | null; restart?: boolean }
): SignUpScreenKey {
  if (restart) return "work-status";
  // This browser's own step first; on another device, the step saved to the account.
  const stored = local.step ?? (signedIn ? resumeStep : null) ?? "work-status";
  if (!signedIn) return order(stored) > order("save") ? "save" : stored;
  // Back from Google with the terms already recorded: carry straight on.
  return stored === "save" && termsAccepted ? "roles" : stored;
}

// Answers from before sign-in that the account doesn't have yet.
function answersToSync(local: SignUpLocal["answers"], saved: SignUpAnswers | undefined) {
  const pending: { workStatus?: SignUpAnswers["workStatus"]; searchStatus?: SignUpAnswers["searchStatus"]; priorities?: SignUpAnswers["priorities"] } = {};
  if (local.workStatus && !saved?.workStatus) pending.workStatus = local.workStatus;
  if (local.searchStatus && !saved?.searchStatus) pending.searchStatus = local.searchStatus;
  if (local.priorities?.length && !saved?.priorities?.length) pending.priorities = local.priorities;
  return Object.keys(pending).length ? pending : null;
}

function Flow({ initial, signedIn, googleConfigured, startGoogle, restart }: Props) {
  const [local] = useState(readSignUpLocal);
  const [step, setStep] = useState<SignUpScreenKey>(() =>
    startStep(local, { signedIn, termsAccepted: initial?.termsAccepted ?? false, resumeStep: initial?.resumeStep, restart })
  );
  // The account's answers win; this browser fills in what the account doesn't have yet.
  const [answers, setAnswers] = useState<SignUpAnswers>(() => ({ ...local.answers, ...(initial?.answers ?? {}) }));
  const [nav, setNav] = useState<NonNullable<SignUpLocal["nav"]>>(local.nav ?? {});
  const [builder, setBuilder] = useState<ResumeBuilderAnswers>(local.builder ?? EMPTY_BUILDER);
  const [termsAcceptedAt, setTermsAcceptedAt] = useState<string | undefined>(local.termsAcceptedAt);
  const [termsAccepted, setTermsAccepted] = useState(initial?.termsAccepted ?? false);
  const [server, setServer] = useState(initial);
  const [boardsChecked, setBoardsChecked] = useState(local.boardsChecked ?? 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justParsed, setJustParsed] = useState(false);

  const ctx: NavContext = useMemo(
    () => ({ signedIn, ...nav, jobsEntered: builder.jobs.length }),
    [signedIn, nav, builder.jobs.length]
  );

  const go = useCallback((next: SignUpScreenKey | null) => {
    if (!next) return;
    setError(null);
    setStep(next);
  }, []);

  const saveToServer = useCallback(async (body: SignUpSave) => {
    setBusy(true);
    setError(null);
    const result = await patchSignUp(body);
    setBusy(false);
    if (!result.ok) setError(result.error);
    return result.ok;
  }, []);

  // Back from Google: save the answers given before sign-in, and the box the person ticked, then carry on.
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void (async () => {
      const pending = answersToSync(local.answers, initial?.answers);
      if (pending) await patchSignUp({ screen: "where-you-are", ...pending });
      if (step !== "save" || termsAccepted || !local.termsAcceptedAt) return;
      const result = await patchSignUp({ screen: "save", termsAccepted: true });
      if (!live) return;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTermsAccepted(true);
      setStep("roles");
    })();
    return () => { live = false; };
    // Runs once on arrival; later changes are the person's own steps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The screen the person is on is saved to the account, so another device resumes there.
  useEffect(() => {
    if (!signedIn) return;
    void patchSignUp({ screen: "step", step });
    if (step === "jobs") void patchSignUp({ screen: "complete" });
  }, [signedIn, step]);

  useEffect(() => {
    writeSignUpLocal({ answers, step, termsAcceptedAt, nav, builder, boardsChecked });
  }, [answers, step, termsAcceptedAt, nav, builder, boardsChecked]);

  const setAnswer = (patch: Partial<SignUpAnswers>) => setAnswers((current) => ({ ...current, ...patch }));
  const advance = (override?: Partial<NavContext>) => go(nextScreen(step, { ...ctx, ...override }));

  // Saves the answer (when signed in) before moving on; a failed save keeps the person here.
  async function commit(body: SignUpSave | null, override?: Partial<NavContext>) {
    if (body && signedIn && !(await saveToServer(body))) return;
    advance(override);
  }

  const back = previousScreen(step, ctx);
  const controls: FrameControls = {
    onBack: back ? () => go(back) : undefined,
    onSkip: () => advance(),
    busy,
    error
  };

  // After the résumé parse: the new résumé, the contact details it prefills, and its years.
  async function refreshState() {
    try {
      const response = await fetch("/api/sign-up");
      if (!response.ok) return;
      const { state } = (await response.json()) as { state: SignUpServerState };
      setServer(state);
      setAnswers((current) => ({
        ...current,
        yearsExperience: current.yearsExperience ?? state.answers.yearsExperience,
        location: current.location ?? state.answers.location
      }));
    } catch {
      // The screens still work from what is already loaded.
    }
  }

  const lastJob = builder.jobs[builder.jobs.length - 1];
  const setLastJob = (job: BuilderJob) =>
    setBuilder((current) => ({ ...current, jobs: [...current.jobs.slice(0, -1), job] }));
  const startBuilder = () => {
    setNav((current) => ({ ...current, resumeChoice: "build" }));
    if (!builder.jobs.length) setBuilder((current) => ({ ...current, jobs: [EMPTY_JOB] }));
    go("build-job");
  };
  const builderControls: FrameControls = { ...controls, onSkip: undefined };

  const onChecked = useCallback((checked: number) => setBoardsChecked((current) => Math.max(current, checked)), []);

  function renderScreen() {
    switch (step) {
      case "work-status":
        return (
          <ScreenFrame {...controls} question="What's your work status right now?">
            <SingleChoice
              options={WORK_STATUS_OPTIONS}
              value={answers.workStatus}
              onChoose={(workStatus) => { setAnswer({ workStatus }); void commit({ screen: "where-you-are", workStatus }); }}
            />
          </ScreenFrame>
        );
      case "search-status":
        return (
          <ScreenFrame {...controls} question="Where are you in your job search?">
            <SingleChoice
              options={SEARCH_STATUS_OPTIONS}
              value={answers.searchStatus}
              onChoose={(searchStatus) => { setAnswer({ searchStatus }); void commit({ screen: "where-you-are", searchStatus }); }}
            />
          </ScreenFrame>
        );
      case "priorities":
        return (
          <ScreenFrame
            {...controls}
            question="What are you looking for in your next move?"
            primary={{ label: "Continue", onClick: () => void commit({ screen: "where-you-are", priorities: answers.priorities ?? [] }) }}
          >
            <MultiChoice
              options={PRIORITY_OPTIONS}
              values={answers.priorities ?? []}
              max={MAX_PRIORITIES}
              onChange={(priorities) => setAnswer({ priorities })}
            />
          </ScreenFrame>
        );
      case "save":
        return renderSave();
      case "roles":
        return (
          <ScreenFrame
            {...controls}
            question="What roles do you want?"
            hint="Add as many as you like. Tap a suggestion or type your own."
            primary={{
              label: "Continue",
              disabled: !answers.roles?.length,
              onClick: () => void commit({ screen: "roles", roles: answers.roles ?? [] })
            }}
          >
            <ChipsInput
              label="Role"
              values={answers.roles ?? []}
              onChange={(roles) => setAnswer({ roles })}
              suggestions={SUGGESTED_ROLES}
              placeholder="e.g. Data Analyst"
            />
          </ScreenFrame>
        );
      case "where":
        return renderWhere();
      case "salary":
        return (
          <SalaryScreen
            answers={answers}
            controls={controls}
            onSubmit={(salaryMin, salaryMax) => {
              setAnswer({ salaryMin, salaryMax });
              void commit({ screen: "salary", salaryMin, salaryMax });
            }}
          />
        );
      case "match-count":
        return (
          <MatchCountScreen answers={answers} from={0} onChecked={onChecked} onContinue={() => advance()} controls={controls} />
        );
      case "finding":
        return (
          <FindingScreen answers={answers} from={boardsChecked} onChecked={onChecked} onContinue={() => advance()} controls={controls} />
        );
      case "jobs":
        return (
          <JobsScreen
            answers={answers}
            hasMasterResume={Boolean(server?.masterResume)}
            missingRequiredDetails={server?.details.missingRequired.length ?? 4}
            controls={controls}
          />
        );
      case "resume-fork":
        return (
          <ResumeForkScreen
            hasResume={Boolean(server?.masterResume)}
            controls={controls}
            onChoose={(choice) => {
              if (choice === "build") return startBuilder();
              setNav((current) => ({ ...current, resumeChoice: choice }));
              setJustParsed(false);
              go("resume-upload");
            }}
          />
        );
      case "resume-upload":
        return (
          <ResumeUploadScreen
            showSaved={nav.resumeChoice === "keep" || justParsed}
            resume={server?.masterResume ?? null}
            controls={controls}
            onParsed={async () => { await refreshState(); setJustParsed(true); }}
            onBuildInstead={startBuilder}
            onUploadAnother={() => { setNav((current) => ({ ...current, resumeChoice: "upload" })); setJustParsed(false); }}
            onContinue={() => go("details")}
          />
        );
      case "build-job":
        return (
          <BuildJobScreen
            job={lastJob}
            first={builder.jobs.length <= 1}
            onChange={setLastJob}
            onContinue={() => advance()}
            controls={{
              ...builderControls,
              onBack: () => {
                if (builder.jobs.length > 1 && isEmptyJob(lastJob)) {
                  setBuilder((current) => ({ ...current, jobs: current.jobs.slice(0, -1) }));
                }
                go(back);
              }
            }}
          />
        );
      case "build-did":
        return <BuildDidScreen job={lastJob} onChange={setLastJob} onContinue={() => advance()} controls={builderControls} />;
      case "build-more":
        return (
          <BuildMoreScreen
            controls={builderControls}
            onChoose={(more) => {
              if (more) setBuilder((current) => ({ ...current, jobs: [...current.jobs, EMPTY_JOB] }));
              go(more ? "build-job" : "build-education");
            }}
          />
        );
      case "build-education":
        return (
          <BuildEducationScreen
            education={builder.education}
            onChange={(education) => setBuilder((current) => ({ ...current, education }))}
            onContinue={() => advance()}
            controls={controls}
          />
        );
      case "build-skills":
        return (
          <BuildSkillsScreen
            builder={builder}
            onChange={(skills) => setBuilder((current) => ({ ...current, skills }))}
            onContinue={() => advance()}
            controls={controls}
          />
        );
      case "build-review":
        return (
          <BuildReviewScreen
            builder={builder}
            account={server?.account ?? { name: null, email: null }}
            onSaved={async () => { await refreshState(); go("details"); }}
            controls={controls}
          />
        );
      case "details":
        return (
          <DetailsScreen
            details={server?.details}
            place={{ city: answers.city ?? "", region: answers.region ?? "", country: answers.country ?? "" }}
            controls={controls}
            onSubmit={({ details, city, region, country }) => {
              setAnswer({ city, region, country });
              void commit({ screen: "details", details, city, region, country });
            }}
          />
        );
      case "experience":
        return (
          <ExperienceScreen
            answers={answers}
            controls={controls}
            onSubmit={(yearsExperience, level) => {
              setAnswer({ yearsExperience, level });
              void commit({ screen: "experience", yearsExperience, ...(level ? { experienceLevel: level } : {}) });
            }}
          />
        );
      case "proud":
        return (
          <ProudScreen
            answers={answers}
            controls={controls}
            onSubmit={(proud) => {
              setAnswer({ proud });
              void commit({ screen: "proud", proud });
            }}
          />
        );
      case "employer-intro":
        return (
          <EmployerIntroScreen
            controls={controls}
            onChoose={(employerChoice) => {
              setNav((current) => ({ ...current, employerChoice, skipDemographics: false }));
              go(nextScreen(step, { ...ctx, employerChoice }));
            }}
          />
        );
      case "work-auth":
        return (
          <WorkAuthScreen
            country={answers.workAuthCountry}
            answer={answers.workAuthorized}
            controls={controls}
            onSubmit={(workAuthCountry, workAuthorized) => {
              // A different country starts a different saved answer, so its sponsorship answer is asked fresh.
              const sponsorship = workAuthCountry === answers.workAuthCountry ? answers.sponsorship : undefined;
              setAnswer({ workAuthCountry, workAuthorized, sponsorship });
              void commit({ screen: "work-auth", country: workAuthCountry, answer: workAuthorized });
            }}
          />
        );
      case "sponsorship": {
        const country = answers.workAuthCountry ?? "United States";
        return (
          <ScreenFrame
            {...controls}
            question={`Will you now or in the future need visa sponsorship to work in ${countryInQuestion(country)}?`}
            hint="Saved exactly as you tap it."
          >
            <SingleChoice
              options={asOptions(SPONSORSHIP_OPTIONS)}
              value={answers.sponsorship}
              onChoose={(sponsorship) => {
                setAnswer({ sponsorship });
                void commit({ screen: "sponsorship", country, answer: sponsorship });
              }}
            />
          </ScreenFrame>
        );
      }
      case "start":
        return (
          <StartScreen
            relocate={answers.relocate}
            startDate={answers.startDate}
            controls={controls}
            onSubmit={(relocate, startDate) => {
              setAnswer({ relocate: relocate ?? undefined, startDate: startDate ?? undefined });
              void commit({ screen: "start", relocate, startDate });
            }}
          />
        );
      case "gender":
      case "race":
      case "veteran":
      case "disability": {
        const screen = step;
        return (
          <VoluntaryScreen
            question={VOLUNTARY[screen].question}
            options={VOLUNTARY[screen].options}
            value={answers[screen]}
            controls={{
              ...controls,
              onSkip: () => {
                setNav((current) => ({ ...current, skipDemographics: true }));
                go("pain-points");
              }
            }}
            onChoose={(answer) => {
              setAnswer({ [screen]: answer });
              setNav((current) => ({ ...current, skipDemographics: false }));
              void commit({ screen, answer }, { skipDemographics: false });
            }}
          />
        );
      }
      case "pain-points":
        return (
          <PainPointsScreen
            values={answers.painPoints ?? []}
            onChange={(painPoints) => setAnswer({ painPoints })}
            onContinue={() => void commit({ screen: "pain-points", painPoints: answers.painPoints ?? [] })}
            controls={controls}
          />
        );
      case "chrome":
        return <ChromeScreen onContinue={() => advance()} controls={controls} />;
    }
  }

  function renderSave() {
    const lead = echoLine(answers.priorities);
    const ticked = termsAccepted || Boolean(termsAcceptedAt);
    const termsBox = termsAccepted ? null : (
      <label className="signup-check">
        <input
          type="checkbox"
          checked={Boolean(termsAcceptedAt)}
          onChange={(event) => setTermsAcceptedAt(event.target.checked ? new Date().toISOString() : undefined)}
        />
        <span>
          I&apos;m {LEGAL_DETAILS.minimumAge} or over, and I agree to Apply Pilot&apos;s <a href="/terms" target="_blank" rel="noopener noreferrer">terms of use</a>. The{" "}
          <a href="/privacy" target="_blank" rel="noopener noreferrer">privacy policy</a> says what happens to your data.
        </span>
      </label>
    );
    if (signedIn) {
      return (
        <ScreenFrame
          {...controls}
          onSkip={undefined}
          lead={lead}
          question="Save your answers and see your matches."
          hint={server?.account.email ? `You're signed in as ${server.account.email}.` : "You're signed in."}
          primary={{
            label: "Continue",
            disabled: !ticked,
            onClick: () => void (async () => {
              if (!termsAccepted && !(await saveToServer({ screen: "save", termsAccepted: true }))) return;
              setTermsAccepted(true);
              go("roles");
            })()
          }}
        >
          {termsBox}
        </ScreenFrame>
      );
    }
    return (
      <ScreenFrame
        {...controls}
        onSkip={undefined}
        lead={lead}
        question="Save your answers and see your matches."
        hint="Continue with Google so your answers are kept. Your Google email becomes your Apply Pilot sign-in."
      >
        {termsBox}
        {googleConfigured ? (
          <form action={startGoogle}>
            <button type="submit" className="public-google-button" disabled={!ticked}>
              <GoogleMark />
              Continue with Google
            </button>
          </form>
        ) : (
          <p className="signup-error" role="status">Google sign-in isn&apos;t available right now. Please try again later.</p>
        )}
      </ScreenFrame>
    );
  }

  function renderWhere() {
    const chosen: WorkStyle | undefined =
      answers.workStyle ?? (answers.priorities?.includes("REMOTE") ? "REMOTE" : undefined);
    return (
      <ScreenFrame
        {...controls}
        question="Where do you want to work?"
        primary={{
          label: "Continue",
          disabled: !chosen,
          onClick: () => {
            if (!chosen) return;
            setAnswer({ workStyle: chosen });
            void commit({ screen: "where", workStyle: chosen, places: answers.places ?? [] });
          }
        }}
      >
        <SingleChoice options={WORK_STYLE_OPTIONS} value={chosen} onChoose={(workStyle) => setAnswer({ workStyle })} />
        {chosen ? (
          <ChipsInput
            label={chosen === "REMOTE" ? "Any region? (optional)" : "Where?"}
            values={answers.places ?? []}
            onChange={(places) => setAnswer({ places })}
            placeholder="City, state or country"
            max={12}
          />
        ) : null}
      </ScreenFrame>
    );
  }

  return (
    <Page signedIn={signedIn}>
      <ProgressBar step={step} />
      {renderScreen()}
    </Page>
  );
}

function digits(value: string): number | null {
  const parsed = Number(value.replace(/[^0-9]/gu, ""));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function SalaryScreen({
  answers,
  controls,
  onSubmit
}: {
  answers: SignUpAnswers;
  controls: FrameControls;
  onSubmit: (salaryMin: number | null, salaryMax: number | null) => void;
}) {
  // Starts empty unless the person saved a salary before: no anchor.
  const [low, setLow] = useState(answers.salaryMin ? String(answers.salaryMin) : "");
  const [high, setHigh] = useState(answers.salaryMax ? String(answers.salaryMax) : "");
  return (
    <ScreenFrame
      {...controls}
      question="What salary are you aiming for?"
      hint="Optional. Employers see it only if their form asks, and you check every form before you submit."
      primary={{ label: "Continue", onClick: () => onSubmit(digits(low), digits(high)) }}
    >
      <div className="signup-row">
        <TextField label="Lowest yearly pay (USD)" name="salaryMin" inputMode="numeric" value={low} onChange={setLow} />
        <TextField label="Highest (optional)" name="salaryMax" inputMode="numeric" value={high} onChange={setHigh} />
      </div>
    </ScreenFrame>
  );
}
