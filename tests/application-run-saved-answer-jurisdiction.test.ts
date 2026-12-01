import assert from "node:assert/strict";
import { test } from "node:test";

import {
  extractQuestionJurisdictions,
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
  // A form question naming no country takes the saved answer; two candidate countries are ambiguous.
  assert.deepEqual(ids(selectJurisdictionMatches("Are you legally authorized to work?", [us])), ["us"]);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you legally authorized to work?", [us, uk])), ["us", "uk"]);
  // A saved answer naming no country applies to a named country when nothing more specific is saved.
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the UK?", [generic])), ["generic"]);
  assert.deepEqual(ids(selectJurisdictionMatches("Are you authorized to work in the UK?", [generic, us])), ["generic"]);
});
