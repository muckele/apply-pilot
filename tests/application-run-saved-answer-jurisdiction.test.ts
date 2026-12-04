import assert from "node:assert/strict";
import { test } from "node:test";

import {
  extractQuestionJurisdictions,
  jobLocationCountry,
  refersToJobCountry,
  selectJurisdictionMatches
} from "@/lib/application-runs/saved-answer-jurisdiction";

// A saved work-authorization or sponsorship answer is about one country. Synthetic questions only.

test("named countries are read from a question, and the pronoun 'us' is not the United States", () => {
  const cases: ReadonlyArray<readonly [string, readonly string[]]> = [
    ["Are you legally authorized to work in the United States?", ["US"]],
    ["Are you authorized to work in the US?", ["US"]],
    ["Are you authorized to work in the U.S.?", ["US"]],
    ["Are you authorized to work in the USA?", ["US"]],
    ["Are you legally authorized to work in the United States of America?", ["US"]],
    ["Are you authorized to work for us?", []],
    ["Will you require us to sponsor your visa?", []],
    ["Are you legally authorized to work in Canada?", ["CA"]],
    ["Do you have the right to work in the UK?", ["GB"]],
    ["Do you have the right to work in the United Kingdom?", ["GB"]],
    ["Are you eligible to work in the European Union?", ["EU"]],
    ["Are you eligible to work in the EU?", ["EU"]],
    ["Are you authorized to work in the US or Canada?", ["CA", "US"]],
    ["Are you legally authorized to work in Germany?", ["DE"]],
    ["Are you legally authorized to work?", []],
    ["Will you now or in the future require visa sponsorship?", []]
  ];
  for (const [question, expected] of cases) {
    assert.deepEqual(extractQuestionJurisdictions(question), expected, question);
  }
});

type Row = Readonly<{ id: string; question: string }>;

function ids(rows: readonly Row[]): string[] {
  return rows.map((row) => row.id);
}

test("a saved answer for the same country wins; a saved answer for another country is never used", () => {
  const us: Row = { id: "us", question: "Are you legally authorized to work in the United States?" };
  const uk: Row = { id: "uk", question: "Do you have the right to work in the UK?" };
  const generic: Row = { id: "generic", question: "Are you legally authorized to work?" };

  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the US?", [us, uk])), ["us"]);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the UK?", [us])), []);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you legally authorized to work in Canada?", [us, uk])), []);
  // Same country beats a saved answer that names none.
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the US?", [generic, us])), ["us"]);
  // Re-check R3 (the owner's ruling): a form question naming no country, on a job whose country is
  // unknown, never takes one country's saved answer; only one that names no country.
  assert.deepEqual(ids(selectJurisdictionMatches("Are you legally authorized to work?", [us])), []);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you legally authorized to work?", [us, uk])), []);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you legally authorized to work?", [us, generic, uk])), ["generic"]);
  // A saved answer naming no country applies to a named country when nothing more specific is saved.
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the UK?", [generic])), ["generic"]);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the UK?", [generic, us])), ["generic"]);
});

// The owner's rule (2026-12-03, Figma on Greenhouse): "Are you authorized to work in the country
// for which you applied?" names no country, but means the job's own. It takes the applicant's
// saved answer for that country only when the job's location names exactly one country.
test("'the country for which you applied' and 'this country' refer to the job's own country", () => {
  for (const question of [
    "Are you authorized to work in the country for which you applied?",
    "Are you authorized to work in the country for which you applied? *",
    "Are you legally authorized to work in the country you applied to?",
    "Are you legally authorized to work in the country you are applying for?",
    "Will you require sponsorship to work in this country?",
    "Are you legally authorized to work in the country where this role is located?",
    "Are you authorized to work in the country in which this position is based?"
  ]) {
    assert.equal(refersToJobCountry(question), true, question);
  }
  for (const question of [
    "Are you legally authorized to work?",
    "Are you legally authorized to work in the United States?",
    "Which country are you located in?",
    "Have you ever worked for us in another country?",
    "What is your country of citizenship?"
  ]) {
    assert.equal(refersToJobCountry(question), false, question);
  }
});

