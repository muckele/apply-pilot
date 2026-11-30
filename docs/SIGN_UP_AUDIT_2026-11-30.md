# Sign-up audit: how eight job tools onboard people

Date: 2026-11-30 · For: Quick Apply QA-0, the one-question-per-screen sign-up (`docs/superpowers/specs/2026-11-30-quick-apply-design.md` §3)

## Method and limits

Two researchers read only public material:
- help centres and product pages;
- reviews and blog posts;
- UX teardowns.

Nobody created an account or submitted a form. Public sources rarely show screens that sit behind sign-up. So the order below is reliable at the outline level, while exact wording, input types and progress bars are mostly unknown (see "Gaps"). Several reviews come from competitors' own blogs and may be biased.

## What each tool asks, in order

| Tool | Order (as far as sources show) | Résumé | Work authorization, sponsorship, demographics | Value moment | Paywall | Confidence |
|---|---|---|---|---|---|---|
| **Simplify** (closest to Quick Apply) | Account → target role → location and experience → résumé (optional) → review profile and preferences | Optional. Parsed into one profile that feeds autofill, résumé builder and matches. | Stored in the profile for autofill. Each field can be switched off. When it's asked isn't public. | Profile-strength meter; matches from the profile | Not at sign-up (paid upgrade later) | High for the outline (own help centre) |
| **Jobright** | Sign in → target roles, job types, locations, remote → résumé → review recommended roles ("Add") → autofill or agent | After preferences; parsed into skills, experience and seniority | Work authorization is left to the user. Demographics not found. | Recommended roles straight after setup | Free tier; limits by plan | Low–medium |
| **AIApply** | Account → which feature you'll use most (résumé builder, auto apply, interview help) → preferences (level, salary, industry, role, location, work format) → plan | Inside the résumé builder, after paying (reportedly) | Not found | Little before paying | **Earliest.** A card is reportedly asked before any output. | Low–medium (sources conflict) |
| **JobCopilot** | Account → résumé → titles, locations, work type → screening answers (years, salary, work authorization) → dashboard → paid plan → autopilot or review mode | Straight after the account | Work authorization is asked with the screening answers, saved and reused | First job queue about an hour later | Before automation starts | Low–medium (one reviewer) |
| **Welcome to the Jungle (Otta)** | Top 3 priorities → locations with visa and remote → languages → start date → function → seniority → company size → industries (want and avoid) → technologies (want and avoid) → **minimum salary last** | Not in onboarding | Visa eligibility with location, offered as a filter | Only relevant roles are shown afterwards | — | Low–medium on order |
| **LinkedIn** | Current situation → suggested connections → which functions you want → guided profile | — | Not found | Connections early | — | Low–medium (partly 2016) |
| **Indeed** | Email or Google → job seeker → phone check. Preferences are an optional profile page: titles, schedule, job type, minimum pay, area, remote, commute, relocation, start date. | Optional, at apply time | Not documented | — | — | Medium |
| **Wellfound** | Profile pages: role, location, résumé, then preferences (search status, US work authorization and sponsorship, job type, location, remote, salary, company size), then culture (what matters most, markets to avoid) | Upload | Work authorization and sponsorship as preferences | — | — | Medium on fields, low on order |

## AIApply, walked live (2026-11-30)

An agent walked AIApply's sign-up in the owner's Chrome, with the owner's permission, up to the account step. It stopped at the required "Agree to our Terms of Service and Privacy Policy" box: accepting terms is the owner's act. The résumé upload was skipped, and nothing after the account step (plan or paywall) was seen.

**The shape**
- About 45 screens, all before any account. That's about 26 questions and about 14 persuasion screens.
- The homepage's "Start now" goes straight to the first question.
- The answers persist in the browser: reopening the form resumes where you left off.
- The progress bar is labelled by section (Your goals · AI experience · Job preferences · Your background · How we help), with ticks as each fills. There's no "step X of Y".
- Single-choice screens move on when tapped, with no Next button. Multi-select and slider screens have Continue. Every screen has Back.

**The order**

