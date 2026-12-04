import assert from "node:assert/strict";
import { test } from "node:test";

import {
  APPLICATION_DETAILS_ANSWER_QUESTIONS,
  applicationDetailsPageInputSchema,
  buildPlaceView,
  buildWorkEligibilityView,
  parsePlace,
  planApplicationDetailsAnswersSave
} from "@/lib/application-details-answers";
import {
  APPLICATION_DETAIL_FIELDS,
  applicationDetailsInputSchema,
  buildApplicationDetailsView,
  planApplicationDetailsSave
} from "@/lib/application-details";
import { normalizeText } from "@/lib/normalize";
import { WORK_AUTH_COUNTRIES, locationLine } from "@/lib/sign-up/answers";
import {
  SIGN_UP_VAULT_ENTRIES,
  SIGN_UP_VAULT_QUESTIONS,
  sponsorshipEntry,
  workAuthorizationEntry,
  type VaultEntry,
  type VaultRow
} from "@/lib/sign-up/vault";

// Every value here is synthetic.

function row(id: string, entry: VaultEntry, answer: string, overrides: Partial<VaultRow> = {}): VaultRow {
  return {
    id,
    category: entry.category,
    question: entry.question,
    normalizedQuestion: normalizeText(entry.question),
    answer,
    sensitive: false,
    isActive: true,
    ...overrides
  };
}

function emptyContact() {
  return Object.fromEntries(APPLICATION_DETAIL_FIELDS.map((field) => [field.key, ""]));
}

const PLACE = { city: "Dallas", region: "TX", country: "United States" };

// --- What a save writes ------------------------------------------------------------------

test("where you live is saved as the very rows the sign-up saves: City, State or region, Country and Location", () => {
  const plan = planApplicationDetailsAnswersSave({ place: PLACE }, []);
  assert.deepEqual(plan.creates, [
    [SIGN_UP_VAULT_ENTRIES.city, "Dallas"],
    [SIGN_UP_VAULT_ENTRIES.region, "TX"],
    [SIGN_UP_VAULT_ENTRIES.country, "United States"],
    [SIGN_UP_VAULT_ENTRIES.location, locationLine("Dallas", "TX", "United States")]
  ].map(([entry, answer]) => {
    const { category, question } = entry as VaultEntry;
    return { category, question, normalizedQuestion: normalizeText(question), answer: answer as string, sensitive: false, isActive: true };
  }));
  assert.equal(plan.creates[3].answer, "Dallas, TX");
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.deactivateIds, []);
});

test("work eligibility is saved under the sign-up's own question for that country, exactly as chosen", () => {
  const plan = planApplicationDetailsAnswersSave({
    workEligibility: [{ country: "Canada", authorized: "Yes", sponsorship: "No" }]
  }, []);
  assert.deepEqual(plan.creates.map(({ category, question, answer, sensitive, isActive }) => ({ category, question, answer, sensitive, isActive })), [
    { ...workAuthorizationEntry("Canada"), answer: "Yes", sensitive: false, isActive: true },
    { ...sponsorshipEntry("Canada"), answer: "No", sensitive: false, isActive: true }
  ]);
  assert.equal(plan.creates[0].question, "Are you legally authorized to work in Canada?");
  for (const create of plan.creates) {
    assert.equal(SIGN_UP_VAULT_QUESTIONS.includes(create.normalizedQuestion), true, create.question);
  }
});

test("saving confirms: a masked or turned-off row is unmasked and turned back on", () => {
  const rows = [
    row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas", { sensitive: true }),
    row("v-auth", workAuthorizationEntry("United States"), "Yes", { isActive: false })
  ];
  const plan = planApplicationDetailsAnswersSave({
    place: PLACE,
    workEligibility: [{ country: "United States", authorized: "Yes" }]
  }, rows);
  assert.deepEqual(plan.updates, [
    { id: "v-city", category: "CONTACT", answer: "Dallas", isActive: true, sensitive: false },
    { id: "v-auth", category: "WORK_AUTHORIZATION", answer: "Yes", isActive: true, sensitive: false }
  ]);
});

test("an unchanged, confirmed place and answer write nothing", () => {
  const rows = [
    row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas"),
    row("v-region", SIGN_UP_VAULT_ENTRIES.region, "TX"),
    row("v-country", SIGN_UP_VAULT_ENTRIES.country, "United States"),
    row("v-location", SIGN_UP_VAULT_ENTRIES.location, "Dallas, TX"),
    row("v-sponsor", sponsorshipEntry("United States"), "No")
  ];
  assert.deepEqual(
    planApplicationDetailsAnswersSave({ place: PLACE, workEligibility: [{ country: "United States", sponsorship: "No" }] }, rows),
    { creates: [], updates: [], deactivateIds: [] }
  );
});

