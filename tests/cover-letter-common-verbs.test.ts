import assert from "node:assert/strict";
import test from "node:test";

import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { assembleCoverLetterProviderOutput, buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { coverLetterRemovals, finalizeCoverLetter } from "@/lib/ai/application-document-quality";
import { firstPersonCoverSentence, firstPersonPlaced, isPassiveParticiple } from "@/lib/ai/cover-letter-first-person";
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
  "Volunteered at a food bank", "Participated in weekly code reviews", "Responded to 50 tickets a day", "Assisted customers with returns", "Trained and supervised new hires", "Vetted 200 applicants a month",
  "Converted 12 paper forms to web forms", "Moved 300 desktops to Windows 11", "Published 30 articles on home repair", "Tutored students in algebra", "Calibrated 40 instruments a week",
  "Vaccinated 200 residents", "Cut costs by 30%", "Met sales goals eight quarters in a row", "Wired two apartment buildings", "Landscaped the city park", "Dispatched drivers across three counties",
  "Fixed over 100 bugs", "Configured several routers", "Ordered supplies for two kitchens", "Opened the store on weekends", "Loaded trucks", "Counseled teens", "Notarized all loan documents",
  "Took over the night shift", "Took calls from angry customers", "Drew blood from 40 patients a day", "Gave tours to school groups", "Spoke at three conferences", "Found $40k in billing errors",
  "Bathed and dressed residents", "Washed dishes", "Called 60 leads a day", "Retained two clients", "Hired and trained 12 cooks", "Fixed 30 bikes a week", "Added 40 products to the catalog", "Trained all new staff", "Trained new dental assistants", "Trained 40 students", "Trained 8 dogs", "Assisted 40 customers a day"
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
  "Needed every weekend", "Moved up to shift lead", "Cut in the 2020 layoffs", "Held back a year", "Fixed income trading", "Assorted duties", "Advanced Excel", "Distributed systems design",
  // Independent review of this change, 2026-12-16.
  "Trained and certified in CPR and first aid", "Hired and promoted within six months", "Hired straight out of high school", "Hired full time after a 3-month trial", "Hired June 2019 as a line cook",
  "Hired May 2018, promoted twice", "Made redundant in 2020", "Made permanent after six months", "Made a partner in 2019", "Made Employee of the Month 3 times", "Held responsible for the cash drawers",
  "Sent overseas to open the Manila office", "Recruited straight out of college", "Trained: CPR, First Aid, AED", "Trained barista with 4 years in specialty coffee", "Trained phlebotomist", "Trained EMT",
  "Trained home health aide", "Trained chef with 10 years of experience", "Trained and experienced line cook", "Enrolled nurse on a 30-bed ward", "Assisted living caregiver for 20 residents", "Assisted living residents' aide",
  "Published author of three novels", "Set designer for four stage shows", "Baked goods prep and display", "Printed circuit board assembly and testing", "Informed consent paperwork for 30 trial patients",
  "Specialized training in wound care", "Employed 5 yrs at Contoso", "Employed the last 5 years at Contoso", "Self-employed 10 yrs", "Employed a total of 12 years in retail", "Hired the spring after graduation",
  "Rehired every holiday season", "Commissioned a second lieutenant in 2012", "Called the best server in town by the local paper", "Judged the best pie at the county fair", "Hired 2nd shift", "Trained 2 full summers", "Trained the last 5 years under a master baker", "Trained a year abroad", "Hired the day the store opened",
  "Nominated 3 times", "Stationed 2 miles offshore", "Trained EMS", "Hired the Monday after my interview", "Located two miles from the plant", "Packaged goods sales across 40 stores", "Connected TV campaigns for five clients", "Trained alongside surgeons", "Trained 4+ yrs in jiu-jitsu", "Hired Christmas 2019",
  // The second look at the same change.
  "Hired and worked my way up to shift lead", "Hired and earned two raises", "Hired and held 3 roles", "Trained and passed two exams", "Hired the day I applied", "Hired the night I interviewed", "Hired the summer I turned 18",
  "Fixed income securities", "Fixed assets and payroll", "Fixed route bus operations", "Fixed wing and rotary aircraft", "Packed red blood cell transfusions", "Assisted reproductive treatments", "Printed circuit board assemblies",
  "Added responsibilities included payroll", "Trained the hard way", "Trained the old-fashioned way", "Posted two tours in Iraq", "Demoted two levels", "Cared for by my grandmother", "Trained all stations", "Trained both front and back of house",
  "Trained multiple machines", "Trained forklifts and pallet jacks", "Trained the register and drive thru", "Trained OSHA standards"
];
// Kept in their own words: what was done is clear to a reader, but the rules can't tell.
const EITHER = ["Ensured HIPAA compliance", "Vetted applicants", "Trained new staff nurse"];
const said = (fact: string) => `I ${fact[0]!.toLowerCase()}${fact.slice(1)}`;

