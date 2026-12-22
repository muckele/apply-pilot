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
  // Family, health, immigration and a record, said of oneself; "treated 40 cancer patients" is work.
  "\\b(?:I\\s+(?:am|was|have|had)|I['’](?:m|ve)|^\\W*(?:am|had|have|been))\\b[^.]{0,30}\\b(?:child(?:ren)?|kids|boys|girls|sons|daughters|mom|mum|dad|mother|father|parent|survivor|addict|sober|cancer|diabet\\p{L}*|disabilit\\p{L}*|knee|hip|stroke|depression|anxiety|DACA|refugee|immigrant|asylum)\\b",
  "\\b(?:in|from|on)\\s+(?:prison|jail|probation|parole)\\b|\\bapplied\\s+for\\s+(?:asylum|citizenship|a\\s+(?:visa|green\\s+card))\\b|\\b(?:H-?1B|visa|EAD|green\\s+card)\\s+holder\\b|\\b(?:now|currently|still)\\s+on\\s+(?:an?\\s+)?(?:H-?1B|OPT|CPT|EAD|visa)\\b",
  "\\bI\\s+(?:got|was|fell|became)\\s+(?:sick|ill|injured|hurt)\\b|%\\s+disabled\\b|\\brecovered\\s+from\\b[^.]{0,20}\\b(?:injury|illness|surgery|addiction|cancer)\\b",
  "\\b(?:took|on|during|after)\\s+(?:my\\s+|an?\\s+)?(?:FMLA|medical|sick|maternity|paternity)\\s+leave\\b|\\b(?:fired\\s+me|got\\s+fired|was\\s+fired|let\\s+me\\s+go)\\b|\\bfiled\\s+for\\s+(?:divorce|unemployment|disability)\\b|\\bunemployment\\b(?=\\W*(?:$|every|for|in|last))|\\bdropped\\s+out\\b|\\bspeeding\\s+tickets?\\b|\\b(?:years?|months?)\\s+(?:of\\s+)?(?:probation|parole)\\b|\\bafter\\s+(?:an|my)\\s+arrest\\b|\\bfood\\s+stamps\\b|\\braised\\s+(?:\\S+\\s+)?(?:kids|children|boys|girls|sons|daughters)\\b",
  "\\bmy\\s+(?:own\\s+|sick\\s+|late\\s+)?(?:kids?|children|dad|mom|mum|mother|father|wife|husband|daughter|son|doctor|car|house)\\b(?!['’]s)|\\bon\\s+(?:an?\\s+|my\\s+)?(?:H-?1B|OPT|CPT|EAD|work\\s+visa)\\W*$|\\blooking\\s+for\\s+[$£€]?\\d|[$£€]\\d[\\d,.]*\\s*(?:/|an?\\s|per\\s)\\s*h(?:ou)?r\\W*$|\\bmy\\s+(?:stroke|diagnosis|surgery|illness|injury|disability|divorce|number\\s+is|phone)\\b",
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
// checked. What a line is for is in its requirement: one about visas, place, schedule, health or pay
// is answered, not shown, so nothing typed for it is forced in. Postings word these in endless ways
// ("Nights and weekends", "US based"), so one such word is enough, unless the requirement asks for
// experience or work with it ("Experience managing travel programs"). A wrong guess only leaves a
// line optional, as every saved line was before.
const PERSONAL_WORDS = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[
  "visas?|sponsor\\p{L}*|citizen\\p{L}*|nationals?|nationality|green\\s+card|h-?1b|opt|ead|authori[sz]ation|authori[sz]ed|eligib\\p{L}*|permitted|right\\s+to\\s+work|legally|passport|permit|itar|clearance|clearable",
  "travel\\p{L}*|trips?|relocat\\p{L}*|commut\\p{L}*|on-?\\s?site|in-?\\s?office|in-?\\s?person|(?<!(?:microsoft|ms)\\s)office|hybrid|remote(?:ly)?|from\\s+home|hq|headquarters|client\\s+sites?|customer\\s+sites?",
  "u\\.?s\\.?a?\\.?|u\\.?k\\.?|eu|united\\s+(?:states|kingdom)|canad\\p{L}*|resid(?:e|es|ing|ent|ents|ency|ence)|local|locally|locat(?:ed|ion)|based|near|nearby|close\\s+to|proximity|ties\\s+to|get\\s+to|must\\s+be\\s+in|metro|area|within|live|lives|living|miles",
  "\\d\\s+(?:days|weeks|nights)\\s+(?:an?|per)\\s+(?:week|month)|on\\s+the\\s+road|road\\s+warrior|early\\s+(?:start|morning)s?|days\\s+only|i-?9|e-?verify|shifts?|weekends?|nights?|evenings?|weekdays?|overnights?|holidays?|overtime|on-?\\s?call|hours|schedules?|flexib\\p{L}*|availab\\p{L}*|full-?\\s?time|part-?\\s?time|time\\s*zones?|[ecmp][sd]?t|eastern|pacific|start\\s+(?:date|immediately)|notice",
  "background\\s+(?:checks?|screen\\p{L}*)|criminal|crime|felon\\p{L}*|convict\\p{L}*|dbs|credit\\s+(?:checks?|history)|drugs?|driver['’]?s?['’]?|driving|vehicle|car|transport(?:ation)?|internet",
  "bond(?:ed|able)|fingerprint\\p{L}*|(?:non-?)?smok\\p{L}*|mvr|gaps?|attendance|punctual\\p{L}*|graveyard|seasonal|\\d\\s*[ap]m|own\\s+(?:tools|insurance|equipment)|clean\\s+licen[cs]e|cleared|tb|allerg\\p{L}*|(?:mon|tues|wednes|thurs|fri|satur|sun)days?",
  "18|21|older|age|salary|pay|compensation|commission|wages?|hourly|vaccin\\p{L}*|immuni[sz]\\p{L}*|booster|covid\\p{L}*|physical(?:ly)?|stand|standing|lift\\p{L}*|pounds|lbs"
].join("|")})(?![\\p{L}\\p{N}])|[$£€]\\d|%`, "iu");
const ASKS_SKILL = /\d\s*\+?\s*(?:years|yrs)['’]?\s+(?:of|as|in|leading|managing|working)\b|\b(?:experienced?|proficien\p{L}*|knowledge|expertise|background\s+in|track\s+record|skills?|skilled|familiar\p{L}*)\b/iu;
// "Denver, CO" and "Chicago-based" name a place and nothing else. Not \W first: it matches "İ" too,
// and a long word then takes a second to read.
const PLACE_ONLY = /^[^\p{L}\w]*\p{Lu}[\p{L}.]+(?:\s+\p{Lu}[\p{L}.]+){0,2}(?:\s*,\s*\p{Lu}{2}\W*$|-based\W*$)/u;
// A posting often joins both ("… communication skills and ability to travel"), so each part is read
// on its own.
const NEXT_PART = /[;()]|(?<!\b\p{L})\.\s|(?:,\s*(?:and\s+)?|\s+(?:and|with|plus|&)\s+)(?=(?:(?:strong|excellent|good|great|proven|solid|an?|the|valid)\s+)*(?:able|ability|willing|must|communication|written|verbal|be|have|authori[sz]|eligib|reliable|flexib|availab|experience|driver|right)\p{L}*\b)/iu;
// "Manage our regional office", "Process visa applications": work with such things, unless it says how
// much of it ("support travel up to 25%").
const ASKS_WORK = /^\W*(?:(?:must\s+be\s+)?(?:able|ability)\s+to\s+)?(?:administer|analy[sz]e|book|build|coordinate|create|design|develop|lead|manage|organi[sz]e|oversee|plan|prepare|process|run|sell|support|teach|train|write)\b(?![^]*(?:\d\s*(?:%|percent)|\bup\s+to\b|\b(?:shifts?|weekends?|nights?|evenings?|holidays?|hours|on[- ]call)\b))/iu;
export function asksEligibility(requirement: string) {
  return PLACE_ONLY.test(requirement) || requirement.split(NEXT_PART).some((part) => PERSONAL_WORDS.test(part) && !ASKS_SKILL.test(part) && !ASKS_WORK.test(part));
}

// The independent review of that rule: it still let in what it had not thought of ("I was born in
// Leeds.", "I think so"). So a line is forced in only when it clearly tells of work, or speaks of
// what its requirement asks for; everything else stays optional.
const WORKED_WITHOUT_SAYING_AT_WHAT = /^(?:need|want|live|plan|hope|expect|like|love|prefer|happen|seem|turn|move|retire|relocat|commut|marr|interest|excit|bas|locat|requir|suppos|accustom|tir|list|mention|attach|stat|relat|bless|thrill|delight|pleas)(?:d|ed|ied)$/u;
const NOTHING_TO_SHOW = /^\W*(?:I\s+)?(?:failed|hated|struggled|applied\s+(?:to|at|for)|asked|tried|answered\s+in|discussed\s+with|(?:learned|studied|practi[cs]ed|covered)\s+(?:on|at|in|by)|worked\s+with\s+someone|helped\s+out|took\s+(?:an?\s+)?(?:\S+\s+)?class)\b|\bon\s+youtube\b|\bless\s+than\s+(?:an?|one|1)\s|[?:]\s*(?:yes|no|not)\b|\?\s*$|\b(?:zero|0)\s+(?:years?|yrs?|experience|\p{Lu})|^\W*(?:hardly|minimal|unfamiliar|lacking|almost|barely|need|would\s+need|will\s+be|can\s+learn|I\s+(?:can|could)\s+learn|I\s+wish|watched|played\s+around)\b|\bnot\s+(?:much|my\s+strong)|\b(?:once|weak|poor|limited|above|below|elsewhere)\W*$|\b(?:in|on|see|per|with)\s+(?:my\s+|the\s+)?(?:resume|résumé|cv|cover\s+letter|application|linkedin)\b/iu;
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
const COUNTS_THINGS = /\b(?:\d[\d,.]*[kKmM]?\+?|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:(?!(?:and|or|of|in|at|for|to)\b)\p{L}+\s+){0,2}(?!(?:years|yrs|months|weeks|days|hours|hrs|mins|minutes|times|miles|kids|nights|weekends|percent)\b)(?:\p{L}{3,}s|people|staff|women|men)\b/iu;
const NAMES_WORK = /\b(?:certifi(?:ed|cate|cation)|licen[cs]ed|degree|diploma|bachelor|master|associate|PMP|CPR|GED|RN|CPA)(?:['’]?s)?\b|\bas\s+an?\s+\p{L}{3,}|\bwas\s+(?:an?|the)\s+(?:\p{L}+\s+){1,5}(?:at|for|in|of)\s/iu;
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
  return shown.length > 0 && standsAlone(sentences[0]!) && standsAlone(shown[0]!) && !TALK.test(shown[0]!) && !NOTHING_TO_SHOW.test(shown[0]!) && shown.some((sentence) =>
    tellsOfWork(sentence) || namesADeed(sentence) || NAMES_WORK.test(sentence) || (COUNTS_THINGS.test(sentence) && /\S+\s+\S+\s+\S+\s+\S/u.test(sentence)) || NO_BUT_EXPERIENCE.test(sentence) || speaksOf(requirement, sentence));
}
// After a Yes the owner decided on silence (2026-12-12), so what follows it needs more: a requirement
// with nothing personal in it at all, an answer with nothing personal either, and work that speaks of
// the requirement, or, for one that asks for experience, counts what was done.
const PERSONAL_ANSWER = /\b(?:h-?1b|opt|cpt|ead|visa|green\s+card|citizen\p{L}*|passport|sponsor\p{L}*|residen\p{L}+|relocat\p{L}*|commut\p{L}*|travel(?:l?ed|l?ing)?|lived?|living|salary|looking\s+for|asking|available|availability|free|vaccinat\p{L}*|tested\s+(?:negative|positive)|raised\s+in|type\s+[12]|can\s+(?:start|begin|move|relocate)|fired|quit|leave|born|raised\s+(?:\S+\s+)?(?:kids|children|boys|girls|sons|daughters)|phone|email|call\s+me)\b|\d{3}[-.\s]\d{4}\b|@|\bmy\s+(?:own\s+)?(?:wife|husband|partner|kids?|children|son|daughter|mom|dad|mother|father|family|health|back|knee)\b/iu;
export const COUNTS_YEARS_OF_IT = /^\W*(?:I\s+(?:have|['’]ve)\s+)?(?:(?:over|about|almost|nearly)\s+)?(?:\d+\+?|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:years?|yrs?)['’]?\s+(?:as|of|in|with)\s|^\W*(?:I\s+)?was\s+an?\s+(?:\p{L}+\s+){1,4}for\s+\S+\s+(?:years?|yrs?)\b/iu;
export const STATES_ABILITY = /^\W*(?:I(?:['’]m|\s+am)\s+)?(?:fluent|bilingual|native|certified|licensed)\b/iu;
// A requirement that is only a name may be a place, so "I worked in Denver" for "Denver" stays out;
// "I built 3 tools in Python" for "Python" doesn't.
const ONLY_A_NAME = /^\P{L}*\p{Lu}[\p{L}.]*(?:[\s,/]+(?:(?:or|and)\s+)?\p{Lu}[\p{L}.]*){0,3}\P{L}*$/u;
const WAS_THERE = /^\W*(?:I(?:['’]ve|\s+have)?\s+)?(?:(?:also|previously)\s+)?(?:worked|was|were|been|lived|stayed|spent|studied)\b[^.]{0,30}?\b(?:in|at|near)\s+\p{Lu}/u;
export function worthKeepingAfterYes(sentence: string, requirement: string) {
  if ((ONLY_A_NAME.test(requirement) && WAS_THERE.test(sentence)) || PLACE_ONLY.test(requirement) || PERSONAL_WORDS.test(requirement) || PERSONAL_ANSWER.test(sentence) || !worthShowing([sentence], requirement)) return false;
  if (!speaksOf(requirement, sentence)) return ASKS_SKILL.test(requirement) && (COUNTS_YEARS_OF_IT.test(sentence) || (tellsOfWork(sentence) && COUNTS_THINGS.test(sentence)));
  return tellsOfWork(sentence) || COUNTS_YEARS_OF_IT.test(sentence) || STATES_ABILITY.test(sentence) ||
    /^\W*(?:I\s+(?:have|['’]ve)\s+)?(?:(?:over|about|almost|nearly)\s+)?\d/iu.test(sentence) || (/\d/u.test(sentence) && speaksOf(requirement, sentence.trim().split(/\s+/u)[0] ?? ""));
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
