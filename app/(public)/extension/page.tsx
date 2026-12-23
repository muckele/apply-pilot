import type { Metadata } from "next";
import Link from "next/link";

import { PublicTextPage } from "@/components/public-text-page";
import { extensionStoreUrl } from "@/lib/extension-store-url";

export const metadata: Metadata = {
  title: "Add Apply Pilot to Chrome — Apply Pilot",
  description: "Get the Chrome extension that fills the application forms you open from Apply Pilot."
};

const PIN = "Pin Apply Pilot so you can find it. Press the puzzle piece at the top right of Chrome, then the pin next to Apply Pilot.";

export default function ExtensionPage() {
  const storeUrl = extensionStoreUrl();
  const signIn = (
    <li><Link href="/login">Sign in to Apply Pilot</Link> in the same Chrome window. There is no code to copy.</li>
  );
  return (
    <PublicTextPage title="Add Apply Pilot to Chrome">
      <p>
        When you press Apply Now on a job, the extension fills the employer&apos;s form with your answers, on the job sites
        it supports. You check it and press Submit yourself. It works in Chrome on a computer, not on a phone.
      </p>
      {storeUrl ? (
        <>
          <p>
            <a className="public-button public-button-primary" href={storeUrl} target="_blank" rel="noopener noreferrer">Add to Chrome</a>
          </p>
          <ol>
            <li>Press Add to Chrome above, then again on the page that opens.</li>
            <li>{PIN}</li>
            {signIn}
          </ol>
        </>
      ) : (
        <>
          <p>It isn&apos;t in the Chrome Web Store yet. If we sent you the zip file, you can add it yourself in a few minutes. If you don&apos;t have it, ask the person who invited you.</p>
          <ol>
            <li>Unzip the file. On a Mac, double-click it. On Windows, right-click it and choose Extract All. Find the folder named <code>apply-pilot-extension</code>. Put that folder somewhere you will keep it, such as Documents. If you delete or move the folder, the extension stops working.</li>
            <li>Open a new tab in Chrome. Type or paste <code>chrome://extensions</code> in the address bar and press Enter. A link to that page won&apos;t work, so you have to type or paste it.</li>
            <li>Turn on Developer mode. The switch is at the top right of that page.</li>
            <li>Press Load unpacked, at the top left.</li>
            <li>Choose the <code>apply-pilot-extension</code> folder. Pick the folder itself, not a file inside it or a folder around it.</li>
            <li>{PIN}</li>
            {signIn}
          </ol>
          <p>Chrome may remind you that Developer mode is on. That is expected for an extension added this way.</p>
        </>
      )}
      <p>
        The <Link href="/privacy">privacy policy</Link> says what the extension reads and sends.
      </p>
    </PublicTextPage>
  );
}
