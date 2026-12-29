import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { testerFeedbackCsv, testerFeedbackJson, withoutExemptTesters } from "@/lib/tester-limit/export";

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
      + "Anything else you want to tell us now that you've finished?,Finished test applications"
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
  assert.equal(parsed[0]["Finished test applications"], "2027-01-12T18:00:00.000Z");
  assert.equal(parsed[1]["Anything else you want to tell us now that you've finished?"], "Thanks");
});

test("a leading tab or carriage return is guarded like a formula", () => {
  const guarded = (value: string) => testerFeedbackCsv([{ ...rows[1], finalNote: value }], { withoutContact: true }).split("\r\n")[1];
  assert.equal(guarded("\t=1+1"), ",,,,,'\t=1+1,");
  assert.equal(guarded("\r=1+1"), ',,,,,"\'\r=1+1",');
  for (const lead of ["=", "+", "-", "@"]) assert.equal(guarded(`${lead}x`), `,,,,,'${lead}x,`);
  assert.equal(guarded("plain\ttab"), ",,,,,plain\ttab,");
});

test("the export leaves out exempt accounts, the owner's own tests", () => {
  const env = { TESTER_LIMIT_EXEMPT_EMAILS: "Owner@Example.com" };
  const all = [{ ...rows[0], email: "owner@example.com" }, ...rows];
  assert.deepEqual(withoutExemptTesters(all, env), rows);
  assert.deepEqual(withoutExemptTesters(all, {}), all);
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
  assert.match(source, /withoutExemptTesters\(/);
});
