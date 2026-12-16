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
  // Pre-merge review: a visa named by its code, a commute and a price.
  "^(?:I(?:['’]m|\\s+am|\\s+have|\\s+hold)\\s+|currently\\s+)*(?:(?:on|an?|my)\\s+)*(?:(?:STEM\\s+)?OPT|CPT|EAD|H-?1B|H-?4|TN|GC(?=\\s*(?:holder|[.,;]|$))|[EJFLO]-[1-3])\\b(?!\\s+(?:cases?|petitions?|visas?\\s+for))|^citizen\\b",
  "^(?:I(?:['’]m|\\s+am|\\s+live)\\s+)?(?:about\\s+|only\\s+|just\\s+)*\\d+\\s*-?\\s*(?:min(?:ute)?s?|miles?|hours?|blocks?|km)\\s+(?:away|from)\\b|\\b(?:expected|desired|target|current)\\s+(?:salary|pay|compensation)\\b|\\b(?:salary|pay)\\s+(?:expectations?|requirements?)\\b",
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

// Pre-merge review, 2026-12-16: "I'm on H-1B." went into both documents, because only its wording was
// checked. What a line is for is in its requirement: one about visas, place, schedule or pay is
// answered, not shown, so nothing typed for it is forced in. A requirement for work with such things
// ("Experience managing travel programs") is like any other. A wrong guess only leaves a line
// optional, as every saved line was before.
const ASKS_ELIGIBILITY = new RegExp([
  "\\b(?:authori[sz]\\p{L}*|eligible|permitted)\\s+to\\s+work\\b|\\bwork\\s+(?:authori[sz]ation|permit)|\\blegally\\b|\\bvisas?\\b|\\bsponsorship\\b|\\bcitizen|\\bgreen\\s+card|\\bpermanent\\s+resident|\\bclearance\\b|\\bbackground\\s+check|\\bdrug\\s+(?:test|screen)",
  "\\b(?:able|ability|willing\\p{L}*|must|open|requires?|can|comfortable|some|occasional|frequent|light|overnight|domestic|international|regular)\\b[^.;]{0,25}\\btravel|\\btravel\\p{L}*\\b[^.;]{0,25}(?:\\d\\s*%|\\b(?:required|needed|expected)\\b)|%\\s+(?:\\p{L}+\\s+)?travel|^\\W*travel\\s*[:(]",
  "\\brelocat|\\bcommut|\\b(?:located|based|living|live|resid(?:e|es|ing))\\s+(?:in|near|within)\\b|\\bwithin\\s+\\d+\\s+(?:miles|minutes)|\\b(?:our|the)\\s+(?:\\p{L}+\\s+){0,2}office\\s*(?:[.,;(]|$)",
  "\\b(?:work\\p{L}*|days?|roles?|position|fully|required|must)\\b[^.;]{0,25}\\b(?:on-?site|in[- ]office|in[- ]person|remotely|from\\s+home)\\b|\\b(?:on-?site|in[- ]office|in[- ]person|remote|hybrid)\\s+(?:roles?|position|work|schedule|days?|required)\\b|^\\W*(?:fully\\s+)?remote\\s*(?:[(,;:]|$)",
  "\\b(?:work|available|availability|willing\\p{L}*|able|ability|flexib\\p{L}*|comfortable|must|required)\\b[^.;]{0,40}\\b(?:shifts?|weekends?|nights?|evenings?|overtime|holidays?|hours|on[- ]?call|time\\s*zones?|(?:full|part)[- ]time)\\b|\\b(?:shift|on[- ]?call)\\b[^.;]{0,20}\\b(?:required|rotation)\\b",
  "\\bavailab\\p{L}*\\s+to\\s+start|\\bstart\\s+(?:date|immediately)|\\b(?:salary|compensation|pay)\\s*(?:range|expectations?|requirements?|rate|:)|\\bhourly\\s+rate",
  "\\bdriver['’]?s?['’]?\\s+licen[cs]e|\\b(?:own|reliable|personal)\\s+(?:\\p{L}+\\s+){0,2}(?:vehicle|car|transport\\p{L}*)\\b|\\byears\\s+(?:old|of\\s+age)\\b|\\bor\\s+older\\b|\\blift\\p{L}*\\s+(?:up\\s+to\\s+)?\\d|\\d\\s*(?:lbs?|pounds)\\b"
].join("|"), "iu");
const ASKS_SKILL = /\b(?:experienced?|proficien\p{L}*|knowledge|expertise|background\s+in|track\s+record|skills?|skilled|familiar\p{L}*)\b/iu;
export function asksEligibility(requirement: string) {
  return ASKS_ELIGIBILITY.test(requirement) && !ASKS_SKILL.test(requirement);
}

