import assert from "node:assert/strict";
import { test } from "node:test";

import type { PublicPacketAnswer } from "@/lib/browser-extension/api-client";
import {
  isSaveOnceHref,
  SAVE_ONCE_COPY,
  saveOnceHref,
  saveOnceKind,
  saveOnceLinks
} from "@/lib/browser-extension/save-once";

// "Save it once" (owner, "Yes, build both", 2026-12-04): when Fill leaves a field only because
// nothing is saved or confirmed for it, the note and the side panel say, in one line with a link,
// where to save it so every later form fills it. Synthetic packet rows only.

function answer(overrides: Partial<PublicPacketAnswer>): PublicPacketAnswer {
  return {
    id: "answerxxxxxxxxxxxxxxxxxxx",
    normalizedFieldKey: "a".repeat(64),
    question: "Question",
    fieldType: "TEXT",
    classification: "CONTACT",
    disposition: "MANUAL_ONLY",
    dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT",
    choices: [],
    proposal: null,
    required: true,
    requiresReview: false,
    sensitive: false,
    valueRedacted: false,
    status: "PENDING",
    reviewedByUser: false,
    reviewedAt: null,
    semanticFieldKey: "contact.location",
    // The server found nothing saved that the field could take, in any country.
    nothingSaved: true,
    ...overrides
  };
}

test("the city, the country and where the applicant works from, left because nothing is confirmed, get the location line", () => {
  for (const [question, semanticFieldKey] of [
    ["Location (City)", "contact.location"],
    ["From where do you intend to work?", "contact.location"],
    ["Country", "contact.address.country"],
    ["City", "contact.address.city"]
  ] as const) {
    for (const dispositionReason of ["UNCONFIRMED_APPLICANT_CONTACT", "NO_ELIGIBLE_SOURCE"] as const) {
      assert.equal(saveOnceKind(answer({ question, semanticFieldKey, dispositionReason })), "LOCATION", `${question} ${dispositionReason}`);
    }
  }
});

test("work authorization and sponsorship with no saved answer get the work line", () => {
  for (const classification of ["WORK_AUTHORIZATION", "SPONSORSHIP"] as const) {
    assert.equal(
      saveOnceKind(answer({
        question: "Are you authorized to work in the country for which you applied?",
        classification,
        semanticFieldKey: classification === "SPONSORSHIP" ? "eligibility.sponsorship" : "eligibility.work_authorization",
        dispositionReason: "NO_ELIGIBLE_SOURCE"
      })),
      "WORK_ELIGIBILITY",
      classification
    );
  }
});

// 2026-12-04, the owner's Figma Apply on production: work authorization was left because the job's
// country was unclear, yet the side panel said "Save whether you can work here once." although
// the answers were saved. The line shows only when the server says nothing is saved.
test("a field whose saved answers don't fit this job gets no line, nor does one from a server that doesn't say", () => {
  const work = { classification: "WORK_AUTHORIZATION", semanticFieldKey: "eligibility.work_authorization", dispositionReason: "NO_ELIGIBLE_SOURCE" } as const;
  const sponsorship = { classification: "SPONSORSHIP", semanticFieldKey: "eligibility.sponsorship", dispositionReason: "NO_ELIGIBLE_SOURCE" } as const;
  for (const [label, overrides] of [
    ["work, saved for an unclear or other country", { ...work, nothingSaved: false }],
    ["sponsorship, saved for an unclear or other country", { ...sponsorship, nothingSaved: false }],
    ["location, saved", { nothingSaved: false }],
    ["country, saved", { question: "Country", semanticFieldKey: "contact.address.country", nothingSaved: false }],
    ["work, older server", { ...work, nothingSaved: undefined }],
    ["location, older server", { nothingSaved: undefined }]
  ] as const) {
    assert.equal(saveOnceKind(answer(overrides as Partial<PublicPacketAnswer>)), null, label);
  }
});

