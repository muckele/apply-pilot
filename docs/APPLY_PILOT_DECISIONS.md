# Apply Pilot — Decision Log

Version 2.0 | Updated checkpoint: 2026-09-24 | Owner: Mathew

This log distinguishes strategic approval, implementation proposals, and observed evidence. The user's request to update the documents adopts the web-first direction for reference; it does not approve provider procurement, production edits, remote mutation, live applications, or autonomous submission.

## 1. Earlier decisions retained

| ID | Status | Decision | Meaning |
|---|---|---|---|
| D001 | User-approved strategy | Multi-ATS, not Greenhouse-only | Reuse Greenhouse work and broaden evidence, not unrestricted execution |
| D002 | User-approved strategy | Greenhouse/Lever/Ashby priority; Workday characterization | No universal provider-support claim |
| D003 | User-approved boundary | Human-Submit is the current authority model | Agent never activates employer Submit |
| D004 | Approved objective; metrics proposed | Aim for 90+ useful application quality | Internal explained metrics; not employer score or interview odds |
| D005 | Partly superseded by D016 | P0–P5: intelligence, Copilot, hybrid, autonomy, outcomes | P2 extension-first delivery is replaced; other phase intent retained |
| D006 | User-approved strategy | Mathew self-beta before broad commercialization | Measure actual value, not just volume |
| D007 | Research recommendation retained | Begin cost/outcome instrumentation early | Extend current ledger; no new analytics platform by default |
| D008 | Documentation task approved | One canonical roadmap plus concise AGENTS pointers | Preserve existing database and scoped rules |
| D009 | Research recommendation retained | Independent scoring and actual exported-file checks | Model self-scores are not certifications |
| D010 | Resolved for fixed personalized local fallbacks by PR #5 | Fail closed and remove fixed applicant/persona fallback content | Continue broader fact/source audits without implying this removed path remains live |
| D011 | Proposed acceptance model | Provider/host/form/action/runtime evidence matrix | Support is granular and dated |
| D012 | Reclassified optional | Narrow packaged extension executor if built | Not a public-use prerequisite |
| D013 | Future capability design required | Submission grants bind approved facts/materials/target | No auto-submit from subscription, score, or Fill permission alone |
| D014 | Proposed commercial control | Distinct delivered units for credits | Attested completion is not confirmed employer receipt |
| D015 | Retained execution discipline | Risk-matched verification | No full test ladder merely for Markdown or accepted mechanical steps |

## 2. Web-first amendment

### D016 — Core value without a mandatory extension
**Status:** user-requested roadmap adoption in this revision.

The web application is the primary customer product. Users should not have to install Chrome, a browser extension, drivers, or a desktop companion to receive the public managed-application service. An extension may improve capture or assistance in a user's existing browser, but cannot be the only route to core paid value.

**Supersedes:** earlier default P2 title and installation prerequisite, not existing extension code or P0 safeguards.

### D017 — Preferred managed-browser delivery, provider undecided
**Status:** strategic direction adopted; implementation is proposed and gated.

A separate Apply Pilot-managed browser is the preferred public executor. Evaluate vendor-hosted sessions and owned isolated workers. No provider is chosen, no billable session authorized, and no portability/parity claim made. Retain the local companion for self-beta and comparison.

### D018 — Two release definitions
**Status:** adopted planning clarification.

Technical local Human-Submit self-beta and no-download public Human-Submit release are distinct milestones. The latter requires accepted managed-delivery evidence. Do not retroactively call the local technical phase failed or public-ready merely because delivery requirements change.

### D019 — Human control is not a new agent command
**Status:** proposed architecture requirement for P2; current code unchanged.

Remote viewing and human interaction must be separated from automation authority. A human viewer may eventually need pointer/keyboard/file interaction under a user-control grant. The agent retains only approved fixed operations. Shared input APIs must not make human-only controls available to the model or worker policy. Visible UI gating is not enough; enforce ownership server-side.

### D020 — Hosted privacy boundary
**Status:** proposed public-release requirement.

A hosted session is not the user's device. Default toward ephemeral user-isolated contexts, no persistent recordings, minimal logs, and no credential retention unless separately approved. Verify actual provider behavior, plan-level controls, deletion, subprocessors, and contractual terms. “Recording off” does not prove logs, cookies, or server-held data are absent.

### D021 — Cross-browser public experience
**Status:** proposed support target, not tested support.

Target current desktop Safari, Firefox, Chrome, and Edge. Validate shell, viewer, handoff, uploads, clipboard, and recovery separately. Internet Explorer is outside the launch target. Mobile and assistive-technology claims require actual testing; responsive layout is not sufficient.

### D022 — Early bounded feasibility work
**Status:** recommended sequencing, not runtime authorization.

Plan H0 early, alongside—not replacing—P0 multi-ATS work. H1 synthetic hosted sessions require a separate approved environment and budget. Avoid building a complete cloud platform before a protocol/privacy/usability stop/go result.

### D023 — No silent resume/submit recovery
**Status:** retained and made explicit across delivery modes.

A viewer reconnect, worker restart, or provider switch cannot replay an application mutation or renew consumed Fill authority. A lost employer outcome remains unknown until reconciled by permitted evidence. Human attestation and independently confirmed receipt remain different evidence classes.

