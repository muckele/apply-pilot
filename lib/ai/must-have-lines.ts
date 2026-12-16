import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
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
const SAYS_ELIGIBLE = new RegExp([
  "^(?:I\\s+|I(?:['’]m|\\s+am)\\s+)?(?:(?:also|fully|always)\\s+)?(?:can|could|able|willing|available|open|happy|ready|prepared|comfortable)\\b[^.]{0,40}\\b(?:travel(?:l?ing)?|relocat\\p{L}*|commut\\p{L}*|on[- ]?site|in[- ](?:office|person)|remote(?:ly)?|hybrid|weekends?|nights?|evenings?|shifts?|overtime)\\b",
  "\\btravel\\p{L}*\\s+(?:up\\s+to\\s+)?\\d+\\s*%|\\d+\\s*%\\s+travel(?=\\s*(?:[.,;]|$|is\\b|works\\b))",
  "(?:^|\\bI\\s+|\\bI(?:['’](?:m|ve)|\\s+(?:am|have))\\s+)(?:also\\s+|\\p{L}+ly\\s+)?(?:liv(?:e|ed|ing)|resid(?:e|ed|ing)|based|located)\\s+(?:in|near|within|close|about|around|outside|just|less|only|\\d+)\\b(?!-)|\\band\\s+lived\\s+in\\b",
  "\\b(?:authori[sz]ed|eligible|permitted|legally\\s+able)\\s+to\\s+work\\b|\\bwork\\s+(?:authori[sz]ation|permit)\\b|\\bgreen\\s+card\\b|\\bpermanent\\s+resident\\b|\\b(?:U\\.?S\\.?|American|Canadian|UK|EU|dual)\\s+citizen(?:ship)?\\b|\\b(?:need|require|without|no)\\b[^.]{0,20}\\b(?:visa|sponsorship)\\b",
  "\\bdriver['’]?s?['’]?\\s+licen[cs]e\\b|\\breliable\\s+(?:transport\\p{L}*|car|vehicle)\\b|\\b(?:18|21)\\s+(?:years\\s+(?:old|of\\s+age)|or\\s+older)\\b|\\b(?:available|can|ready|able)\\s+(?:to\\s+)?start\\b|\\bnotice\\s+period\\b"
].join("|"), "iu");
// "No direct title, but I ran …" and "No. 1 seller …" open like a missing skill and are experience.
const NO_BUT_EXPERIENCE = /^\s*no(?:\.?\s*\d|[\s-][^.]*\bbut\b|-\p{L})/iu;
export function showsExperience(sentence: string) {
  return !SAYS_ELIGIBLE.test(sentence) && (NO_BUT_EXPERIENCE.test(sentence) || !ownerFactSaysLacking(sentence));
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
const REPEATED_SHARE = 0.85;
export function saysNothingNew(text: string, shown: readonly string[]) {
  const words = [...new Set(jobWords(text))].filter((word) => word !== "i");
  return shown.some((line) => {
    const held = new Set(jobWords(line));
    const found = words.filter((word) => held.has(word));
    return found.length >= words.length * REPEATED_SHARE && words.every((word) => !/\p{N}/u.test(word) || held.has(word));
  });
}
