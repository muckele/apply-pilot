import { PublicApiError } from "@/lib/api-errors";
import { validateCoverLetterWriting, validateResumePriorityOrder } from "@/lib/ai/application-document-writing-quality";
import {
  applicationDocumentAtomicStrings,
  buildApplicationDocumentFactCatalog,
  citeWholeNames,
  isApplicationDocumentSectionHeading
} from "@/lib/ai/application-document-facts";
import {
  assertTailoredResumeKeepRule,
  assertTailoredResumeRecordPlacement,
  carryTailoredResumeReversions,
  completeSplitFactParts,
  completeTailoredResume,
  containsComparableText as containsComparable,
  revertUnverifiedResumeLines
} from "@/lib/ai/tailored-resume-keep-rule";
import {
  applicationDocumentReferenceFamily as referenceFamily,
  coverLetterRemovals,
  repairCoverLetterEvidence,
  validateCoverLetterClaims,
  validateTailoredResumeClaims,
  withCoverLetterRemovals,
  type ApplicationDocumentClaimEvidence,
  type ApplicationDocumentPayload,
  type TailoredResumeClaimsOutput
} from "@/lib/ai/application-document-claims";
import { arrangeCoverLetterByRecord, employersOf, keepJobsApart, namesEmployer } from "@/lib/ai/cover-letter-arrangement";
import { mustHaveLines, type MustHaveLine } from "@/lib/ai/must-have-lines";
import { leadLineOccurrences, placeLeadLines, withoutRepeatedLeadLines } from "@/lib/ai/cover-letter-lead-lines";

type ResumeQualityOutput = {
  resumeText: string;
  claimEvidence: ApplicationDocumentClaimEvidence[];
};

type CoverLetterQualityOutput = {
  coverLetter: string;
  claimsUsed: ApplicationDocumentClaimEvidence[];
};


function comparable(value: string) {
  return value.trim().replace(/^[-*•▪◦–—]\s+/u, "").replace(/\s+/gu, " ").toLocaleLowerCase();
}

function incomplete(fieldPath: string, message: string): never {
  throw new PublicApiError(message, 422, {
    code: "APPLICATION_DOCUMENT_INCOMPLETE",
    fieldPath,
    retryable: false
  });
}

function sourceHeaderLines(payload: ApplicationDocumentPayload) {
  if (typeof payload.resume?.rawText !== "string") return [];
  const lines: string[] = [];
  for (const rawLine of payload.resume.rawText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (isApplicationDocumentSectionHeading(line)) break;
    if (line) lines.push(line);
  }
  return lines.slice(0, 3);
}

function isStructuralCoverParagraph(payload: ApplicationDocumentPayload, paragraph: string) {
  const headerLines = new Set(sourceHeaderLines(payload).map(comparable));
  const lines = paragraph.split(/\r?\n/u).map(comparable).filter(Boolean);
  if (!lines.length) return true;
  if (lines.every((line) => headerLines.has(line))) return true;
  if (/^dear\b/iu.test(lines[0] ?? "")) return true;
  if (/^(?:sincerely|best|best regards|regards|thank you),?$/iu.test(lines[0] ?? "") &&
    lines.slice(1).every((line) => headerLines.has(line))) return true;
  return false;
}

