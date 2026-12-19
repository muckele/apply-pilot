import Link from "next/link";

import { PublicBrand } from "@/components/public-brand";

/** A public page that is mostly words (privacy, terms, get the extension), in the sign-up's card. */
export function PublicTextPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="signup-page">
      <header className="signup-header public-container">
        <PublicBrand />
        <Link href="/login">Sign in</Link>
      </header>
      <main id="public-main" className="signup-main public-container">
        <article className="signup-card public-text">
          <h1>{title}</h1>
          {children}
        </article>
      </main>
    </div>
  );
}
