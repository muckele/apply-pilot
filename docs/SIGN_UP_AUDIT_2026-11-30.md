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

There are four short chapters, plus the payoff. The progress bar names the chapters, so seventeen screens feel like four steps.

**1. What you want** (taps only; the first yes is easy)
1. What role do you want next? Chips with suggestions; pick several.
2. What matters most in your next job? Pick your top 3: pay, growth, remote, mission, stability, team, learning.
3. Where do you want to work? Remote, hybrid or on-site, and where.

**2. Your background** (Apply Pilot does the work)
4. Upload your résumé. "We'll fill in the rest." You can skip it and type instead.
5. Is this you? Name, email and phone, prefilled from the résumé and the Google sign-in.
6. Your links: LinkedIn, GitHub and website, prefilled.
7. Where do you live? Prefilled.
8. Anything you're proud of that isn't on your résumé? Optional, in your own words.

**3. The details**
9. When can you start?
10. What salary are you aiming for? "Used to find jobs that pay enough. Employers only see it if their form asks, and you check every form before you submit."
11. Anything you won't consider? Industries, company types or roles to avoid. Optional.

**4. Questions employers ask** (an intro screen explains why)
- The intro says: "Most applications ask these. Answer once and Apply Pilot fills them in for you. They go only into employer forms, never to our AI."
12. Are you authorized to work where you're applying?
13. Will you now or later need visa sponsorship? "We'll hide jobs that say they don't sponsor."
14. Would you relocate?
15. The voluntary questions: gender, race or ethnicity, veteran status, disability.
   - One screen each, with "Prefer not to say", and one Skip for all of them.
   - "Never used to match or recommend jobs."

**5. The payoff**
16. Add Apply Pilot to Chrome, "so Apply can fill forms for you". Skip is fine.
17. Your recommended jobs.

Small touches:
- After the role answer, echo it back: "Product support roles. We'll look for those."
- Show a "Profile ready" meter on the last screen.
- Never show a price during sign-up. When billing comes (D037), the first payment ask comes after the person has seen their matches.

## Gaps only a real sign-up can close

- Exact wording, input types and which screens can be skipped, for every tool.
- Progress bars, step counts and "takes N minutes" claims.
- When Simplify and Jobright ask work authorization, sponsorship and demographic questions, and how they explain why.
- Whether AIApply asks preference questions before its paywall.

The most useful accounts to walk, in order:
1. **Simplify**, the closest model.
2. **Jobright.**
3. **AIApply,** up to its paywall only.

Each needs a screenshot of every screen. This is the owner's call: it uses the owner's own email, and some sites' terms limit using an account to build a competing product.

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
