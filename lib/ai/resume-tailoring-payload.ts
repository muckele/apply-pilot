import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { comparableEvidenceText } from "@/lib/ai/evidence-text";
import { asksEligibility, showsExperience, speaksOf, tellsOfWork, typedSentences, worthKeepingAfterYes, worthShowing, type MustHaveLine } from "@/lib/ai/must-have-lines";

// PDF text extraction can glue a bullet glyph to its text ("•Started in sales"). Every résumé check
// recognizes a list marker only when a space follows, so a glued glyph made each bullet a second,
// required source line beside the parsed bullet (live case 2026-11-06). Lines starting with •, ▪ or
// ◦ get that space back; nothing else changes, and "-" or "*" without a space are left alone.
export function spaceGluedBulletMarkers(value: string) {
  return value.replace(/^([ \t]*[•▪◦]+)(?=[^\s•▪◦])/gmu, "$1 ");
}

// Live case 2026-11-14: owner lines are typed as answers to the job's must-haves ("Yes. I'm based
// in …"). The question never appears in a document, so a bare Yes or No sentence is dropped, and a
// "Yes," or "No," lead-in comes off the sentence it opens. Words are only removed; "No. 1 in
// regional sales", "No customer waited" and "No, but I have used Jira" stay as typed. The saved
// line and the job match keep the owner's own text.
const ANSWER_LEAD = /^(?:yes|no)\s*[,.!]\s*(?=\p{L})(?!(?:and|but|or|so|though|although)\b)/iu;
const BARE_ANSWER = /^(?:yes|no)\s*[.!]?$/iu;
function withoutAnswerWords(line: string) {
  return typedSentences(line).map((sentence) => sentence.replace(ANSWER_LEAD, ""))
    .filter((sentence) => sentence && !BARE_ANSWER.test(sentence)).join(" ");
}
export function ownerFactForDocuments(fact: string) {
  return fact.split(/\r?\n/u).map(withoutAnswerWords).join("\n").trim();
}

