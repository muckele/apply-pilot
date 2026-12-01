# Sign-up audit: how eight job tools onboard people

Date: 2026-11-30 · For: Quick Apply QA-0, the one-question-per-screen sign-up (`docs/superpowers/specs/2026-11-30-quick-apply-design.md` §3)

## Method and limits

Two researchers read only public material:
- help centres and product pages;
- reviews and blog posts;
- UX teardowns.

Nobody created an account or submitted a form. Public sources rarely show screens that sit behind sign-up. So the order below is reliable at the outline level, while exact wording, input types and progress bars are mostly unknown (see "Gaps"). Several reviews come from competitors' own blogs and may be biased.

## What each tool asks, in order

This table comes from public sources. The live walk-throughs further down supersede it wherever they differ (AIApply, Simplify and JobCopilot).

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

## AIApply after the account step (2026-11-30)

The owner asked for the accounts to be created on his behalf. The main session ticked AIApply's terms box and signed up with Google, then stopped at the paywall without entering anything.

1. **"Before 😔 / After 🤩."**
   - Before: endless networking, overwhelming job boards, manual applications.
   - After: automated applications, interviews faster.
   - A live-looking feed: "In the past 24 hours: 5,392 people received interview invitations" and "493 people found jobs", each with half-masked email addresses.
2. **The paywall comes straight after, with no dashboard first.**
   - **Urgency:** a "Discount expires in 09:54" countdown, and "One Time Only: Get 30% Off Today".
   - **A personalized mock preview:** "34 applications sent for you, running daily". It uses the person's own job titles at named companies (Shopify, Notion, Revolut), plus "Reply from a recruiter at Shopify". Nothing in it is real.
   - **Plans:**
     - 100 a month at $49, crossed out from $74;
     - 250 a month at $99, crossed out from $149;
     - 750 for $199 every 3 months, crossed out from $299. This one is pre-selected as "Best value".
     - Each price is also shown per week ($12, $23, $16).
   - **"Cancel anytime. No lock-in."** with Stripe shown.
   - **A return figure worked out from the person's own answer:** "Based on your $[salary] salary floor, each day is worth $[salary ÷ 365]… you've already more than covered the cost."

## Simplify, walked live (2026-11-30)

The main session created the account with Google, and an agent walked the onboarding to the dashboard. It's 14 screens, with Next fixed at the bottom, a thin progress bar and no step count. A "Michael, Founder" avatar with a speech bubble adds reassurance on several screens.

1. **Urgency.** "How soon are you looking to land your job?" ASAP · Within 3 months · Within 6 months · Passively browsing.
2. **Where.** "What locations do you want to work in?" Chips by country, for example Remote in USA, NYC, SF Bay Area or Los Angeles.
3. **Pitch.** "Find your dream job 5x faster", with "Trusted by 2M+ job seekers with 500k+ offers landed".
4. **Résumé, early.** "Upload your resume to get matched with jobs!" Privacy line: the résumé is only used for matching and never shared with advertisers. There is an "I don't have a resume" link.
5. **Analysis.** "Analyzing Your Skills…" with a percent counter and rotating feature pitches, about 10 seconds.
6. **"Resume Analysis Complete! Just confirm a few final details."** No parsed fields are shown, so the person never sees what was read.
7. **Experience** (pick up to 2): Internship · Entry Level & New Grad · Junior (1-2) · Mid-level (3-4) · Senior (5-8) · Expert & Leadership (9+).
8. **Role.** "What kind of role are you interested in?" Search plus popular chips. **Only one role family is allowed**, and common titles such as "Solutions Engineer" returned no results.
9. **Salary.** A minimum salary slider, pre-set to $100k.
10. **The value moment:** "We Found… [N] jobs paying over $[salary] that match your requirements", echoing back the person's locations, salary, remote preference and role.
11. **Source.** "How did you hear about Simplify?"
12. **A recruiter testimonial.**
13. **A plan.** "Welcome [first name]. Land a job by [a date 30 days out]", a goal date it made up. It also shows an open-role count that disagreed with screen 10, and claims "30 mins per week" against "10-15 hrs".
14. **A skippable upsell.** "Let AI apply to jobs for you with Autopilot", with Skip for now.
15. **Then the dashboard:** Matches · Jobs · Autopilot · Tracker · Documents.

**Not asked at all:**
- work authorization or visa;
- demographics;
- employment status;
- phone;
- marketing opt-ins.

No paywall appeared during onboarding.

## Jobright (an existing account)

The owner already had a Jobright account signed in to Chrome. Its new-user onboarding couldn't be seen without signing him out, which was not done. Its signed-in home shows three things:
- **A big match ring on every job,** for example "90% STRONG MATCH".
- **A completion checklist tied to a prize:** "Complete to Win 1v1 Private Coaching", at 50%, with two steps: Customize Your Resume, then Enable Autofill Extension.
- **An upsell pop-up when you arrive:** "Your Exclusive Offer. Not hearing back? Let's talk to a Recruiter." It shows "🔥Match Found", then "You've been matched with a senior recruiter from top firms", with Google, Indeed, Meta, Microsoft and Amazon logos, and a "Meet My Coach" button.

## JobCopilot, walked live (2026-11-30)