### D024 — P0.4 first, necessary P1 intelligence pulled forward
**Status:** owner-approved sequencing clarification; 2026-09-24.

The active next product milestone is a genuine intended P0.4 application. Its technical/self-beta MVP is primarily P0, supported by the P1 job-fit and material quality work necessary to make Mathew's actual applications effective. Complete the broader P1 intelligence program after initial P0 evidence. P2 managed delivery remains required for the complete no-download public consumer product. P3/P4 submission autonomy is outside the immediate MVP critical path. This clarifies order without redefining P0–P5 or treating synthetic trials as genuine submissions.

### D025 — Replaceable `JOB_MATCH` model qualification
**Status:** bounded candidate experiment proposed; no production-model decision.

Current unscored candidate flow needs production-quality `JOB_MATCH` scoring before useful P0.4 preparation. `GEMINI_JOB_MATCH_QUALIFICATION` may compare Gemini 3.8 Flash on a small frozen corpus against the existing conceptual rubric and approved applicant evidence. It is an evaluation inside Application Intelligence, not a roadmap phase. It grants no production routing, schema, provider commitment, database mutation, DBeaver re-score, ApplicationRun change, or employer interaction.

### D026 — MVP Bible defines MVP scope and order
**Status:** owner-requested 2026-11-03.

[`docs/APPLY_PILOT_MVP_BIBLE.md`](APPLY_PILOT_MVP_BIBLE.md) defines the MVP as six pillars (master resume, job discovery, tailored documents, apply, tracker, interview prep) delivered through milestones M0–M3. It supersedes the scope and ordering parts of D024 and D025: P0.4 browser-fill acceptance is one part of the Apply pillar rather than the whole critical path, and the pending `JOB_MATCH` qualification becomes a short task rather than a gate. Every safety boundary in this log and in `AGENTS.md` remains.

### D027 — MVP apply mode: the user clicks Submit
**Status:** owner-approved 2026-11-03.

Apply Pilot prepares documents and answers and fills supported fields; the user activates the employer's Submit. Automatic submission is outside the MVP. This confirms D003 for the MVP.

### D028 — Review and land the PR #31–#35 stack
**Status:** owner-approved 2026-11-03.

The evidence-bound generation stack (`codex/job-match-gap-evidence-v33` and its base PRs) is reviewed, repaired to green CI and offered for owner merge.

### D029 — Gemini as the single MVP AI provider
**Status:** owner-approved 2026-11-03.

All MVP AI features run on Gemini through the hard budget ledger. OpenAI and Kimi paths leave the MVP critical path. Model IDs and prices are still recorded per call; this is not a claim about any model's quality.

### D030 — Agent git authority
**Status:** owner-approved 2026-11-03.

Agents may commit to feature branches, push them and open draft pull requests. Only the owner merges to `main`. Agents do not deploy, spend money, interact with live employer pages or submit applications.

### D031 — Edited documents: allow edits, mark them
**Status:** owner-approved 2026-11-03.

Users may edit tailored resumes and cover letters and export them. AI-generated lines keep their fact citations; user-authored edits are marked as the user's own; an edit that changes a factual claim is flagged for the user's review before export. This relaxes the PR #35 rule that any manual edit blocks export permanently. It does not allow AI-generated text without citations.

### D032 — Stay on Gemini 3.8 Flash through the January 2027 price increase
**Status:** owner-approved 2026-11-04.

Google's Standard price for Gemini 3.8 Flash doubles on 2027-01-01, from $0.75/$3.75/$0.075 to $1.50/$7.50/$0.15 per million input/output/cached tokens. Apply Pilot keeps using Gemini 3.8 Flash, and the compiled price registry records both prices. After the increase takes effect, the owner revisits the model choice, including whether to stay on Gemini or move to another AI platform. This confirms D029 until then. So that every feature still fits at the new price, the compiled per-request maximum rises from 10¢ to 15¢ (the largest worst case, `JOB_MATCH`, is about 14.5¢). The $5 monthly hard cap, $1.50 automation allowance and 5¢ confirmation threshold are unchanged.