test("an I may stand before what the applicant did, in any line of work", () => {
  assert.deepEqual(DID.filter((fact) => !firstPersonPlaced(said(fact)) || firstPersonCoverSentence(fact) !== said(fact)), []);
});

test("an I never stands before what was done to the applicant, or a title", () => {
  assert.deepEqual([...WAS_DONE_TO, ...EITHER].filter((fact) => firstPersonPlaced(said(fact)) || firstPersonCoverSentence(fact) === said(fact)), []);
});

// Live case 2026-12-16: "I configure software workflows …" left a letter, while "I configured …" stays.
test("an I the letter already has may stand before the same work in the present, where the word is seldom a name", () => {
  const now = ["Configure software workflows and train users through launch", "Inspect rooftop units", "Verify all invoices", "Calibrate scales each morning", "Diagnose engine faults"];
  assert.deepEqual(now.filter((fact) => !firstPersonPlaced(said(fact), { present: true }) || firstPersonPlaced(said(fact))), []);
  // Names of things, titles and past roles open with the other words.
  const not = ["Record profits three years in a row", "Display ads for 12 brands", "Print ads and brochures", "Open houses every weekend", "Plant operations and safety", "File systems and backups", "Stock options", "Book reviews",
    "Field offices in 3 states", "Grade 5 students", "Intern at Contoso", "Cook at a diner", "Volunteer at a food bank, 2015 to 2017", "Train conductor", "Train all stations", "Film editor", "Configure by hand",
    "Train crews for BNSF", "Install projects for 12 sites", "Remodel projects", "Weigh stations on I-80", "Collect calls from inmates", "Assist leaders in the NBA", "Compile errors in builds", "Troubleshoot guides"];
  assert.deepEqual(not.filter((fact) => firstPersonPlaced(said(fact), { present: true })), []);
  // The app adds none of its own there.
  assert.deepEqual(now.filter((fact) => firstPersonCoverSentence(fact) !== null), []);
});

