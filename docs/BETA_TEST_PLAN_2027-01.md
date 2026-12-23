# Beta test plan for the January 4, 2027 launch

Scope (Mathew, 2026-12-22): the beta fills forms on Greenhouse, Lever and Ashby only. Every other site shows a clear note that it isn't supported yet and to apply directly. More platforms follow (docs/NEXT_PLATFORMS_WORKDAY_ICIMS_TALEO.md).

Mathew runs 50 applications before the testers start: 20 developer tests across several sites, then 30 workflow tests. He presses Submit on every one himself.

## Mix of runs

- **Direct board links:** most runs use the platform's own job page (`boards.greenhouse.io`, `job-boards.greenhouse.io`, `jobs.lever.co`, `jobs.eu.lever.co`, `jobs.ashbyhq.com`). Spread them across all three platforms.
- **Company careers pages that embed a supported form:** at least 5 of the 20 developer tests and at least 8 of the 30 workflow tests start from a company's own careers page that embeds a Greenhouse, Lever or Ashby form (for example a page with `gh_jid` in its link). This is where platform detection is most likely to slip. For each one, record whether Apply Pilot recognised the form's platform, filled it, or showed the "can't fill this site yet" note, and whether that was right.
- **Unsupported sites:** at least 3 runs on Workday, 2 on iCIMS and 1 on Taleo, plus at least 2 company pages that embed Workday or iCIMS. Nothing should be filled. Check that the Apply page shows the right note:
  - Direct Workday, iCIMS or Taleo links: "Apply Pilot can't fill Workday forms yet. Workday is coming soon, so apply directly for now." (with that platform's name).
  - Company pages that embed one of them: "Apply Pilot can't fill this site yet." The platform is not named there, because the link is the company's own site.
  - If Apply is pressed with the extension installed, the side panel should say it fills Greenhouse, Lever and Ashby only, or that the company's own site can't be filled yet.

## For every run, note

- The job link and which of the groups above it belongs to.
- What Apply Pilot showed before Apply and in the side panel.
- Whether every filled answer was right, and anything left for you.
- That nothing was submitted without you pressing Submit.

## Pass bar before testers start

- Every supported run fills without a wrong answer you would have sent.
- Every unsupported run shows the right note and fills nothing.
- Every embedded run is either filled correctly or shows the general note; none fills the wrong form.
