import assert from "node:assert/strict";
import { test } from "node:test";

import { internationalPhone } from "@/lib/application-runs/phone-line";

// The phone's own Country picker (Greenhouse's phone fieldset) is never picked: Greenhouse moves
// the cursor into the phone box when one is chosen. Fill types the number in international form
// instead, and the phone widget sets the Country itself. Synthetic numbers only.
test("a saved number with no country code takes the saved country's dial code and keeps its own digits", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["909 555 0100", "United States", "+1 9095550100"],
    ["(909) 555-0100", "USA", "+1 9095550100"],
    ["909.555.0100", "United States of America", "+1 9095550100"],
    ["416 555 0100", "Canada", "+1 4165550100"]
  ];
  for (const [phone, country, expected] of cases) {
    assert.equal(internationalPhone(phone, country), expected, `${phone} | ${country}`);
  }
});

test("a number that already has a country code, an unknown country or an unusual number is left as saved", () => {
  const cases: ReadonlyArray<readonly [string, string | null]> = [
    ["+1 909 555 0100", "United States"],
    ["+44 7700 900123", "United States"],
    ["001 909 555 0100", "United States"],
    // A national 1 before the area code is the country code already.
    ["1 909 555 0100", "United States"],
    ["1-909-555-0100", "United States"],
    // Not ten digits, or an area code that can't start a North American number.
    ["555 0100", "United States"],
    ["909 555 01000", "United States"],
    ["109 555 0100", "United States"],
    // A trunk 0 would have to be dropped, and Fill never changes the digits.
    ["07700 900123", "United Kingdom"],
    // The country code written without its "+".
    ["44 7700 900123", "United Kingdom"],
    // The fix check: outside North America a national number can't be told from one that already
    // carries another country's code ("81 3 1234 5678" saved with Germany), so Fill adds codes for
    // the United States and Canada only.
    ["7700 900123", "United Kingdom"],
    ["7700 900123", "UK"],
    ["81 3 1234 5678", "Germany"],
    ["41 79 123 45 67", "Germany"],
    ["7 912 345 6789", "Germany"],
    ["9876 5432", "Singapore"],
    // No saved country, one Fill doesn't know, or a region rather than a country.
    ["909 555 0100", null],
    ["909 555 0100", "Atlantis"],
    ["909 555 0100", "California"],
    ["909 555 0100", "Remote"],
    // Focused review 3: another country's code already in front, or a number that can't be the
    // saved country's, is never given a second code.
    ["44 7700 900123", "Germany"],
    ["33 6 12 34 56 78", "Germany"],
    ["1 909 555 0100", "United Kingdom"],
    ["4930 123456", "United States"],
    ["7700 900123", "United States"],
    ["909 155 0100", "United States"],
    ["123456 / 654321", "United Kingdom"],
    // Anything but digits, spaces and phone punctuation.
    ["909 555 0100 ext. 12", "United States"],
    ["909 555 0100 x12", "United States"],
    ["", "United States"]
  ];
  for (const [phone, country] of cases) {
    assert.equal(internationalPhone(phone, country), null, `${phone} | ${country}`);
  }
});