The main session created the account with Google (country, then terms). An agent then walked "Setup your first copilot". It stopped at the last step without pressing "Save Configuration", which would have started automatic searching and filling. No price or paywall appeared during setup.

1. **Step 1 of 4: where and what.**
   - Remote and on-site/hybrid toggles. Remote defaults to "Worldwide".
   - Job type chips.
   - Up to 5 job titles. The titles can also come from "Favorite Jobs" or "Applied Jobs".
2. **Step 2: optional filters.**
   - A Job Match toggle: "only apply to jobs where you meet more than half of the key requirements", with a High / Higher / Highest slider.
   - Seniority, time zones, then advanced filters (industry, language, radius, keywords, companies to exclude).
3. **Step 3: "Doing great so far! Now let's complete screening questions."**
   - A résumé upload, which grades the résumé (Length, Content, ATS-friendly) and prefills phone, city, state, title, LinkedIn and an AI-written summary. **The summary overran its own 500-character limit.**
   - Then one long form of about 25 fields:
     - phone, location, notice period;
     - countries authorized to work in, sponsorship, nationality;
     - current and expected salary, an experience summary.
   - A collapsible "Additional Screening Questions" section: travel, relocation, languages, date of birth, GPA, over 18, gender, disability, military, race/ethnicity, driving licence, security clearance. Only some of these have "Prefer not to say".
   - The required postcode and nationality errors appear only after Next, one at a time.
4. **Step 4: "Final Step!"**
   - Choose "Auto-Save & Manual Review" (it fills forms but you submit; **"Recommended for new users"**, the default) or "Full Auto-Apply".
   - Three reassurance ticks: it searches every 4 hours, AI answers the screening questions, and it never re-applies.

It asks no job-search-status or employment-status question, and shows no job counts or previews.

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
   - Then the value moment, borrowed from Simplify but with a real number: "We found [N] jobs that match." It repeats their roles, places and salary back to them. The count comes from Apply Pilot's own job list.

**4. Your background** (Apply Pilot does the work)
8. "Got a résumé?" I have one · I don't, help me build it
9. Upload ("We'll fill in the rest"), **or** the build-it branch: most recent job, what you did there in your own words, earlier jobs, education, skills.
10. "Is this you?" Name, email, phone, links and where you live, prefilled.
11. Years of experience and level, prefilled from the résumé, confirm with one tap.
12. "Anything you're proud of that isn't on your résumé?" Optional, in your own words.

**5. Questions employers ask**
- An intro screen says: "Answer once and Apply Pilot fills them in. They go only into employer forms, never to our AI."
- It offers **Answer now (about 2 minutes)** or **Later**. Simplify asks none of these at sign-up, and JobCopilot tucks them in an optional section. Letting people defer them protects completion, and Fill asks again the first time a form needs one.
13. Work authorization: country, then status, using AIApply's detailed list. "So we only show roles you can actually take."
14. Sponsorship: "We'll hide jobs that say they don't sponsor."
15. Would you relocate? When can you start?
16. The voluntary demographic questions: one screen each, with "Prefer not to say", and one Skip for all. "Never used to match or recommend jobs."

**6. The payoff**
17. Optional: "What slows your applications down?" Forms take forever · Too many to track · Not hearing back · Not sure what fits
   - Then one honest line: "That's what Apply Pilot is for: answer once, and every form after this is filled for you. You still press Submit."
18. Add Apply Pilot to Chrome (Skip is fine).
19. "Finding your matches…" This does real work: it scores jobs for this profile and shows progress as each one finishes. Then an honest plan based on their search status, for example "About 10 strong matches a week. We'll email you when new ones arrive." There's no invented deadline.
20. Your recommended jobs, with a "Profile ready" meter.

**Rules from the audit**
- Show what was read from the résumé, and check it. Simplify shows nothing, and JobCopilot's own summary broke its own limit.
- Allow several role families. Simplify allows one and missed common titles.
- Add a few short notes in the founder's voice on key screens. Simplify's "Michael, Founder" bubbles make it feel cared for.
- Default to the safe mode, and say so. JobCopilot labels "fill, you review and submit" as "Recommended for new users". That is Apply Pilot's only mode.
- Never block on a field the person can't easily answer (postcode, nationality). Every sign-up field is skippable except the email.
- When billing comes, make the first offer a skippable upsell after the person has seen their matches, as Simplify does. Never use a countdown, crossed-out prices that were never charged, or a made-up preview, as AIApply does.
- No statistic that isn't ours and sourced.
- No fake progress screen.
- No pre-set salary.
- At most two encouragement screens, and each one is true.
- Every saved answer can be changed later in Settings.

## Gaps still open

- **Jobright's new-user onboarding.** The owner already had an account, and signing him out was out of bounds. A second Google account would be needed.
- **JobCopilot's plan and price screens** appear only after "Save Configuration", which starts automation, so they weren't seen.
- **AIApply's dashboard** sits behind its paywall.

## Sources

Most are undated, retrieved 2026-11-30.

- Live walk-throughs, 2026-11-30, in the owner's Chrome with his permission: aiapply.co, simplify.jobs, app.jobcopilot.com, and jobright.ai (signed-in home only).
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
