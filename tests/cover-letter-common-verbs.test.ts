import assert from "node:assert/strict";
import test from "node:test";

import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { assembleCoverLetterProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter } from "@/lib/ai/application-document-quality";
import { firstPersonCoverSentence, firstPersonPlaced } from "@/lib/ai/cover-letter-first-person";
import { buildApplicationDocumentPayload } from "@/lib/ai/resume-tailoring-payload";

// Pre-beta review, 2026-12-16: the prompt asks for "I trained 12 new reps.", and the letter dropped
// that sentence when the résumé bullet had no full stop, or its I when it had one, because "trained"
// was not on the list of verbs an I may stand before. Synthetic data only.

const DID = [
  // One per line of work, the way people type them.
  "Trained four new baristas", "Trained staff on the new register", "Treated 30 patients a day", "Triaged patients in a busy ER", "Updated patient charts in Epic",
  "Booked 220 qualified meetings for senior sellers", "Cooked for 200 covers a night", "Nursed post-surgery patients", "Repaired forklifts and conveyors", "Installed 40 rooftop units",
  "Answered 80 calls a day", "Interviewed candidates for hourly roles", "Recruited engineers across three offices", "Hired a team of 12", "Filmed product videos", "Photographed 60 homes a month",
  "Inspected welds on pressure vessels", "Welded steel frames", "Stocked shelves overnight", "Greeted guests and answered phones", "Cleaned 14 rooms a shift", "Made 200 pizzas a night",
  "Kept the weekly schedule in Excel", "Held weekly safety meetings", "Set up 40 trade show booths", "Took orders for a 60-seat dining room", "Cared for eight residents on the night shift",
  "Volunteered at a food bank", "Participated in weekly code reviews", "Responded to 50 tickets a day", "Assisted customers with returns", "Ensured HIPAA compliance across two clinics",
  "Converted 12 paper forms to web forms", "Moved 300 desktops to Windows 11", "Published 30 articles on home repair", "Tutored students in algebra", "Calibrated 40 instruments a week",
  "Vaccinated 200 residents", "Cut costs by 30%", "Met sales goals eight quarters in a row", "Wired two apartment buildings", "Landscaped the city park", "Dispatched drivers across three counties",
  "Fixed over 100 bugs", "Configured several routers", "Ordered supplies for two kitchens", "Opened the store on weekends", "Loaded trucks", "Counseled teens", "Notarized all loan documents",
  "Took over the night shift", "Took calls from angry customers", "Drew blood from 40 patients a day", "Gave tours to school groups", "Spoke at three conferences", "Found $40k in billing errors",
  "Bathed and dressed residents", "Washed dishes", "Called 60 leads a day", "Retained two clients"
];
const WAS_DONE_TO = [
  "Trained in incident command", "Trained by the CFO", "Trained as a medic", "Trained extensively in jiu-jitsu", "Hired as employee 12", "Hired to lead the Denver office", "Hired in 2019",
  "Awarded the President's Club trip", "Named the top rep of 2020", "Granted two patents", "Given the lead on a new account", "Ranked 3 of 50 reps", "Promoted 3 times in five years",
  "Promoted the following year", "Elected a board member", "Employed five years at Contoso", "Assigned 40 accounts", "Assigned to the night shift", "Laid off in 2020", "Paid a signing bonus",
  "Offered a full-time role", "Converted to full-time in 2021", "Moved to the Austin office", "Transferred to sales", "Selected as regional lead", "Featured in the company newsletter",
  "Certified Scrum Master", "Licensed practical nurse on a 30-bed unit", "Registered nurse on nights", "Skilled welder", "Experienced line cook", "Certified in CPR", "Based in Denver",
  "Involved in hiring", "Tasked with opening a second store", "Voted the best teacher of 2018", "Licensed ten years", "Invited to speak at two conferences", "Speed of 80 words a minute",
  "Trained three years under a master carpenter", "Trained over two summers", "Trained all through college", "Trained both on the job and in class", "Hired two months after my internship",
  "Hired a year before graduation", "Hired the week after graduation", "Kept busy", "Kept on after the merger", "Rewarded a bonus", "Graded A in all subjects", "Titled the best branch in Ohio",
  "Needed every weekend", "Moved up to shift lead", "Cut in the 2020 layoffs", "Held back a year", "Fixed income trading", "Assorted duties", "Advanced Excel", "Distributed systems design"
];
const said = (fact: string) => `I ${fact[0]!.toLowerCase()}${fact.slice(1)}`;

