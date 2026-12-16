import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";
import { isActiveCoverVerb, opensWithPastAction } from "@/lib/ai/cover-letter-first-person";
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
// Facts about the owner rather than their work, typed for a requirement that asks for them ("Right to
// work in the UK", "Clean record"). "I was laid off, so I built …" and "I moved to Contoso and managed
// …" still tell of work.
const ABOUT_THE_PERSON = new RegExp([
  "(?:^\\W*|\\bI\\s+(?:was|am|got)\\s+|\\band\\s+)(?:born|naturali[sz]ed)\\b|\\bgrew\\s+up\\b|\\bI(?:['’]m|\\s+(?:was|am|got|recently))\\s+(?:also\\s+|recently\\s+)?(?:divorced|married|pregnant|disabled|retired|arrested|unemployed|furloughed)\\b",
  "\\blaid\\s+off\\b(?!,?\\s+(?:so|and|but|then)\\b)|\\b(?:I|and|family)\\s+(?:just\\s+|recently\\s+)?(?:moved|relocated|commut(?:e|ed))\\s+(?:here|there|back|home|away|from|to)\\b(?![^.]*\\b(?:and|so|where)\\b)|\\bI\\s+turned\\s+\\d\\d\\b(?!\\s+\\p{L}+s\\b)",
  "\\brecord\\s+(?:was|is|has\\s+been)\\b[^.]{0,12}\\b(?:expunged|sealed|clean|clear)\\b|\\b(?:filed|declared)\\s+(?:for\\s+)?bankruptcy\\b(?!\\s+\\p{L}+s\\b)|^\\W*(?:I\\s+(?:had|have|got)\\s+)?(?:no|an?|one|two|\\d)\\b[^.]{0,15}\\b(?:DUIs?|DWIs?|felon(?:y|ies)|misdemeanou?rs?)\\b",
  "\\bI\\s+(?:had|have|need|needed|got)\\s+(?:\\p{L}+\\s+){0,3}(?:surgery|transplant|booster|vaccine|(?:flu|covid)\\s+(?:shot|jab))\\b",
  "^\\W*my\\s+(?:husband|wife|spouse|partner|fianc\\p{L}+|kids?|child|children|son|daughter|baby|mother|father|mom|dad|mum|parents?|family|lease|apartment|house|home|passport|visa|record|credit|health|doctor|car|truck|commute|weekends|availability)\\b(?!['’]s)",
  "\\b(?:made|make|earned|earn|want|need|asking|looking\\s+for|paid)\\s+(?:about\\s+|around\\s+|at\\s+least\\s+)?[$£€]\\d[\\d,.]*k?\\s*(?:[.;/]|$|(?:at\\s+my|an?|per|in\\s+my|last)\\b)|\\bweeks?['’]?\\s+notice\\b"
].join("|"), "iu");
export function saysEligible(sentence: string) {
  return HOME_OR_PAPERS.test(sentence) || ABOUT_THE_PERSON.test(sentence) || (!opensWithPastAction(sentence) && SAYS_ELIGIBLE.test(sentence));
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
  "\\b(?:authori[sz]\\p{L}*|eligible|eligibility|permitted|right)\\s+to\\s+work\\b|\\bemployment\\s+(?:authori|eligib)|\\b(?:able|ability)\\s+to\\s+work\\s+in\\s+(?:the\\s+)?(?:U\\.?[SK]|United|EU|Canad|Austral)|\\bU\\.?S\\.?\\s+person\\b|\\bpassport\\b|\\bwork\\s+(?:authori[sz]ation|permit)|\\blegally\\b|\\bvisas?\\b|\\bsponsorship\\b|\\bcitizen|\\bgreen\\s+card|\\bpermanent\\s+resident|\\bclearance\\b|\\bbackground\\s+check|\\bdrug\\s+(?:test|screen)",
  "\\b(?:able|ability|willing\\p{L}*|must|open|requires?|can|comfortable|some|occasional|frequent|light|overnight|domestic|international|regular)\\b[^.;]{0,25}\\btravel|\\btravel\\p{L}*\\b[^.;]{0,25}(?:\\d\\s*%|\\b(?:required|needed|expected)\\b)|%\\s+(?:\\p{L}+\\s+)?travel|^\\W*travel\\s*[:(]",
  "\\b(?:extensive|minimal|moderate|local|statewide|national|nationwide|regional)\\s+travel\\b|^\\W*travel\\p{L}*(?:\\W*$|\\s+(?:to|between|up|nationwide|locally|as)\\b)|\\btravel\\p{L}*\\b[^.;]{0,25}\\d\\s*percent|\\d\\s*percent\\s+(?:\\p{L}+\\s+)?travel",
  "^\\W*local\\b|\\blocal\\s+(?:candidates?|residents?|applicants?)\\b|\\b(?:a|an)\\s+\\p{L}+\\s+resident\\b|\\bresidents?\\s+(?:of|only)\\b|^\\W*on-?\\s?site\\b|^\\W*in[- ]office\\b|\\bwork\\s+(?:from|at|in|out\\s+of)\\s+(?:our|the)\\b|\\b(?:HQ|headquarters)\\b",
  "\\b(?:day|night|evening|weekend|rotating|swing|graveyard|overnight|[23](?:nd|rd)|second|third|\\d+[- ]hour)\\s+shifts?\\b|\\b(?:open|weekend|evening|night|holiday)\\s+availability|\\bflexible\\s+(?:schedule|hours)|^\\W*(?:full|part)[- ]time\\W*$|\\b(?:E[SD]?T|P[SD]?T|C[SD]T|M[SD]T|GMT|Eastern|Pacific|Central|Mountain)(?:\\s+time)?(?:\\s+zone)?\\s+hours\\b",
  "\\b(?:18|21)\\s*\\+|\\bat\\s+least\\s+(?:18|21)\\b|\\bcriminal\\b|\\bfelon|\\bconvictions?\\b|\\bDBS\\b|\\bcredit\\s+check|\\bdriving\\s+(?:record|licen[cs]e)|\\bvaccinated\\b|\\bvaccinations?\\s+(?:is\\s+)?(?:required|status)|\\bphysically\\b|\\bstand(?:ing)?\\s+for\\b|\\b(?:able|ability)\\s+to\\s+(?:lift|stand)\\b|\\bown(?:s|ing)?\\s+a\\s+(?:car|vehicle)\\b|\\bown\\s+transport|\\binternet\\s+(?:at\\s+home|connection)",
  "^\\W*(?:pay|salary|compensation|commission)\\b|[$£€]\\d[\\d,.]*k?\\s*(?:/|per\\s|an?\\s)\\s*(?:hr|hour|year|yr|annum)",
  "\\brelocat|\\bcommut|\\b(?:located|based|living|live|resid(?:e|es|ing))\\s+(?:in|near|within)\\b|\\bwithin\\s+\\d+\\s+(?:miles|minutes)|\\b(?:our|the)\\s+(?:\\p{L}+\\s+){0,2}office\\s*(?:[.,;(]|$)",
  "\\b(?:work\\p{L}*|days?|roles?|position|fully|required|must)\\b[^.;]{0,25}\\b(?:on-?site|in[- ]office|in[- ]person|remotely|from\\s+home)\\b|\\b(?:on-?site|in[- ]office|in[- ]person|remote|hybrid)\\s+(?:roles?|position|work|schedule|days?|required)\\b|^\\W*(?:fully\\s+)?remote\\s*(?:[(,;:]|$)",
  "\\b(?:work|available|availability|willing\\p{L}*|able|ability|flexib\\p{L}*|comfortable|must|required)\\b[^.;]{0,40}\\b(?:shifts?|weekends?|nights?|evenings?|overtime|holidays?|hours|on[- ]?call|time\\s*zones?|(?:full|part)[- ]time)\\b|\\b(?:shift|on[- ]?call)\\b[^.;]{0,20}\\b(?:required|rotation)\\b",
  "\\bavailab\\p{L}*\\s+to\\s+start|\\bstart\\s+(?:date|immediately)|\\b(?:salary|compensation|pay)\\s*(?:range|expectations?|requirements?|rate|:)|\\bhourly\\s+rate",
  "\\bdriver['’]?s?['’]?\\s+licen[cs]e|\\b(?:own|reliable|personal)\\s+(?:\\p{L}+\\s+){0,2}(?:vehicle|car|transport\\p{L}*)\\b|\\byears\\s+(?:old|of\\s+age)\\b|\\bor\\s+older\\b|\\blift\\p{L}*\\s+(?:up\\s+to\\s+)?\\d|\\d\\s*(?:lbs?|pounds)\\b"
].join("|"), "iu");
const ASKS_SKILL = /\b(?:experienced?|proficien\p{L}*|knowledge|expertise|background\s+in|track\s+record|skills?|skilled|familiar\p{L}*)\b/iu;
// "Denver, CO" and "Chicago-based" name a place and nothing else.
const PLACE_ONLY = /^\W*\p{Lu}[\p{L}.]+(?:\s+\p{Lu}[\p{L}.]+){0,2}(?:\s*,\s*\p{Lu}{2}\W*$|-based\W*$)/u;
// A posting often joins both ("… communication skills and ability to travel"), so each part is read
// on its own.
const NEXT_PART = /[;()]|(?<!\b\p{L})\.\s|(?:,\s*(?:and\s+)?|\s+(?:and|with|plus|&)\s+)(?=(?:(?:strong|excellent|good|great|proven|solid|an?|the|valid)\s+)*(?:able|ability|willing|must|communication|written|verbal|be|have|authori[sz]|eligib|reliable|flexib|availab|experience|driver|right)\p{L}*\b)/iu;
// "Manage our regional office", "Process visa applications": work with such things, unless it says how
// much of it ("support travel up to 25%").
const ASKS_WORK = /^\W*(?:(?:must\s+be\s+)?(?:able|ability)\s+to\s+)?(?:administer|analy[sz]e|book|build|coordinate|create|design|develop|lead|manage|organi[sz]e|oversee|plan|prepare|process|run|sell|support|teach|train|write)\b(?![^]*(?:\d\s*(?:%|percent)|\bup\s+to\b|\bshifts?\b))/iu;
export function asksEligibility(requirement: string) {
  return PLACE_ONLY.test(requirement) || requirement.split(NEXT_PART).some((part) => ASKS_ELIGIBILITY.test(part) && !ASKS_SKILL.test(part) && !ASKS_WORK.test(part));
}

