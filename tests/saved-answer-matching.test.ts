import assert from "node:assert/strict";
import test from "node:test";

import { parseSkills } from "@/lib/application-answers";
import {
  fitWholeSentences,
  holdsText,
  matchSavedAnswers,
  namesSkill,
  savedQuestion,
  skillsFor,
  type SavedExperienceAnswer
} from "@/lib/saved-answers/matching";

const answer = (id: string, over: Partial<SavedExperienceAnswer> = {}): SavedExperienceAnswer => ({
  id,
  question: `Question ${id}`,
  answer: `Answer ${id}.`,
  skills: [],
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...over
});
const gap = (requirement: string, missingKeywords: string[] = []) => ({ requirement, missingKeywords });

test("a skill is named only as a whole word", () => {
  assert.equal(namesSkill("Experience with Salesforce reporting", "Salesforce"), true);
  assert.equal(namesSkill("Strong JavaScript skills", "Java"), false);
  assert.equal(namesSkill("NoSQL databases", "SQL"), false);
  assert.equal(namesSkill("C++ and Python", "C"), false);
  assert.equal(namesSkill("C# services", "C"), false);
  assert.equal(namesSkill("C++ and Python", "C++"), true);
  assert.equal(namesSkill("Built .NET services", ".NET"), true);
  assert.equal(namesSkill("Node.js, React", "Node.js"), true);
  assert.equal(namesSkill("We use Salesforce.", "Salesforce"), true);
});

test("a tag with a capital needs its capitals; a lower-case tag does not care", () => {
  assert.equal(namesSkill("You excel at customer communication", "Excel"), false);
  assert.equal(namesSkill("Advanced Excel models", "Excel"), true);
  assert.equal(namesSkill("Ready to go the extra mile", "Go"), false);
  assert.equal(namesSkill("Cold Calling experience", "cold calling"), true);
  assert.equal(namesSkill("anything", " "), false);
});

test("tags are the asked-for skills the line itself names", () => {
  assert.deepEqual(
    skillsFor("Ran Salesforce reports for a 12-person team.", gap("Salesforce, HubSpot or Marketo", ["Salesforce", "HubSpot", "Marketo"])),
    ["Salesforce"]
  );
});

test("one asked-for skill tags a line that doesn't repeat its name; several do not", () => {
  assert.deepEqual(skillsFor("Managed 3,000 accounts in it for two years.", gap("Experience with Salesforce", ["Salesforce"])), ["Salesforce"]);
  assert.deepEqual(skillsFor("Managed 3,000 accounts in it for two years.", gap("Salesforce or HubSpot", ["Salesforce", "HubSpot"])), []);
});

test("a line typed in lower case still gets the posting's spelling as its tag", () => {
  assert.deepEqual(skillsFor("ran salesforce reports weekly", gap("Salesforce or HubSpot", ["Salesforce", "HubSpot"])), ["Salesforce"]);
});

test("a skill the line says they don't have is never a tag", () => {
  const asked = gap("Salesforce or HubSpot", ["Salesforce", "HubSpot"]);
  assert.deepEqual(skillsFor("I ran Salesforce but never used HubSpot.", asked), ["Salesforce"]);
  assert.deepEqual(skillsFor("Ran Salesforce daily; haven’t touched HubSpot.", asked), ["Salesforce"]);
  assert.deepEqual(skillsFor("Ran Salesforce daily. HubSpot: none.", asked), ["Salesforce"]);
  assert.deepEqual(skillsFor("Moved 40 accounts to Salesforce without downtime.", asked), ["Salesforce"]);
  assert.deepEqual(skillsFor("Not only ran Salesforce but trained 12 reps on HubSpot.", asked), ["Salesforce", "HubSpot"]);
  // The only skill asked for isn't a tag either when the line says no to it.
  assert.deepEqual(skillsFor("Ran a call center with no HubSpot.", gap("HubSpot", ["HubSpot"])), []);
  assert.deepEqual(skillsFor("Ran a call center with no CRM.", gap("HubSpot", ["HubSpot"])), []);
});

test("known product names in the requirement are tags when the gap lists no keywords", () => {
  assert.deepEqual(skillsFor("Built Zendesk macros for a support team.", gap("Zendesk administration")), ["Zendesk"]);
  assert.deepEqual(skillsFor("Led the weekly review.", gap("Comfort with ambiguity")), []);
});