test("an I may stand before what the applicant did, in any line of work", () => {
  assert.deepEqual(DID.filter((fact) => !firstPersonPlaced(said(fact)) || firstPersonCoverSentence(fact) !== said(fact)), []);
});

test("an I never stands before what was done to the applicant, or a title", () => {
  assert.deepEqual(WAS_DONE_TO.filter((fact) => firstPersonPlaced(said(fact)) || firstPersonCoverSentence(fact) === said(fact)), []);
});

const EDUCATION = "State College | Bachelor of Science in Marketing | 2004–2008";
function payloadOf(bullets: string[]): ApplicationDocumentPayload {
  const header = "Contoso Group | Associate | 2018–2022", summary = "Associate with many years of experience.";
  const sourceText = [header, ...bullets.map((bullet) => `• ${bullet}`)].join("\n");
  return buildApplicationDocumentPayload(
    { title: "Operations Lead", company: "Example Buyer Co", description: "", requirements: [], preferredQualifications: [], detectedTechStack: [] },
    { rawText: ["Jordan Sample", "jordan.sample@example.test | Denver, CO", "", "SUMMARY", summary, "", "SKILLS", "Excel", "", "EXPERIENCE", sourceText, "", "EDUCATION", EDUCATION].join("\n"),
      summary, skills: ["Excel"], achievements: [], workHistory: [{ sourceText, company: "Contoso Group", title: "Associate", bullets }], projects: [],
      education: [{ sourceText: EDUCATION, institution: "State College", credential: "Bachelor of Science in Marketing" }], certifications: [] },
    null,
    { schema: "apply-pilot/reviewed-evidence/v1", snapshotId: "snapshot-1", snapshotHash: "a".repeat(64), unresolvedGapIds: [],
      facts: [{ gapId: "requirement:0", fact: "I coach a youth chess club.", provenance: "OWNER_ATTESTED", sourceRef: null }] }
  );
}
// The letter as the prompt asks Gemini for it: each bullet as a complete first-person sentence.
function letterFrom(bullets: string[]) {
  const payload = payloadOf(bullets), facts = buildApplicationDocumentFactCatalog(payload);
  const sentence = (bullet: string) => `${said(bullet).replace(/\.$/u, "")}.`;
  const factIdOf = (text: string) => facts.find((fact) => fact.excerpt.replace(/\.$/u, "") === text.replace(/\.$/u, ""))!.factId;
  return finalizeCoverLetter(payload, assembleCoverLetterProviderOutput(payload, {
    title: "Cover letter", angle: "",
    coverLetter: ["Jordan Sample\njordan.sample@example.test | Denver, CO", "Dear Example Buyer Co Hiring Team,", "I am applying for the Operations Lead position at Example Buyer Co.",
      bullets.slice(0, 2).map(sentence).join(" "), [...bullets.slice(2).map(sentence), "I coach a youth chess club."].join(" "), "Thank you for your time and consideration.", "Sincerely,\nJordan Sample"].join("\n\n"),
    claimsUsed: [...bullets, "I coach a youth chess club."].map((text) => ({ claim: text.startsWith("I ") ? text : sentence(text), factId: factIdOf(text) }))
  }));
}

test("a true sentence stays in the letter with its I, whether or not the résumé bullet ends with a full stop", () => {
  for (const end of ["", "."]) {
    const bullets = ["Treated 30 patients a day", "Trained four new nurses", "Triaged patients in a busy ER", "Answered 80 calls a day"].map((bullet) => `${bullet}${end}`);
    const final = letterFrom(bullets);
    assert.deepEqual(coverLetterRemovals(final), []);
    for (const bullet of bullets) assert.ok(final.coverLetter.includes(`${said(bullet).replace(/\.$/u, "")}.`), final.coverLetter);
  }
});

test("a bullet whose verb the rules can't place an I before stays in its own words instead of disappearing", () => {
  for (const end of ["", "."]) {
    const final = letterFrom(["Managed the front desk", "Built the weekly schedule", "Led the night crew", "Autoclaved instruments between procedures"].map((bullet) => `${bullet}${end}`));
    assert.deepEqual(coverLetterRemovals(final), []);
    assert.match(final.coverLetter, /Autoclaved instruments between procedures\./u);
  }
});