// Applies the owner-approved keep rule (lib/ai/tailored-resume-keep-rule.ts): omitted required,
// match-protected or below-floor items are restored verbatim from the master résumé (with exact
// claim evidence that passes the unchanged truth checks) instead of rejecting a paid result.
// Trimmed skills, achievements, projects, bullets and owner-attested facts are accepted. Returns
// the same object when nothing needed restoring.
// The whole tailored-résumé check, as tailorResume runs it: lines whose wording fails the truth
// check are reverted to source wording, then the unchanged truth checks, the keep rule and the
// truth checks again run on the completed résumé before it is cached or saved.
// Saved lines that alone show a must-have are added when the résumé can take them, and never cost a
// paid résumé that passes without them (PR #152 review): when it is refused, it is checked again
// without them, then each one that still passes goes back in. The rest are listed as left out.
export function finalizeTailoredResume<T extends TailoredResumeClaimsOutput>(
  payload: ApplicationDocumentPayload,
  draft: T
): T {
  const output = citeWholeNames(payload, draft);
  const lines = mustHaveLines(payload);
  const withLines = (kept: readonly MustHaveLine[]) =>
    checkTailoredResume({ ...payload, protectedEvidence: { ...payload.protectedEvidence, mustHaveLines: kept } }, output);
  try {
    return checkTailoredResume(payload, output);
  } catch (error) {
    if (!(error instanceof PublicApiError) || !lines.length) throw error;
    let checked = withLines([]);
    let kept: MustHaveLine[] = [];
    for (const line of lines) {
      // When the line that would show a must-have can't go in, another credited one may.
      for (const option of [line, ...line.refs.slice(1).map((ref) => ({ ...line, refs: [ref] }))]) {
        try {
          checked = withLines([...kept, option]);
          kept = [...kept, option];
          break;
        } catch (refusal) {
          if (!(refusal instanceof PublicApiError)) throw refusal;
        }
      }
    }
    return checked;
  }
}

function checkTailoredResume<T extends TailoredResumeClaimsOutput>(payload: ApplicationDocumentPayload, output: T): T {
  const reverted = completeSplitFactParts(payload, revertUnverifiedResumeLines(payload, output));
  const final = validateTailoredResumeClaims(
    payload,
    validateTailoredResumeQuality(payload, validateTailoredResumeClaims(payload, reverted))
  );
  return carryTailoredResumeReversions(reverted, final);
}

export function validateTailoredResumeQuality<T extends ResumeQualityOutput>(
  payload: ApplicationDocumentPayload,
  output: T
) {
  const completed = completeTailoredResume(payload, output);
  assertTailoredResumeKeepRule(payload, completed);
  validateResumePriorityOrder(payload, completed.resumeText, completed.claimEvidence);
  // Live case 2026-11-09: nothing checked that each line reads under its own record. Completion
  // now moves misplaced lines home; this rejects anything left (a job twice, a job after
  // Education, a bullet or owner sentence under another employer) as an internal defect, and the
  // correction-flow document diagnostic reports it through this same check.
  assertTailoredResumeRecordPlacement(payload, completed);
  return completed;
}

export { coverLetterRemovals, type CoverLetterRemoval } from "@/lib/ai/application-document-claims";

// The whole cover-letter check, as draftCoverLetter runs it: unsupported or unverified sentences
// are removed (repairCoverLetterEvidence), the evidence is grouped by employer
// (arrangeCoverLetterByRecord, which only reorders sentences), each paragraph whose evidence all
// cites one work record opens with that record's lead line (D033; placeLeadLines), then the truth
// and structure checks run on the result before it is cached or saved. When the grouped letter
// fails a check, the letter in Gemini's order is checked instead, so grouping never costs a
// letter that would otherwise pass. Neither do saved lines the repair adds (PR #152 review), nor
// what it keeps since 2026-12-16 (keepMore): when the letter with them is refused, the letter
// without them is checked. Only when every one of those is refused may a letter stand on one résumé
// section alone (resumeAlone), so a letter that passes without that rule keeps every word. Last, the
// letter that passed gets a new paragraph where a sentence would read as work at another job (separateJobs).
export function finalizeCoverLetter<T extends CoverLetterQualityOutput>(
  payload: ApplicationDocumentPayload,
  output: T
): T {
  let refusal: unknown;
  for (const resumeAlone of [false, true]) {
    for (const options of [{}, { addSavedLines: false }, { keepMore: false }, { addSavedLines: false, keepMore: false }]) {
      try {
        return checkCoverLetter(payload, output, repairCoverLetterEvidence(payload, output, options), resumeAlone);
      } catch (error) {
        if (!(error instanceof PublicApiError)) throw error;
        refusal = error;
      }
    }
  }
  throw refusal;
}

