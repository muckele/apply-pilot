import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { opensWithPastAction } from "@/lib/ai/cover-letter-first-person";
import { ownerFactSaysLacking } from "@/lib/jobs/owner-fact-cleanup";

// Live case 2026-12-16: the score credited 13 must-haves only to the owner's saved lines, and the
// résumé written right after used none of them. Since 2026-12-12 a saved line is optional, and
// the score's link from each must-have to its line was dropped on the way to the documents, so
// Gemini could leave every one out and no check noticed. The payload now carries that link
// (protectedEvidence.mustHaveLines): the résumé shows each of these must-haves, the cover letter
// uses at least COVER_LETTER_MUST_HAVE_LINES of the lines, and the rest of the saved lines stay
// optional.
export type MustHaveLine = Readonly<{ requirement: string; refs: readonly string[] }>;

export const COVER_LETTER_MUST_HAVE_LINES = 2;

export function mustHaveLines(payload: ApplicationDocumentPayload): MustHaveLine[] {
  const value = payload.protectedEvidence?.mustHaveLines;
  return Array.isArray(value) ? value as MustHaveLine[] : [];
}

export function mustHaveLinesPrompt(payload: ApplicationDocumentPayload) {
  const facts = buildApplicationDocumentFactCatalog(payload);
  const listed = mustHaveLines(payload).map(({ requirement, refs }) => ({
    requirement,
    factIds: facts.filter((fact) => refs.includes(fact.ref) && showsExperience(fact.excerpt)).map((fact) => fact.factId)
  }));
  return `Must-have lines (job requirements only these owner-attested facts show): ${JSON.stringify(listed)}`;
}

const sentenceSegmenter = new Intl.Segmenter("en", { granularity: "sentence" });
export function typedSentences(text: string) {
  return text.split(/\r?\n/u).flatMap((line) => [...sentenceSegmenter.segment(line)]).map(({ segment }) => segment.trim()).filter(Boolean);
}

