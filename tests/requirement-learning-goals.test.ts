import assert from "node:assert/strict";
import { test } from "node:test";

import { GreenhouseProvider } from "@/lib/job-sources/greenhouse";
import { keepUnchangedMatchContent } from "@/lib/job-sources/ingestion";
import { isRequirementLine } from "@/lib/job-sources/requirement-lines";
import { splitRequirementText } from "@/lib/job-sources/utils";
import { buildEvidenceCorrectionReview } from "@/lib/jobs/evidence-correction-review";
import { buildRequirementChecklist } from "@/lib/jobs/requirement-checklist";

// Step 2 of an associate role asked the owner about 20 lines. Two of them were one bullet cut in
// half (the posting closed one <li> after a comma; an older splitter cut "go- getter" at the
// hyphen), and several were things the job will teach ("Learn how to…", "Build confidence in…").
// The match counted two of those learning goals as must-haves missing from the résumé. A learning
// goal is not a requirement: no one is expected to have it before the job teaches it.
// Synthetic postings shaped like the real one.

const associatePosting = [
  "<h3><strong>Northwind<br>Key Responsibilities</strong></h3>",
  "<ul>",
  "<li>Partner with Solutions Engineers and Account Executives on discovery and product demos.</li>",
  "<li>Learn how to understand customer business challenges, service operations, and technical environments.</li>",
  "<li>Support the creation of product demos,&nbsp;</li>",
  "<li>&nbsp;account-specific use cases, follow-up materials, and technical documentation.</li>",
  "<li>Develop foundational knowledge of Northwind products, integrations, and reporting.</li>",
  "<li>Build confidence in explaining technical concepts in a clear, simple way.</li>",
  "<li>Support competitive positioning by learning how to differentiate Northwind in the market.</li>",
  "<li>Continuously develop technical, presentation, and consulting skills through training and mentorship.</li>",
  "</ul>",
  "<h3>Qualifications</h3>",
  "<ul>",
  "<li>Strong presentation skills or a desire to develop into a confident presenter.</li>",
  "<li>High level of curiosity, initiative, and willingness to learn.&nbsp; A self- starter attitude is a must.</li>",
  "</ul>"
].join("");

const expectedRequirements = [
  "Partner with Solutions Engineers and Account Executives on discovery and product demos.",
  "Support the creation of product demos, account-specific use cases, follow-up materials, and technical documentation.",
  "Strong presentation skills or a desire to develop into a confident presenter.",
  "High level of curiosity, initiative, and willingness to learn. A self- starter attitude is a must."
];

function greenhouseJob(html: string) {
  return new GreenhouseProvider().normalizeJob({ id: 7, title: "Associate Solutions Engineer", absolute_url: "https://example.com/jobs/7", html });
}

test("a bullet the posting closed after a comma is one requirement, and learning goals are not requirements", () => {
  assert.deepEqual(greenhouseJob(associatePosting).requirements, expectedRequirements);
});

test("what the job will teach is not a requirement; what it asks of you still is", () => {
  for (const goal of [
    "Learn how to understand customer business challenges, service operations, and technical environments.",
    "Learn our platform, our customers and the way the team runs discovery.",
    "Learning how the sales cycle works from first call to signed contract.",
    "Develop foundational knowledge of Northwind products, integrations, and reporting.",
    "Develop an understanding of how automation can change customer experiences.",
    "Build confidence in explaining technical concepts in a clear, simple way.",
    "Support competitive positioning by learning how to differentiate Northwind in the market.",
    "Continuously develop technical, presentation, and consulting skills through training and mentorship.",
    "Gain hands-on experience with enterprise integrations and APIs."
  ]) {
    assert.equal(isRequirementLine(goal), false, goal);
  }
  for (const requirement of [
    "Strong presentation skills or a desire to develop into a confident presenter.",
    "High level of curiosity, initiative, and willingness to learn.",
    "Learning management system administration experience",
    "Develop and maintain integrations with partner APIs",
    "Build dashboards and reports for customer success leaders",
    "Deep knowledge of contact center platforms",
    "Ability to learn new tools quickly"
  ]) {
    assert.equal(isRequirementLine(requirement), true, requirement);
  }
});