// Owner decision 2026-12-12 (live case: "Yes, I owned a … practice in NY and lived in CA", typed for
// a travel requirement, landed in both the résumé and the cover letter): for those two documents a
// line that opens with a Yes or No answer is about the question (travel, location, a visa), so it
// stays out entirely; the owner's other lines of the same saved answer stay. It still counts for
// the job match. Written answers keep the line without its answer word (ownerFactForDocuments).
// PR #152 review: the answer counts whatever follows the word ("Yes I can…", "Yes - I live…",
// "Yep, …"), while "No direct title, but …", "No. 1 seller" and "No-code apps" are not answers.
const ANSWER_LINE = /^\s*(?:(?:yes+|yea|yep|yeah|yup)\b|(?:no|nope|nah)\s*(?:$|I(?=\s|['’])|(?:[,.!?;:–—]|(?<=\s)-)\s*(?:$|(?=\p{L})(?!(?:and|but|or|so|though|although)\b))))/iu;
// A name that starts with the word ("YES Prep Public Schools: taught …") is not an answer either, but
// "YES PYTHON FOR 4 YEARS" and, for a right to work, "Yes British passport" are.
const NAME_WITH_YES = /^\s*(?:YES|Yes)\s+(?!I\b)(\p{Lu}[\p{L}\p{N}'’-]*)(?=[\s\S]*\p{Ll})/u;
function isAnswer(line: string, requirement: string | null) {
  if (!ANSWER_LINE.test(line)) return false;
  const name = NAME_WITH_YES.exec(line)?.[1];
  return !name || (requirement !== null && (asksEligibility(requirement) || speaksOf(requirement, name) || !/[:,]|\s\p{Ll}+ed\b/u.test(line)));
}
// Pre-merge review, 2026-12-16: "Yes, I used Python at Contoso for 4 years." lost the experience with
// the Yes. The requirement a line was typed for says what the Yes is about: for any but travel, place,
// a visa and the like, work that speaks of that requirement stays, and only the Yes goes. Anything
// else stays out, as the decision above has it.
const YES_LEAD = /^\s*(?:yes+|yea|yep|yeah|yup)\b[\s,.!;:/–—-]*/iu;
const YES_AGAIN = /^(?:I\s+(?:do|did|have|am|can|was|will|would)|indeed|absolutely|definitely|certainly|of\s+course|sure|sir|ma['’]?am|totally|correct)\b(?:\s*[,.;:!–—-]+\s*|\s+(?=I\b))/iu;
function experienceAfterYes(line: string, requirement: string | null) {
  if (!requirement || asksEligibility(requirement) || !YES_LEAD.test(line)) return null;
  let said = line.replace(YES_LEAD, "");
  while (YES_AGAIN.test(said)) said = said.replace(YES_AGAIN, "");
  const [first, ...more] = typedSentences(said);
  if (!first || !worthKeepingAfterYes(first, requirement)) return null;
  // The rest of the answer stays up to the first sentence that isn't about the work.
  const end = more.findIndex((sentence) => ANSWER_LINE.test(sentence) || !showsExperience(sentence) ||
    !(tellsOfWork(sentence) || /^(?:it|that|this|they|these|those|the|we|my\s+team)\b/iu.test(sentence)));
  const kept = [first, ...(end < 0 ? more : more.slice(0, end))].join(" ");
  return `${kept[0]!.toLocaleUpperCase()}${kept.slice(1)}`;
}
// Each typed line as both documents may show it, or null for an answer they leave out.
function documentLines(fact: string, requirement: string | null) {
  return fact.split(/\r?\n/u).map((line) =>
    isAnswer(line, requirement) ? experienceAfterYes(line, requirement) : withoutAnswerWords(line));
}
export function ownerFactWithoutAnswers(fact: string, requirement: string | null = null) {
  return documentLines(fact, requirement).filter((line) => line !== null).join("\n").trim();
}

// The requirement a saved line was typed for, when its id names one (lib/jobs/current-job-match.ts).
function typedFor(job: unknown, record: Record<string, unknown>) {
  const [, list, at] = /^(requirement|preferred):(\d+)$/u.exec(String(record.gapId)) ?? [];
  const listed = (job as Record<string, unknown> | null)?.[list === "preferred" ? "preferredQualifications" : "requirements"];
  const text: unknown = list && Array.isArray(listed) ? listed[Number(at)] : null;
  return typeof text === "string" && text.trim() ? text : null;
}

function spaceGluedBulletsDeep<T>(value: T): T {
  if (typeof value === "string") return spaceGluedBulletMarkers(value) as T;
  if (Array.isArray(value)) return value.map(spaceGluedBulletsDeep) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, spaceGluedBulletsDeep(item)])) as T;
  }
  return value;
}

export function buildApplicationDocumentPayload(
  job: unknown,
  resume: unknown,
  profile: unknown,
  reviewedEvidence: unknown = null,
  protectedEvidence: unknown = null,
  // The résumé and cover letter leave out lines typed as a Yes or No answer (ownerFactWithoutAnswers).
  { leaveOutAnswers = false }: { leaveOutAnswers?: boolean } = {}
): ApplicationDocumentPayload {
  const pick = (value: unknown, keys: string[]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const source = value as Record<string, unknown>;
    return Object.fromEntries(keys.flatMap((key) =>
      Object.prototype.hasOwnProperty.call(source, key) ? [[key, source[key]]] : []));
  };
  const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
  const pickRecords = (value: unknown, keys: string[], arrayKeys: string[]) => Array.isArray(value)
    ? value.flatMap((item) => {
        const projected = pick(item, keys);
        if (!projected) return [];
        for (const key of keys) {
          if (arrayKeys.includes(key)) projected[key] = strings(projected[key]);
          else if (projected[key] !== null && typeof projected[key] !== "string") delete projected[key];
        }
        return [projected];
      })
    : [];

  const projectedResume = pick(resume, [
    "rawText", "summary", "skills", "achievements"
  ]);
  if (projectedResume) {
    const source = resume as Record<string, unknown>;
    projectedResume.skills = strings(projectedResume.skills);
    projectedResume.achievements = strings(projectedResume.achievements);
    if (projectedResume.rawText !== null && typeof projectedResume.rawText !== "string") delete projectedResume.rawText;
    if (projectedResume.summary !== null && typeof projectedResume.summary !== "string") delete projectedResume.summary;
    projectedResume.workHistory = pickRecords(source.workHistory, [
      "sourceText", "company", "title", "location", "startDate", "endDate", "bullets"
    ], ["bullets"]);
    projectedResume.projects = pickRecords(source.projects, [
      "sourceText", "name", "description", "date", "technologies", "bullets"
    ], ["technologies", "bullets"]);
    projectedResume.education = pickRecords(source.education, [
      "sourceText", "institution", "credential", "fieldOfStudy", "startDate", "endDate", "details"
    ], ["details"]);
    projectedResume.certifications = pickRecords(source.certifications, [
      "sourceText", "name", "issuer", "date", "expirationDate", "details"
    ], ["details"]);
  }

  const projectedEvidence = pick(reviewedEvidence, ["schema", "snapshotId", "snapshotHash", "unresolvedGapIds"]);
  if (projectedEvidence) {
    const source = reviewedEvidence as Record<string, unknown>;
    projectedEvidence.unresolvedGapIds = strings(projectedEvidence.unresolvedGapIds);
    projectedEvidence.facts = pickRecords(source.facts, [
      "gapId", "fact", "provenance", "sourceRef"
    ], []).map((record) => typeof record.fact === "string"
      ? { ...record, fact: leaveOutAnswers ? ownerFactWithoutAnswers(record.fact, typedFor(job, record)) : ownerFactForDocuments(record.fact) }
      : record);
  }

  const payload: ApplicationDocumentPayload = {
    job: pick(job, [
      "title", "company", "location", "remoteStatus", "salaryMin", "salaryMax",
      "description", "requirements", "preferredQualifications", "detectedTechStack"
    ]),
    resume: projectedResume ? spaceGluedBulletsDeep(projectedResume) : projectedResume,
    profile: pick(profile, [
      "careerGoals", "preferredRoles", "preferredLocations", "remotePreference",
      "salaryTargetMin", "salaryTargetMax", "skillsToEmphasize", "skillsNotToExaggerate"
    ]),
    reviewedEvidence: projectedEvidence
  };
  // Only tailoring passes match protection; other documents keep their previous payload shape, and
  // so does a job whose score credits no saved line.
  const protection = protectedEvidence as { citations?: unknown; mustHaveLines?: readonly CreditedLines[] } | null;
  const shownByLines = mustHaveLinesFor(protection?.mustHaveLines ?? [], job, reviewedEvidence, projectedEvidence);
  if (protection && ("citations" in protection || shownByLines.length)) {
    payload.protectedEvidence = {
      ...("citations" in protection ? {
        citations: protectedResumeCitations(protection.citations)
          .map((citation) => ({ ...citation, excerpt: spaceGluedBulletMarkers(citation.excerpt) }))
      } : {}),
      ...(shownByLines.length ? { mustHaveLines: shownByLines } : {})
    };
  }
  return payload;
}

// A must-have the job match credits only to saved lines, with those lines as the owner saved them.
export type CreditedLines = Readonly<{ requirement: string; lines: readonly string[] }>;

// The same must-haves with each line as its reference in this payload. Only a line worth showing on
// its own counts, and none typed for, or credited to, a requirement about visas, place, schedule or
// pay. What is left of a saved answer does not count either: the Yes or No line the documents leave
// out met the requirement.
function mustHaveLinesFor(
  credited: readonly CreditedLines[],
  job: unknown,
  saved: unknown,
  projected: Record<string, unknown> | null
): MustHaveLine[] {
  const recordsOf = (value: unknown) => {
    const facts = value && typeof value === "object" ? (value as { facts?: unknown }).facts : null;
    return (Array.isArray(facts) ? facts : []).map((item: Record<string, unknown> | null) =>
      ({ ...item, fact: typeof item?.fact === "string" ? item.fact : "" }) as Record<string, unknown> & { fact: string });
  };
  const typed = recordsOf(saved);
  const keys = typed.map(({ fact }) => comparableEvidenceText(fact));
  const shown = recordsOf(projected);
  const counts = (index: number, requirement: string) => {
    if (index < 0) return false;
    const asked = typedFor(job, typed[index]!);
    return !(asked && asksEligibility(asked)) && worthShowing(typedSentences(shown[index]?.fact ?? ""), `${requirement}\n${asked ?? ""}`) &&
      !documentLines(typed[index]!.fact, asked).includes(null);
  };
  return credited.flatMap(({ requirement, lines }) => {
    if (asksEligibility(requirement)) return [];
    const refs = lines.map((line) => keys.indexOf(comparableEvidenceText(line)))
      .flatMap((index) => counts(index, requirement) ? [`reviewedEvidence.facts[${index}].fact`] : []);
    return refs.length ? [{ requirement, refs }] : [];
  });
}

// Résumé items cited as applicant evidence by the job match. Job references and owner-attested
// facts are never protected here; mustHaveLines above says which must-haves need one of those facts.
export function protectedResumeCitations(value: unknown) {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const { ref, excerpt } = item as Record<string, unknown>;
    if (typeof ref !== "string" || typeof excerpt !== "string" || !ref.startsWith("resume.") || !excerpt.trim()) return [];
    const key = `${ref}\u0000${excerpt}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ref, excerpt }];
  });
}

// Compatibility name for callers that have not yet moved to the shared
// application-document projection.
export const buildResumeTailoringPayload = buildApplicationDocumentPayload;
