import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { testerFeedbackCsv, testerFeedbackJson } from "@/lib/tester-limit/export";

const rows = [
  {
    email: "pat@example.com",
    name: "Pat",
    feedbackAnswers: { wouldPay: "$15, \"maybe\" more", inYourWay: "Line one\\nline two", tellFriend: "=SUM(A1)" },
    feedbackSubmittedAt: new Date("2027-01-05T18:00:00.000Z"),
    finalNote: null,
    finishedAt: new Date("2027-01-12T18:00:00.000Z")
  },
  { email: null, name: null, feedbackAnswers: null, feedbackSubmittedAt: null, finalNote: "Thanks", finishedAt: null }
];

test("the feedback export puts every tester on one row, a column per question", () => {
  const csv = testerFeedbackCsv(rows);
  const [header, first, second] = csv.trimEnd().split("\r\n");
  assert.equal(
    header,
    'Email,Name,Feedback sent,"How much would you pay a month for this, and why?",What got in your way?,'
      + "Would you tell a friend who's job hunting about this?,Anything else you want to tell us? Write whatever you like.,"
      + "Anything else after your last 10 applications?,Finished 20 (free launch month)"
  );
  assert.equal(
    first,
    'pat@example.com,Pat,2027-01-05T18:00:00.000Z,"$15, ""maybe"" more",Line one\\nline two,\'=SUM(A1),,,2027-01-12T18:00:00.000Z'
  );
  assert.equal(second, ",,,,,,,Thanks,");
});

test("the JSON export is keyed by the question wording", () => {
  const parsed = JSON.parse(testerFeedbackJson(rows)) as Array<Record<string, string>>;
  assert.equal(parsed[0]["What got in your way?"], "Line one\\nline two");
  assert.equal(parsed[0]["Finished 20 (free launch month)"], "2027-01-12T18:00:00.000Z");
  assert.equal(parsed[1]["Anything else after your last 10 applications?"], "Thanks");
});

test("the copy for an AI tool leaves out names and emails", () => {
  const csv = testerFeedbackCsv(rows, { withoutContact: true });
  assert.doesNotMatch(csv, /pat@example\.com|Pat,|Email|Name/);
  assert.match(csv.split("\r\n")[0], /^Feedback sent,/);
  const parsed = JSON.parse(testerFeedbackJson(rows, { withoutContact: true })) as Array<Record<string, string>>;
  assert.equal("Email" in parsed[0], false);
});

test("the export script only reads", () => {
  const source = readFileSync("scripts/export-tester-feedback.ts", "utf8");
  assert.match(source, /testerProgress\.findMany/);
  assert.doesNotMatch(source, /\.(create|update|upsert|delete)(Many)?\(|\$executeRaw/);
});