test("free text splits on bullets, never on a hyphen inside a line", () => {
  assert.deepEqual(splitRequirementText([
    "- Three years of customer-facing technical work",
    "- A self- starter attitude is a must for this team",
    "* Comfortable presenting to executive audiences"
  ].join("\n")), [
    "Three years of customer-facing technical work",
    "A self- starter attitude is a must for this team",
    "Comfortable presenting to executive audiences"
  ]);
  assert.deepEqual(splitRequirementText("Requirements - Three years of SQL experience - Comfortable presenting to customers"), [
    "Three years of SQL experience",
    "Comfortable presenting to customers"
  ]);
});

test("free text joins a line that ends with a comma to the line after it", () => {
  assert.deepEqual(splitRequirementText("Support the creation of product demos,\naccount-specific use cases, and documentation.\nThree years of SQL experience"), [
    "Support the creation of product demos, account-specific use cases, and documentation.",
    "Three years of SQL experience"
  ]);
});

test("a stored list with cut-up bullets or learning goals gets the cleaner list on the next sync", () => {
  const incoming = greenhouseJob(associatePosting);
  // What the older Greenhouse reader stored: every bullet, split again at "- ".
  const stored = {
    ...incoming,
    requirements: [
      expectedRequirements[0]!,
      "Learn how to understand customer business challenges, service operations, and technical environments.",
      "Support the creation of product demos,",
      "account-specific use cases, follow-up materials, and technical documentation.",
      "High level of curiosity, initiative, and willingness to learn.  A self",
      "starter attitude is a must."
    ]
  };
  assert.deepEqual(keepUnchangedMatchContent(stored, incoming).requirements, expectedRequirements);
});

// A list stored before this change still holds learning goals until its board syncs again. The
// match may have cited them, but the checklist and step 2 never list them as requirements.
const storedRequirements = [
  "Partner with Solutions Engineers and Account Executives on discovery and product demos.",
  "Learn how to understand customer business challenges, service operations, and technical environments.",
  "Build confidence in explaining technical concepts in a clear, simple way.",
  "Bachelor's degree in business or equivalent experience",
  "Comfortable presenting to executive audiences"
];

const scoredOutput = {
  contractVersion: "3",
  promptVersion: "3.4",
  factualMatches: [{
    claim: "Ran discovery calls with account executives.",
    applicantEvidence: [{ ref: "resume.summary", excerpt: "Customer-facing technical operator." }],
    jobEvidence: [{ ref: "job.requirements[0]", excerpt: storedRequirements[0] }]
  }],
  requirementGaps: [
    {
      requirement: "Understanding of customer business challenges",
      jobRequirement: { ref: "job.requirements[1]", excerpt: storedRequirements[1] },
      missingKeywords: []
    },
    {
      requirement: "Bachelor's degree in business or equivalent experience",
      jobRequirement: { ref: "job.requirements[3]", excerpt: storedRequirements[3] },
      missingKeywords: ["business"]
    }
  ]
};

test("the match checklist leaves out stored learning goals, even ones the match called missing", () => {
  const checklist = buildRequirementChecklist(storedRequirements, scoredOutput);
  assert.deepEqual(checklist.items.map((item) => [item.jobRef, item.status]), [
    ["job.requirements[0]", "shown"],
    ["job.requirements[3]", "not_shown"],
    ["job.requirements[4]", "not_assessed"]
  ]);
  assert.deepEqual(checklist.counts, { shown: 1, notShown: 1, notAssessed: 1, total: 3 });
});

test("step 2 never asks about a learning goal, and unchecked requirements keep their own ids", () => {
  const review = buildEvidenceCorrectionReview({
    jobId: "job-1",
    resumeId: "resume-1",
    resumeUpdatedAt: "2026-10-08T12:00:00.000Z",
    resume: { rawText: "SUMMARY\nCustomer-facing technical operator.", summary: "Customer-facing technical operator." },
    analysisId: "analysis-1",
    analysisOutput: scoredOutput,
    selectedResumeDocumentId: null,
    selectedCoverLetterDocumentId: null,
    job: { requirements: storedRequirements, description: null }
  });
  assert.deepEqual(review.gaps.map((gap) => [gap.id, gap.jobRef]), [["gap:1", "job.requirements[3]"]]);
  assert.deepEqual(review.uncheckedRequirements.map((item) => [item.id, item.jobRef, item.requirement]), [
    ["requirement:4", "job.requirements[4]", "Comfortable presenting to executive audiences"]
  ]);
});