test("clearing part of where you live turns that row off, and the Location line follows", () => {
  const rows = [
    row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas"),
    row("v-region", SIGN_UP_VAULT_ENTRIES.region, "TX"),
    row("v-country", SIGN_UP_VAULT_ENTRIES.country, "United States"),
    row("v-location", SIGN_UP_VAULT_ENTRIES.location, "Dallas, TX")
  ];
  const plan = planApplicationDetailsAnswersSave({ place: { city: "", region: "", country: "United States" } }, rows);
  assert.deepEqual(plan.deactivateIds, ["v-city", "v-region"]);
  assert.deepEqual(plan.updates, [{ id: "v-location", category: "CONTACT", answer: "United States", isActive: true, sensitive: false }]);
});

test("a work-eligibility question left unanswered is never written or turned off, and a missing section is left alone", () => {
  const rows = [
    row("v-sponsor", sponsorshipEntry("United States"), "No"),
    row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas")
  ];
  const plan = planApplicationDetailsAnswersSave({ workEligibility: [{ country: "United States", authorized: "Yes" }] }, rows);
  assert.deepEqual(plan.creates.map((create) => create.question), [workAuthorizationEntry("United States").question]);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.deactivateIds, []);
});

test("the rows the page reads are exactly the sign-up's location and work-eligibility questions", () => {
  const expected = [
    SIGN_UP_VAULT_ENTRIES.city,
    SIGN_UP_VAULT_ENTRIES.region,
    SIGN_UP_VAULT_ENTRIES.country,
    SIGN_UP_VAULT_ENTRIES.location,
    ...WORK_AUTH_COUNTRIES.flatMap((country) => [workAuthorizationEntry(country), sponsorshipEntry(country)])
  ].map((entry) => normalizeText(entry.question));
  assert.deepEqual([...APPLICATION_DETAILS_ANSWER_QUESTIONS].sort(), [...expected].sort());
});

test("the place rows are never taken for a contact detail, so saving the contact details leaves them alone", () => {
  const rows = [
    row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas"),
    row("v-country", SIGN_UP_VAULT_ENTRIES.country, "United States"),
    row("v-location", SIGN_UP_VAULT_ENTRIES.location, "Dallas, TX")
  ].map((saved) => ({ ...saved, updatedAt: new Date("2026-11-10T10:00:00.000Z") }));
  const plan = planApplicationDetailsSave(applicationDetailsInputSchema.parse(emptyContact()), rows);
  assert.deepEqual(plan, { creates: [], updates: [], deactivateIds: [] });
  assert.equal(buildApplicationDetailsView({ contactInfo: null, rows }).confirmedCount, 0);
});

// --- What the page sends ------------------------------------------------------------------

test("the page's save takes the contact details with or without the new sections", () => {
  const contactOnly = applicationDetailsPageInputSchema.parse({ ...emptyContact(), email: "sam@example.test" });
  assert.equal(contactOnly.place, undefined);
  assert.equal(contactOnly.workEligibility, undefined);

  const full = applicationDetailsPageInputSchema.parse({
    ...emptyContact(),
    place: { city: " Dallas ", region: "TX", country: "United States" },
    workEligibility: [{ country: "United States", authorized: "Yes", sponsorship: "No" }, { country: "Canada", sponsorship: "Yes" }]
  });
  assert.deepEqual(full.place, PLACE);
  assert.deepEqual(full.workEligibility, [
    { country: "United States", authorized: "Yes", sponsorship: "No" },
    { country: "Canada", sponsorship: "Yes" }
  ]);
});

test("only Yes or No, only the sign-up's countries, each once, and nothing unknown", () => {
  for (const body of [
    { workEligibility: [{ country: "United States", authorized: "Maybe" }] },
    { workEligibility: [{ country: "Atlantis", authorized: "Yes" }] },
    { workEligibility: [{ country: "Canada", authorized: "Yes" }, { country: "Canada", sponsorship: "No" }] },
    { workEligibility: [{ country: "Canada", authorized: "Yes", citizenship: "No" }] },
    { place: { city: "Dallas", region: "TX", country: "United States", postcode: "75201" } },
    { place: { city: "x".repeat(81), region: "", country: "" } },
    { nickname: "Sam" }
  ]) {
    assert.equal(applicationDetailsPageInputSchema.safeParse({ ...emptyContact(), ...body }).success, false, JSON.stringify(body));
  }
});

// --- Prefill ------------------------------------------------------------------------------

