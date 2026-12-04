# Quick Apply — design

Date: 2026-11-30 · Status: **draft for the owner's review** · Decision: D039

## 1. Why

On 2026-11-30 the owner tried to fill a live Ashby form with Apply Pilot. Filling **two fields** took all of this:

1. A terminal command.
2. A one-time code typed into a separate Chrome for Testing window.
3. Reading the form. The first read timed out.
4. Approving answers the owner had already confirmed.
5. Turning on an account-wide Fill switch.
6. Ticking a "runs once" box.
7. Pressing Fill.

The server refused that first Fill because the switch was off, and the page then stayed stuck, so the whole sequence had to start over. Fill could propose only 2 of the form's 12 fields: LinkedIn and Email. Name, résumé, location and the written questions were all left to the owner.

The owner: "If users have to go through this convoluted process, then they're not going to use my software. It needs to be like a quick apply button. It parses through the application, gets all the necessary answers, and then once you click on a button, it should automatically apply. Things like your email and your LinkedIn should be originally inputted when the user signs up for the service."

## 2. What the owner decided (2026-11-30)

1. **AI writes the answers; the user presses Submit.**
   - Apply Pilot drafts every answer from the user's own background.
   - The user presses the employer's Submit. Apply Pilot never does (D027 is unchanged).
2. **A Chrome extension reaches the form, in the user's own browser.**
   - The Apply page's copy-and-paste answers stay for anyone who doesn't install it. So D016 still holds: no extension is required for core value.
   - A browser hosted by Apply Pilot waits until there is evidence that installing the extension loses users.
   - The owner chose this over the hosted browser after seeing both, because the hosted browser has two problems on every application, not just once:
     - It is laggy to use.
     - Employers see the application coming from a data-centre address, which brings more CAPTCHAs and bot flags.
3. **Details are entered once, at sign-up,** not for each application.
4. **Sign-up asks one question at a time** (the owner, later on 2026-11-30). Each answer fills the profile, and the questions cover what Apply Pilot needs to:
   - build the master résumé;
   - tailor each résumé;
   - answer application forms;
   - recommend the right jobs.

   This is the guided sign-up goal (G-1), moved into Quick Apply.

   Who it's for: Apply Pilot is a disruptor, not another LinkedIn or Indeed. Its first users are mostly younger job seekers, whose jobs AI is changing fastest, plus some older ones. So every screen has to be quick, plain and tap-first. Indeed, LinkedIn and AIApply all sign people up this way. Work authorization, sponsorship and the voluntary demographic questions are asked here too, so nothing has to be worked out later.

## 3. What the user does

**Once: the sign-up, one question per screen.**

The order follows the sign-up audit (`docs/SIGN_UP_AUDIT_2026-11-30.md`), including a live walk-through of AIApply. It goes: where the person is, then save progress with Google, then what they want, then their background (filled in from the résumé or built with them), then the questions employers ask, then the payoff.
- The progress bar names the four chapters, so the screens feel like four steps.
- Every screen has Back, and Skip where the question is optional.
- Each answer is saved as soon as it's given, so someone who leaves picks up where they stopped.
- Every answer can be changed later in Settings.
- No price is shown during sign-up.