| # | Screen | Wording and options |
|---|---|---|
| 1 | Work status | "What's your current work status?" I'm unemployed · I'm employed · I'm self-employed / freelancing · I'm a student / looking for my first job |
| 2 | Search stage | "How are you approaching your job search right now?" Actively searching · Open to opportunities · Just exploring |
| 3 | Search length | "How long have you been job hunting?" Just started (<1 month) · 1-3 months · 3-6 months · 6+ months · I'm not actively looking right now |
| 4–5 | Two stat screens | "65% of our members find a job within the 1st month" (with a chart), then "We've solved the job search puzzle" |
| 6 | Résumé fork | "Got a CV handy?" I have a CV · I don't have a CV |
| 7 | Upload | "Upload your resume to get great matches. We'll auto-fill your answers." Uploading counts as agreeing to the terms. There is an optional newsletter box. "Skip for now" is offered. |
| 8 | Goals | "What are you looking for?" Urgent income for my basic needs · First full-time job for career start · Extra source of income · Better work-life balance · Secure, long-term job in my field · To move up in my career · Career switch to something new |
| 9 | Echo | "Thanks for sharing your goals! Now, answer a few quick questions and our AI will pick perfect jobs for you." |
| 10 | AI experience | "Have you ever tried smart tools like AI to help your job search?" Yes · Not sure · No, then a benefits screen |
| 11–16 | Job preferences | Work type (full-time, part-time, contract, internship). Minimum salary slider, **pre-set to $120,000**. Remote, hybrid or in-office. Remote perk (shown only if remote). Remote region. On-site city. |
| 17 | Work authorization | Country, then a detailed list: US Citizen · Green Card · H-1B · H-4 EAD · OPT · TN · O-1 · L-1 · DACA · EAD · E-3 · Authorized, no sponsorship needed · Not yet authorized. "This helps us match you to roles you can actually take, and keeps your applications accurate." |
| 18–24 | Background | Job titles (typed tags) · education · years of experience · professional level · "Are you open to lower-level roles?" · last job change · search strategies tried |
| 25–43 | Pain and relief | Four "Do you relate to the following statement?" Yes/No screens, for example: "Every job I like on LinkedIn already has 200+ applications." Each is followed by a fear-then-relief stat screen ("Not-so-good news" → "Good news for you"). Schedule, team size, company size, benefits, daily time for applying, and "What stops you from applying to more jobs?" are mixed in. |
| 44 | Processing | "Matching you with jobs based on your profile": a counter that stops at 78% with a five-item checklist, then moves on by itself after about 8 seconds |
| 45 | Account | "Where should employers reach you? Drop your email so we can send your tailored results…" Continue with Google or email, an optional newsletter box, a required terms box, and "Your info stays private and secure… no spam, ever." |

No demographic questions were asked.

**What works, and what we shouldn't copy**
- **Worth copying:**
  - The first questions are about the person, one tap each, starting with work status and search stage.
  - A one-tap résumé fork.
  - A goals question with human options (first job, career switch, move up).
  - A "why we ask" line on work authorization.
  - Tap-to-advance screens and section labels on the progress bar.
  - An echo after the goals answer.
- **Too long and repetitive.** Forty-five screens, with the same "puzzle" screen twice, and remote versus on-site asked several ways.
- **Unsourced statistics**, such as "80% of listings aren't really active" and "65% find a job within the 1st month". Apply Pilot's rule is honest claims only (Bible non-negotiable 9).
- **A fake progress screen and an anchored salary.** The "78%" processing counter is theatre, and the salary slider starts at $120,000. Apply Pilot should show real work (actually scoring jobs) and start salary empty.
- **The email comes last.** That maximizes sunk cost, but anyone who leaves before screen 45 can't be emailed. The owner wants reminder emails, so Apply Pilot needs the email earlier.

## The patterns that matter for Apply Pilot

1. **Start with what the person wants, not paperwork.**
   - Otta opens with "your top 3 priorities".
   - Simplify and Jobright open with the target role.
   - AIApply opens with "what will you use most".
   - Every tool asks the target role and location before the details. Only JobCopilot puts the résumé before preferences.
2. **Every tool asks three things:** the target role, the location, and a résumé.
3. **The résumé is "we do the work".** Simplify makes it optional and parses it into one reusable profile, then asks the person to review what it found.
4. **Money comes late.** Otta asks minimum salary last. Where salary appears, sources stress it isn't shared with employers.
5. **Sensitive questions come late,** and are framed as a benefit:
   - Otta's visa question works as a filter that shows only jobs you can take.
   - JobCopilot asks work authorization with the other "screening answers" employers ask, and reuses them.
   - None of the sources show demographic questions at sign-up. Simplify keeps them as optional profile fields used only for autofill.
6. **Show value before asking for money.** Jobright and Otta show recommended roles straight after setup. Reviewers' main complaint about AIApply is a card request before any output.
7. **"Answer once" reassurance:**
   - Simplify: one profile for everything.
   - JobCopilot: saved answers reused.
   - Simplify's Copilot copy says the user stays in control and clicks Submit, which is the same promise as Apply Pilot (D027).
8. **Tap to select, with exclusions.** Chips, "industries to avoid" and "not interested" lists are faster than typing, and make the person feel heard.

## Recommended order for Apply Pilot's sign-up

This order uses the public research and the AIApply walk-through. It has about 20 screens plus optional branches, takes about five minutes, and every claim on it is true. The progress bar names the chapters, single-choice screens move on when tapped, and every screen has Back.