test("a written location is read only when it is unambiguous", () => {
  const cases: Array<[string | null, ReturnType<typeof parsePlace>]> = [
    ["Dallas, TX", { city: "Dallas", region: "TX", country: "United States" }],
    ["Dallas, Texas, USA", { city: "Dallas", region: "Texas", country: "United States" }],
    ["Halifax, NS", { city: "Halifax", region: "NS", country: "Canada" }],
    ["Leeds, England", { city: "Leeds", region: "", country: "United Kingdom" }],
    ["Lyon, France", { city: "Lyon", region: "", country: "France" }],
    ["Canada", { city: "", region: "", country: "Canada" }],
    // "CA" may be California or Canada (D039): the country is left for the applicant.
    ["San Diego, CA", { city: "San Diego", region: "CA", country: "" }],
    [null, null],
    ["", null],
    ["Remote", null],
    ["Remote, US", null],
    ["Dallas", null],
    ["Texas, USA", null],
    ["Dallas, TX 75201", null],
    ["Greater Dallas Area", null],
    ["Dallas, TX; Leeds, UK", null],
    ["Dallas, Dallas County, Texas, USA", null]
  ];
  for (const [text, expected] of cases) assert.deepEqual(parsePlace(text), expected, String(text));
});

test("where you live is prefilled from saved rows first, marked as saved, never mixed with other sources", () => {
  const view = buildPlaceView({
    rows: [
      row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas"),
      row("v-country", SIGN_UP_VAULT_ENTRIES.country, "United States", { sensitive: true })
    ],
    profileLocation: "Halifax, NS",
    contactInfo: { location: "Leeds, England" }
  });
  assert.deepEqual(view.fields.map(({ key, value, status }) => [key, value, status]), [
    ["city", "Dallas", "CONFIRMED"],
    ["region", "", "MISSING"],
    ["country", "United States", "NOT_USED"]
  ]);
});

test("with no saved rows, the profile location is used, then the résumé's, and each is marked", () => {
  const fromProfile = buildPlaceView({ rows: [], profileLocation: "Halifax, NS", contactInfo: { location: "Leeds, England" } });
  assert.deepEqual(fromProfile.fields.map(({ value, status }) => [value, status]), [
    ["Halifax", "FROM_PROFILE"], ["NS", "FROM_PROFILE"], ["Canada", "FROM_PROFILE"]
  ]);
  const fromResume = buildPlaceView({ rows: [], profileLocation: "Remote", contactInfo: { location: "Leeds, England" } });
  assert.deepEqual(fromResume.fields.map(({ value, status }) => [value, status]), [
    ["Leeds", "FROM_RESUME"], ["", "MISSING"], ["United Kingdom", "FROM_RESUME"]
  ]);
  // A turned-off row is not shown; the next source is.
  const turnedOff = buildPlaceView({
    rows: [row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas", { isActive: false })],
    profileLocation: "",
    contactInfo: null
  });
  assert.deepEqual(turnedOff.fields.map(({ value, status }) => [value, status]), [["", "MISSING"], ["", "MISSING"], ["", "MISSING"]]);
  // A row filed under another category is not one Fill uses yet.
  const misfiled = buildPlaceView({
    rows: [row("v-city", SIGN_UP_VAULT_ENTRIES.city, "Dallas", { category: "GENERAL" })],
    profileLocation: "",
    contactInfo: null
  });
  assert.equal(misfiled.fields[0].status, "NOT_USED");
});

test("work eligibility is never prefilled from anything but the applicant's own saved answer", () => {
  const view = buildWorkEligibilityView({ rows: [], country: "" });
  assert.deepEqual(view.countries, [
    { country: "United States", authorized: { answer: null, status: "MISSING" }, sponsorship: { answer: null, status: "MISSING" } }
  ]);
});

test("the country asked about first is the applicant's own Country, when it is one the sign-up asks about", () => {
  assert.deepEqual(buildWorkEligibilityView({ rows: [], country: "Canada" }).countries.map((entry) => entry.country), ["Canada"]);
  assert.deepEqual(buildWorkEligibilityView({ rows: [], country: "UK" }).countries.map((entry) => entry.country), ["United Kingdom"]);
  assert.deepEqual(buildWorkEligibilityView({ rows: [], country: "France" }).countries.map((entry) => entry.country), ["United States"]);
  // "CA" names no country (D039).
  assert.deepEqual(buildWorkEligibilityView({ rows: [], country: "CA" }).countries.map((entry) => entry.country), ["United States"]);
});

test("every country with a saved answer is shown with that answer and whether Fill uses it", () => {
  const view = buildWorkEligibilityView({
    rows: [
      row("v-auth-ca", workAuthorizationEntry("Canada"), "Yes"),
      row("v-sponsor-ca", sponsorshipEntry("Canada"), "No", { sensitive: true }),
      row("v-auth-us", workAuthorizationEntry("United States"), "No"),
      row("v-sponsor-us", sponsorshipEntry("United States"), "Only for a transfer"),
      row("v-auth-de", workAuthorizationEntry("Germany"), "Yes", { isActive: false })
    ],
    country: "Ireland"
  });
  assert.deepEqual(view.countries, [
    { country: "United States", authorized: { answer: "No", status: "CONFIRMED" }, sponsorship: { answer: null, status: "OTHER" } },
    { country: "Canada", authorized: { answer: "Yes", status: "CONFIRMED" }, sponsorship: { answer: "No", status: "NOT_USED" } }
  ]);
});