function checkCoverLetter<T extends CoverLetterQualityOutput>(payload: ApplicationDocumentPayload, output: T, value: T, resumeAlone: boolean): T {
  const arranged = arrangeCoverLetterByRecord(payload, value);
  const candidates = arranged === value ? [value] : [arranged, value];
  for (const [index, candidate] of candidates.entries()) {
    const led = placeLeadLines(payload, candidate.coverLetter, candidate.claimsUsed);
    const coverLetter = resumeAlone ? withoutRepeatedLeadLines(payload, led, candidate.claimsUsed) : led;
    const placed = coverLetter === candidate.coverLetter ? candidate : { ...candidate, coverLetter };
    try {
      const checked = separateJobs(payload, validateCoverLetterQuality(payload, validateCoverLetterClaims(payload, placed), { resumeAlone }));
      // A lead line Gemini wrote that no longer stands anywhere (grouping or placement took it out).
      const kept = leadLineOccurrences(payload, checked.coverLetter);
      const removed = leadLineOccurrences(payload, value.coverLetter).filter((line) => {
        const at = kept.indexOf(line);
        if (at < 0) return true;
        kept.splice(at, 1);
        return false;
      });
      return withCoverLetterRemovals(checked, [
        ...coverLetterRemovals(value),
        ...removed.map((text) => ({ text, reason: "misplaced_lead_line" }))
      ]);
    } catch (error) {
      if (!(error instanceof PublicApiError)) throw error;
      if (index === candidates.length - 1) {
        throw new PublicApiError(error.message, error.status, {
          ...error.details,
          checked: checkedCoverLetter(payload, placed, coverLetterRemovals(value), output.claimsUsed)
        });
      }
    }
  }
  throw new Error("unreachable");
}

// The accepted letter with each job's work in paragraphs of its own (keepJobsApart). Its sentences are
// the ones just checked, so only the truth check runs again: the writing check counts the facts in each
// paragraph, and would put two jobs back together.
function separateJobs<T extends CoverLetterQualityOutput>(payload: ApplicationDocumentPayload, checked: T): T {
  const apart = keepJobsApart(payload, checked);
  if (apart === checked) return checked;
  const coverLetter = withoutRepeatedLeadLines(payload, placeLeadLines(payload, apart.coverLetter, apart.claimsUsed), apart.claimsUsed);
  return validateCoverLetterClaims(payload, { ...apart, coverLetter });
}

// Live case 2026-11-15: a letter was refused twice as "not varied", and a refused letter is never
// saved, so nothing showed why. The refusal now describes the letter it checked, without its
// words (an error never echoes generated text): per paragraph, whether the checks count it and
// which source families its sentences cite, and for each sentence the repair removed, its reason
// and the families Gemini cited for it.
function checkedCoverLetter(
  payload: ApplicationDocumentPayload,
  output: CoverLetterQualityOutput,
  removed: readonly { text: string; reason: string }[],
  written: readonly ApplicationDocumentClaimEvidence[]
) {
  const families = (entries: readonly ApplicationDocumentClaimEvidence[]) =>
    [...new Set(entries.flatMap((entry) => entry.citations.map((citation) => referenceFamily(citation.ref))))];
  const paragraphs = output.coverLetter.split(/\n\s*\n/u).map((value) => value.trim()).filter(Boolean);
  return {
    paragraphs: paragraphs.map((paragraph) => ({
      counted: !isStructuralCoverParagraph(payload, paragraph),
      sources: families(output.claimsUsed.filter((entry) => containsComparable(paragraph, entry.claim)))
    })),
    removed: removed.map(({ text, reason }) => ({
      reason,
      sources: families(written.filter((entry) => comparable(entry.claim) === comparable(text)))
    }))
  };
}

// Whether one employer's work could read as another's: a paragraph holds facts of two employers, or it
// follows another employer's paragraph and neither its lead line nor its first cited sentence names
// its own (a job with no title, employer or dates has no lead line, nor do two roles together).
function confusesEmployers(payload: ApplicationDocumentPayload, paragraphs: readonly string[], claims: readonly ApplicationDocumentClaimEvidence[]) {
  const employers = employersOf(payload);
  let previous: string | undefined;
  return paragraphs.some((paragraph) => {
    const text = paragraph.replace(/\s+/gu, " ");
    const work = claims.filter((entry) => containsComparable(text, entry.claim)).flatMap((entry) => entry.citations.flatMap(({ ref }) => {
      const employer = employers[Number(/^resume\.workHistory\[(\d+)\]$/u.exec(ref)?.[1])];
      const at = text.toLocaleLowerCase().indexOf(comparable(entry.claim));
      return employer ? [{ employer, at, end: at + comparable(entry.claim).length }] : [];
    })).sort((left, right) => left.at - right.at);
    if (!work.length) return false;
    const { employer, end } = work[0]!;
    const changed = previous !== undefined && previous !== employer.key;
    previous = employer.key;
    return work.some((entry) => entry.employer.key !== employer.key) || (changed && !namesEmployer(text.slice(0, end), employer.company));
  });
}