test("a job's location names its country only when it names exactly one", () => {
  const cases: ReadonlyArray<readonly [string | null, string | null]> = [
    ["United States", "US"],
    ["United States of America", "US"],
    ["San Francisco, CA, United States", "US"],
    ["Remote - US", "US"],
    ["Remote, USA", "US"],
    ["London, UK", "GB"],
    ["Toronto, Canada", "CA"],
    ["Remote", null],
    ["London, UK or New York, United States", null],
    ["United States; Canada", null],
    ["Remote (US)", "US"],
    ["New York, NY, United States", "US"],
    ["Mexico City, Mexico", "MX"],
    // Security review 1: a country's name inside a region's name is no country.
    ["Sydney, New South Wales", null],
    ["Belfast, Northern Ireland", null],
    ["Boston, New England", null],
    // Re-check R3 (the owner's ruling): a US state or Canadian province, by code or name, names its
    // country, and so does a "US" with only words like "remote" around it.
    ["Austin, Texas", "US"],
    ["Washington, DC", "US"],
    ["Washington, D.C.", "US"],
    ["Albuquerque, New Mexico", "US"],
    ["Remote - New Mexico", "US"],
    ["Albuquerque, New Mexico, United States", "US"],
    ["Toronto, ON", "CA"],
    ["Vancouver, British Columbia", "CA"],
    ["Toronto, ON, Canada", "CA"],
    ["Remote US", "US"],
    ["US-Remote", "US"],
    ["Remote: US", "US"],
    ["Remote in the US", "US"],
    ["Remote, U.S.", "US"],
    ["Anywhere in the United States", "US"],
    ["Hybrid in Canada", "CA"],
    // Re-check R4: a town named like a country, right before a state, never names that country.
    // (The fix check: nor the state's, since "Australia, WA" and "Brazil, SC" are no US towns.)
    ["Mexico, MO", null],
    ["Poland, OH", null],
    ["Turkey, TX", null],
    ["Mexico, MO, United States", null],
    ["Brazil, SC", null],
    ["Remote - Brazil, SC", null],
    ["Australia, WA", null],
    ["India, TN", null],
    ["Italy, MI", null],
    ["Chile, CA", null],
    ["Spain, CA", null],
    ["Canada, ON", "CA"],
    // The fix check: every state or province code that is also an ISO 3166-1 country code.
    ["Tirana, AL", null],
    ["Baku, AZ", null],
    ["Valletta, MT", null],
    ["Chisinau, MD", null],
    ["Podgorica, ME", null],
    ["Ulaanbaatar, MN", null],
    ["Tunis, TN", null],
    ["Chennai, TN", null],
    ["Panama City, PA", null],
    ["Niamey, NE", null],
    ["Khartoum, SD", null],
    ["Victoria, SC", null],
    ["Florianopolis, SC", null],
    ["Varese, VA", null],
    ["Vientiane, LA", null],
    ["Libreville, GA", null],
    ["Bratislava, SK", null],
    ["Boston, MA", null],
    ["Boston, Massachusetts", "US"],
    ["Seattle, WA", "US"],
    ["New York, NY", "US"],
    // Focused review 1: a code that is also a country's code (Israel's IL, Germany's DE, India's
    // IN…) names neither, unless another part names the country. "Peru, IN" is unclear too.
    ["Tel Aviv, IL", null],
    ["Berlin, DE", null],
    ["Bengaluru, IN", null],
    ["Bogota, CO", null],
    ["Buenos Aires, AR", null],
    ["Jakarta, ID", null],
    ["Rabat, MA", null],
    ["Amsterdam, NL", null],
    ["Monterrey, NL", null],
    ["Lima, PE", null],
    ["Peru, IN", null],
    ["Chicago, IL", null],
    ["Chicago, IL, United States", "US"],
    // CA is Canada's code too (2026-12-04, reversing the earlier "CA is California" ruling): alone it
    // names neither, so a saved US answer never reaches a Canadian job. The full name still counts.
    ["San Francisco, CA", null],
    ["Toronto, CA", null],
    ["Remote - CA", null],
    ["San Francisco, California", "US"],
    // A region's name never settles a code that may be a country, and a city named like another
    // country's province is unclear too (fails safe: the question stays the applicant's).
    ["Ontario, California", null],
    ["Ontario, CA, United States", null],
    ["Ontario, Canada", "CA"],
    ["Berlin, DE, Germany", "DE"],
    ["Germany, DE", "DE"],
    ["Chicago, Illinois", "US"],
    // A country named before a later place's state is that place's country, not a town.
    ["Toronto, Canada, New York, NY", null],
    ["London, United Kingdom, New York, NY", null],
    // Several places, one of which names no country, are unclear.
    ["New York, NY; London", null],
    ["Remote - US / EMEA", null],
    ["New York, NY | San Francisco, CA", null],
    ["New York, NY | San Francisco, California", "US"],
    // A state or province beside another country, or two countries' regions, is unclear.
    ["Perth, WA, Australia", null],
    ["Ontario, CA", null],
    ["Remote - US; Toronto, ON", null],
    ["Austin, TX or Toronto, ON", null],
    ["Toronto, ON, United States", null],
    // Georgia is also a country: its name alone names neither.
    ["Tbilisi, Georgia", null],
    // GA is Gabon's code too, so neither names a country.
    ["Atlanta, GA", null],
    ["", null],
    [null, null]
  ];
  for (const [location, expected] of cases) {
    assert.equal(jobLocationCountry(location), expected, String(location));
  }
});

