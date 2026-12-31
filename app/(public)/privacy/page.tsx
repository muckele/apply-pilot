import type { Metadata } from "next";
import Link from "next/link";

import { PublicTextPage } from "@/components/public-text-page";
import { LEGAL_DETAILS } from "@/lib/legal-details";

export const metadata: Metadata = {
  title: "Privacy policy — Apply Pilot",
  description: "What Apply Pilot and its Chrome extension collect, where it goes, and how to delete it."
};

// Every statement here describes what the code does today. Change the page with the code.
export default function PrivacyPage() {
  return (
    <PublicTextPage title="Privacy policy">
      <p>
        This policy covers the Apply Pilot website and the Apply Pilot Chrome extension. Apply Pilot is run
        by {LEGAL_DETAILS.legalName}. The policy applies from {LEGAL_DETAILS.effectiveDate}. Questions or requests: {LEGAL_DETAILS.contactEmail}.
      </p>

      <h2>The short version</h2>
      <ul>
        <li>We use your data to help you find jobs, write your documents and fill application forms. Nothing else.</li>
        <li>We do not sell your data, and we show no ads.</li>
        <li>Your saved answers about work authorization, gender, race, veteran status and disability are never sent to AI.</li>
        <li>The extension fills only the application form you open with Apply. It never presses Submit.</li>
        <li>You can download or delete your data in Settings, under Profile.</li>
      </ul>

      <h2>What we store</h2>
      <ul>
        <li>Your account: the name, email address and picture from your Google sign-in, and the sign-in tokens Google gives us. We never see your Google password.</li>
        <li>Your résumé: the file you upload, its text, and the facts we read from it.</li>
        <li>Your profile: contact details, links, the roles and places you want, salary target, skills and goals.</li>
        <li>Your answers to the questions employers ask. The next section is about these.</li>
        <li>Your saved experience answers: what you tell us about a skill a job asks for, kept so later jobs don&apos;t ask again.</li>
        <li>Your job search: jobs you save, your match results, your applications, contacts, tasks, reminders and notes.</li>
        <li>Documents and drafts: résumés, cover letters and written answers made for a job.</li>
        <li>Interview practice: your notes, any transcript you paste, and any recording you choose to upload.</li>
        <li>Form records: the questions on each application form the extension read for you, the answers prepared for it, and which fields were filled.</li>
        <li>Tester feedback: your answers to the feedback form while Apply Pilot is being tested, any final note you leave, and when you finished your test applications.</li>
        <li>Activity records: what was done in your account and when, how much AI you used, and when you agreed to the terms and which version.</li>
      </ul>

      <h2>Your answers to personal questions</h2>
      <p>
        You can save answers about work authorization, visa sponsorship, gender, race, veteran status and
        disability. They are optional. We keep them so you don&apos;t have to type them on every form.
      </p>
      <ul>
        <li>We never send these saved answers to AI, and we never use them to match you with jobs.</li>
        <li>They go to an employer only when a form you open with Apply asks for them, or when you copy them in yourself.</li>
        <li>If you write the same facts in your résumé, in a line you add for a job or in a saved experience answer, that text can be sent to AI with the rest of it.</li>
      </ul>

      <h2>What the Chrome extension does</h2>
      <ul>
        <li>When you press Apply, it reads the application form that opens: the questions, the kinds of fields, the choices and the page address. It sends these to Apply Pilot so your answers can be matched to the form.</li>
        <li>It types your answers into empty fields and attaches your résumé and cover letter. It leaves anything already filled in alone.</li>
        <li>It tells Apply Pilot which fields were filled, kept or left for you. It does not send us what was already typed in the form.</li>
        <li>It reads a job page only when you press the button for it. It shows you what it read, and sends it only when you press save.</li>
        <li>It notices when a tab opens on Apply Pilot or a job site it supports, so it can find the form you opened. It does not keep or send your browsing history.</li>
        <li>It never presses Submit, signs in for you, or solves a CAPTCHA.</li>
      </ul>
      <p>
        The extension signs in with your Apply Pilot session and gets an access token that lasts 8 hours. The
        token and the form you are working on are kept in Chrome&apos;s session storage, which Chrome clears when
        you close it. The extension also remembers the address of Apply Pilot, and whether you signed it out. We
        keep a scrambled copy (a hash) of the token, and its first few characters so Settings can list it. To stop
        the extension in a browser, open it there and choose Setup, then Sign this browser out, or remove it from
        Chrome. You can also revoke its token in Settings, under Integrations. A browser still signed in to Apply
        Pilot gets a new one the next time you use the extension there.
      </p>
      <p>
        Apply Pilot&apos;s use of information received from Google APIs, including Chrome APIs, follows the{" "}
        <a href="https://developer.chrome.com/docs/webstore/program-policies/limited-use" target="_blank" rel="noopener noreferrer">
          Chrome Web Store User Data Policy, including the Limited Use requirements
        </a>
        . We use what the extension reads only to save jobs, prepare applications and fill them for you. We do not use
        it or pass it on for ads, credit checks or lending. No person reads it unless you agree, we need to for security, or the law requires it.
      </p>

      <h2>What goes to AI</h2>
      <p>
        Apply Pilot uses Google Gemini. During testing we may also use Anthropic&apos;s Claude for some of the same tasks.
        We send the AI only what each task needs, when that task runs:
      </p>
      <ul>
        <li>When you add your résumé: its full text, including any contact details written in it.</li>
        <li>When you check a match, write a résumé or cover letter, or press Prepare: the job post, your résumé, your job preferences, and the lines you wrote for that job.</li>
        <li>When you press Apply with the extension: the form&apos;s written questions, your saved experience answers that match them, the job, facts and skills from your résumé, the skills in your profile, and the lines you wrote for that job.</li>
        <li>When you practice for an interview: the job post, facts from your résumé, your career goals, the answers you type, and the notes or transcript you enter. Recordings are not sent.</li>
        <li>When you ask for an email reply: the email and the job it is about.</li>
        <li>If you turn on scoring for new jobs: the same details as checking a match, for each job it scores.</li>
        <li>If you&apos;re testing Apply Pilot: your feedback form answers and any final note, when we use AI tools to help us read through testers&apos; feedback.</li>
      </ul>
      <p>
        Each company handles what we send under its own API terms. Google keeps what we send to Gemini for 55 days to
        watch for abuse. Anthropic deletes what we send to Claude within 30 days, but keeps it for up to 2 years if its
        safety systems flag it. We can&apos;t delete these copies early.
      </p>

      <h2>Gmail, only if you connect it</h2>
      <p>
        Connecting Gmail is optional and separate from signing in. Apply Pilot can then read messages but cannot
        send, change or delete them. It looks for job emails when you search or scan, and shows the sender, subject,
        date and a short preview. It saves a message only when you choose to. Gmail access tokens are encrypted. You
        can disconnect at any time, which clears them, and delete saved messages when you do.
      </p>

      <h2>Third parties we share data with</h2>
      <p>We share your data only with these companies, and only for the reason given:</p>
      <ul>
        <li>Google: your name and email when you sign in with Google, what each AI task needs when Gemini runs it (see What goes to AI), and your Gmail messages if you connect Gmail.</li>
        <li>Anthropic: what each AI task needs, if we use Claude for that task during testing (see What goes to AI).</li>
        <li>Vercel: everything you use in Apply Pilot passes through it, because it hosts the app and stores your uploaded files. Like any web host, it sees technical details such as your IP address, and its logs clear within {LEGAL_DETAILS.backupRetention}.</li>
        <li>Neon: everything Apply Pilot stores about you, because it hosts our database. Its backups clear within {LEGAL_DETAILS.backupRetention}.</li>
        <li>USAJOBS, TheirStack and SerpApi: the job titles and place you search for, so they can find new jobs. This happens when you save the jobs you&apos;re looking for (TheirStack and SerpApi only if your list changed), or sync or test a job source. Apply Pilot also searches them on its own with the titles and place you saved: TheirStack and SerpApi the first time you open Apply Pilot each day and again when you change that list, up to three times a day, and USAJOBS every few hours. They don&apos;t get your name or email.</li>
        <li>Employers and the sites that run their forms, when you submit an application.</li>
      </ul>
      <p>
        A cookie keeps you signed in. Your browser also keeps your theme and drafts you haven&apos;t saved. We use no
        advertising or tracking cookies. When someone uses a one-time sign-in code we also keep their IP
        address, to stop people guessing codes, until a routine cleanup removes it.
      </p>

      <h2>Downloading and deleting your data</h2>
      <p>
        Both are in Settings, under Profile. The download is a file with your profile, résumé text, saved answers, jobs,
        applications, documents and interviews. It leaves out the original files you uploaded, sign-in tokens, and
        the form records described above.
      </p>
      <p>
        We keep your data until you delete it. To delete your account, type DELETE MY DATA there. This removes your
        account and everything stored under it from our database and file storage, and it can&apos;t be undone. We finish every
        deletion request within {LEGAL_DETAILS.deletionDeadline}, and we aim to finish much sooner. A few things remain:
      </p>
      <ul>
        <li>Applications you already sent. Ask the employer about those.</li>
        <li>Request counters that hold an internal account number and nothing else about you. A routine cleanup removes them.</li>
        <li>Copies in our hosting companies&apos; backups and logs, which clear within {LEGAL_DETAILS.backupRetention}.</li>
        <li>What the AI services already received, which they keep for the periods described under What goes to AI.</li>
      </ul>
      <p>You can also remove Apply Pilot&apos;s access in your Google Account settings.</p>

      <h2>Age, and changes to this policy</h2>
      <p>
        Apply Pilot is for people aged {LEGAL_DETAILS.minimumAge} or over and isn&apos;t meant for anyone younger. We don&apos;t
        ask for your date of birth. If this policy changes, we will update this
        page and its date. See also our <Link href="/terms">terms of use</Link>.
      </p>
    </PublicTextPage>
  );
}