| # | Chapter | Screen | Saved to |
|---|---|---|---|
| 1 | Where you are | "What's your work status right now?" Employed · Not working · Self-employed / freelancing · Student / first job | Profile: employment status |
| 2 | Where you are | "Where are you in your job search?" Actively looking · Open to the right role · Just exploring | Profile: search status; sets how many jobs are recommended and how often |
| 3 | Where you are | "What are you looking for in your next move?" (up to 3: first full-time job, move up, switch careers, work-life balance, higher pay, stability, remote), then a one-line echo | Profile: priorities |
| 4 | Save your progress | "Save your answers and see your matches." Continue with Google, the user ticks the terms, and the newsletter box is optional and unticked | Account and email (enables reminder emails) |
| 5 | What you want | "What roles do you want?" (chips, suggested) | Profile: preferred roles, and the job searches |
| 6 | What you want | "Where do you want to work?" Remote · Hybrid · On-site, then where | Profile: remote preference and locations |
| 7 | What you want | "What salary are you aiming for?" Starts empty. Employers see it only if their form asks. Then a real count: "We found [N] jobs that match", repeating their answers back. | Profile: salary range |
| 8 | Your background | "Got a résumé?" I have one · I don't, help me build it | — |
| 9 | Your background | Upload ("We'll fill in the rest"), or the build-it branch below | Master résumé |
| 10 | Your background | "Is this you?" Name, email, phone, links and where you live, prefilled | Your application details |
| 11 | Your background | Years of experience and level, prefilled, confirm with one tap | Profile |
| 12 | Your background | "Anything you're proud of that isn't on your résumé?" (optional, your own words) | Your experience lines, used in tailoring |
| 13 | Questions employers ask | An intro screen ("Answer once and Apply Pilot fills them in. They go only into employer forms, never to our AI.") with **Answer now** or **Later**. Then work authorization: country and status, with "So we only show roles you can actually take." | Your own saved answer |
| 14 | Questions employers ask | Sponsorship: "We'll hide jobs that say they don't sponsor." | Your own saved answer |
| 15 | Questions employers ask | Would you relocate? When can you start? | Your own saved answers; profile availability |
| 16 | Questions employers ask | The voluntary questions: gender, race or ethnicity, veteran status, disability. One screen each, with "Prefer not to say", and one Skip for all. "Never used to match or recommend jobs." | Your own saved answers |
| 17 | Payoff | Optional: "What slows your applications down?" Then one true line about what Apply Pilot does. | Profile: pain points, used for tone and reminder emails |
| 18 | Payoff | Add Apply Pilot to Chrome (Skip is fine) | — |
| 19 | Payoff | "Finding your matches…": real scoring progress, not a timer. Then an honest plan from their search status ("About 10 strong matches a week"). | — |
| 20 | Payoff | Your recommended jobs, with a "Profile ready" meter | — |

Rules from the audit:
- Single-choice screens move on when tapped.
- No statistic that isn't ours and sourced.
- No fake progress.
- No pre-set salary.
- At most two encouragement screens, and each one is true.

**No résumé? Build one, one question at a time.** Screen 8's "I don't, help me build it" opens a short branch in place of screen 9, then returns to screen 10.
- Most recent job: title, company and dates.
- What you did there: "Tell us in your own words." AI may tidy the wording but never adds a fact.
- Earlier jobs: add another, or done.
- Education.
- Skills, as chips suggested from the jobs entered.

Apply Pilot then builds a master résumé from those answers, under the same truth checks as tailoring, and shows it for the person to check. Monster offers a builder like this; younger users often have no résumé at all.

**Reminder emails, so people finish.**
- Google sign-in at screen 4, after three easy taps, gives Apply Pilot the email. AIApply asks for it only at screen 45, so anyone who leaves earlier can't be reminded.
- If someone stops partway, up to three reminders go out (after about 1 hour, 1 day and 3 days). Each opens the exact screen they stopped on, and the copy speaks to their answers so far ("Your Data Analyst matches are waiting").
- Every email has one-click unsubscribe, and nothing is sent after it.
- More than about three hurts delivery: Gmail and Yahoo's bulk-sender rules require one-click unsubscribe and a very low spam-complaint rate. US law (CAN-SPAM) also requires a working opt-out and a postal address.
- Sending needs an email provider. That is a new account and spending, so it is the owner's decision (§8, decision 6).

How the sensitive answers (screens 13 to 16) are handled:
- They are typed into employer forms exactly as given.
- They are never sent to AI and never guessed.
- The demographic answers are never used for matching or recommendations. Screen 15 says so.
- Work authorization and sponsorship may hide jobs that say they don't sponsor. That is a plain rule, not AI.

The profile already has fields for screens 5 to 7, 11 and 15. Screens 10 and 13 to 16 are saved answers in the Answer Vault, as D034 already does for contact details. Screens 1 to 3 and 17 (employment status, search status, priorities and pain points) likely need small new profile fields. Any schema change comes to the owner first.

**For each job:**
1. On the job's Apply page, once the documents are ready, press **Apply**.
2. The employer's form opens in a new tab, already filled, with the approved résumé and cover letter attached.
   - The Apply Pilot side panel lists every answer and where it came from.
   - Answers Apply Pilot wrote are marked "Written by Apply Pilot — check it".
   - Anything left for you is highlighted on the form.
3. Check the form, fix anything you like, and press the employer's **Submit**.
4. The panel asks "Did it go through?". **Yes** records the application.

That's three clicks and a read, against ten steps today. Nothing reaches the employer until you press Submit.

## 4. What goes away, and what stays

**Goes away for users:**
- the terminal command;
- the sign-in code;
- the separate browser window;
- the Assisted Fill switch (installing the extension and pressing Apply is the permission);
- approving already-confirmed details again on every form;
- the "runs once" box;
- Unlock;
- reading the form again after a restart;
- the 10-step control page.

The local companion stays as the test rig for agents' synthetic tests and the owner's diagnostics.