export function validateCoverLetterQuality<T extends CoverLetterQualityOutput>(
  payload: ApplicationDocumentPayload,
  output: T,
  { resumeAlone = true }: { resumeAlone?: boolean } = {}
) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const paragraphs = output.coverLetter.split(/\n\s*\n/u).map((value) => value.trim()).filter(Boolean);
  if (paragraphs.length < 4) incomplete("coverLetter", "Cover letter is missing a complete letter structure.");
  const substantiveParagraphs = paragraphs.filter((paragraph) => !isStructuralCoverParagraph(payload, paragraph));
  const substantiveClaims = output.claimsUsed.filter((entry) =>
    substantiveParagraphs.some((paragraph) => containsComparable(paragraph, entry.claim))
  );
  const headerFacts = new Set(sourceHeaderLines(payload).map(comparable));
  const availableSubstantiveFacts = facts.filter((fact) => !headerFacts.has(comparable(fact.excerpt)));
  const requiredClaimCount = Math.min(3, availableSubstantiveFacts.length);
  // A whole sentence may hold several facts.
  const distinctClaims = new Set(substantiveClaims.map((entry) => comparable(entry.claim)));
  const distinctFacts = new Set(substantiveClaims.flatMap((entry) => entry.citations.flatMap((citation) =>
    applicationDocumentAtomicStrings(citation.excerpt).map((fact) => `${citation.ref}\n${comparable(fact)}`))));
  if (Math.max(distinctClaims.size, distinctFacts.size) < requiredClaimCount) {
    incomplete("claimsUsed", "Cover letter does not use enough distinct available applicant evidence.");
  }

  const availableFamilies = new Set(availableSubstantiveFacts.map((fact) => referenceFamily(fact.ref)));
  const usedFamilies = new Set(substantiveClaims.flatMap((entry) =>
    entry.citations.map((citation) => referenceFamily(citation.ref))
  ));
  // Résumé facts are variety enough, whichever section they come from, as the prompt says: a truthful
  // letter whose facts all came from work history was refused here. Saved lines alone, or profile
  // facts alone, are not. Nor are lines from no section (resume.rawText), which carry no employer, so
  // nothing shows whether one employer's work reads as another's.
  if (availableFamilies.size >= 2 && usedFamilies.size < 2) {
    if (!resumeAlone || ![...usedFamilies].some((family) => family.startsWith("resume.") && family !== "resume.rawText")) {
      incomplete("claimsUsed", "Cover letter evidence is not varied across the available source context.");
    }
    if (confusesEmployers(payload, paragraphs, output.claimsUsed)) {
      incomplete("claimsUsed", "Cover letter could read as crediting one employer's work to another. If a job on your résumé has no title, company or dates, add them first.");
    }
  }

  const evidenceParagraphs = substantiveParagraphs.filter((paragraph) =>
    substantiveClaims.some((entry) => containsComparable(paragraph, entry.claim))
  );
  if (evidenceParagraphs.length < Math.min(2, requiredClaimCount)) {
    incomplete("coverLetter", "Cover letter must organize evidence into more than one substantive paragraph.");
  }
  for (const [field, label] of [["company", "company"], ["title", "role"]] as const) {
    const value = payload.job?.[field];
    if (typeof value === "string" && value.trim() && !comparable(output.coverLetter).includes(comparable(value))) {
      incomplete("coverLetter", `Cover letter omitted the target ${label}.`);
    }
  }
  validateCoverLetterWriting(substantiveParagraphs, substantiveClaims);
  return output;
}
