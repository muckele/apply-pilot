// Turns a JOB_MATCH analysis into a per-requirement checklist using only the analysis's own
// citations: a requirement is "shown" when a factual match cites it and no gap does, "not_shown"
// when a gap cites it, and "not_assessed" otherwise. "Not shown" is about the résumé text, not
// proof that the person lacks the skill. A years-of-experience gap also carries the duration and
// roles Apply Pilot counted from work-history titles and dates (lib/ai/job-match-tenure.ts).
//
// A match cites a requirement either by its ref (job.requirements[n]) or by quoting it through
// job.description or job.detectedTechStack[n]. The JOB_MATCH contract allows any job field as
// match evidence, and the description holds every requirement bullet verbatim, so a match may
// quote a requirement there. Such a quote counts only when it can have come from one requirement
// alone (see locateQuotedRequirement); otherwise the requirement stays "not_assessed".
//
// A stored line that is not a requirement (a heading, pay line or learning goal an older import
// stored) is left out, whatever the match said about it; every other item keeps its own
// job.requirements[n] ref.

import { comparableEvidenceText } from "@/lib/ai/evidence-text";
import { isRequirementLine } from "@/lib/job-sources/requirement-lines";
import { readTenure, type TenureGapPresentation } from "@/lib/jobs/fit-presentation";

export type ChecklistStatus = "shown" | "not_shown" | "not_assessed";

export type ChecklistItem = {
  requirement: string;
  jobRef: string | null;
  status: ChecklistStatus;
  claim: string | null;
  resumeLines: string[];
  // Lines the owner added for this job that the match cited (owner-attested, not résumé text).
  yourLines: string[];
  tenure: TenureGapPresentation | null;
};

export type ChecklistCounts = { shown: number; notShown: number; notAssessed: number; total: number };

export type RequirementChecklist = {
  source: "requirements" | "analysis";
  items: ChecklistItem[];
  counts: ChecklistCounts;
  top(limit: number): { items: ChecklistItem[]; more: Omit<ChecklistCounts, "total"> };
};

type Citation = { ref: string; excerpt: string; ownerAttested: boolean };
type Match = { claim: string; applicantEvidence: Citation[]; jobEvidence: Citation[] };
type Gap = { requirement: string; jobRequirement: Citation | null; tenure: TenureGapPresentation | null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function citation(value: unknown): Citation | null {
  return isRecord(value) && typeof value.ref === "string" && typeof value.excerpt === "string"
    ? { ref: value.ref, excerpt: value.excerpt, ownerAttested: value.provenance === "OWNER_ATTESTED" }
    : null;
}

function citations(value: unknown): Citation[] {
  return Array.isArray(value) ? value.map(citation).filter((item): item is Citation => item !== null) : [];
}

function readOutput(output: unknown): { matches: Match[]; gaps: Gap[] } {
  if (!isRecord(output)) return { matches: [], gaps: [] };
  const matches = Array.isArray(output.factualMatches)
    ? output.factualMatches.flatMap((value): Match[] => isRecord(value) && typeof value.claim === "string"
      ? [{ claim: value.claim, applicantEvidence: citations(value.applicantEvidence), jobEvidence: citations(value.jobEvidence) }]
      : [])
    : [];
  const gaps = Array.isArray(output.requirementGaps)
    ? output.requirementGaps.flatMap((value): Gap[] => isRecord(value) && typeof value.requirement === "string"
      ? [{ requirement: value.requirement, jobRequirement: citation(value.jobRequirement), tenure: readTenure(value.tenure) }]
      : [])
    : [];
  return { matches, gaps };
}

function citedLines(matches: readonly Match[]) {
  const evidence = matches.flatMap((match) => match.applicantEvidence);
  return {
    resumeLines: [...new Set(evidence.filter((item) => !item.ownerAttested).map((item) => item.excerpt))],
    yourLines: [...new Set(evidence.filter((item) => item.ownerAttested).map((item) => item.excerpt))]
  };
}

const STATUS_ORDER: Record<ChecklistStatus, number> = { shown: 0, not_shown: 0, not_assessed: 1 };

// A requirement that only the owner's lines for this job show; the résumé text doesn't say it.
export function shownOnlyByYourLines(item: Pick<ChecklistItem, "status" | "resumeLines" | "yourLines">) {
  return item.status === "shown" && !item.resumeLines.length && item.yourLines.length > 0;
}

// The match card's headline. It divides only by requirements the analysis actually checked
// (shown or not shown); unchecked ones are counted separately, never as "missing". When some
// requirement is shown only by the owner's lines, the headline names the lines too.
export function summarizeChecklist(
  counts: ChecklistCounts,
  { withYourLines = false }: { withYourLines?: boolean } = {}
): { heading: string; notChecked: string | null } | null {
  if (!counts.total) return null;
  const checked = counts.shown + counts.notShown;
  if (!checked) return { heading: "Apply Pilot didn't check these requirements", notChecked: null };
  const mustHaves = `must-have${checked === 1 ? "" : "s"}`;
  const shows = withYourLines ? "Your résumé and your lines show" : "Your résumé shows";
  if (!counts.notAssessed) return { heading: `${shows} ${counts.shown} of ${checked} ${mustHaves}`, notChecked: null };
  return {
    heading: `${shows} ${counts.shown} of ${checked} checked ${mustHaves}`,
    notChecked: `${counts.notAssessed} not checked yet`
  };
}

export function topChecklistItems(items: readonly ChecklistItem[], limit: number) {
  const ordered = items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => STATUS_ORDER[left.item.status] - STATUS_ORDER[right.item.status] || left.index - right.index)
    .map(({ item }) => item);
  const rest = ordered.slice(Math.max(0, limit));
  return {
    items: ordered.slice(0, Math.max(0, limit)),
    more: {
      shown: rest.filter((item) => item.status === "shown").length,
      notShown: rest.filter((item) => item.status === "not_shown").length,
      notAssessed: rest.filter((item) => item.status === "not_assessed").length
    }
  };
}