**Stays, as hidden guards:**
- Fill works only on A and B matches: a fit of 70 or more on the current reviewed match (D040, 2026-12-03, which replaced the earlier rule of 85 fit and 85 match confidence). Match confidence is shown, never a gate.
- Fill works only on the exact form the user opened from Apply Pilot, on a supported host.
- It writes only into empty fields, checks every field after writing, and stops if the form changes under it.
- One Fill per press of Apply. Pressing Apply again reads the form again and fills only what is still empty.
- It never touches Submit, navigation, logins, CAPTCHAs or email codes.
- Sensitive answers come only from the user's own saved choices. They are never written by AI and never sent to AI.
- Every AI call goes through the budget ledger.
- Every query is scoped to the signed-in user.

## 5. Where each answer comes from

| Question on the form | Source | Today | Quick Apply |
|---|---|---|---|
| Name, email, phone, LinkedIn, GitHub, website | Your application details | Partly. A plain "Name" label and "GitHub or personal website" are not recognized. | Filled. "Name" is the full name. A combined link field gets GitHub if confirmed, otherwise the website. |
| Location, city, state, country | Your application details (new fields) | No source, so manual | Filled |
| Work authorization, sponsorship | Your own saved answer | Excluded (D-L) | Filled exactly as saved, never by AI. Needs decision 1. |
| Start date, notice period, relocation, salary expectation | Your own saved answer | Availability only; the rest manual or excluded | Filled exactly as saved |
| Voluntary demographic questions and pronouns | Your own saved answer, optional | Excluded | Filled only if you saved an answer, including "Prefer not to say". Never by AI. Needs decision 1. |
| Résumé and cover letter files | The approved tailored versions | Not built (D-J approved) | Attached |
| Written questions ("Why this company?") | AI draft from the master résumé, your saved lines and the job post | Not recognized | Drafted under the existing truth checks and marked for you to check |
| Dropdowns, radio buttons, yes/no boxes | The sources above | Dropdowns on an exact match only; radio buttons and boxes manual | Filled when exactly one option matches the saved answer; otherwise left and highlighted |
| Legal attestations ("I certify…"), criminal history, anything unclear | — | Manual | Left for you, highlighted |

## 6. How it is built

Research on `origin/main` at `bcc0cc6`.

**One extension.** The existing MV3 extension in `browser-extension/` ("Apply Pilot Capture") saves job posts. It grows into one "Apply Pilot" extension that saves jobs and fills forms, so users install one thing.

**Reader and writer: reused.**
- Today's in-page code, `installProtectedBrowserWorld` in `lib/application-browser/protected-browser-world.ts`, is plain DOM code. It runs as a content script in Chrome's isolated world, which keeps it apart from the page in the same way the companion's CDP isolated world does.
- These companion files drive Playwright and the Chrome DevTools Protocol, and the extension doesn't use them:
  - `protected-browser-session.ts`
  - `coordinator.ts`
  - `control-bridge.ts`
  - `form-inspection-dom.ts`
- `lib/application-runs/form-inspection.ts` hashes with `node:crypto`. The server does the hashing, or the extension uses WebCrypto.

**Classifier and answer packet: unchanged, on the server** (`lib/application-runs/question-classification.ts`, `answer-packet-service.ts`).

**Writer additions** go in the same in-page code, so the companion and the extension both get them:
- radio buttons and yes/no boxes;
- file attachment, by setting the file input's files and sending its change event;
- the combined name and link labels.

The writer already sets values and sends untrusted input events, so it needs no debugger permission. Some widgets may ignore those events. Each site is tested on a synthetic copy first, and any field that doesn't take the value is left for the user and highlighted.

**Sign-in.**
- The extension uses a scoped extension token tied to the user's Apply Pilot session, like the Capture extension's browser token.
- The token is extended to the run APIs, for the user's own runs only.
- There are no codes and no terminal.

**Permissions.** Host access only for Apply Pilot and the Greenhouse, Lever and Ashby application hosts. Chrome's install warning then names those sites instead of "all websites".

