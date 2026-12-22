import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function source(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("resume tailoring uses prompt/cache v14 fact IDs with faithful rewording under the validator's truth rules", () => {
  const prompt = source("prompts/resumeTailorPrompt.ts");
  const implementation = source("lib/ai/resume.ts");
  const version = source("lib/ai/application-document-version.ts");
  assert.match(prompt, /factIds/);
  assert.match(prompt, /server derives original verbatim/i);
  assert.doesNotMatch(prompt, /claimEvidence/);
  assert.match(prompt, /exact submitted source/i);
  // Faithful rewording (owner-approved 2026-11-05): reorder, re-inflect, condense, lead with job words
  // that are in the facts; nothing new and no dropped qualifiers.
  assert.match(prompt, /faithful rewording: reorder clauses and words, change word forms, condense, and lead with words the job also uses/i);
  assert.match(prompt, /use only words from the cited facts plus a, an, the, and, I/i);
  assert.match(prompt, /never add a metric, employer, tool, job term, scope, or seniority/i);
  assert.match(prompt, /Keep each number with its unit and relation word/i);
  assert.match(prompt, /Never drop a negation or a qualifier, ownership, or status word/i);
  assert.match(prompt, /Built\/Created\/Developed\/Engineered/);
  assert.match(prompt, /Improved\/Enhanced/);
  assert.match(prompt, /Reduced\/Decreased/);
  assert.match(prompt, /Copy record headers \(title, company, dates\), skill names, and credential IDs exactly/i);
  assert.match(prompt, /combine facts of the same bullet, job, project, summary, or achievement only/i);
  assert.match(prompt, /Keep each source item whole/i);
  assert.match(prompt, /never rename one/i);
  assert.match(prompt, /grouped like the source/i);
  assert.match(prompt, /most job-relevant roles the most bullets/i);
  assert.match(prompt, /3 achievements most relevant to the job/i);
  // Owner decision 2026-12-12: a saved line is used where it fits, never forced in.
  assert.doesNotMatch(prompt, /Use every owner-attested reviewed fact/i);
  assert.match(prompt, /Use any other owner-attested reviewed fact only where it supports this job and says something no kept line already says/i);
  assert.match(prompt, /professionalSummary.*one standalone applicant fact or an empty string/is);
  assert.match(prompt, /skillsSection.*rolesOrProjectsToEmphasize.*standalone applicant fact/is);
  assert.match(prompt, /supporting factId/is);
  assert.doesNotMatch(prompt, /use only these section headings/i);
  assert.doesNotMatch(prompt, /atsCompatibilityScore|jobFitScore/);
  assert.match(version, /APPLICATION_DOCUMENT_PROMPT_VERSION = "14"/);
  assert.match(implementation, /buildTailoredResumeSystemPrompt/);
  assert.match(implementation, /buildTailoredResumeGeminiJsonSchema/);
  assert.match(implementation, /feature: "RESUME_TAILOR",[\s\S]*promptVersion: APPLICATION_DOCUMENT_PROMPT_VERSION/);
  // The truth checks run inside the shared finalizer, after unverifiable lines revert to source
  // wording (owner decision 2026-11-06), and again on the completed résumé.
  assert.match(implementation, /validate: \(value\) => finalizeTailoredResume\(applicationPayload, value\)/);
  const finalizer = source("lib/ai/application-document-quality.ts");
  assert.match(finalizer, /validateTailoredResumeQuality\(payload, validateTailoredResumeClaims\(payload, reverted\)\)/);
});

test("cover generation uses an applicant-neutral v14 atomic fact contract", () => {
  const prompt = source("prompts/coverLetterPrompt.ts");
  // Owner decision 2026-12-12: the letter uses the saved lines that fit, not every one.
  assert.doesNotMatch(prompt, /Include every current reviewed-evidence fact/i);
  assert.match(prompt, /Use a reviewed-evidence fact only where it supports one of the role's priorities and says something no other selected fact already says/i);
  const implementation = source("lib/ai/documents.ts");
  const version = source("lib/ai/application-document-version.ts");
  assert.match(prompt, /claimsUsed/);
  assert.match(prompt, /factId/);
  assert.match(prompt, /server resolves each factId/i);
  assert.match(prompt, /exact submitted source/i);
  assert.match(prompt, /complete standalone applicant fact/i);
  assert.match(prompt, /Built\/Created\/Developed\/Engineered/);
  assert.match(prompt, /Improved\/Enhanced/);
  assert.match(prompt, /Reduced\/Decreased/);
  assert.match(prompt, /leading verb or immediately follows I/i);
  assert.match(prompt, /Do not substitute any other action verbs/i);
  // D033: was/were only before a passive verb; am/is/are only for a present-tense fact; I only
  // before the fact's own verb.
  assert.match(prompt, /optional a, an, the, or have/i);
  assert.match(prompt, /I only directly before the fact's own verb/i);
  assert.match(prompt, /was or were only before a passive verb/i);
  assert.match(prompt, /am, is, or are only for the summary, a skill, or the current role/i);
  assert.match(prompt, /every other factual word, preposition, and word order/i);
  assert.match(prompt, /one complete standalone applicant fact/i);
  assert.match(prompt, /Do not freely paraphrase, summarize, combine, or reorder/i);
  assert.match(prompt, /Do not state standalone employer or job-description facts/i);
  assert.match(prompt, /Every other sentence must be one complete standalone applicant fact/i);
  assert.doesNotMatch(prompt, /software engineering, sales, customer-facing, and operations/i);
  assert.match(prompt, /prioritize.*stated requirements/iu);
  assert.match(prompt, /evidence determine.*length/iu);
  assert.match(version, /APPLICATION_DOCUMENT_PROMPT_VERSION = "14"/);
  assert.match(implementation, /buildCoverLetterSystemPrompt/);
  assert.match(implementation, /buildCoverLetterGeminiJsonSchema/);
  assert.match(implementation, /feature: "COVER_LETTER",[\s\S]*promptVersion: APPLICATION_DOCUMENT_PROMPT_VERSION/);
  // The truth checks run inside the shared finalizer, after the repair step, the grouping by
  // employer (Gemini's order when the grouped letter fails a check) and the employer lead lines.
  assert.match(implementation, /validate: \(draft\) => finalizeCoverLetter\(payload, draft\)/);
  const finalizer = source("lib/ai/application-document-quality.ts");
  assert.match(finalizer, /checkCoverLetter\(payload, output, repairCoverLetterEvidence\(payload, output, options\), resumeAlone\)/);
  assert.match(finalizer, /arrangeCoverLetterByRecord\(payload, value\)/);
  assert.match(finalizer, /const candidates = arranged === value \? \[value\] : \[arranged, value\];/);
  // D033: each one-record paragraph opens with its employer lead line before the checks run.
  assert.match(finalizer, /placeLeadLines\(payload, candidate\.coverLetter, candidate\.claimsUsed\)/);
  assert.match(finalizer, /validateCoverLetterQuality\(payload, validateCoverLetterClaims\(payload, placed\), \{ resumeAlone \}\)/);
});

test("cover paragraph planning selects relevant responsibility/result facts without composing new claims", () => {
  const prompt = source("prompts/coverLetterPrompt.ts");
  assert.match(prompt, /two distinct job priorities/iu);
  assert.match(prompt, /use at most one in the entire letter/iu);
  assert.match(prompt, /complete first-person sentences/iu);
  assert.match(prompt, /Do not change We to I/iu);
  assert.match(prompt, /responsibility and.*result/iu);
  assert.match(prompt, /Do not repeat.*whole claim.*different fact IDs/iu);
  assert.match(prompt, /Each complete sentence.*own factId/iu);
  assert.match(prompt, /Do not add an employer prefix/iu);
});

// Owner's live test 2026-11-06: owner fragments stayed subjectless and paragraphs mixed employers.
// The server repairs both (tests/cover-letter-readability.test.ts); the prompt asks Gemini to write
// those forms directly, within the unchanged claim grammar (only I is added).
test("cover paragraphs follow the employer each fact belongs to and framed fragments read with I", () => {
  const prompt = source("prompts/coverLetterPrompt.ts");
  assert.match(prompt, /For source At Example Co, managed renewals end to end\., write At Example Co, I managed renewals end to end\./u);
  assert.match(prompt, /Before a passive verb such as Promoted to or Selected as, write I was/iu);
  assert.match(prompt, /never add an employer to a fact that does not name it/iu);
  assert.match(prompt, /one paragraph per employer, in résumé order/iu);
  assert.match(prompt, /Open an employer's paragraph with its fact that names the employer/iu);
  assert.match(prompt, /Never place one employer's fact in another employer's paragraph/iu);
  assert.match(prompt, /two distinct job priorities/iu);
  assert.match(prompt, /Do not add an employer prefix/iu);
});