test("every other field left for the user keeps today's wording: no line", () => {
  const none: Array<[string, Partial<PublicPacketAnswer>]> = [
    // Other contact details, unconfirmed: saving a city and country would not fill them.
    ["phone", { question: "Phone", semanticFieldKey: "contact.phone" }],
    ["name", { question: "First Name", semanticFieldKey: "contact.name.given" }],
    ["state", { question: "State", semanticFieldKey: "contact.address.region" }],
    // A location left for another reason (the classifier kept it, or the saved value is unusable).
    ["ambiguous", { question: "Location", dispositionReason: "AMBIGUOUS_SOURCE" }],
    ["invalid", { question: "Location", dispositionReason: "INVALID_SOURCE_VALUE" }],
    ["policy", { question: "Location", dispositionReason: "V1_MANUAL_POLICY" }],
    // A location that has an answer is not left for want of one.
    ["proposed", { question: "Location", disposition: "PROPOSABLE", dispositionReason: null, proposal: { kind: "SCALAR", value: "Fontana, CA" } }],
    // Older servers send no semantic key.
    ["older server", { question: "Location", semanticFieldKey: undefined }],
    // Work questions left for another reason, and the questions that are always the user's.
    ["work ambiguous", { classification: "WORK_AUTHORIZATION", semanticFieldKey: "eligibility.work_authorization", dispositionReason: "AMBIGUOUS_SOURCE" }],
    ["work unconfirmed", { classification: "WORK_AUTHORIZATION", semanticFieldKey: "eligibility.work_authorization", dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT" }],
    ["EEO", { question: "Gender", classification: "DEMOGRAPHIC", semanticFieldKey: "demographic.gender", disposition: "EXCLUDED", dispositionReason: "POLICY_EXCLUDED" }],
    ["worked here before", { question: "Have you ever worked for Acme Synthetic before?", classification: "UNKNOWN", semanticFieldKey: null, disposition: "UNSUPPORTED", dispositionReason: "UNKNOWN_QUESTION" }],
    ["attestation", { question: "I certify", classification: "LEGAL_ATTESTATION", semanticFieldKey: null, dispositionReason: "LEGAL_ATTESTATION" }]
  ];
  for (const [label, overrides] of none) assert.equal(saveOnceKind(answer(overrides)), null, label);
});

test("each line links to Apply Pilot's application details, with no data in the link", () => {
  assert.equal(SAVE_ONCE_COPY.LOCATION, "Save your city and country once and Apply Pilot fills them on every form.");
  assert.equal(SAVE_ONCE_COPY.WORK_ELIGIBILITY, "Save whether you can work here once.");
  assert.equal(
    saveOnceHref("LOCATION", "https://apply-pilot-sepia.vercel.app"),
    "https://apply-pilot-sepia.vercel.app/settings/application-details#location"
  );
  assert.equal(
    saveOnceHref("WORK_ELIGIBILITY", "http://localhost:3000"),
    "http://localhost:3000/settings/application-details#work-eligibility"
  );
  // Only the origins the extension may talk to.
  for (const origin of ["https://example.com", "http://apply-pilot-sepia.vercel.app", "https://localhost:3000", "javascript:alert(1)", ""]) {
    assert.equal(saveOnceHref("LOCATION", origin), null, origin);
  }
});

test("a link is accepted only as exactly one of the two reviewed addresses", () => {
  assert.equal(isSaveOnceHref("LOCATION", "https://apply-pilot-sepia.vercel.app/settings/application-details#location"), true);
  assert.equal(isSaveOnceHref("WORK_ELIGIBILITY", "http://localhost:3000/settings/application-details#work-eligibility"), true);
  for (const [kind, href] of [
    ["LOCATION", "https://apply-pilot-sepia.vercel.app/settings/application-details#work-eligibility"],
    ["LOCATION", "https://apply-pilot-sepia.vercel.app/settings/application-details?run=1#location"],
    ["LOCATION", "https://apply-pilot-sepia.vercel.app/settings/application-details/#location"],
    ["LOCATION", "https://apply-pilot-sepia.vercel.app/settings/application-details#location-x"],
    ["LOCATION", "https://user@apply-pilot-sepia.vercel.app/settings/application-details#location"],
    ["LOCATION", "https://example.com/settings/application-details#location"],
    ["LOCATION", "javascript:alert(1)//settings/application-details#location"],
    ["LOCATION", "HTTPS://APPLY-PILOT-SEPIA.VERCEL.APP/settings/application-details#location"],
    ["OTHER", "https://apply-pilot-sepia.vercel.app/settings/application-details#location"],
    ["LOCATION", 42]
  ] as const) {
    assert.equal(isSaveOnceHref(kind, href), false, `${kind} ${String(href)}`);
  }
});

test("links come once per kind, location first", () => {
  assert.deepEqual(
    saveOnceLinks(["WORK_ELIGIBILITY", null, "LOCATION", "LOCATION", "WORK_ELIGIBILITY"], "https://apply-pilot-sepia.vercel.app"),
    [
      { kind: "LOCATION", href: "https://apply-pilot-sepia.vercel.app/settings/application-details#location" },
      { kind: "WORK_ELIGIBILITY", href: "https://apply-pilot-sepia.vercel.app/settings/application-details#work-eligibility" }
    ]
  );
  assert.deepEqual(saveOnceLinks([null, null], "https://apply-pilot-sepia.vercel.app"), []);
  assert.deepEqual(saveOnceLinks(["LOCATION"], "https://example.com"), []);
});
