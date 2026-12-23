# Apply Pilot extension

One Chrome extension that does two things:

- **Save a job.** Read the job post in the active tab, check every field, and save it to Apply Pilot. Nothing runs until you click.
- **Fill an application.** On a job's Apply page in Apply Pilot, press **Apply**. The employer's form opens in a new tab, and the extension fills the empty fields it has answers for and outlines the rest. You check the form and press the employer's **Submit** yourself. Apply Pilot never presses Submit.

It fills only forms on Greenhouse, Lever and Ashby, and only the exact form you opened with Apply. It never navigates, logs in, solves CAPTCHAs or enters email codes.

## Install it by hand

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `browser-extension` folder.
4. Pin the Apply Pilot icon to the toolbar.
5. Sign in to Apply Pilot in the same Chrome window. The extension connects by itself when you open it or press Apply. There's no code or token to copy.

Testers get a zip instead, with the same steps in `INSTALL.txt`.

The extension's ID is always `pjhmhcgokpjogapiojdkeiljjifecnhd`; the public `key` in `manifest.json` fixes it. Apply Pilot accepts sign-ins only from that ID, plus any listed in `APPLY_PILOT_EXTENSION_IDS`.

To use Apply Pilot running on this computer, open **Setup → Apply Pilot address (for development)**, enter `http://localhost:3000`, and press **Use this address**. Only this folder has that setting: the packages below leave it out.

## How sign-in works

- The extension asks Apply Pilot for a token using your existing Apply Pilot session in Chrome.
- The token can save jobs and work on your own application runs, and nothing else. It lasts 8 hours; the extension silently gets a new one while you're signed in.
- It is kept only in the extension's background memory (`chrome.storage.session`), so closing Chrome clears it. Pages, the popup and the form-filling script never see it.
- **Setup → Sign this browser out** revokes it. **Settings → Integrations** in Apply Pilot lists and revokes every browser token.

## What it can touch

- Apply Pilot (`apply-pilot-sepia.vercel.app`; also `localhost` in this folder, for development).
- `boards.greenhouse.io`, `job-boards.greenhouse.io`, `jobs.lever.co`, `jobs.eu.lever.co` and `jobs.ashbyhq.com`.
- The active tab, only when you click **Read active job page**.

Nothing runs on a page until you press Apply in Apply Pilot. The form reader and writer are Apply Pilot's protected in-page code, run in Chrome's isolated world, so the employer's page scripts can't reach the extension.

## Building

`dist/` is built from `src/` and committed, so the folder loads as is. After changing `src/` or the in-page world, run:

```bash
npm run build:extension
```

`tests/browser-extension-policy.test.ts` fails if `dist/` is stale.

## Packaging

```bash
npm run package:extension
```

This writes two zips to `output/`: one for the Chrome Web Store and one for testers. Listing text, permission reasons and the steps left for the owner are in `docs/chrome-web-store/SUBMISSION.md`. Raise `version` in `manifest.json` for every store upload.
