import assert from "node:assert/strict";
import test from "node:test";

import { asksExperience, onlySaysNo, onlyTellsExperience } from "@/lib/saved-answers/screen";

// D041: which lines may be kept and come back on another job, where nobody sees the question they
// were typed for. Synthetic lines only, for every kind of work.

const CRM = "Experience with Salesforce";
const kept = (line: string, requirement = CRM) => onlyTellsExperience(line) && asksExperience(requirement, line);

test("a line that means nothing without its question is not kept", () => {
  for (const line of [
    "Yes", "Yes.", "Yes, 5 years.", "5 years", "I've done this for 5 years.", "Yes, I did this daily for 5 years.", "Yes, I did this daily at Contoso.",
    "Expert level.", "I do this now.", "Extensive experience.", "10+ years of experience.", "Used it daily.", "On my resume.", "SQL", "Same as above", "maybe", "?", "skip"
  ]) assert.equal(kept(line), false, line);
});

test("a no in any wording, someone else's work, or a plan is not kept", () => {
  for (const line of [
    "N/A", "Nope", "Nothing", "0 years", "Salesforce: no", "Salesforce - none", "Zero experience with Salesforce.", "Unfamiliar with Salesforce.",
    "Would need training on Salesforce.", "Willing to learn Salesforce.", "I can learn Salesforce quickly.", "Learning Salesforce now.", "Hardly used Salesforce.",
    "I've heard of Salesforce.", "I am new to Salesforce.", "I wish I had used Salesforce.", "Sorry, no Salesforce experience.", "Honestly no.",
    "Salesforce is not something I've used.", "Unfortunately I haven't used Salesforce.", "Unfortunately I haven’t used Salesforce.", "At Contoso I never used Salesforce.",
    "We didn't use Salesforce at Contoso.", "My team used Salesforce, I did not.", "Ran the desk but never touched Salesforce.",
    "My coworker handled Salesforce.", "My old manager ran Salesforce for 40 reps.", "A colleague built our Salesforce reports.",
    "Planning to get Salesforce certified in March.", "I'm studying for the Salesforce admin exam.", "Hoping to run Salesforce projects.",
    "0 years of Salesforce", "Ain't used Salesforce", "Contoso used Salesforce but I wasn't on that team.", "I watched a coworker use Salesforce.",
    "Couldn't use Salesforce at Contoso.", "I ran HubSpot. Salesforce I never did.", "Our admin ran Salesforce for 40 reps.", "The company ran Salesforce for 40 reps.",
    "Another team ran Salesforce at Contoso.", "Will complete the Salesforce certification in June.", "Starting a Salesforce course in March.",
    "I'm enrolled in a Salesforce admin course.", "Enrolled in Salesforce training for 2027."
  ]) assert.equal(kept(line), false, line);
});

test("health, family, identity, service and contact details are not kept", () => {
  for (const [line, requirement] of [
    ["I have epilepsy, controlled.", "Safety"], ["HIV positive for ten years.", "Peer navigator"], ["I have bipolar disorder.", "Mental health"],
    ["I'm a recovering alcoholic and run a support group.", "Peer support"], ["10 years of sobriety.", "Peer support"], ["I use a hearing aid.", "Phone support"],
    ["I’m deaf and fluent in ASL.", "ASL"], ["I am autistic and good with detail.", "Attention to detail"], ["Fully vaccinated.", "Clinic work"],
    ["I'm gay.", "Outreach"], ["I'm Black and mentor youth.", "Youth mentoring"], ["I'm Muslim and speak Arabic.", "Arabic"], ["I'm 52 years old.", "Retail"],
    ["I cared for my dying mother for two years.", "Caregiving experience"], ["I looked after my elderly father.", "Caregiving experience"], ["Took care of my aunt for 3 years.", "Caregiving experience"],
    ["Looked after my two nephews every day.", "Childcare experience"], ["Raised three kids.", "Childcare experience"],
    ["Served in the Navy for 6 years.", "Leadership"], ["I served 4 years in the U.S. Army.", "Leadership"], ["Army veteran, led 12 soldiers.", "Leadership"],
    ["I make $85k now.", "Sales"], ["Call me at 555-123-4567.", "Phones"], ["robin@example.test", "Email"], ["I was homeless for two years.", "Outreach"]
  ] as const) assert.equal(kept(line, requirement), false, line);
});