**The Apply button.**
- It uses the job's prepared run and opens its application link in a new tab.
- The extension recognizes the tab as that run's form by exact link, then reads it, drafts the answers and fills it.
- Without the extension, Apply opens the link and shows the copy-and-paste answers (today's Apply Kit).

**Written answers.**
- A new Gemini feature drafts each written question from the user's evidence.
- It uses `generateGuardedGeminiJson` (`lib/ai/guarded-gemini.ts`) and the applicant source-of-truth contract (`lib/ai/grounded-text.ts`), with the evidence checks the cover letter uses.
- It goes through the budget ledger.
- A question it can't answer from real evidence stays blank and highlighted. Nothing is invented.

## 7. Order of work

Each slice is one PR, or a small stack. Each is test-first and built on synthetic pages; agents never open employer pages. Live trials happen with the owner present.

| Slice | What | Notes |
|---|---|---|
| Now | Fix the stuck control page after a refused Fill (`fillMayHaveDispatched` is never reset) | The owner uses the companion until QA-4. The agreed "grey out Fill while the switch is off" fix is dropped, because QA-5 removes the switch. |
| QA-0 | **The sign-up, one question per screen** (§3), including the no-résumé builder. The owner's existing profile is prefilled, and the owner goes through it first. Reminder emails follow once decision 6 picks a provider. | Moves G-1 from M2. Every later slice reads its answers. |
| QA-1 | **More answers.** "Name"; combined link labels; Fill uses the sign-up's saved answers (location, work authorization, sponsorship, start date, relocation, salary, demographics); radio buttons and boxes | Server and classifier. Usable with today's companion. |
| QA-2 | **Attach files.** The approved résumé and cover letter (D-J) | In-page writer. Replaces Phase B. |
| QA-3 | **Written answers.** Gemini drafts under the truth checks | Server and AI. |
| QA-4 | **The extension.** Content-script reader and writer, token sign-in, side panel, the Apply button | The owner installs it unpacked for the self-beta. |
| QA-5 | **Fewer gates.** Remove, for extension runs: re-approving confirmed details, the Fill switch, "runs once" and Unlock | After decision 2. |
| QA-6 | **Live trials** with the owner on Greenhouse, Lever and Ashby, then the owner's real search to 20 applications | Each run's friction is fixed before the next. |

QA-0 comes first, because the other slices read its answers. QA-1, QA-2 and QA-3 touch different files and can run in parallel. QA-4 can start alongside them, because it reuses the reader and writer rather than changing them.

## 8. Decisions for the owner

All six were approved by the owner on 2026-11-30: decision 1 with the sign-up direction, and decisions 2 to 6 as recommended ("Yes, all five").

1. **Saved answers to sensitive questions.** Should Fill use your saved answers to work authorization, sponsorship and the optional demographic questions, exactly as you saved them and never written by AI? **Approved by the owner on 2026-11-30:** ask them at sign-up, "so AI doesn't need to kind of figure it out".
   - This amends D035 D-L.
   - Non-negotiable 3 still holds: these are always your own answers, never inferred or generated, and never sent to AI.
2. **One click.** Should Apply open the form and fill it straight away, so you check the filled form before Submit? **Approved by the owner on 2026-11-30** ("Yes, all five").
   - The alternative keeps a separate approval screen before anything is typed.
   - Nothing is sent until you press Submit either way.
   - This amends D034 item 4 and D035 D-H for extension runs.
3. **Credits.** Should written answers use the job's existing credit, at no extra charge? **Approved by the owner on 2026-11-30** ("Yes, all five").
4. **Chrome Web Store.** Before anyone else can install the extension, it needs a developer account on your Google account, with a one-time fee of about $5. You test it unpacked until then. **Approved by the owner on 2026-11-30** ("Yes, all five"): register at QA-6, before M2.
5. **Sites at first.** Greenhouse, Lever and Ashby only; Workday comes later. **Approved by the owner on 2026-11-30** ("Yes, all five").
6. **Reminder emails.** Pick an email provider for the sign-up reminders (§3). This is a new account with a small monthly cost. **Approved by the owner on 2026-11-30** ("Yes, all five"): a transactional provider such as Resend or Postmark, chosen with WP2.1 (email sign-in), with at most three reminders and one-click unsubscribe. Opening the provider account and its spending are still the owner's own step.

## 9. Not in scope

- Apply Pilot pressing Submit.
- A hosted browser.
- Workday, LinkedIn Easy Apply and Indeed.
- Safari, Firefox and phones.
- CAPTCHAs, email codes and logins.
- Filling a form the user didn't open from Apply Pilot.

## 10. Done when

- A new user finishes the one-question sign-up in about five minutes and lands on recommended jobs.
- A signed-up user with the extension applies to a Greenhouse, Lever or Ashby job with three clicks: Apply, Submit, Yes. There's no terminal, code, switch or extra window.
- On the owner's next three live forms, one for each site, Fill covers every field that has a saved source. It leaves only legal attestations, unclear questions and widgets it can't set, and highlights each one.
- Every written answer passes the truth checks, and nothing is invented.
- Apply Pilot never touches Submit, and the no-submit policy tests cover the extension.