**1. Where you are** (one tap each)
1. "What's your work status right now?" Employed · Not working · Self-employed / freelancing · Student / looking for my first job
2. "Where are you in your job search?" Actively looking · Open to the right role · Just exploring
3. "What are you looking for in your next move?" (pick up to 3) First full-time job · Move up · Switch careers · Better work-life balance · Higher pay · Stability · Remote work
   - Then an echo: "Got it. We'll look for roles that move you up."

**2. Save your progress** (the email, early but earned)
4. "Save your answers and see your matches." Continue with Google.
   - Placing it here, after three easy taps, gives Apply Pilot the email for up to three reminder emails.
   - A required terms box goes here (the user ticks it). Any newsletter box is optional and unticked.

**3. What you want**
5. "What roles do you want?" Chips, suggested from screen 3 and from the résumé later.
6. "Where do you want to work?" Remote · Hybrid · On-site, then where.
7. "What salary are you aiming for?" Starts empty, with no anchor. "Employers only see it if their form asks, and you check every form before Submit."

**4. Your background** (Apply Pilot does the work)
8. "Got a résumé?" I have one · I don't, help me build it
9. Upload ("We'll fill in the rest"), **or** the build-it branch: most recent job, what you did there in your own words, earlier jobs, education, skills.
10. "Is this you?" Name, email, phone, links and where you live, prefilled.
11. Years of experience and level, prefilled from the résumé, confirm with one tap.
12. "Anything you're proud of that isn't on your résumé?" Optional, in your own words.

**5. Questions employers ask** (an intro screen: "Answer once and Apply Pilot fills them in. They go only into employer forms, never to our AI.")
13. Work authorization: country, then status, using AIApply's detailed list. "So we only show roles you can actually take."
14. Sponsorship: "We'll hide jobs that say they don't sponsor."
15. Would you relocate? When can you start?
16. The voluntary demographic questions: one screen each, with "Prefer not to say", and one Skip for all. "Never used to match or recommend jobs."

**6. The payoff**
17. Optional: "What slows your applications down?" Forms take forever · Too many to track · Not hearing back · Not sure what fits
   - Then one honest line: "That's what Apply Pilot is for: answer once, and every form after this is filled for you. You still press Submit."
18. Add Apply Pilot to Chrome (Skip is fine).
19. "Finding your matches…" This does real work: it scores jobs for this profile and shows progress as each one finishes.
20. Your recommended jobs, with a "Profile ready" meter.

**Rules from the audit**
- No statistic that isn't ours and sourced.
- No fake progress screen.
- No pre-set salary.
- At most two encouragement screens, and each one is true.
- Every saved answer can be changed later in Settings.

## Gaps still open

- **AIApply:** everything after the account step, including the plan or paywall screens and what happens with the résumé.
- **Simplify, Jobright and JobCopilot:** all three need an account first. Accepting a site's terms and creating the account is the owner's act. Once the owner has signed in to each with Google, an agent can walk the rest of their onboarding the same way.
- **Résumé parsing:** what each site prefills from an uploaded résumé. This needs the owner to allow the walk-through to read the résumé file.

## Sources

Most are undated, retrieved 2026-11-30.

- Simplify:
  - https://help.simplify.jobs/articles/0738509-signing-up-for-simplify
  - https://help.simplify.jobs/articles/2415391-using-copilot-to-autofill-applications
- Jobright:
  - https://jobright.ai/tools/ai-job-apply
  - https://jobright.ai/orion-copilot
  - https://jobright.ai/blog/is-jobright-legit/
- AIApply:
  - https://jobright.ai/blog/?p=6561 (a competitor's review)
  - https://www.wobo.ai/blog/aiapply-review
  - https://aiapply.co/answers
- JobCopilot:
  - https://www.wobo.ai/blog/jobcopilot-review
  - https://weworkremotely.com/career-services/job-copilot
- Otta:
  - https://www.jobsearchdb.com/job-board/otta
  - https://sprounix.com/blog/otta-job-search-platform
- Indeed:
  - https://ca.indeed.com/help/job-seekers/articles/32603395892109-adding-or-editing-job-search-preferences
  - https://www.indeed.com/help/job-seekers/articles/360039056312-creating-an-account-or-signing-in
- LinkedIn:
  - https://uxcam.com/blog/how-does-linkedin-onboard-its-new-users
  - https://www.plushcap.com/content/chameleon/blog/linkedin-user-onboarding-teardown-2016 (2016)
- Wellfound:
  - https://help.wellfound.com/article/773-how-do-i-edit-my-candidate-profile
- Onboarding practice (opinion, not A/B data):
  - https://b2bgrowthinsights.beehiiv.com/p/linkedins-conversion-strategy-explained