function finish(source: RequirementChecklist["source"], items: ChecklistItem[]): RequirementChecklist {
  const count = (status: ChecklistStatus) => items.filter((item) => item.status === status).length;
  const counts = { shown: count("shown"), notShown: count("not_shown"), notAssessed: count("not_assessed"), total: items.length };
  return {
    source,
    items,
    counts,
    top: (limit) => topChecklistItems(items, limit)
  };
}

// Job fields whose text can contain a requirement's words. The title, company, location and
// salary are never requirement text, so a quote from them never marks a requirement.
const QUOTABLE_JOB_REF = /^job\.(?:description|detectedTechStack\[\d+\])$/u;

function wholeTermCount(text: string, term: string) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"))].length;
}

// The requirement a quote came from, or null when that is not certain: the quote must occur as
// whole words in exactly one requirement, and every occurrence of it in the description must be
// inside that requirement ("SQL" in both the intro and a bullet could be either). Requirements
// and description arrive in comparableEvidenceText form, the form the match validator checks
// quotes in, so retyped dashes, quotes and spacing still compare equal.
function locateQuotedRequirement(excerpt: string, comparableRequirements: readonly string[], comparableDescription: string) {
  const quote = comparableEvidenceText(excerpt);
  if (!quote) return null;
  const counts = comparableRequirements.map((requirement) => wholeTermCount(requirement, quote));
  const holders = counts.flatMap((count, index) => count ? [index] : []);
  if (holders.length !== 1) return null;
  const index = holders[0]!;
  return wholeTermCount(comparableDescription, quote) <= counts[index]! ? index : null;
}

export function buildRequirementChecklist(
  requirements: readonly string[],
  output: unknown,
  // The posting's description. Without it only job.requirements[n] refs link, because a quote
  // from the description cannot be checked against the rest of the page.
  posting: { description?: string | null } = {}
): RequirementChecklist {
  const { matches, gaps } = readOutput(output);
  if (requirements.length) {
    const comparableRequirements = requirements.map(comparableEvidenceText);
    const description = typeof posting.description === "string" ? comparableEvidenceText(posting.description) : null;
    const quotedIndex = new Map<Citation, number | null>();
    for (const item of matches.flatMap((match) => match.jobEvidence)) {
      quotedIndex.set(item, description !== null && QUOTABLE_JOB_REF.test(item.ref)
        ? locateQuotedRequirement(item.excerpt, comparableRequirements, description)
        : null);
    }
    return finish("requirements", requirements.flatMap((requirement, index): ChecklistItem[] => {
      if (!isRequirementLine(requirement)) return [];
      const ref = `job.requirements[${index}]`;
      const gapped = gaps.filter((gap) => gap.jobRequirement?.ref === ref);
      const matched = matches.filter((match) => match.jobEvidence.some((item) =>
        item.ref === ref || quotedIndex.get(item) === index));
      if (gapped.length) {
        const tenure = gapped.find((gap) => gap.tenure)?.tenure ?? null;
        return [{ requirement, jobRef: ref, status: "not_shown", claim: null, resumeLines: [], yourLines: [], tenure }];
      }
      if (matched.length) {
        return [{
          requirement,
          jobRef: ref,
          status: "shown",
          claim: matched[0]!.claim,
          ...citedLines(matched),
          tenure: null
        }];
      }
      return [{ requirement, jobRef: ref, status: "not_assessed", claim: null, resumeLines: [], yourLines: [], tenure: null }];
    }));
  }
  return finish("analysis", [
    ...matches.map((match) => ({
      requirement: match.jobEvidence[0]?.excerpt ?? match.claim,
      jobRef: match.jobEvidence[0]?.ref ?? null,
      status: "shown" as const,
      claim: match.claim,
      ...citedLines([match]),
      tenure: null
    })),
    ...gaps.map((gap) => ({
      requirement: gap.requirement,
      jobRef: gap.jobRequirement?.ref ?? null,
      status: "not_shown" as const,
      claim: null,
      resumeLines: [],
      yourLines: [],
      tenure: gap.tenure
    }))
  ]);
}