// Live test 2026-12-19: a nurse's letter said "Care for about 25 patients a day …", because the check
// took the I out of "I care for …". In a current job most everyday work lost it the same way.
const DOES = [
  "Care for about 25 patients a day across family medicine and chronic disease visits", "Care for eight residents on the night shift", "Care for residents with dementia", "Care for the elderly", "Care for my patients",
  "Care for Alzheimer's patients", "Care for elderly and disabled adults", "Care for ICU patients", "Attend weekly planning meetings", "Attend to 12 residents a night", "Communicate with families about care plans", "Interact with customers all day",
  "Liaise with the legal team", "Participate in weekly code reviews", "Respond to 50 tickets a day", "Specialize in pediatric dentistry", "Speak with 40 customers a day", "Travel to patients' homes",
  "Treat 30 patients a day", "Treat pediatric patients", "Triage patients in a busy ER", "Transport patients between units", "Assist residents with bathing and meals", "Assist customers with returns", "Bathe and dress residents",
  "Take vital signs", "Take orders for a 60-seat dining room", "Give medications to 20 residents", "Draw blood from 40 patients a day", "Chart all patient visits", "Keep the weekly schedule in Excel", "Update the patient charts",
  "Answer 80 calls a day", "Clean 14 rooms a shift", "Make 200 pizzas a night", "Open the store on weekends", "Book 40 meetings a month", "Load 12 trucks a night", "Scan over 300 packages an hour", "Train new residents",
  "Inspect and repair pumps", "Remove old roofing materials", "Send weekly reports",
  // Independent review of this change, 2026-12-19.
  "Assist with bathing, dressing, and grooming", "Assist with activities of daily living", "Take care of 12 residents", "Check vital signs", "Record all vital signs", "Care for Alzheimer’s and dementia patients", "Care for Medicare and Medicaid patients",
  "Currently care for 12 residents", "Supply 12 stores", "Open and close the store", "Train and supervise 12 staff", "Grade all homework", "Update the Salesforce records", "Configure the Okta tenant",
  "Adjust and set machines", "Configure and set up routers", "Gather and put away tools", "Greet and seat guests", "Bathe and feed residents",
  "Regularly travel to client sites", "Independently care for 6 patients", "Accurately take vital signs", "Regularly assist residents with bathing"
];
// Names of things, titles, programs and headings that open with the same words.
const NAMES = [
  "Care for Kids, volunteer driver", "Care for the Homeless", "Care for Veterans board member", "Care in the community", "Care at home for seniors", "Care plans for 20 residents", "Care coordinator", "Care team lead for 12 nurses", "Care by appointment",
  "Grade 5 students", "Form 1040 returns", "Form 990 filings", "Type 2 diabetes patients", "Type 1 diabetics", "Code 3 transports", "Film 101 students", "Record 12 wins", "Nurse 2 positions", "Plate 4 diagrams",
  "Unit 4 nurses", "Shift 2 workers", "Level 3 technicians", "Top 5 reps", "Over 40 clients", "Room 12 patients", "Team 6 members", "Travel nurse on a 30-bed unit", "Travel for 12 executives", "Travel agents in 3 cities", "Treat bags for 40 guests",
  "Triage notes", "Update notes", "Answer keys", "Clean rooms", "Draw bridges", "Transfer students", "Host families", "Film students", "Assist leaders", "Train the trainer", "Train all stations", "Cook for Contoso", "Lecture on nursing ethics",
  "Open 24 hours", "Cook two summers", "Experience with 12 vendors", "Award 3 times", "Need 4 hours",
  // Independent review of this change, 2026-12-19.
  "Daily care for 8 residents", "Elderly care for 12 residents", "Family care for children", "Early care for infants and toddlers", "Daily travel to client homes", "Weekly travel to 3 sites",
  "Fill the Boot volunteer", "Fill the Boot fundraiser, 2019 to present", "Give Kids A Smile volunteer dentist", "Meet the Teacher Night host", "Paint the Town Pink committee member", "Clean the World volunteer", "Answer the Call volunteer",
  "Take the Lead program mentor", "Plant 3 shift supervisors", "Plant 2 operations and maintenance", "Plant A shift supervisor", "Visit 1 procedures", "Visit A procedures", "Study 301 patients", "Grade A beef", "Type A personality",
  "Care for Kids clinics", "Care for Veterans programs", "Care for Children's Hospital volunteer", "Assist Manager with 10 years in retail", "Obtain and other duties", "Assess and care plans for 12 residents",
  "Record $2M in new business", "Record $4M quarter in 2025", "Record over 12 wins", "Nurse residents on a 30-bed unit", "Grade three students", "Type two diabetes patients", "Plant two supervisors",
  "Assist manager with 10 years in retail", "Assist store manager with over 12 years of experience", "Monthly travel between offices"
];

test("an I the letter already has stays before everyday work in a current job", () => {
  assert.deepEqual(DOES.filter((fact) => !firstPersonPlaced(said(fact), { present: true })), []);
  // Only for a current job, and the app still adds none of its own.
  assert.deepEqual(DOES.filter((fact) => firstPersonPlaced(said(fact)) || firstPersonCoverSentence(fact) !== null), []);
});

test("an I never stands before a name, a title or a heading in a current job", () => {
  assert.deepEqual(NAMES.filter((fact) => firstPersonPlaced(said(fact), { present: true })), []);
});

test("a verb that takes an I here is still read as passive after was and were", () => {
  for (const [verb, next] of [["cooked", "daily"], ["cared", "for"], ["trained", "in"], ["hired", "as"]] as const) assert.equal(isPassiveParticiple(verb, next), true, verb);
});