// The same review: testers type in a box under each requirement, and "I've done this for 5 years."
// or "5 years" means nothing without it. Such a line has a word that points back to something it
// never named, or no word of its own.
const FRAMES = /\b(?:[Aa]t\s+(?:\p{Lu}[\p{L}\p{N}&.'’-]*\s*)+|(?:[Aa]t|[Ii]n|[Ff]or|[Dd]uring|[Ww]ith|[Oo]n)\s+(?:an?|the|my|our)\s+(?:\p{L}+\s+){0,2}?(?:role|job|position|company|employer|career|work|team|firm|agency)\b)/gu;
const THIS = /\b(?:[Tt]his|[Tt]hese|[Tt]hose)\b(?!\s+(?:past\s+)?(?:year|quarter|month|week|spring|summer|fall|winter)\b)|^\W*That\b|\b[Tt]hat(?=\s*(?:[.,;]|$)|\s+(?:for|at|in|on|with|since|daily|every|weekly|when|while|before|too|also|as)\b)/u;
const IT = /\b(?:[Ii]t|[Tt]hem|[Tt]hey|[Tt]here|[Bb]oth(?!\s+\S+\s+and\b))\b/u;
const NAMED = /\b(?:(?:an?|the|my|our|each|every)\s+\p{L}|\d\S*\s+(?!(?:years?|yrs?|months?|weeks?|days?|hours?|times)\b)\p{L}|(?!(?:years|months|weeks|hours|always|sometimes|besides)\b)\p{L}{4,}s\b)/iu;
const NOTHING_OF_ITS_OWN = new Set((
  "i ve m my me we our have had has having am is are was were been be do did does done doing use used using work working got " +
  "a an the and or but of in at for with from on to as by since than plus about around over under nearly almost approximately approx more most less " +
  "it that this these those them they there both all some any many several lot lots much same such here above below so too also " +
  "year years yr yrs month months week weeks day days hour hours time times daily weekly monthly yearly every each once twice often regularly always " +
  "currently previously recently now today ago last past first very highly extremely fully quite really pretty well " +
  "expert advanced intermediate beginner fluent proficient strong solid good great excellent basic extensive significant direct hands comfortable familiar experienced confident skilled capable " +
  "experience exp experiences skill skills level knowledge role roles job jobs position company team career main " +
  "one two three four five six seven eight nine ten twelve fifteen twenty few couple thing things current " +
  "can could will would willing plenty enough whole strength specialty definitely happy eager learn learning learner quick quickly fast discuss interview meet requirement " +
  "see refer please attached listed covered mentioned resume résumé cv linkedin profile question answer n na none ditto yes no yep sure absolutely definitely course correct true certainly " +
  "january february march april may june july august september october november december present"
).split(" "));
export function standsAlone(sentence: string) {
  const text = sentence.replace(FRAMES, " ");
  if (/^\W*(?:and|but|or|though|although|because)\b/iu.test(text) || THIS.test(text)) return false;
  const back = IT.exec(text);
  if (back && !NAMED.test(text.slice(0, back.index))) return false;
  return text.toLocaleLowerCase().split(/[^\p{L}\p{N}+#]+/u).some((word) => word && !/^\d/u.test(word) && !NOTHING_OF_ITS_OWN.has(word));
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
