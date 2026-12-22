import assert from "node:assert/strict";
import { test } from "node:test";

import { countWords, fitsAnswerLimit, statedLimit } from "@/lib/application-runs/stated-limit";
import { screenWrittenQuestion, writtenAnswerLimit } from "@/lib/application-runs/written-question-screen";

// Employers often write a limit in the question or its help text instead of setting maxLength.
// Every question here is synthetic.

const characters = (text: string) => statedLimit(text).characters;
const words = (text: string) => statedLimit(text).words;

test("a character limit written in the text is read, whatever its wording", () => {
  for (const text of [
    "Describe your Salesforce experience in 200 characters or less.",
    "200 characters or fewer",
    "Tell us about a project (max 200 characters)",
    "Maximum 200 characters.",
    "Maximum of 200 characters",
    "Max. 200 characters",
    "Maximum length: 200 characters",
    "The maximum length is 200 characters.",
    "Up to 200 characters",
    "Limit: 200 characters",
    "Limit your answer to 200 characters.",
    "Limited to 200 characters",
    "200 character limit",
    "There is a 200-character limit.",
    "200 chars max",
    "200 characters maximum",
    "200 characters (max)",
    "200 max characters",
    "Please use no more than 200 characters.",
    "Do not exceed 200 characters.",
    "Your answer must not be longer than 200 characters",
    "Don't go over 200 characters.",
    "At most 200 characters",
    "Answer in 200 characters.",
    "What did you build? (200 characters)",
    "What did you build? [200 characters]",
    "What did you build? (200 characters including spaces)",
    "What did you build? 200 characters.",
    "200 characters",
    "100-200 characters",
    "100–200 characters",
    "100 to 200 characters",
    "Between 100 and 200 characters",
    "Minimum 100 characters, maximum 200 characters",
    "At least 100 characters and no more than 200 characters",
    "200 characters or less (at least 50 characters)",
    "0/200 characters",
    "200 characters remaining",
    "Character limit: 200",
    "Max characters: 200",
    "MAXIMUM 200 CHARACTERS",
    "200 character(s) max"
  ]) {
    assert.deepEqual(statedLimit(text), { characters: 200, words: null }, text);
  }
  assert.equal(characters("Up to 1,000 characters"), 1_000);
  assert.equal(characters("1,000-2,000 characters"), 2_000);
});

test("a few characters or words are read as the limit only when the text says so plainly", () => {
  for (const text of [
    "Describe a time you wrote ad copy limited to 30 characters.", "Tell us about a game you designed with up to 12 characters.",
    "How do you write a text message within 90 characters?", "Sum up your style in 3 words, then explain.",
    "How do you keep a headline under 60 characters?", "Minimum required: 100 words", "Minimum word count: 100 words"
  ]) assert.deepEqual(statedLimit(text), { characters: null, words: null }, text);
  for (const [text, limit] of [
    ["Describe yourself in 5 words.", { characters: null, words: 5 }], ["Headline: 60 characters", { characters: 60, words: null }],
    ["Pitch us in under 50 characters.", { characters: 49, words: null }], ["Please keep it within 80 characters.", { characters: 80, words: null }],
    ["Keep your headline under 60 characters", { characters: 59, words: null }]
  ] as const) assert.deepEqual(statedLimit(text), limit, text);
  assert.equal(words("Max 5 words"), 5);
  assert.equal(words("In 5 words or less"), 5);
  assert.equal(characters("No more than 50 characters."), 50);
  assert.equal(characters("Up to 100 characters"), 100);
});

test("under and less than leave the number itself out", () => {
  for (const text of ["Keep it under 200 characters.", "Less than 200 characters", "Fewer than 200 characters please"]) {
    assert.equal(characters(text), 199, text);
  }
});

test("a word limit is read the same way", () => {
  for (const text of [
    "150 words or less", "Maximum 150 words", "Up to 150 words", "150 word limit", "150-word maximum", "No more than 150 words",
    "In 150 words, describe your approach.", "Tell us why. (150 words)", "100-150 words", "Between 100 and 150 words", "Word limit: 150"
  ]) {
    assert.deepEqual(statedLimit(text), { characters: null, words: 150 }, text);
  }
  assert.equal(words("Under 150 words"), 149);
  assert.deepEqual(statedLimit("150 words or less (1,000 characters max)"), { characters: 1_000, words: 150 });
});