// PR #152 review: a sentence that says whether the owner can take the job (travel, where they live,
// work authorization, start date) or that they lack something proves no experience. It can meet a
// requirement in the score, but it stays optional in both documents.
const WHERE_OR_WHEN = "(?:travel(?:l?ing)?|relocat\\p{L}*|commut\\p{L}*|on[- ]?site|in[- ](?:office|person)|(?:the|an?|your)\\s+office|remote(?:ly)?|hybrid|weekends?|nights?|evenings?|shifts?|overtime)\\b";
const OWN_PAPERS = "\\b(?:have|hold)\\s+(?:an?|my|the)\\s+(?:\\p{L}+\\s+){0,3}";
const SAYS_ELIGIBLE = new RegExp([
  // "can travel", "willing to work weekends", "can come into the office"; not "able to support remote users".
  `^(?:I\\s+|I(?:['’](?:m|ll|d)|\\s+(?:am|will|would))\\s+)?(?:(?:also|fully|always)\\s+)?(?:(?:can|could|will|would|able|willing|available|open|happy|comfortable)|(?:ready|prepared)\\s+(?:to|for))\\s+(?:(?:also|\\p{L}+ly)\\s+)?(?:(?:to|with|for|on|in)\\s+)?(?:an?\\s+)?(?:(?:work|com|be|do|commut|travel|relocat|attend|take|cover)\\p{L}*\\b[^.]{0,30}?\\s)?${WHERE_OR_WHEN}`,
  "^I(?:['’]ll|\\s+will|\\s+plan\\s+to|\\s+am\\s+(?:moving|relocating))\\b[^.]{0,20}\\b(?:relocat\\p{L}*|commut\\p{L}*|mov(?:e|ing)\\s+to|travel)\\b|^I\\s+(?:am\\s+|['’]m\\s+)?(?:relocating|moving)\\s+to\\b|^I\\s+(?:can\\s+)?work\\s+(?:weekends?|nights?|evenings?|remotely|on[- ]?site|from\\s+home)\\b",
  "\\btravel\\p{L}*\\s+(?:up\\s+to\\s+)?\\d+\\s*%|\\d+\\s*%\\s+travel(?=\\s*(?:[.,;]|$|is\\b|works\\b))",
  "(?:^|\\bI\\s+|\\bI(?:['’](?:m|ve)|\\s+(?:am|have))\\s+)(?:also\\s+|\\p{L}+ly\\s+)?(?:liv(?:e|ed|ing)|resid(?:e|ed|ing)|based|located)\\s+(?:(?:in|near|within|close|about|around|outside|just|less|only)\\b(?!-|\\s+part\\b)|\\d+\\s*-?\\s*(?:min|mile|hour|block|km))",
  "\\b(?:authori[sz]ed|eligible|permitted|legally\\s+able|right)\\s+to\\s+work\\b|\\bwork\\s+(?:authori[sz]ation|permit)\\b|\\bpermanent\\s+resident\\b|\\b(?:U\\.?S\\.?|American|Canadian|UK|EU|dual)\\s+citizen(?:ship)?\\b|\\b(?:need|require|without|no)\\b[^.]{0,20}\\b(?:visa|sponsorship)\\b",
  `${OWN_PAPERS}(?:green\\s+card|visa|EAD)\\b|^green\\s+card\\b|\\bdriver['’]?s?['’]?\\s+licen[cs]e\\b|\\breliable\\s+(?:transport\\p{L}*|car|vehicle)\\b|\\bmy\\s+own\\s+(?:transport\\p{L}*|car|vehicle)\\b`,
  "\\b(?:18|21)\\s+(?:years\\s+(?:old|of\\s+age)|or\\s+older)\\b|\\b(?:available|can|ready|able)\\s+(?:to\\s+)?start\\b|\\bnotice\\s+period\\b"
].join("|"), "iu");
// "I owned a practice in NY and lived in CA" and "I received my green card" are about the owner's
// home and papers, whatever they open with.
const HOME_OR_PAPERS = /\band\s+lived\s+in\b|\b(?:U\.?S\.?|American|Canadian|British|UK|EU|dual)\s+citizen(?:ship)?(?=\s*(?:[.,;]|$|(?:in|since|and)\b))|\bon\s+an?\s+(?:[\p{L}\p{N}-]+\s+)?(?:green\s+card|visa|work\s+permit)(?=\s*(?:[.,;]|$))|\bmy\s+(?:\p{L}+\s+){0,2}(?:green\s+card|visa|citizenship|work\s+permit|driver['’]?s?['’]?\s+licen[cs]e)\b/iu;
const SAYS_GAP = /^\s*(?:I\s+)?(?:have\s+never|(?:have|had)\s+(?:no|not|little)|lack|cannot|can['’]?t)\b|^\s*(?:I(?:\s+have|['’]ve)?\s+|have\s+)?(?:only\s+)?(?:limited|little|minimal)\s+(?:\p{L}+\s+)?(?:experience|exposure|knowledge)\b|^\s*I(?:['’]ve\s+(?:never|not|no)|(?:['’]m|\s+am)\s+not)\b/iu;
// "No direct title, but I ran …", "No. 1 seller …" and "Never missed a quota" open like a missing
// skill and are experience.
const NO_BUT_EXPERIENCE = /^\s*(?:I\s+have\s+)?no(?:\.?\s*\d|[\s-][^.]*\bbut\b|-\p{L})|^\s*(?:I\s+|I['’]ve\s+)?(?:have\s+)?(?:never|haven['’]t|not)\s+(?:missed|lost|failed)\b/iu;
export function saysEligible(sentence: string) {
  return HOME_OR_PAPERS.test(sentence) || (!opensWithPastAction(sentence) && SAYS_ELIGIBLE.test(sentence));
}
export function showsExperience(sentence: string) {
  if (saysEligible(sentence)) return false;
  return NO_BUT_EXPERIENCE.test(sentence) || !(ownerFactSaysLacking(sentence) || SAYS_GAP.test(sentence));
}

const GENERIC = new Set(
  "a an the and or of to in for on at by with from as is are be experience experienced proven strong skill skills ability knowledge working years year plus preferred required".split(" ")
);
export function jobWords(value: string) {
  return value.toLocaleLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((word) => word && !GENERIC.has(word))
    .map((word) => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/u, "") : word);
}

// Two saved lines often say the same thing ("ran 4 demos a day", "delivered 4 live demos a day").
// A line says nothing new when one shown line holds every number in it and nearly all of its words.
// It is never judged against two lines together: unrelated lines can share its words between them.
// Its employer's name and "I have" add nothing; a word of the requirement it is there to show does.
const REPEATED_SHARE = 0.85;
const OWN_WORDS = new Set(["i", "ve", "have"]);
export function saysNothingNew(text: string, shown: readonly string[], { requirement = "", names = [] }: { requirement?: string; names?: readonly string[] } = {}) {
  const ignored = new Set([...OWN_WORDS, ...names.flatMap(jobWords)]);
  const required = new Set(jobWords(requirement));
  const words = [...new Set(jobWords(text))].filter((word) => !ignored.has(word));
  return shown.some((line) => {
    const held = new Set(jobWords(line));
    const absent = words.filter((word) => !held.has(word));
    return absent.length <= words.length * (1 - REPEATED_SHARE) && !absent.some((word) => /\p{N}/u.test(word) || required.has(word));
  });
}