// Production, 2026-12-04 (a Greenhouse job listed in three places): a place whose only signal is a
// code that may be a region or a country ("San Francisco, CA") is settled by another place that
// names the country by its own name, when the code is one of that country's states or provinces.
test("a multi-place location: another place's country name settles a code that is one of its states", () => {
  const cases: ReadonlyArray<readonly [string, string | null]> = [
    ["San Francisco, CA • New York, NY • United States", "US"],
    ["San Francisco, CA • United States", "US"],
    ["San Francisco, CA; Remote US", "US"],
    ["Chicago, IL | New York, NY | United States", "US"],
    ["Regina, SK • Canada", "CA"],
    // Still unclear: no other place names a country by its own name, the code is no state or
    // province of the country named, or another place is unclear itself.
    ["Toronto, CA • London, UK", null],
    ["San Francisco, CA", null],
    ["Toronto, CA", null],
    ["San Francisco, CA • Berlin, DE", null],
    ["San Francisco, CA • New York, NY", null],
    ["San Francisco, CA • Canada", null],
    ["Regina, SK • United States", null],
    ["San Francisco, CA • Mexico", null],
    ["Ontario, CA • United States", null],
    ["San Francisco, CA • New York, NY • London, UK", null],
    ["San Francisco, CA • Remote", null],
    ["San Francisco, CA • United States • Canada", null]
  ];
  for (const [location, expected] of cases) {
    assert.equal(jobLocationCountry(location), expected, location);
  }
});

test("the job's country picks only the saved answer for that exact country; otherwise the question stays manual", () => {
  const us: Row = { id: "us", question: "Are you legally authorized to work in the United States?" };
  const ca: Row = { id: "ca", question: "Are you legally authorized to work in Canada?" };
  const generic: Row = { id: "generic", question: "Are you legally authorized to work?" };
  const question = "Are you authorized to work in the country for which you applied?";

  assert.deepEqual(ids(selectJurisdictionMatches(question, [us, ca], { jobCountry: "US" })), ["us"]);
  assert.deepEqual(ids(selectJurisdictionMatches(question, [ca, us], { jobCountry: "CA" })), ["ca"]);
  // Only that country's answer: never another country's, never one that names no country.
  assert.deepEqual(ids(selectJurisdictionMatches(question, [ca], { jobCountry: "US" })), []);
  assert.deepEqual(ids(selectJurisdictionMatches(question, [generic], { jobCountry: "US" })), []);
  // A job whose country is unknown or ambiguous leaves the question manual, even with one saved answer.
  assert.deepEqual(ids(selectJurisdictionMatches(question, [us], { jobCountry: null })), []);
  assert.deepEqual(ids(selectJurisdictionMatches(question, [us], {})), []);
  assert.deepEqual(ids(selectJurisdictionMatches(question, [us])), []);
  // A question that names its country is unchanged by the job's.
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in Canada?", [us, ca], { jobCountry: "US" })), ["ca"]);
});

// Security review 6: a question that names no country, on a job whose location names one, is
// about that country. Another country's saved answer is never used for it.
test("a question naming no country takes the job's country when the job names one, and never another country's answer", () => {
  const us: Row = { id: "us", question: "Are you legally authorized to work in the United States?" };
  const uk: Row = { id: "uk", question: "Do you have the right to work in the UK?" };
  const generic: Row = { id: "generic", question: "Are you legally authorized to work?" };
  for (const question of [
    "Are you legally authorized to work?",
    "Will you now or in the future require visa sponsorship?",
    "Are you legally authorized to work in the country where you reside?"
  ]) {
    assert.deepEqual(ids(selectJurisdictionMatches(question, [uk, us], { jobCountry: "US" })), ["us"], question);
    assert.deepEqual(ids(selectJurisdictionMatches(question, [uk], { jobCountry: "US" })), [], question);
    assert.deepEqual(ids(selectJurisdictionMatches(question, [uk, generic], { jobCountry: "US" })), ["generic"], question);
    // Re-check R3 (the owner's ruling): a job whose country is unknown takes only a saved answer
    // that names no country. Sign-up saves country-named ones, so the question stays manual.
    assert.deepEqual(ids(selectJurisdictionMatches(question, [uk])), [], question);
    assert.deepEqual(ids(selectJurisdictionMatches(question, [uk, us], { jobCountry: null })), [], question);
    assert.deepEqual(ids(selectJurisdictionMatches(question, [uk, generic])), ["generic"], question);
  }
});