test("a minimum, or a number that isn't about the answer's length, is not a limit", () => {
  for (const text of [
    "At least 200 characters", "Minimum 200 characters", "Minimum of 200 characters", "Min. 200 characters", "200 characters minimum",
    "(200 characters minimum)", "(min 200 characters)", "200 characters or more", "No less than 200 characters",
    "No fewer than 200 words", "More than 200 characters", "200+ characters", "Minimum length: 200 characters",
    "Describe your experience typing up to 60 words per minute.",
    "Describe your experience with 3 characters you created.",
    "Describe your 200 customers.", "Up to 5 years", "Tell us about a time you led a team of 200.", "", "characters", "About 200 words is ideal", "(approx. 200 words)"
  ]) {
    assert.deepEqual(statedLimit(text), { characters: null, words: null }, text);
  }
});

test("with several limits, the smallest counts", () => {
  assert.equal(characters("Maximum 500 characters. Please keep it to 300 characters or less."), 300);
});

test("long hostile employer text is read in linear time", () => {
  for (const piece of [
    "1", "1,", "1,000", "1 to ", "100-", "200 characters ", "no more than ", "limit your answer to ", "not a a a ", "max ", "(", " ", "0/",
    "character limit ", "max characters 1,", "maximum of of of ", "at least 1 to 200 words "
  ]) {
    const text = piece.repeat(Math.ceil(200_000 / piece.length));
    const started = performance.now();
    statedLimit(text);
    assert.ok(performance.now() - started < 1_000, piece);
  }
});

test("words are counted by the spaces between them, and an answer must fit both limits", () => {
  assert.equal(countWords("  I led 3 teams.\nWe shipped. "), 6);
  assert.equal(countWords(" "), 0);
  assert.equal(fitsAnswerLimit("I led 3 teams.", { characters: 14, words: 4 }), true);
  assert.equal(fitsAnswerLimit("I led 3 teams.", { characters: 13, words: 4 }), false);
  assert.equal(fitsAnswerLimit("I led 3 teams.", { characters: 14, words: 3 }), false);
  assert.equal(fitsAnswerLimit("I led 3 teams.", { characters: null, words: null }), true);
});

const question = (extra: Record<string, unknown> = {}) => ({
  questionId: "q", question: "Describe your experience with Salesforce.", helpText: null as string | null, sectionHeading: null,
  autocomplete: null, fieldType: "TEXTAREA" as const, maxLength: null as number | null, ...extra
});

test("the smallest of the stated limit, the field's maxLength and 1,200 is what a draft may use", () => {
  const maxChars = (extra: Record<string, unknown>) => {
    const screened = screenWrittenQuestion(question(extra));
    assert.equal(screened.kind, "draftable");
    return screened.kind === "draftable" ? [screened.maxChars, screened.maxWords] : null;
  };
  assert.deepEqual(maxChars({}), [1_200, null]);
  assert.deepEqual(maxChars({ helpText: "200 characters or less" }), [200, null]);
  assert.deepEqual(maxChars({ question: "Describe your experience with Salesforce (max 200 characters)." }), [200, null]);
  assert.deepEqual(maxChars({ helpText: "200 characters or less", maxLength: 150 }), [150, null]);
  assert.deepEqual(maxChars({ helpText: "200 characters or less", maxLength: 500 }), [200, null]);
  assert.deepEqual(maxChars({ helpText: "Up to 5,000 characters" }), [1_200, null]);
  assert.deepEqual(maxChars({ helpText: "150 words or less" }), [1_200, 150]);
  // The limit counts even past the part of a long help text that is sent.
  assert.deepEqual(maxChars({ helpText: `${"Be specific about your work. ".repeat(30)}200 characters or less.` }), [200, null]);
});

test("the limit shown to the user is the employer's own, without the 1,200 cap", () => {
  assert.deepEqual(writtenAnswerLimit(question()), { characters: null, words: null });
  assert.deepEqual(writtenAnswerLimit(question({ maxLength: 3_000 })), { characters: 3_000, words: null });
  assert.deepEqual(writtenAnswerLimit(question({ maxLength: 0 })), { characters: null, words: null });
  assert.deepEqual(writtenAnswerLimit(question({ maxLength: 3_000, helpText: "150 words or less" })), { characters: 3_000, words: 150 });
});
