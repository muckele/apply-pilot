# Apply Pilot — Roadmap Change Log

## 2026-12-23 — Apply Now button and a first-use explainer

- Step 5's button on Greenhouse, Lever and Ashby jobs now reads "Apply Now" (was "Apply").
- The first 3 presses of Apply Now show a short note before the employer's form opens: Apply Pilot fills out the application, then you check it and press the employer's Submit yourself. Its one OK button opens the form. The count is kept in the browser; change `APPLY_NOW_EXPLAINER_SHOWS` in `lib/apply-page/apply-now-explainer.ts` to show it more or fewer times.
- On a site Apply Pilot can't fill, there is no Apply Now: the coming-soon or "can't fill this site yet" note shows, with a plain "Open the employer's form" link so the user can apply directly.
- The extension's own messages still say "press Apply again"; they change with the next extension update.

## 2026-12-22 — Beta scope for the January 4, 2027 launch

- Owner decision (Mathew): the beta fills Greenhouse, Lever and Ashby only. On any other site Apply Pilot says it can't fill the form yet and to apply directly for now; Workday, iCIMS and Taleo get a named "coming soon" note on the Apply page.
- Next platforms, in order: Workday, iCIMS, Taleo (and Oracle Recruiting Cloud as Taleo's successor). Research and approach: `docs/NEXT_PLATFORMS_WORKDAY_ICIMS_TALEO.md`. No implementation yet.
- The 50-run beta test plan, including company careers pages that embed a supported form and unsupported-site checks: `docs/BETA_TEST_PLAN_2027-01.md`.

## 2026-09-24 — PR #11 state reconciliation (no strategy change)

- Reused the approved Web-first v2 roadmap as the single canonical strategy on a local branch based on PR #11 main (`4644e4f`); the released root file had still shown the older Private MVP backlog.
- Updated the mutable project-state ledger to distinguish PR #5–#11 merged source, PR #11 CI, owner-supplied deployment/anonymous health evidence, and the unverified authenticated intended user flow.
- Marked P0.4 genuine intended application trial active and unpassed; recorded unresolved production-quality `JOB_MATCH` scoring as the immediate blocker and `GEMINI_JOB_MATCH_QUALIFICATION` as a proposed bounded experiment within P1.
- Clarified technical/self-beta MVP, P1 quality maturity, and P2 no-download public product gates. P3/P4 remain outside the immediate MVP critical path.
- The 2026-09-20 adoption receipt below remains historical. This local reconciliation does not publish, deploy, call a model, or run an application trial.


## Version 2.0 — 2026-09-20 — Web-first delivery amendment

### Why this revision exists
Mathew identified required-extension onboarding as a problem for Safari/Firefox users and less-technical applicants. The roadmap now treats the web app as the product and managed-browser execution as the preferred public-delivery model, subject to feasibility and safety evidence.

### Changes from version 1.0
- P2 **Chrome Copilot** becomes **Managed Application Workspace / Browser Copilot**.
- Extensions move from the main dependency chain to optional convenience surfaces.
- The current separate Chromium runtime remains the local technical/self-beta baseline.
- Technical Human-Submit acceptance and no-download public-release acceptance are separate milestones.
- An early hosted feasibility track is added without authorizing cloud spending or replacing ongoing multi-ATS work.
- Added architecture for session ownership, automation-versus-human control, viewer access, worker liveness, hosted privacy, manual file handling, and uncertain outcomes.
- Added provider validation and stop/go evidence rather than declaring a browser vendor selected.
- Added runtime/browser dimensions to ATS support records.
- Added separate release gates, risk register, beta/economics model, and detailed agent workflow.
- Updated the reusable master prompt and documentation-adoption prompt, plus a compact future-session starter.
- Added current source research for hosted browser delivery and refreshed selected repository observations. Older external research remains explicitly inherited where not rechecked.
- Removed named-model price scenarios from the active commercial baseline; historical v1 pricing must be revalidated before use. Generic sensitivity formulas remain illustrative.
- Clarified that browser-local data in hosted execution is remote processor-held data, not data confined to the user's laptop.

### Unchanged
Multi-ATS priorities; truth above score; source-linked versus verified distinction; preserved existing values; current writable families; manual contact/source restrictions; one permanent Fill attempt; no agent employer Submit; separate personal-submission attestation; database rules; explicit scope; independently reviewed runtime changes; commit/push/merge/deploy distinctions.

### Reference-pack generation versus repository adoption
Generating version 2.0 did not install repository documentation, edit source, create a worktree, open a provider account/session, run a browser trial, operate on a database, rerun tests, commit, push, merge, or deploy.

The authorized adoption task on 2026-09-20 subsequently reconciled the pack into the 19 allowlisted documentation destinations as an **unstaged candidate** on `feature/form-inspection-answer-packet` at `2e697b0`. It preserved the original database-safety section, the previous roadmap's delivered history and deferred backlog, and the separate descendant-branch status of accepted frontend/synthetic evidence. It still did not edit product source, stage, commit, push, merge, deploy, run application tests, use a database, launch a hosted browser, or interact with an employer.

### Migration map
| Old reference | New reference |
|---|---|
| P2 — Chrome Copilot | P2 — Managed Application Workspace / Browser Copilot |
| Extension installation as default onboarding | Web app entry; optional extension only |
| One unspecified MVP release | Technical self-beta plus no-download public-release gate |
| Browser-local privacy language | Explicit local/hosted trust-boundary wording |
| Single ATS provider support flag | Provider + host + variant + action + runtime + client evidence |
| Raw historic price examples | Dated sources plus parameterized measured-cost model |

Preserve the original v1 bundle as history if desired, outside the active instruction chain. Do not leave v1 and v2 as competing canonical roadmaps in the repository.
