import type { Metadata } from "next";
import Link from "next/link";

import { PublicTextPage } from "@/components/public-text-page";
import { LEGAL_DETAILS } from "@/lib/legal-details";

export const metadata: Metadata = {
  title: "Terms of use — Apply Pilot",
  description: "The rules for using the Apply Pilot beta, in plain words."
};

export default function TermsPage() {
  return (
    <PublicTextPage title="Terms of use">
      <p>
        These terms are between you and {LEGAL_DETAILS.legalName}, who runs Apply Pilot. They apply
        from {LEGAL_DETAILS.effectiveDate}. By using Apply Pilot you agree to them.
      </p>

      <h2>This is a beta</h2>
      <p>
        Apply Pilot helps you find jobs, write a résumé and cover letter for each one, and fill application forms on
        the job sites it supports. It is an early version. Some things will break, and some forms won&apos;t fill fully.
        We may limit how much you can use it.
      </p>

      <h2>You press Submit</h2>
      <p>
        Apply Pilot prepares and fills. It never sends an application. Read every document and every field before
        you press Submit. What you send to an employer is yours, and you are responsible for it being true.
      </p>

      <h2>AI can be wrong</h2>
      <p>
        Match scores, documents and written answers are made with AI. They can contain mistakes or miss something
        important. Check them, and fix anything that isn&apos;t right. A score is our estimate. It is not the employer&apos;s view.
      </p>

      <h2>No promise of a job</h2>
      <p>We do not promise interviews, offers or jobs. Employers make their own decisions.</p>

      <h2>Fair use</h2>
      <ul>
        <li>Use Apply Pilot for your own job search, with true information about yourself.</li>
        <li>Follow the rules of the job sites you apply on.</li>
        <li>Don&apos;t use it to send spam or fake applications.</li>
        <li>Don&apos;t try to break in, overload it, or reach another person&apos;s data.</li>
      </ul>
      <p>We may close an account that breaks these rules.</p>

      <h2>Your content stays yours</h2>
      <p>
        You own your résumé, your answers and the documents made for you. You let us store and use them only to run
        Apply Pilot for you. The <Link href="/privacy">privacy policy</Link> says what that means, including what goes to AI.
      </p>

      <h2>Changes and endings</h2>
      <p>
        We may change or stop the beta, or any part of it. If these terms change, we will update this page and its
        date. You can stop at any time, and download or delete your data in Settings, under Profile.
      </p>

      <h2>The legal part</h2>
      <p>
        Apply Pilot is provided as it is, without guarantees, as far as the law allows. You must
        be {LEGAL_DETAILS.minimumAge} or over to use it, and by agreeing to these terms you confirm that you are. The law of {LEGAL_DETAILS.governingLaw} applies to these terms.
        Questions: {LEGAL_DETAILS.contactEmail}.
      </p>
    </PublicTextPage>
  );
}
