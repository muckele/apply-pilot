import assert from "node:assert/strict";
import test from "node:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import ExtensionPage from "@/app/(public)/extension/page";
import PrivacyPage from "@/app/(public)/privacy/page";
import TermsPage from "@/app/(public)/terms/page";
import { extensionStoreUrl } from "@/lib/extension-store-url";
import { LEGAL_DETAILS, unfilledLegalDetails } from "@/lib/legal-details";

const STORE_LINK = "https://chromewebstore.google.com/detail/apply-pilot/pjhmhcgokpjogapiojdkeiljjifecnhd";

function render(page: () => React.ReactNode) {
  const html = renderToStaticMarkup(createElement(page));
  const text = html.replace(/<[^>]+>/gu, " ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/\s+/gu, " ");
  return { html, text };
}

async function withStoreUrl(value: string | undefined, run: () => void) {
  const previous = process.env.NEXT_PUBLIC_EXTENSION_STORE_URL;
  try {
    if (value === undefined) delete process.env.NEXT_PUBLIC_EXTENSION_STORE_URL;
    else process.env.NEXT_PUBLIC_EXTENSION_STORE_URL = value;
    run();
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_EXTENSION_STORE_URL;
    else process.env.NEXT_PUBLIC_EXTENSION_STORE_URL = previous;
  }
}

test("every legal detail still in brackets is listed as unfilled", () => {
  assert.deepEqual(unfilledLegalDetails({ ...LEGAL_DETAILS, legalName: "[LEGAL NAME]", contactEmail: "hello@example.com" }).includes("legalName"), true);
  assert.equal(unfilledLegalDetails({ ...LEGAL_DETAILS, contactEmail: "hello@example.com" }).includes("contactEmail"), false);
  const filled = Object.fromEntries(Object.keys(LEGAL_DETAILS).map((key) => [key, "given"])) as typeof LEGAL_DETAILS;
  assert.deepEqual(unfilledLegalDetails(filled), []);
});

test("the privacy policy and terms render with the owner's details still to be filled in", () => {
  const privacy = render(PrivacyPage).text;
  const terms = render(TermsPage).text;
  for (const [key, value] of Object.entries(LEGAL_DETAILS)) {
    assert.ok(privacy.includes(value) || terms.includes(value), `${key} is shown on a page`);
  }
});

test("the privacy policy covers what the store listing needs it to", () => {
  const { text } = render(PrivacyPage);
  assert.match(text, /Chrome Web Store User Data Policy, including the Limited Use requirements/u);
  for (const said of [/Google Gemini/u, /Vercel/u, /Neon/u, /8 hours/u, /Gmail/u, /DELETE MY DATA/u, /do not sell/u, /never press(?:es)? Submit/u]) {
    assert.match(text, said);
  }
  for (const answer of ["work authorization", "gender", "race", "veteran", "disability"]) {
    assert.ok(text.toLowerCase().includes(answer), answer);
  }
});

test("the privacy policy says AI tools may help read tester feedback", () => {
  const { text } = render(PrivacyPage);
  assert.match(text, /your feedback form answers and any final note, when we use AI tools to help us read through testers. feedback/u);
});

test("the terms say who submits, and promise no result", () => {
  const { text } = render(TermsPage);
  assert.match(text, /You press Submit/u);
  assert.match(text, /do not promise interviews, offers or jobs/u);
  assert.match(text, /AI can be wrong/u);
  assert.doesNotMatch(text, /draft/iu);
});

test("only a Chrome Web Store link counts as the store address", () => {
  assert.equal(extensionStoreUrl(STORE_LINK), STORE_LINK);
  for (const value of [undefined, "", "not a link", "http://chromewebstore.google.com/detail/x", "https://chromewebstore.google.com.example.com/x", "https://example.com/https://chromewebstore.google.com/", "javascript:alert(1)", "https://user:pass@chromewebstore.google.com/detail/x"]) {
    assert.equal(extensionStoreUrl(value), null, String(value));
  }
});

test("with a store link, /extension offers Add to Chrome and no manual install", async () => {
  await withStoreUrl(STORE_LINK, () => {
    const { html, text } = render(ExtensionPage);
    assert.ok(html.includes(`href="${STORE_LINK}"`));
    assert.match(text, /Add to Chrome/u);
    assert.doesNotMatch(text, /Developer mode|zip/u);
    assert.match(text, /on a computer/u);
  });
});

test("without one, /extension walks through installing the zip file", async () => {
  for (const value of [undefined, "https://example.com/extension"]) {
    await withStoreUrl(value, () => {
      const { html, text } = render(ExtensionPage);
      for (const said of [/zip/u, /chrome:\/\/extensions/u, /Developer mode/u, /Load unpacked/u, /Pin/u, /on a computer/u]) assert.match(text, said);
      assert.doesNotMatch(html, /href="chrome:/u);
      assert.doesNotMatch(html, /example\.com/u);
    });
  }
});

test("the public pages keep to plain sentences, without dashes joining them", () => {
  for (const page of [PrivacyPage, TermsPage, ExtensionPage]) assert.doesNotMatch(render(page).text, / [–—-] |—/u);
});