// The independent review of that rule: it still let in what it had not thought of ("I was born in
// Leeds.", "I think so"). So a line is forced in only when it clearly tells of work, or speaks of
// what its requirement asks for; everything else stays optional.
const WORKED_WITHOUT_SAYING_AT_WHAT = /^(?:need|want|live|plan|hope|expect|like|love|prefer|happen|seem|turn|move|retire|relocat|commut|marr|interest|excit|bas|locat|requir|suppos|accustom|tir|list|mention|attach|stat|relat|bless|thrill|delight|pleas)(?:d|ed|ied)$/u;
const TALK = /\b(?:refresher|rusty|beginner|a\s+(?:little|bit)|not\s+sure)\b|\b(?:love|like|want|willing|eager|keen|hop(?:e|ing)|trying|plan(?:ning)?|open)\s+(?:to|on)\s+learn|^\W*(?:I(?:['’]m|\s+am)\s+)?(?:currently\s+|still\s+|now\s+)?learning\b|\bI(?:['’]d|\s+would)\b/iu;
const OPENER = /^\W*(?:I(?:['’]ve|\s+have)?\s+|we\s+|my\s+team\s+|our\s+team\s+)?(?:(?:also|then|later|personally|directly|successfully|previously|once|\p{L}+ly)\s+)?/iu;
const PRESENT = new Set("speak read write teach code hold know drive volunteer design own run lead play sing cook hire train treat".split(" "));
const IRREGULAR_PAST = new Set("awarded promoted recognized recognised beat bought brought built caught chose cut dealt did drew drove fed flew fought found gave grew held kept led left made met paid put ran read rode sang sent set sewed shot sold spoke spent stood swept taught took went wore won wrote".split(" "));
const SAYS_LITTLE = new Set("did go goes going had held kept left made make makes making met put set spent stood went work works working".split(" "));
// "I ran …", "Trained …", "I've managed …", "At Contoso I built …".
export function tellsOfWork(sentence: string) {
  const text = sentence.trim().replace(/^(?:(?:at|in|for|during|as|while|with|since|from|after|before)\s[^,]{1,60},\s*|(?:while\s+)?at\s+(?:\p{Lu}[\p{L}\p{N}&.'’-]*\s+)+(?=I\b))/iu, "");
  const verb = (text.replace(OPENER, "").split(/\s+/u)[0] ?? "").toLocaleLowerCase().replace(/[^\p{L}-]+$/u, "");
  if (!verb || !/\s/u.test(text.trim()) || ["did", "went", "left", "put"].includes(verb) || /^used\s+to\b/iu.test(text.replace(OPENER, "")) || WORKED_WITHOUT_SAYING_AT_WHAT.test(verb)) return false;
  return isActiveCoverVerb(verb) || PRESENT.has(verb) || IRREGULAR_PAST.has(verb) || /^\p{L}{2,}[^e\P{L}]ed$/u.test(verb);
}
// "I left Northwind and built …", "The portal I built …", "Comfortable leading installations …".
function namesADeed(sentence: string) {
  return sentence.replace(/\bused\s+to\b|\bself[- ]taught\b/giu, " ").toLocaleLowerCase().split(/[^\p{L}'’-]+/u).filter(Boolean).some((word, _, words) => {
    if (words.length < 2 || SAYS_LITTLE.has(word)) return false;
    const base = word.length > 5 && word.endsWith("ing") ? word.slice(0, -3) : "";
    return IRREGULAR_PAST.has(word) || isActiveCoverVerb(word) || (!!base && [base, `${base}e`, base.slice(0, -1)].some((value) => value.length > 2 && isActiveCoverVerb(value)));
  });
}
// A count of something, a credential, or a job held: "L2 support for 40 bank branches", "Forklift
// certified", "Five years as a line cook".
const NAMES_WORK = /\b(?:\d[\d,.]*[kKmM]?\+?|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:(?!(?:and|or|of|in|at|for|to)\b)\p{L}+\s+){0,2}(?!(?:years|yrs|months|weeks|days|hours|hrs|mins|minutes|times|miles|kids|nights|weekends|percent)\b)\p{L}{3,}s\b|\b(?:certifi(?:ed|cate|cation)|licen[cs]ed|degree|diploma|bachelor|master|associate|PMP|CPR|GED|RN|CPA)(?:['’]?s)?\b|\bas\s+an?\s+\p{L}{3,}|\b(?:was|am)\s+(?:an?|the)\s+(?:\p{L}+\s+){0,3}\p{L}{3,}/iu;
const ASKED_FOR_NOTHING = new Set("must able work job jobs role team time times year minimum least required require united states other including etc new good great excellent daily based level related relevant more than using used use we our you your will can need needs requirement".split(" "));
// A word of the requirement: "demos" for "demonstrations", "managed" for "management".
export function speaksOf(requirement: string, sentence: string) {
  const asked = jobWords(requirement).filter((word) => !ASKED_FOR_NOTHING.has(word) && !/^\d+$/u.test(word));
  return jobWords(sentence).some((word) => !ASKED_FOR_NOTHING.has(word) && asked.some((other) => {
    const length = Math.min(6, word.length, other.length);
    return word === other || (length >= 4 && word.slice(0, length) === other.slice(0, length));
  }));
}
// Whether a saved answer may be forced into a document (only its sentences that show experience go
// in): it opens with one that stands alone, and one of them tells of work or of the requirement.
export function worthShowing(sentences: readonly string[], requirement: string) {
  const shown = sentences.filter(showsExperience);
  return shown.length > 0 && standsAlone(sentences[0]!) && standsAlone(shown[0]!) && !TALK.test(shown[0]!) && shown.some((sentence) =>
    tellsOfWork(sentence) || namesADeed(sentence) || NAMES_WORK.test(sentence) || NO_BUT_EXPERIENCE.test(sentence) || speaksOf(requirement, sentence));
}
// What follows a Yes must do both: tell of work (or count it), and speak of the requirement.
export function worthKeepingAfterYes(sentence: string, requirement: string) {
  return worthShowing([sentence], requirement) && speaksOf(requirement, sentence) &&
    (tellsOfWork(sentence) || /^\W*(?:I(?:['’]m|\s+am)\s+)?(?:fluent|bilingual|native|certified|licensed)\b/iu.test(sentence) || /^\W*(?:I\s+(?:have|['’]ve)\s+)?(?:(?:over|about|almost|nearly)\s+)?(?:\d|two|three|four|five|six|seven|eight|nine|ten|twelve)/iu.test(sentence) ||
      (/\d/u.test(sentence) && speaksOf(requirement, sentence.trim().split(/\s+/u)[0] ?? "")));
}

// The same review: testers type in a box under each requirement, and "I've done this for 5 years."
// or "5 years" means nothing without it. Such a line has a word that points back to something it
// never named, or no word of its own.
const FRAMES = /\b(?:[Aa]t\s+(?:\p{Lu}[\p{L}\p{N}&.'’-]*\s*)+|(?:[Aa]t|[Ii]n|[Ff]or|[Dd]uring|[Ww]ith|[Oo]n)\s+(?:an?|the|my|our)\s+(?:\p{L}+\s+){0,2}?(?:role|job|position|company|employer|career|work|team|firm|agency)\b)/gu;
const THIS = /\b(?:[Tt]his|[Tt]hese|[Tt]hose)\b(?!\s+(?:past\s+)?(?:year|quarter|month|week|spring|summer|fall|winter)\b)|^\W*That\b|\b[Tt]hat\s+(?:tool|software|system|program|platform|app|skill|job|role|one|kind|type)\b|\b[Tt]hat(?=\s*(?:[.,;]|$)|\s+(?:for|at|in|on|with|since|daily|every|weekly|when|while|before|too|also|as)\b)/u;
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
  "think believe guess suppose somewhat little bit kind sort decade decades indeed mostly ok okay sir thanks thank idk maybe already pls self taught " +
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