test("numbers, years and sentence-long keywords are not skills", () => {
  assert.deepEqual(
    skillsFor("Sold to hospitals for six years.", gap("5+ years selling to hospitals", ["5+ years", "3-5 years", "a".repeat(61), "hospitals"])),
    ["hospitals"]
  );
});

test("typed skills are trimmed, de-duplicated without case, and capped", () => {
  assert.deepEqual(parseSkills(" Salesforce, salesforce ,, HubSpot\nSQL "), ["Salesforce", "HubSpot", "SQL"]);
  assert.equal(parseSkills(Array.from({ length: 30 }, (_, index) => `skill ${index}`).join(",")).length, 12);
});

test("the saved question is the requirement, cut at a word when it is very long", () => {
  assert.equal(savedQuestion("  Experience   with\nSalesforce "), "Experience with Salesforce");
  const long = savedQuestion(`${"word ".repeat(100)}end`);
  assert.ok(long.length <= 300);
  assert.ok(long.endsWith("word"));
});

test("a saved answer comes back for the same requirement or by its tag", () => {
  const saved = [
    answer("a", { question: "Comfort with ambiguity" }),
    answer("b", { skills: ["Salesforce"] })
  ];
  const found = matchSavedAnswers(
    [gap("Comfort  with ambiguity"), gap("Two years in a CRM", ["Salesforce"]), gap("Kubernetes", ["Kubernetes"])],
    saved
  );
  assert.deepEqual(found.map((entry) => entry?.id ?? null), ["a", "b", null]);
});

test("same requirement beats tags, more tags beat fewer, then the newest wins", () => {
  const requirement = gap("Salesforce and HubSpot administration", ["Salesforce", "HubSpot"]);
  const one = answer("one", { skills: ["Salesforce"], updatedAt: "2026-12-20T00:00:00.000Z" });
  const both = answer("both", { skills: ["Salesforce", "HubSpot"] });
  const same = answer("same", { question: "Salesforce and HubSpot administration" });
  assert.equal(matchSavedAnswers([requirement], [one, both, same])[0]?.id, "same");
  assert.equal(matchSavedAnswers([requirement], [one, both])[0]?.id, "both");
  const older = answer("older", { skills: ["Salesforce"] });
  assert.equal(matchSavedAnswers([requirement], [older, one])[0]?.id, "one");
});

test("one answer fills at most one requirement, and the better fit gets it", () => {
  const saved = [answer("only", { question: "Salesforce reporting", skills: ["Salesforce"] })];
  const found = matchSavedAnswers([gap("Salesforce experience", ["Salesforce"]), gap("Salesforce reporting", ["Salesforce"])], saved);
  assert.deepEqual(found.map((entry) => entry?.id ?? null), [null, "only"]);
});

test("requirements that only look alike once symbols go are not the same", () => {
  const saved = [answer("sharp", { question: "C# experience" })];
  assert.equal(matchSavedAnswers([gap("C++ experience")], saved)[0], null);
});

test("an answer is fitted by whole sentences and says when it was shortened", () => {
  const text = "Ran Salesforce reports weekly. Trained 12 reps on it. Wrote the team's playbook.";
  assert.deepEqual(fitWholeSentences(text, 200), { text, shortened: false });
  assert.deepEqual(fitWholeSentences(text, 60), { text: "Ran Salesforce reports weekly. Trained 12 reps on it.", shortened: true });
  assert.deepEqual(fitWholeSentences(text, 30), { text: "Ran Salesforce reports weekly.", shortened: true });
});

test("nothing is offered when not even the first sentence fits", () => {
  assert.equal(fitWholeSentences("Ran Salesforce reports weekly.", 10), null);
  assert.equal(fitWholeSentences("   ", 10), null);
});

test("line breaks in a saved answer become spaces when it is fitted", () => {
  assert.deepEqual(fitWholeSentences("Ran reports.\nTrained reps.", 200), { text: "Ran reports. Trained reps.", shortened: false });
});

test("a text holds another only as whole words, whatever the case and spacing", () => {
  assert.equal(holdsText("Ran  Salesforce reports weekly. Trained reps.", "ran salesforce\nreports weekly."), true);
  assert.equal(holdsText("Wrote NoSQL", "SQL"), false);
  assert.equal(holdsText("anything", " "), false);
});
