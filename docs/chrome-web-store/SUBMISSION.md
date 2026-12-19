# Chrome Web Store submission

Everything to paste into the [developer dashboard](https://chrome.google.com/webstore/devconsole), then what is left for the owner. Nothing here has been submitted.

Build both packages with `npm run package:extension`. They land in `output/`, which Git ignores:

- `apply-pilot-extension-<version>-store.zip` goes to the store. It has no `key`, because the store gives the item its own ID, and no localhost access.
- `apply-pilot-extension-<version>-tester.zip` is for installing by hand. It keeps the ID Apply Pilot already accepts.

## Store listing

**Name** (from the manifest): Apply Pilot

**Summary** (from the manifest): Save job posts, and fill the application forms you open from Apply Pilot. You press Submit; Apply Pilot never does.

**Category:** Workflow & Planning. **Language:** English (United States).

**Description:**

> Apply Pilot fills job application forms with your own answers, so you don't type the same details again and again.
>
> How it works
>
> 1. Pick a job in Apply Pilot and press Apply. The employer's form opens in a new tab.
> 2. The extension fills the empty fields with your saved details, attaches your résumé and cover letter, and shows what it filled and what it left for you.
> 3. You check everything, finish what's left and press Submit yourself.
>
> You stay in control
>
> - It fills only the form you opened with Apply.
> - It never presses Submit, signs in for you or solves a CAPTCHA.
> - It leaves anything you've already typed alone.
> - Answers written by AI are marked, so you can check them first.
>
> It also saves job posts. Open a job page, press the Apply Pilot button, check what it read, and save the job to your list.
>
> Works with application forms on Greenhouse, Lever and Ashby. You need an Apply Pilot account, which is invite-only during the beta.
>
> Apply Pilot isn't affiliated with Greenhouse, Lever or Ashby.

**Images** (in this folder): the icon is in the package. Upload `screenshot-1.png` to `screenshot-3.png` (1280 × 800) and `promo-small.png` (440 × 280). The screenshots show a made-up applicant and a made-up employer.

## Privacy tab

**Single purpose:**

> Help a job seeker apply to jobs with their own Apply Pilot account: save the job posts they choose, and fill the application forms they open from Apply Pilot with their saved answers, for them to check and submit.

**Permission justifications:**

| Permission | Paste this |
|---|---|
| `activeTab` | Used when the person presses "Read active job page" in the popup. It reads that one tab's job title, company and description so the person can check them and save the job. Nothing is read until they press it. |
| `scripting` | Runs the extension's own packaged scripts in two places: the tab above, after that press, and the application form the person opened by pressing Apply in Apply Pilot, to read its questions and type their saved answers. No code is downloaded. |
| `sidePanel` | Shows the progress of the form being filled: what was filled, what was left, and which answers AI wrote. |
| `storage` | Keeps the sign-in token and the form in progress in session storage, which Chrome clears when it closes, and remembers the Apply Pilot address and whether the person signed the extension out. |
| Host: `apply-pilot-sepia.vercel.app` | Apply Pilot's own site. The extension signs in with the person's session there, gets their answers and documents, and records what was filled. |
| Host: `boards.greenhouse.io`, `job-boards.greenhouse.io`, `jobs.lever.co`, `jobs.eu.lever.co`, `jobs.ashbyhq.com` | These sites host the application forms the extension fills. It acts only on the exact form the person opened with Apply. |

**Remote code:** No, I am not using remote code. Every script is in the package.

**Data usage.** Tick these:

- Personally identifiable information: name, email, phone and links typed into the form.
- Authentication information: the Apply Pilot sign-in token. Passwords are never read.
- Location: only the city or region the person saved, if a form asks for it.
- Website content: the application form's questions, and a job post the person chooses to save.

Don't tick health, financial, personal communications, web history or user activity. The extension doesn't collect them.

One to decide with care: some forms ask about disability or veteran status, and the extension types the person's saved answer when there is one. If you want the most cautious answer, tick **Health information** too.

Then tick all three promises: no selling of data, no use outside the single purpose, and no use for credit or lending. They are promises you make, so read them first.

**Privacy policy:** `https://apply-pilot-sepia.vercel.app/privacy`. It must be live before you submit.

## Test instructions tab

Reviewers can't get past Google sign-in and the invite list on their own. Without a working account, expect a rejection or a delay.

> Apply Pilot is invite-only and signs in with Google. Please use this test account: [GOOGLE TEST ACCOUNT EMAIL] / [PASSWORD].
>
> 1. Install the extension. Sign in at https://apply-pilot-sepia.vercel.app with the test account, in the same Chrome window.
> 2. Open the job saved for review: [LINK TO THE PREPARED JOB'S APPLY PAGE].
> 3. Press Apply. The employer's form opens in a new tab and the extension fills it. Press the Apply Pilot icon to see what was filled.
> 4. Please don't press the employer's Submit button: it's a real job.
> 5. To try saving a job, open any job post, press the Apply Pilot icon, then "Read active job page".

## What's left for you

Do these in order. The store's ID is needed before anyone can sign in from the store version, and you get it from a draft, before submitting.

1. **Fill in the six blanks** in `lib/legal-details.ts`: legal name, contact email, effective date, backup retention, minimum age and governing law. Read `/privacy` and `/terms`, because both make promises in your name.
2. **Merge and deploy,** so `/privacy`, `/terms` and `/extension` are live.
3. **Register as a developer** at the dashboard. That means accepting Google's agreement and paying its one-time fee. Use an email you'll keep.
4. **Upload the store zip as a draft.** Don't submit it yet. Copy the item ID from the dashboard: 32 letters.
5. **Make a Google account for the reviewer.** Use a new one, not your own. If your Google sign-in is still in Testing mode, add the address to its test users too.
6. **In Vercel, change two settings, then redeploy.** Set `APPLY_PILOT_EXTENSION_IDS` to the ID from step 4. Add the reviewer's email address to `AUTH_ALLOWED_EMAILS`, which is the invite list. Neither works until you redeploy.
7. **Set up the reviewer's account.** Sign in to Apply Pilot as them, add a sample résumé, and prepare one job.
8. **Paste in this page's text, upload the images and choose who can see it.** I recommend **Unlisted** for the beta: anyone with the link can install it, and it isn't in search. The review is the same for every choice.
9. **Submit.** Google says [most reviews finish within days, and some take weeks](https://developer.chrome.com/docs/webstore/review-process).
10. **After approval,** set `NEXT_PUBLIC_EXTENSION_STORE_URL` in Vercel to the item's store link and redeploy. The install page then shows Add to Chrome. Before approval the link would lead nowhere.

Decide the product's name before step 4 if you still plan to rename it. The name appears in the package, the images and this text.