const EDUCATION = "State College | Bachelor of Science in Marketing | 2004–2008";
function payloadOf(bullets: string[], endDate = "2022"): ApplicationDocumentPayload {
  const header = `Contoso Group | Associate | 2018–${endDate}`, summary = "Associate with many years of experience.";
  const sourceText = [header, ...bullets.map((bullet) => `• ${bullet}`)].join("\n");
  return buildApplicationDocumentPayload(
    { title: "Operations Lead", company: "Example Buyer Co", description: "", requirements: [], preferredQualifications: [], detectedTechStack: [] },
    { rawText: ["Jordan Sample", "jordan.sample@example.test | Denver, CO", "", "SUMMARY", summary, "", "SKILLS", "Excel", "", "EXPERIENCE", sourceText, "", "EDUCATION", EDUCATION].join("\n"),
      summary, skills: ["Excel"], achievements: [], workHistory: [{ sourceText, company: "Contoso Group", title: "Associate", endDate, bullets }], projects: [],
      education: [{ sourceText: EDUCATION, institution: "State College", credential: "Bachelor of Science in Marketing" }], certifications: [] },
    null,
    { schema: "apply-pilot/reviewed-evidence/v1", snapshotId: "snapshot-1", snapshotHash: "a".repeat(64), unresolvedGapIds: [],
      facts: [{ gapId: "requirement:0", fact: "I coach a youth chess club.", provenance: "OWNER_ATTESTED", sourceRef: null }] }
  );
}
// The letter as the prompt asks Gemini for it: each bullet as a complete first-person sentence.
function letterFrom(bullets: string[], endDate?: string) {
  const payload = payloadOf(bullets, endDate), facts = buildApplicationDocumentFactCatalog(payload);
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

test("a nurse's letter about a current job keeps every I", () => {
  for (const end of ["", "."]) {
    const bullets = ["Care for about 25 patients a day across family medicine and chronic disease visits", "Treat 30 patients a day", "Take vital signs", "Assist residents with bathing and meals"].map((bullet) => `${bullet}${end}`);
    const final = letterFrom(bullets, "Present");
    assert.deepEqual(coverLetterRemovals(final), []);
    for (const bullet of bullets) assert.ok(final.coverLetter.includes(`${said(bullet).replace(/\.$/u, "")}.`), final.coverLetter);
    // The same words from a job that ended don't read as work the applicant does now.
    assert.doesNotMatch(letterFrom(bullets).coverLetter, /I (?:care|treat|take|assist)\b/u);
  }
});

test("a bullet whose verb the rules can't place an I before stays in its own words instead of disappearing", () => {
  for (const end of ["", "."]) {
    const final = letterFrom(["Managed the front desk", "Built the weekly schedule", "Led the night crew", "Autoclaved instruments between procedures"].map((bullet) => `${bullet}${end}`));
    assert.deepEqual(coverLetterRemovals(final), []);
    assert.match(final.coverLetter, /Autoclaved instruments between procedures\./u);
  }
});

test("a bullet the letter can't put an I before never gets the whole letter refused", () => {
  for (const end of ["", "."]) for (const odd of ["Led by example", "Recognized nationally for pastry work", "Used by 12 branches", "Built by hand"]) {
    const final = letterFrom(["Managed the front desk", "Wrote the weekly schedule", "Ran the night crew", "Sold 40 cars a month", odd].map((bullet) => `${bullet}${end}`));
    assert.match(final.coverLetter, /I managed the front desk\./u);
    assert.ok(!final.coverLetter.includes(said(odd)), final.coverLetter);
  }
});

test("a very long word is read quickly", () => {
  for (const long of ["9".repeat(4000), "_".repeat(4000), "'".repeat(4000), "-".repeat(4000), "A".repeat(4000), `${"9-".repeat(2000)}`]) for (const end of ["", "s", "s 9"]) {
    const started = performance.now();
    firstPersonCoverSentence(`Trained ${long}${end}`);
    firstPersonPlaced(`I trained 12 ${long}${end}`);
    assert.ok(performance.now() - started < 250, `${long.slice(0, 2)}… took ${Math.round(performance.now() - started)} ms`);
  }
});