test("work of every kind is kept, also with people of a health, age or legal status", () => {
  for (const [line, requirement] of [
    ["Ran Salesforce for 40 reps.", CRM], ["Used Salesforce daily for 3 years.", CRM], ["5 years as a Salesforce admin.", CRM], ["6 years of Salesforce administration.", CRM],
    ["I have 6 years of Salesforce experience.", CRM], ["Administered Salesforce for 40 reps, not just reports.", CRM],
    ["I cut no-shows by 40% using Salesforce.", CRM], ["Closed cases that others could not.", CRM], ["An assistant manager at Contoso for 3 years, I ran the floor.", "Retail"], ["Saw 30 patients a day.", "Clinic work"], ["My team shipped 3 releases a month.", "Delivery"],
    ["Our team moved 3,000 accounts to Salesforce.", CRM], ["Starting in 2019, I ran Salesforce for 40 reps.", CRM],
    ["Starting as a cashier, I became store manager in 2 years.", "Retail"], ["My Salesforce admin work covered 40 reps.", CRM], ["Our admin team of 3 ran Salesforce for 40 reps.", CRM], ["My company cleans 40 offices a week.", "Commercial cleaning"], ["The company hired me to run Salesforce for 40 reps.", CRM], ["Enrolled 300 patients in a clinical trial.", "Clinical research"],
    ["Started a Salesforce team of 4 at Contoso.", CRM], ["My manager and I rebuilt the Salesforce reports.", CRM], ["My manager asked me to run Salesforce, so I trained 12 reps.", CRM],
    ["Cooked for 200 covers a night.", "Line cook experience"], ["Worked nights as a CNA for 3 years.", "Nursing assistant experience"], ["Drove a forklift for 2 years.", "Forklift experience"],
    ["Cleaned 14 hotel rooms a day.", "Housekeeping"], ["Taught 8th grade math for 6 years.", "Teaching experience"], ["Served 60 tables a night.", "Server experience"],
    ["Served as shift lead at Contoso.", "Leadership"], ["RN, 10 years in ICU.", "ICU"], ["ServSafe certified.", "Food safety"],
    ["Fluent in Spanish.", "Spanish"], ["I'm bilingual in Spanish and English.", "Spanish"], ["Native Spanish speaker.", "Spanish"], ["12 years of residential plumbing.", "Plumbing"],
    ["Cared for 12 residents with dementia.", "Dementia care"], ["Fitted hearing aids for 30 patients a week.", "Audiology"], ["Taught autistic children for 4 years.", "Special education"],
    ["Counselled pregnant teens for 5 years.", "Counselling"], ["Tutored veterans in math.", "Tutoring"], ["Housed 40 homeless clients in a year.", "Case management"],
    ["Repaired engines for the Navy as a contractor.", "Engine repair"], ["Gave 30 flu shots a day.", "Vaccinations"], ["Trained black belt candidates in Six Sigma.", "Six Sigma"]
  ] as const) assert.equal(kept(line, requirement), true, line);
});

test("only a plain no pauses a saved answer", () => {
  for (const line of ["I haven't used HubSpot.", "I have never used HubSpot.", "No HubSpot experience.", "Unfortunately I haven’t used HubSpot.", "At Contoso I never used HubSpot."]) {
    assert.equal(onlySaysNo(line), true, line);
  }
  for (const line of [
    "Don't have a CS degree, but built software for 10 years.", "Didn't just use Salesforce, I ran it for 40 reps.", "No accidents in 10 years of driving trucks.",
    "I don't have 5 years of Salesforce.", "Not certified, trained 12 reps on it.", "Ran HubSpot for a year.", "I live in Denver.", "",
    "Managed a sales desk where we never used HubSpot.", "I ran the reports even though I had never used HubSpot.",
    "I haven't used HubSpot, trained reps on it instead.", "I have never managed a team that missed a target, led weekly reviews.",
    "Ran the desk while I wasn't on calls.", "Moved a team that had never used HubSpot onto it.", "The team I ran had never used HubSpot."
  ]) assert.equal(onlySaysNo(line), false, line);
});
