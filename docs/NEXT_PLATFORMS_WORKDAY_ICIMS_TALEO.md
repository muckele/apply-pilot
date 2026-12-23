# Next platforms: Workday, then iCIMS, then Taleo

Status: roadmap and research only. Nothing here is built. Owner decision (Mathew, 2026-12-22): the January 4, 2027 beta ships with Greenhouse, Lever and Ashby, and on any other site Apply Pilot says it can't fill the form yet and to apply directly. Workday, iCIMS and Taleo come next, in that order.

Research was done on 2026-12-22 from public pages only (no accounts, no sign-ups, no forms). Lines marked *unconfirmed* rest on general knowledge, not on a source that was read.

## What the beta does on these sites today

- `lib/browser-extension/coming-soon-platforms.ts` recognises the three platforms by host. The Apply page then says, for example, "Apply Pilot can't fill Workday forms yet. Workday is coming soon, so apply directly for now." Recognising a host never makes it fillable; only `SUPPORTED_APPLICATION_HOSTS` does.
- Any other unsupported site, including a company careers page that embeds one of these platforms, keeps the general note: "Apply Pilot can't fill this site yet."
- The extension is unchanged. If Apply is pressed on an unsupported site, it already says it fills Greenhouse, Lever and Ashby only (`RUN_HOST_UNSUPPORTED`). If an employer moves the form to its own site, it says the company's site can't be filled yet (`COMPANY_SITE`).

## Workday

- **Where it lives:** the employer's career site on `{tenant}.wd{N}.myworkdayjobs.com`, and some on `myworkdaysite.com` (*the exact list of N values is unconfirmed*).
- **Sign-in:** most employers require a Candidate Home account. Workday's admin guide lets employers require one for every application, so it is usually one account per employer. Workday announced a shared "Workday Candidate Profile" on 2026-10-13 (email plus one-time code, about 80% of standard fields prefilled, no new account per company), expected generally available in early 2027. That will change the sign-in step and may reduce the value of filling standard fields.
- **Form:** a multi-page wizard: résumé upload and parsing, My Information, My Experience, questions, voluntary disclosures, review. Fields carry stable `data-automation-id` attributes, and dropdowns and dates are custom widgets rather than native inputs (*unconfirmed*).
- **API:** none for applicants. Workday's recruiting web services are for employers and their integration partners.
- **Existing tools:** Simplify Copilot fills Workday, iCIMS and Taleo, with the user submitting. Job App Filler is an open-source (BSD-3) extension that fills Workday by finding fields and firing the page's React change events. Some extensions also fill Workday's Create Account form; Apply Pilot must not.
- **Approach for Apply Pilot:** the user signs in or creates the account themselves. Apply Pilot starts filling only once it sees a wizard step after sign-in, fills one page at a time, and the user presses Next and Submit. Study Job App Filler's field handling before writing our own.

## iCIMS

- **Where it lives:** usually `careers-{company}.icims.com`, and often embedded in the company's own careers page in an iframe (*the iframe parameter is unconfirmed*).
- **Sign-in:** new applicants create a login and password; many portals also offer Google, LinkedIn, Facebook or Microsoft sign-in.
- **Form:** multi-step: email, profile (a résumé upload may prefill it), screening, EEO and job questions, submit. Some portals offer "Finish Later".
- **API:** none for applicants; partner integrations are on the employer side.
- **Existing tools:** Simplify and others fill it in the page.
- **Approach for Apply Pilot:** the extension needs host access to `*.icims.com` and must run in frames, so it works inside a company page's embed. The email and login step stays the user's.

## Taleo, and Oracle Recruiting Cloud

- **Where it lives:** `{zone}.taleo.net/careersection/{section}/jobapply.ftl`, per Oracle's documentation. Taleo Business Edition is on `*.tbe.taleo.net` (*unconfirmed*).
- **Sign-in:** employers set up registration and passwords, so it is usually one account per employer. Forms are older server-rendered pages across several steps (*unconfirmed*).
- **Replacement:** Oracle is moving customers to Oracle Recruiting Cloud (`*.oraclecloud.com/hcmUI/CandidateExperience/…`), which verifies candidates with a code sent by email or text rather than a password. No Taleo end-of-support date was found.
- **API:** Oracle's recruiting APIs are for the employer's own systems, not for applicants.
- **Approach for Apply Pilot:** build Taleo after Workday and iCIMS, and plan Oracle Recruiting Cloud as its own adapter. The user enters any verification code; Apply Pilot never reads or types it.

## Rules that carry over to every new platform

- The user always signs in, creates accounts, answers CAPTCHAs and presses Submit.
- No private or reverse-engineered endpoints.
- Detect the platform by page signature as well as host, because employers front these platforms with their own domains and embeds.
- Add a platform to `SUPPORTED_APPLICATION_HOSTS` and the manifest only after it passes the beta test plan's runs for that platform.

## Sources

- Workday admin guide, career sites: https://doc.workday.com/admin-guide/en-us/human-capital-management/recruiting/career-sites/gtv1538650489786.html
- Workday Candidate Profile announcement, 2026-10-13: https://newsroom.workday.com/2026-10-13-New-Workday-Candidate-Profile-Lets-Job-Seekers-Save-Their-Information-Once-and-Use-It-Every-Time-They-Apply-Through-Workday
- Simplify Copilot: https://simplify.jobs/md/copilot
- Job App Filler (open source): https://github.com/berellevy/job_app_filler
- iCIMS candidate guide: https://community.icims.com/articles/HowTo/Candidate-Guide-to-the-iCIMS-Talent-Platform
- Taleo supported URLs: https://docs.oracle.com/en/cloud/saas/taleo-enterprise/otrcg/c-taleo10supportedurls.html
- Taleo product page: https://www.oracle.com/taleo/index.html
- Oracle Recruiting candidate confirmation: https://docs.oracle.com/en/cloud/saas/talent-management/faimh/enable-candidate-autoconfirmation.html