### D033 — Cover-letter readability: employer lead lines and tense-safe grammar
**Status:** owner-approved 2026-11-06 (PR #60).

Cover letters only; the tailored-résumé grammar is unchanged.

1. **Employer lead line.** Each work record publishes one stock line, built only from that record's own fields: "From <start> to <end>, I was <title> at <employer>." for a past role, or "Since <start>, I have been <title> at <employer>." for the current role. A record with no title, employer or start date, or a past role with no end date, gets no line. The line is allowed only as the first sentence of a paragraph whose every evidence sentence cites that record. The finalizer puts it there, and the claim check rejects it anywhere else. Other stock lines stay allowed anywhere.
2. **Past-tense was/were.** The grammar allows was or were before a passive participle ("I was recognized for …", "I was promoted to …", "<Team> playbooks were adopted by …"). It never allows them before an active résumé verb unless "by" follows, and never allows "I were". The forced "I recognized for …" wording is gone.
3. **Tense tightened.**
   - An added am, is or are needs a present-tense source: the summary, a skill, the current role, or a fact that itself says am/is/are. So "I am a <title>" is allowed only for the current role or the summary.
   - An added I stands only where the verb rule puts it: directly before the fact's own active verb, at the start or after up to three leading framing phrases.
   - Letters that passed before may now fail. The repair rewrites such a claim from its own cited fact when a wording passes, and otherwise removes and reports it ("truth outranks scores").
4. **Employer order** stays résumé order (most recent first).
5. **Prompt version** stays 14.

### D034 — Fill may use the applicant's own confirmed contact details and links
**Status:** owner-approved 2026-11-10, after the first real Greenhouse Fill trial filled only 2 of 19 fields ("The process should be completely streamlined … if some of the information is missing, perhaps we can flag it to the user").

1. **Source.** The owner confirms their application details once on a "Your application details" screen: name, preferred name, email, phone, LinkedIn, GitHub and website. The screen is prefilled from the parsed master résumé and from earlier answers. Confirmed values are stored as ordinary, unmasked Answer Vault rows (contact rows in a `CONTACT` category), so no migration is needed.
2. **Fill authority.** `CONTACT` questions become proposable, like `PROFESSIONAL_LINK`, but only from a confirmed, active, non-sensitive vault row whose question classifies to the same field. A "confirm your email" field uses the confirmed email. A contact field that may belong to someone else (a reference, referrer, emergency contact, manager or recruiter) or to a non-personal channel (work or company email) is never proposable, and neither is an unlabeled field with only an autocomplete hint. This is classifier version 2, so inspections made under version 1 are stale and the form must be inspected again.
3. **Missing details are flagged, never guessed.** With no confirmed value, a contact field stays manual with reason `UNCONFIRMED_APPLICANT_CONTACT`, and the screen lists what's missing.
4. **Nothing else changes.** Each proposed answer is still reviewed. Fill is still one permanent attempt that fills only empty fields. The applicant still clicks Submit. Uploads, dropdown widgets, sponsorship and demographic answers still need their own decisions.

### D035 — Assisted-apply redesign: the twelve decisions in `ASSISTED_APPLY_UX_REDESIGN.md`
**Status:** owner-approved 2026-11-10 ("Lets implement the 12 decision"), as recommended in PR #69. The owner's answer was relayed by the main session.

1. **D-A: where the guide lives.** On the job's Apply Kit page. The application page keeps a small summary card.
2. **D-B: the Assisted Fill switch.**
   - It stays account-wide, and is managed from the guide and from Settings.
   - Fill also turns off automatically when an application is finished or stopped. That is a small server change, audited like any policy change.
3. **D-C: one click to open the form.** "Open and read the form" sends the existing Open, then Read, commands. Nothing new crosses the bridge.
4. **D-D: companion sign-in.** Keep the typed one-time code, with clearer guidance.
5. **D-E: starting the companion.** Keep the terminal command, shown filled in with a Copy button. A one-click launcher waits for the M3 delivery decision.
6. **D-F: recording after an assisted application.** The Kit's "I applied" may add the documents sent and the minutes to an application that a run already marked Applied. It does not change the status, and the protected run-completion transaction stays untouched.
7. **D-G: "sensitive" in the Answer Vault.** Relabel only, with no database change.
8. **D-H: approving answers.** One screen and one click.
   - Every proposed answer shows in full, with its source.
   - "Approve these N and continue" approves the ticked answers, rejects the unticked ones, and then confirms the review.
   - If anything changed after it was shown, nothing is approved.
9. **D-I: Greenhouse dropdowns (Phase B1).** Allowed with the redesign's §6.2 guard rails:
   - values come only from confirmed details, and confirmed country and state are added to "Your application details" as part of B1;
   - exactly one option must match, or the field stays manual;
   - sensitive questions are never filled;
   - Fill checks the chosen value afterwards;
   - Fill is still one attempt.
10. **D-J: approved document uploads (Phase B2).** Allowed with the §6.2 guard rails:
    - only the two approved, attached versions, named on the approval screen;
    - fields that take several files, or that ask for anything else, stay manual;
    - the uploaded versions are recorded as "what I sent";
    - the acknowledgement covers uploads.
11. **D-K: Phase C sign-up.** The one-question-per-screen sign-up (G-1 / WP2.6) stays in M2. It is not built now.
12. **D-L: saved work-authorization and sponsorship answers.** Fill never uses them in the MVP. Bible non-negotiable 3 is unchanged.

For D-I and D-J, this approves building and testing against a synthetic page only. Each still needs one live trial with the owner present, because the owner does every step on the employer's page. Agents never open employer pages.

### D036 — Get ready to apply: one Apply page and an A–D grade on every job
**Status:** owner-approved 2026-11-11, after the third live trial stalled in tailoring ("It shouldn't be this difficult … we need to keep this very simple for our users"). Full design: `docs/superpowers/specs/2026-11-11-get-ready-redesign-design.md`. Builds on D035 (PR #69).

1. **One Apply page per job** (`/jobs/[id]/apply`) with one ten-step list: match, your experience, documents, Prepare, then D035's Apply Pilot browser steps. It folds in draft PR #66 and D035's unbuilt UX-5a, 5b, 5c, 6 and 8.
2. **Your experience:**
   - One sentence per requirement, kept in this browser as you type.
   - Checked in the page before anything is sent, with one sentence of at most 200 characters.
   - One "Everything I wrote above is true" tick.
   - **Update my score** only saves the lines and re-scores.
3. **Documents** take one click with the cost shown in the page. A document that's ready to use is attached to the application without changing its status.
4. **Grades A–D on one scale:** A = 85–100, B = 70–84, C = 55–69, D = below 55.
   - A light AI grade (`JOB_GRADE`) covers new jobs that fit the user's preferences, in batches, within daily and monthly limits, after a one-time opt-in.
   - The detailed match replaces the quick grade when you apply.
   - Never called an ATS score. No algorithm grade.
5. **Cost questions only while testing, asked in the page.** `AI_COST_QUESTIONS=OFF` for launch waits for a one-time consent at sign-up.
6. **Unchanged:** Prepare's 85 fit and confidence rule on a current reviewed match, owner-attested facts, Fill and completion rules, server-side cost control.
   - One additive enum value (`JOB_GRADE`), migrated in production only with the owner's explicit authorization.
   - *Prepare's 85 fit and confidence rule is superseded by D040 (2026-12-03).*

### D037 — Fewer touchpoints now; plans sold as credits after the self-beta
**Status:** owner-approved 2026-11-13, during the first Ashby trial. That trial's re-score needed a second confirmation box, the old score disappeared once lines were saved, and the paid answer was then refused. The owner said: "If users have to do a lot of different work and you have to teach them how to use the app, then it's more difficult to sell the value of this application. There should be less touch points." They also said: "I think we should use the same window everywhere."

1. **Step 2 is one button.** It records the "these are true" attestation, saves the lines and re-scores. This replaces D036's separate truth tick and Update my score.
2. **One large result window after every score.**
   - **A:** "Create my résumé and cover letter" or "Not now".
   - **B:** what's still missing, plus Create or "Find better-fit jobs".
   - **C or D:** "This may not be a good fit. Let's look at other jobs.", which goes to Jobs. Nothing is created.
   - A job that's already an A on the master résumé skips step 2.
3. **No prices in the product.** This replaces D036 item 3's in-page cost and item 5's testing-only cost questions on the Apply page.
   - The hard monthly AI cap and per-request maximum stay as hidden server guards.
   - The user is told once that their data goes to Google Gemini.
4. **"Did you apply?" is one click.** On return from the employer's application, the same window asks. "Yes, I applied" records Applied with the attached documents, and the job appears in the Applications list.
5. **A repairable paid answer is kept.** If one matched keyword in a paid score isn't backed by both quotes, that keyword is dropped, and a match is dropped only when it has no keyword left. The score is left as Gemini gave it, with no confidence cap: the owner judged a cap "really convoluted for users". Anything that can't be repaired honestly is still refused.
6. **Plans, later.**
   - Apply Pilot will be a flat-fee subscription with plan tiers.
   - One credit is the tailored résumé and cover letter for one job, used when the user says yes in the result window. Re-scores and recording an application never use a credit.
   - Running out of credits sends the user to upgrade, while the tracker and documents already made keep working.
   - Plans come only after the product works fully for the owner ("until we have a fully functioning product that works and works for me, then I'm not going to try to sell it").
7. **Unchanged:**
   - Prepare's 85 fit and confidence rule. *Superseded by D040 (2026-12-03).*
   - Owner-attested facts, which are never invented.
   - Fill, its review, and the user's Submit (D027).
   - The budget ledger.

### D038 — Claude keeps the MVP order and timing
**Status:** owner-granted 2026-11-13. The owner said: "I'll allow you to manage when we should introduce different features. And any single time that we do add any additional goals or features to the MVP list, you can reorder the kind of roadmap based on what you think is going to be the best way to reach those MVP goals."

1. Claude keeps the Bible's §7 "Current order to MVP".
2. When the owner adds a goal or feature, Claude places it, gives it a start trigger, and reorders the list to reach the Definition of done fastest, without asking first.
3. Each change is recorded in the Bible's §12 and reaches the owner as a draft PR.
4. **Not covered by this grant:**
   - merging, which stays with the owner (D030);
   - new scope or goals;
   - pricing;
   - spending;
   - schema or production changes;
   - live employer steps;
   - the non-negotiables.

### D039 — Quick Apply: AI-written answers, the user's Submit, and a Chrome extension
**Status:** owner-approved 2026-11-30 ("Yes, extension").

**Why.** In the 2026-11-30 live Ashby trial, the companion flow took ten steps and Fill covered 2 of 12 fields. The owner said: "It needs to be like a quick apply button … If we leave it like this, then users are just not going to utilize the service." The design is in `docs/superpowers/specs/2026-11-30-quick-apply-design.md`.

1. **AI writes the answers; the user presses Submit.**
   - Apply Pilot drafts every answer from the user's own background, under the existing truth checks.
   - The user presses the employer's Submit. D027 is unchanged.
2. **The Chrome extension is the main way Fill reaches a form,** in the user's own browser.
   - The Apply page's copy-and-paste answers stay for anyone without it, so D016's rule that no extension is required for core value still holds.
   - The hosted managed workspace (old P2) waits for evidence that installing the extension loses users.
   - The local companion stays as a test rig. It is not a user surface.
3. **Details are entered once, in a sign-up that asks one question per screen** (the owner, later on 2026-11-30).
   - The sign-up is the guided sign-up goal (G-1), moved from M2 into M1 as QA-0. It builds the profile that the résumé, tailoring, form answers and recommendations use.
   - It asks work authorization, sponsorship and the voluntary demographic questions once. Fill then uses those answers exactly as given. They are never written by AI, never sent to AI, and never used for matching. This amends D035 D-L, and was spec §8 decision 1.
4. **Follow-on choices, approved 2026-11-30 as recommended** ("Yes, all five"; spec §8):
   - **Fill straight after Apply.** Apply fills the form at once, and the user checks the filled form before Submit. This amends D034 item 4 and D035 D-H for extension runs. Nothing is sent until the user presses Submit.
   - **Credits.** AI-written answers come out of the job's existing credit, at no extra charge.
   - **Chrome Web Store.** The developer account (about $5, one time, on the owner's Google account) is registered at QA-6, before M2. The owner self-beta uses the unpacked extension until then.
   - **Sites.** Greenhouse, Lever and Ashby first; Workday later.
   - **Reminder emails.** A transactional provider such as Resend or Postmark, chosen with WP2.1, sends at most three reminders, each with one-click unsubscribe. Opening the account and its spending stay the owner's own step.
5. **Unchanged:**
   - no auto-submit;
   - no CAPTCHA, login or email-code handling;
   - sensitive answers never inferred, generated or sent to AI;
   - the budget ledger and user isolation.
6. **Amendment, 2026-12-03 ("Fix all three", after the owner's first one-press Apply on Linear/Ashby):**
   - **The location typeahead (one custom widget).** Fill may choose the applicant's own saved location from a form's suggestion list. It types the saved city into an ARIA combobox text input that names its list, then activates the one option in that list whose text matches the saved location (pointerdown, mousedown, mouseup, click on that option only). Nothing else gains a page action: buttons, links, Submit, other widgets and everything outside that list keep the no-click policy. No match, or more than one, undoes the typed city and leaves the field to the user.
   - **Attached files are named after the applicant** (`<First>-<Last>-Resume.docx`, `<First>-<Last>-Cover-Letter.docx`), from their confirmed name, checked everywhere against one strict pattern.
7. **Amendment, 2026-12-03 ("Yes, build all four", after the owner's one-press Apply on Figma/Greenhouse):**
   - **One widget's own reaction fails only its own field.** After a write, a change that stays inside the written field's own box (the control, its own fieldset or group if that holds no other field Fill may write, and what it names with `aria-controls`/`aria-owns`) is that field's; only help text may change there. The field is then judged by its value: a phone number reformatted with the same digits is filled; a value that can't be confirmed fails that field alone ("check this question") and Fill goes on. Any other change (another field, a field added or removed, a replaced control or form, an extra event) still stops the whole Fill, and so does leaving the page. The companion stays stricter: it re-checks the published reading before each field.
   - **Order:** other answers first (written answers included), then attachments, then phone numbers, then the location typeahead.
   - **A file input named only by a button's text** ("Attach") takes its group's label ("Resume/CV").
   - **Where the applicant will work from** ("From where do you intend to work?" and similar) is their saved location. Its help must be empty or only the location's format ("Please list city and state"). For any location question, help or a section heading about moving or a future place, or help about the job's own place, keeps it for the user.
   - **Every location text field** (not the typeahead) is typed as "City, ST" from the saved Location line; a full state or province name is shortened only in the saved country.
   - **Greenhouse's react-select dropdowns (the fourth build).** Fill reads a closed react-select by its input and react-select's own structure, and fills only:
     - **Location (City)**, from the saved location, picking the one search result that is the saved place;
     - **work authorization and sponsorship**, only from the saved answer for that named country (QA-1: one country's answer is never used for another);
     - a **Country** dropdown, from the saved Country. The phone's own Country picker is never picked: Greenhouse moves the cursor into the phone box when one is chosen, which would break the no-focus-stealing rule (owner, 2026-12-03: "don't steal focus"). It is kept when the phone widget (or the applicant) set it, and otherwise left for the applicant. A dropdown is the phone's Country picker when a fieldset or group around it holds the phone box and no other question, or when its question names a country, isn't a yes/no question or about working there, and a phone box is in the same section of the form (a phone group with no fieldset). A fieldset around the whole form is not the phone's group;
     - **the phone beside it, in international form.** A phone that shares its section with a Country dropdown is typed as "+1" and the saved number's own digits when the saved Country is the United States or Canada ("909 555 0100" is typed "+1 9095550100"). Greenhouse's phone widget then sets the Country itself, with no cursor move, and Fill finds it kept. Only when the saved number is a North American number with no country code yet (ten digits, area code and exchange starting 2-9, no "+"); the digits are never changed. Elsewhere a national number can't be told from one that already carries another country's code, so it is typed exactly as saved and the Country stays the applicant's. The phone is verified by its digits (#130). The saved Country is part of that phone's packet input;
     - every other dropdown stays the applicant's: EEO and demographic questions stay excluded, and "Have you worked here before?" and anything unknown stay manual (never inferred, never written by AI).
   - **Which country's saved answer.** "The country for which you applied" / "this country" names the job's own country: Fill takes the saved answer for that country only when the job's location names exactly one country (Figma: "United States"); otherwise the question stays manual. A question that names no country at all is about the job's own country too when its location names one: that country's saved answer (or one that names no country) applies, and another country's never does. **When the job's country is unknown, such a question takes only a saved answer that names no country** (owner's ruling on the re-check, 2026-12-03; this replaces QA-1's fallback to any one country's answer). Sign-up saves country-named answers, so in practice that question stays the applicant's. A country counts only as a whole part of the location ("New Mexico" names no country). The job's location names its country when a part is that country's name, with only words like "Remote" around it ("Remote US", "US-Remote", "Remote in the US"), or a US state or Canadian province by its code or name ("Austin, Texas" and "Seattle, WA" are the United States; "Toronto, ON" is Canada). A code that is also an ISO 3166-1 country code (CA, IL, DE, IN, MA, GA, PA, TN, SK…) names neither ("San Francisco, CA", "Toronto, CA", "Tel Aviv, IL", "Chicago, IL"), unless another part names the country by its own name; a region's name never settles it ("Ontario, CA" may be Ontario, California). An earlier ruling kept "CA" as California; it was reversed on 2026-12-04 because "Toronto, CA" would then take a saved US answer. A country right before another country's state ("Mexico, MO", "Australia, WA") names none. Two countries, a state beside another country ("Perth, WA, Australia"), or several places of which one names no country ("New York, NY; London") name none. The job's country is part of the packet's input, so a job that moves country rebuilds the packet.
   - **A question asked the other way round** ("Can you work without sponsorship?", "Do you not require sponsorship?", "Are you exempt from needing sponsorship?", "Is sponsorship unnecessary for you?", "free from", "independent of"), or with "lack", "absent", "optional", "unauthorized", "ineligible" or "waived", is never answered from the saved yes or no; it stays the applicant's. Only the usual ways of asking take it ("Are you (legally) authorized / eligible to work in …?", "Do you have the right to work in …?", "Will you (now or in the future) require / need (visa) sponsorship …?", "Visa sponsorship required?"), followed only by a place or purpose; "Would you decline sponsorship?" or "Have you been denied work authorization?" stay the applicant's. A section heading that turns it around keeps it too. Its help may only say how to answer ("Please answer Yes or No", "Select one"); any other help ("Answer Yes if you do not require sponsorship", "Select Yes only if you are already authorized") keeps it for the applicant. A trailing list of the answers ("(Yes/No)") doesn't count as turning it around. A Country question whose help is about the job's own place or about moving isn't the saved Country.
   - **The new page actions, all on that one dropdown and all untrusted:** typing the saved answer's first part into its own search input (as the location typeahead types); keydown and keyup ArrowDown on its input to open its list; one cancelled click on the one option of the list it opened that is exactly the saved answer (for the location, the saved place by the typeahead's rule); and, leaving the field to the applicant, keydown and keyup Escape on its input to close the list Fill opened. Never Enter, never pointerdown, mousedown or mouseup, never anything on another element. No single exact option leaves the field empty for the applicant ("Pick yours from the list"); a pick the dropdown doesn't show fails that field only ("check this question"). Every wait ends within 7.5 seconds of Fill starting on the dropdown, and Fill answers at once when asked after that.
8. **Amendment, 2026-12-04 ("Yes, build both", after the owner's Figma/Greenhouse Apply on production):**
   - **Existing accounts give the sign-up's location and work-eligibility answers on "Your application details".** Accounts made before the sign-up never gave them, so Fill left Location (City), Country, "From where do you intend to work?" and work authorization to the applicant. The page now has "Where you live" (City, State or region, Country; `#location`) and "Work eligibility" (`#work-eligibility`).
   - **The same rows the sign-up saves,** from the same helpers in `lib/sign-up/vault.ts`: City, State or region, Country and the derived Location line, and each country's work-authorization and sponsorship question. Fill's rules for them are unchanged (one country's answer is never used for another).
   - **Saving there confirms them,** as D034 does for contact details: one Save button, and a masked or turned-off row is unmasked and turned back on. Where you live is prefilled from saved rows, else the profile location, else the résumé's, only when it is clearly one place, and marked until saved. A Yes or No is only the applicant's own choice: never prefilled from anything but their own saved answer, and a question left blank is never written or turned off. The profile isn't changed, and there is no schema change.
9. **Amendment, 2026-12-04 (fixes after the owner's next Figma/Greenhouse Apply on production `c1684b0`):**
   - **The résumé and cover letter go once per Fill attempt, not once per run.** Every extension Apply press opens a fresh copy of the form and fills it once, so an earlier attempt's record no longer keeps the document from a later press. This replaces QA-2c's server rule "never a field this run already sent a document to". Review S1's protection stays in the page: an input that already holds a file is kept, nothing is attached once the applicant has chosen or dropped a file there, and an input a widget replaced (Greenhouse's chip) can't be written. Within one attempt the file is still issued once. Known limit: a form that restores an earlier upload as a chip beside an empty input (a saved draft) would get the file again; such a form (Workday) needs its own check before it is supported.
   - **A job listed in several places.** A place whose only signal is a code that may be a region or a country ("San Francisco, CA") no longer makes the whole location unclear when another place names a country by its own name and the code is one of that country's states or provinces: "San Francisco, CA • New York, NY • United States" and "San Francisco, CA • United States" are the United States. "Toronto, CA • London, UK", "San Francisco, CA • Berlin, DE", "San Francisco, CA • New York, NY" and any one such place alone still name none. This narrows item 7's "several places of which one names no country name none".
   - **"Save it once" only when nothing is saved.** The note's and side panel's link (#133) appears only when the applicant has nothing saved that the field could take, in any country (no active, unmasked answer of its kind). When answers are saved but don't fit the job (its country is unclear, or they are another country's), the field is plainly left for the applicant, with no link. The server says which in the publish result (`nothingSaved`, never stored); there is no schema change.
10. **Amendment, 2026-12-04 ("Yes, build it", after production `fdd487b` failed the Figma résumé although its chip showed):**
   - **The file waits for the page to settle.** Before a file is attached, Fill waits until the page has made no DOM change and fired no input or change event for 500 ms, at most 3 s in all, then attaches it and the chip rule judges as before. An input or change event, or the applicant's own hand, while it waits stops the write before anything is sent.
   - **Two kinds of change no longer count against the chip:** announcements in the live regions of a react-select Fill filled on this page; and an attribute change on an element that is no control, no field's choice and not a dropdown's shown value, inside another field's own widget (inside the form, around no other field). Everything else outside the upload's group still fails it: another field's value or shown value, fields added or removed, replaced controls, anything in `<head>`, the rest of the form or the page, page events, the applicant's hand, navigation. *2026-12-05:* the next Figma retry read back `OUTSIDE_CHANGE_FORM`: Greenhouse's Cloudflare Turnstile at the end of the form completes on its own timing, and the Submit button it enables flips. Two more no longer count, narrowed after the change's security review and re-review: the `disabled`, `aria-disabled` or `class` of the form's default button, in a part of the form that holds no field, once it reads enabled and with no `::before`/`::after` text; and a change that is no text change in a silent box, such as Turnstile's widget (an element in a part of the form that holds no field, inside only `<div>` and `<span>` up to the form, whose own light tree is only `<div>`, `<span>` and hidden inputs named like none of the form's controls, with no text node at all, shown or hidden, no `role`, `title` or `aria-*` attribute, no open shadow root, no `::before`/`::after` text or list marker, and nothing drawn of its own: no list item, no background, border or list-style image and no `content` of its own). Anything else still fails it: Submit's text, its other attributes or its turning off, another button; any text change; and, in that box, any text node, any element but `<div>`, `<span>` or a hidden input (a control, `<img>`, iframe, custom element, slot), an ARIA attribute, `::before`/`::after` text, a list marker, a background, border or list-style image, or an element's own `content`. Accepted limits, which the world can't see: what a closed shadow root holds (Turnstile's iframe host is one, and the world can't tell which elements host one); a silent element styled to draw anything beyond those checks (e.g. via other CSS: shadows, coloured boxes, a `mask-image` or `clip-path`, an image on an empty `::before`/`::after`), in place or over other content; the form's Submit button drawing an image through its excused `class` change; text a CSS rule elsewhere (`:has()`, sibling selectors) shows because of an excused change; text or elements removed from a part of the form that holds no field; and a custom field inside a closed shadow root.
   - **Why it failed is recorded.** A closed code (`chipCheck`: where the outside change was, an outside event, new text, busy, name not shown, reading changed, the applicant, a lost form, the work budget) goes from the world to the extension's finalize step and is kept in that step's sent-document record (`artifactReference`). The side panel shows it under "Developer details". No page text, no schema change. *2026-12-05:* the next Figma retry stored a code that nothing could read back, so the run's own Fill status (GET `/fill-attempt`) now reports it on that FAILED / FILL_WRITE_FAILED step only; the Apply page and the companion accept it there and read the step as before.
   - **The note's wording.** When the only stop is the last field, a file whose upload shows its name, and the reason is the upload itself not being done (busy, new text beside the name), the note and side panel leave that field to check ("Apply Pilot filled this, but the form changed it afterwards…") instead of "stopped partway". Only then can the world vouch that nothing else changed; any change or event outside the upload (even one only in `<head>`, since the world keeps only the first outside change) keeps "stopped partway", so a rewritten answer is never hidden (security review F1/R1). The résumé's own row says to check it either way. The attempt is still recorded as it ended.

### D040 — Fill works on A and B matches
**Status:** owner-approved 2026-12-03 ("A and B grades only"). In the owner's live test, a real job scored 72% (a B) with match confidence 62, and Prepare refused it under the old rule: fit and match confidence both 85 or more. Asked what Fill should allow, the owner chose A and B grades only.

This supersedes "Prepare's 85 fit and confidence rule" in D036 item 6 and D037 item 7.

1. **Fill is allowed when the current reviewed match's fit is 70 or more.** That is an A or a B on D036's scale: A = 85–100, B = 70–84, C = 55–69, D = below 55.
2. **Match confidence is shown, never a gate.**
   - The Apply page still shows it beside the grade.
   - The plan's own confidence (a different number, from Prepare's planner) still adds a review item against the stored minimum. It doesn't stop an extension Fill, and the companion keeps its one review click.
3. **A product rule, not a setting.**
   - The 70 is the grade scale's B boundary, fixed in code.
   - Prepare no longer reads the stored `minimumFitScore` or `minimumConfidenceScore` for its gate.
   - The columns, their defaults (85) and stored rows stay as they are, so there is no schema change and no data migration.
4. **What the Apply page says:**
   - **A:** the grade, fit and confidence, with nothing added.
   - **B:** "A stretch, but you can apply. Fill works on A and B matches."
   - **C or D:** D037's message, "This may not be a good fit. Let's look at other jobs.", and Fill stays blocked.
   - "Apply on my own" (copy and paste) stays available for every grade.
5. **Unchanged:**
   - a current reviewed match is still required;
   - owner-attested facts, which are never invented;
   - the résumé, and the cover letter when required, ready and attached;
   - the Fill rules;
   - the user's own Submit (D027).

### D041 — Saved answers: explain an experience once, reuse it on later jobs
**Status:** owner-requested 2026-12-21, built on `feature/saved-answers`, not merged. The owner: "if you don't save those answers... it's not going to know from a previous application that, hey, I do have this experience." The design is in `docs/superpowers/specs/2026-12-21-saved-answers-design.md`.

Until now a line typed in step 2 of the Apply page belonged to one job, so the next job asked again. This is the later owner decision that `docs/EVIDENCE_CORRECTION_SNAPSHOT_DESIGN.md` left open.

1. **Step 2 keeps what the user explains.**
   - A new or changed line is also saved in the Answer Vault as an experience answer, tagged with the skills the line itself names, together with the job's review or not at all.
   - Never kept: a line that says the user lacks something, anything about their own eligibility, pay, health, place or other personal matters, and a line picked from the résumé. Work with such things ("Ran payroll for hourly wages") is experience, and is kept. A line that means nothing without its question ("Yes", "5 years"), a plan, or someone else's work isn't kept either: on a later job nobody sees the question it answered.
   - When the user changes a line to a no, or answers the same requirement with one, the saved answer that said they do is paused, never deleted. Something else written over a saved answer doesn't always change it ("I don't have 5 years of it" is neither a plain no nor experience to keep). So step 2 then shows what the saved answer says, with a link to change it.
   - The same answer is kept once. Masked and other kinds of answers, and the sign-up's own, are never changed. A paused one is changed only when the user answers the same requirement again in new words: that answer takes its place and is used again.
2. **It comes back on later jobs** that ask for the same requirement or for a tagged skill.
   - On a job with no current saved review, the box is filled in and labelled "From your saved answers". It needs no new tick when it is unchanged, whole, and either was given for the same requirement or names the skill itself: the user already confirmed exactly that. Otherwise it does, also for a product named like an ordinary word ("Access control" is not Microsoft Access).
   - On a job already reviewed, or already applied to, nothing is filled in. A reviewed job offers it with a button.
   - A longer answer is fitted by whole sentences, never cut inside one, or shown in full for the user to shorten.
3. **It answers employers' forms.** When Apply Pilot drafts a form's written questions, a question that names a tagged skill gets the saved answers that name that skill as facts, at most ten, even when the job never listed the skill. Drafts keep the same citations, truth checks and "Written by Apply Pilot — check it" marker.
4. **Limits are read and shown.** A limit written in a question ("200 characters or less", "150 words max") counts like the field's own. Whole sentences are dropped to fit, never cut. After a fill, step 5 lists each question with a limit and what the answer uses, or that it was left for the user.
5. **The user stays in charge.** Settings shows each answer and its skills, and lets the user edit, pause or delete it. That doesn't change applications already prepared.
6. **Career facts now have two sources:** the master résumé, and what the user wrote and confirmed themselves. Neither is ever inferred, and the master résumé is never changed.
7. **Unchanged:**
   - snapshot schemas and hashes, prompts, truth checks and AI consent. A saved answer reaches AI only as a line the user saved on that job, or as a fact for a form question it matches, and the consent text beside Apply says so;
   - sensitive answers are never sent to AI, and Fill never types an experience answer as saved.

## 3. Still requires an explicit decision

- Provider/region/account plan, DPA/retention terms, funded experiment budget, and credentials.
- Implementation of a session broker, runtime provider adapter, queue, schema change, or remote worker.
- Exact human navigation handoff and whether/how automation can resume after manual interaction.
- User-directed hosted file transfer; this is distinct from automatic file upload.
- User-directed hosted login/passkey/MFA flow or persistent employer identity.
- Additional writable families beyond confirmed contact details and links (D034), Greenhouse dropdowns from confirmed details (D035 D-I) and approved document uploads (D035 D-J).
- Acceptable mobile/accessibility limitations and release support scope.
- Two-provider narrower beta versus three-provider priority target.
- Any automated submission, legal-answer automation, or unattended operation.
- Actual subscription prices, credit allowances, refunds/rollover, or claimed hiring impact.

## 4. Precedence and amendment record

Apply platform/safety instructions and current explicit user authorization first, then applicable repository instructions and the accepted scoped task. This roadmap supplies strategy and cannot overrule mandatory database rules or an active narrower action limit.

When a newer user authorization explicitly changes scope, record exactly which old restriction it supersedes and which restrictions remain. Do not repeatedly ask for approval already granted. If an enforced tool/workspace access gate still denies the change, stop and report the actual gate; do not bypass it.

Approval of this document permits maintaining this reference. It does not authorize everything described inside it. Future proposals become implementation scope only through an explicit task.
