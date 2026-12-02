import assert from "node:assert/strict";
import { test } from "node:test";

import { composeResumeText, levelForYears, suggestSkills, yearsFromWorkHistory } from "@/lib/sign-up/resume-builder";

const answers = {
  name: "Sam Example",
  email: "sam@example.test",
  jobs: [
    {
      title: "Shift Lead",
      company: "Corner Cafe",
      start: "2023",
      end: "",
      current: true,
      did: "Opened the store on weekends\nTrained four new baristas"
    },
    { title: "Cashier", company: "Book Barn", start: "2021", end: "2023", current: false, did: "Handled cash and returns" }
  ],
  education: { school: "Example Community College", credential: "Associate of Arts", year: "2022" },
  skills: ["Cash handling", "Scheduling"]
};

const HEADINGS = new Set(["experience", "education", "skills", "present"]);

test("the built résumé holds every word the person typed and adds none", () => {
  const text = composeResumeText(answers);
  for (const typed of [
    "Sam Example", "sam@example.test", "Shift Lead", "Corner Cafe", "2023", "Opened the store on weekends",
    "Trained four new baristas", "Cashier", "Book Barn", "2021", "Handled cash and returns",
    "Example Community College", "Associate of Arts", "2022", "Cash handling", "Scheduling"
  ]) {
    assert.ok(text.includes(typed), `missing ${typed}`);
  }
  const typedWords = new Set(
    JSON.stringify(answers).replaceAll("\\n", " ").toLowerCase().split(/[^a-z0-9@.]+/u).filter(Boolean)
  );
  const extra = text
    .toLowerCase()
    .split(/[^a-z0-9@.]+/u)
    .filter((word) => word && !typedWords.has(word) && !HEADINGS.has(word));
  assert.deepEqual(extra, []);
});

test("a current job reads as running to the present", () => {
  assert.match(composeResumeText(answers), /Shift Lead, Corner Cafe\n2023 – Present/u);
});

test("empty parts are left out rather than filled in", () => {
  const text = composeResumeText({ jobs: [{ title: "Tutor", company: "", start: "", end: "", current: false, did: "" }], skills: [] });
  assert.equal(text, "Experience\nTutor");
});

test("skill suggestions come only from the person's own words", () => {
  assert.deepEqual(
    suggestSkills(["Handled cash and returns, kept the schedule in Excel", "Posted on social media"]),
    ["Excel", "Social media"]
  );
  assert.deepEqual(suggestSkills(["Walked dogs"]), []);
});

test("years of experience merge overlapping jobs", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  assert.equal(
    yearsFromWorkHistory([
      { startDate: "2019", endDate: "2021" },
      { startDate: "2020", endDate: "2023" }
    ], now),
    4
  );
  assert.equal(yearsFromWorkHistory([{ startDate: "Jan 2022", endDate: "Present" }], now), 4);
  assert.equal(yearsFromWorkHistory([{ startDate: null, endDate: null }], now), null);
  assert.equal(yearsFromWorkHistory("not a list", now), null);
});

test("level follows years", () => {
  assert.equal(levelForYears(0), "ENTRY");
  assert.equal(levelForYears(1), "JUNIOR");
  assert.equal(levelForYears(2), "JUNIOR");
  assert.equal(levelForYears(4), "MID");
  assert.equal(levelForYears(8), "SENIOR");
  assert.equal(levelForYears(12), "LEAD");
});
