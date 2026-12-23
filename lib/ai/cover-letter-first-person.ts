import { applicationDocumentFactStartsWithAction } from "@/lib/ai/application-document-facts";
import { hideNameStops } from "@/lib/ai/sentences";

// Owner's live test 2026-11-06: owner-attested facts written as résumé fragments ("At <Org>, owned
// onboarding …", "Owned renewals …") stayed subjectless in the cover letter. This module decides
// where an added I may stand and writes those fragments in the first person.
//
// Owner decisions 2026-11-06 (D033) made these the cover-letter grammar itself
// (lib/ai/application-document-claims.ts checks them):
//   - an added I stands only directly before a verb that is active with the applicant as its
//     subject, at the start of the sentence or after up to three leading framing phrases;
//   - an added was or were stands only before a passive past participle ("I was promoted to …",
//     "<Team> playbooks were adopted by …").
//
// Verbs that résumés often use in the passive ("Promoted to …", "Selected as …", "Trained in …",
// "Converted to full-time", "Hired as …") are deliberately absent from the active list, so an I
// never turns a passive fragment into a different claim ("I promoted …"). A verb followed by "by"
// is passive too.
const ACTIVE_PAST_VERBS = new Set([
  "accelerated", "achieved", "administered", "advised", "advocated", "analyzed", "architected", "arranged",
  "assembled", "audited", "authored", "automated", "balanced", "boosted", "budgeted", "built",
  "championed", "closed", "coached", "collaborated", "completed", "conceived", "conducted", "consolidated",
  "consulted", "contributed", "coordinated", "created", "cultivated", "debugged", "decreased", "defined",
  "delivered", "deployed", "designed", "developed", "devised", "directed", "documented", "doubled",
  "drafted", "drove", "earned", "edited", "eliminated", "enabled", "engineered", "enhanced",
  "established", "evaluated", "exceeded", "executed", "expanded", "facilitated", "forecasted", "founded",
  "generated", "grew", "guided", "handled", "headed", "helped", "identified", "implemented",
  "improved", "increased", "initiated", "integrated", "introduced", "invented", "investigated", "joined",
  "launched", "led", "lowered", "maintained", "managed", "mapped", "marketed", "maximized",
  "measured", "mentored", "migrated", "minimized", "modeled", "modernized", "monitored", "motivated",
  "negotiated", "onboarded", "operated", "optimized", "orchestrated", "organized", "outperformed", "overhauled",
  "owned", "oversaw", "partnered", "performed", "piloted", "pioneered", "planned", "prepared",
  "presented", "prioritized", "processed", "produced", "programmed", "prospected", "proposed", "prototyped",
  "provided", "raised", "ran", "rebuilt", "received", "recommended", "reconciled", "redesigned",
  "reduced", "refactored", "refined", "reorganized", "reported", "researched", "resolved", "restructured",
  "revamped", "reviewed", "revitalized", "saved", "scaled", "scheduled", "secured", "served",
  "shaped", "shipped", "simplified", "sold", "solved", "sourced", "spearheaded", "standardized",
  "started", "steered", "streamlined", "strengthened", "structured", "supervised", "supported", "surpassed",
  "taught", "tested", "tracked", "transformed", "translated", "tripled", "unified", "upgraded",
  "upsold", "used", "utilized", "validated", "won", "worked", "wrote"
]);

// Pre-beta review, 2026-12-16: "I trained four new baristas." lost its I, or left the letter, because
// only the verbs above took one. Those below take one too, but only when the words after them show
// what the applicant did it to. "Trained in CPR", "Hired straight out of school", "Trained barista"
// and "Awarded the top prize" don't, so they stay in their own words: a wrong I is worse than none.
const WORKED_ON_VERBS = new Set((
  "added adjusted answered appraised approved arrested assessed assisted attended baked bathed billed booked braided brewed briefed calculated calibrated canvassed captured catered changed charted checked cleaned cleared " +
  "coded collected compiled composed configured converted cooked corrected counseled counselled counted cut decorated diagnosed disinfected dispatched dispensed displayed drew dressed educated encouraged enforced " +
  "enrolled ensured escorted explained fabricated fielded filed filled filmed finalized fixed followed formatted formed found gathered gave graded greeted groomed harvested held hired hosted illustrated " +
  "inspected installed instructed interpreted interviewed inventoried kept landscaped loaded logged made met mopped mowed moved notarized nursed observed obtained opened ordered packed painted patrolled " +
  "persuaded photographed picked planted plated played poured priced prepped printed proctored procured proofread published purchased rebooted recorded recovered recruited referred remodeled removed renovated repaired " +
  "replaced restocked restored retained retrieved sanitized scanned screened sent set sewed soldered sorted sterilized stocked studied submitted supplied surveyed swept tended took trained transcribed transferred " +
  "transported treated triaged trimmed troubleshot tuned tutored typed updated vaccinated verified visited washed weighed welcomed welded wired"
).split(" "));
// "Made a partner" and "Held a prisoner of …" name what the applicant became, not what they made.
const ONLY_COUNTED = new Set(["made"]);
const WORKED_WITH_VERBS = new Set("attended cared communicated cooked interacted interned lectured liaised participated responded specialized spoke traveled travelled volunteered".split(" "));
const WITH = new Set("about across at between for from in on to with".split(" "));
// With a count after them these were still done to the applicant ("Assigned 40 accounts", "Employed
// 12 summers"), or describe a person ("Experienced"), as the passive verbs below do.
const RECEIVED_VERBS = new Set((
  "accepted accredited admitted allotted allowed appointed assigned awarded based certified cited commissioned considered credited crowned declared dedicated deemed demoted denied designated dubbed elected employed " +
  "entitled entrusted expected experienced exposed featured furloughed gifted granted guaranteed handed honored honoured injured involved issued licensed limited loaned located named needed nicknamed nominated " +
  "offered ordained owed permitted posted promised qualified ranked rated registered required retired rewarded seasoned situated skilled stationed talented tasked titled voted"
).split(" "));

const TIME = /^(?:times?|min(?:ute)?s?|h(?:ou)?rs?|days?|nights?|w(?:ee)?ks?|weekends?|mo(?:nth)?s?|mths?|quarters?|seasons?|semesters?|terms?|springs?|summers?|falls?|autumns?|winters?|y(?:ea)?rs?|decades?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)$/u;
// "the night shift" is a thing; "the night before" is not.
const TIME_OR_THING = /^(?:day|night|weekend|season|spring|summer|fall|autumn|winter)$/u;
const NUMBER = /^(?:~?\d[\d,.]*[kmb]?\+?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|dozens|hundreds|thousands)$/iu;
const YEAR = /^(?:19|20)\d\d\D*$/u;
const POINTED_AT = new Set("a all an both each every her his its many multiple my our several the their various".split(" "));
const PHRASE_ENDS = new Set((
  "about above across after against ahead along alongside amid among amongst and around as at back because before behind below beside between beyond but by down during for from he i if in inside into just near of off on once only onto or out over " +
  "per she since so than that then they through throughout to together toward towards twice under until up upon using via we when where which while who with within without"
).split(" "));
// Names of things that open like something done: "Fixed income securities", "Packed red blood cells".
const NAMES_A_THING = /^(?:added (?:responsibilit|duties)|assisted (?:living|reproductive)|fixed[- ](?:assets?|costs?|income|price[sd]?|rates?|routes?|wing)|packed red|printed circuit)/u;
// These are also done to the applicant, so "and" after one needs a verb done to other people.
const ALSO_DONE_TO_ME = new Set("enrolled hired moved recruited trained transferred".split(" "));
const DONE_TO_OTHERS = new Set("coached directed disciplined evaluated fired guided hired interviewed led managed mentored onboarded oversaw recruited scheduled supervised supported taught trained".split(" "));
const PEOPLE = /(?:staff|people|personnel|men|teams?|crews?|hires|reps|techs|medics|cooks|chefs|clerks|aides|nurses|interns|agents|guards|baristas|hosts|temps|students|residents|athletes|clients|kids|children|dogs|horses|cnas|rns|emts|leads|associates|representatives|professionals|apprentices|analysts|partners|\p{L}{2,}(?:ers|ors|ists|ees|ants))$/u;
// End in s without being more than one thing.
const NOT_PLURAL = /(?:ss|us|is|['’]s)$|^(?:abroad|always|besides|christmas|overseas|perhaps|sales|series|sometimes|\p{L}+wards)$/u;
const UNCOUNTED = new Set((
  "blood bread cash children coffee data equipment food furniture hair inventory laundry mail men merchandise paperwork payroll people personnel software staff stock traffic women"
).split(" "));
const namesMany = (word: string) => {
  const last = bare(word.split("/")[0]!);
  // "EMTs" is more than one; "EMS" is not.
  return UNCOUNTED.has(last) || (last.length > 2 && last.endsWith("s") && !NOT_PLURAL.test(last) && /\p{Ll}/u.test(word));
};

// Whether these words open with what the applicant worked on: "30 patients a day", "the weekly
// schedule", "product videos". With noBare, things with no number, amount or "the" before them
// ("product videos") don't show it, unless they are patients, residents or vital signs.
function opensWithObject(verb: string, words: readonly string[], noBare = false) {
  const listed = WORKED_ON_VERBS.has(verb);
  // "set up 40 booths", "took over the night shift", "answered promptly all calls".
  let rest = /^(?:up|out|\p{L}+ly)$/iu.test(words[0] ?? "") || (verb === "took" && words[0] === "over") ? words.slice(1) : words;
  // An amount of money is what was found or collected, whatever follows it.
  if (listed && /^~?[$€£]\d/u.test(rest[0] ?? "")) return true;
  if (/^(?:over|about|around|nearly|almost)$/iu.test(rest[0] ?? "") && NUMBER.test(rest[1] ?? "")) rest = rest.slice(1);
  else if (/^(?:more than|up to|at least) /iu.test(rest.join(" ").slice(0, 10)) && NUMBER.test(rest[2] ?? "")) rest = rest.slice(2);
  const counted = NUMBER.test(rest[0] ?? "") && !YEAR.test(rest[0]!);
  const pointedAt = POINTED_AT.has(bare(rest[0] ?? ""));
  if (counted || pointedAt) rest = rest.slice(/^of$/iu.test(rest[1] ?? "") && /^[dht]\p{L}+s$/iu.test(rest[0]!) ? 2 : 1);
  const phrase: string[] = [];
  for (const word of rest) {
    if (!bare(word) || PHRASE_ENDS.has(bare(word)) || POINTED_AT.has(bare(word)) || NUMBER.test(word)) break;
    phrase.push(word);
    if (/[,;:.!?)]$/u.test(word)) break;
  }
  while (/^(?:daily|overnight|online|on-?site|\p{L}{3,}ly)$/iu.test(bare(phrase.at(-1) ?? "")) && phrase.length > 1) phrase.pop();
  // "two summers", "the week after …", "a total of 12 years" say how long, not what.
  const isTime = (word: string, at: number) => TIME.test(word) && (at === phrase.length - 1 || !TIME_OR_THING.test(word));
  if (!phrase.length || phrase.some((word, at) => isTime(bare(word.split("/")[0]!), at)) || /^(?:total|combined|living|last|past|next|same)$/iu.test(bare(phrase[0]!))) return false;
  if (/^ways?$/u.test(bare(phrase.at(-1)!))) return false;
  // "Trained all stations" is as often what the applicant learned.
  if (verb === "trained" && !PEOPLE.test(bare(phrase.at(-1)!.split("/")[0]!))) return false;
  if (pointedAt) return listed && !ONLY_COUNTED.has(verb);
  return (counted || (listed && (!noBare || /(?:^|\s)(?:patients|residents|vital signs)$/u.test(phrase.map(bare).join(" "))))) && namesMany(phrase.at(-1)!);
}

// Verbs résumés use in the passive before a preposition ("Recognized for …", "Promoted to …"). With
// that preposition after them they read "I was <verb> …"; otherwise no I is added.
const PASSIVE_VERBS = new Set([
  "appointed", "awarded", "chosen", "elected", "honored", "honoured", "invited", "named", "nominated",
  "promoted", "recognized", "recognised", "selected"
]);
const PASSIVE_PREPOSITIONS = new Set(["among", "as", "at", "by", "for", "from", "in", "into", "to", "with"]);

const IRREGULAR_PARTICIPLES = new Set([
  "begun", "bought", "brought", "built", "caught", "chosen", "done", "drawn", "driven", "found", "given",
  "grown", "heard", "held", "kept", "known", "led", "left", "made", "met", "overseen", "paid", "put",
  "rebuilt", "run", "said", "seen", "sent", "set", "shown", "sold", "sought", "spent", "taken", "taught",
  "told", "understood", "upheld", "won", "written"
]);

// Present forms of the irregular active verbs ("I lead …" from a source that says "Lead …").
const IRREGULAR_PRESENT = new Set([
  "build", "drive", "grow", "lead", "oversee", "rebuild", "run", "sell", "teach", "upsell", "win", "write"
]);

const BE_OR_HAVE = new Set(["am", "are", "be", "been", "being", "had", "has", "have", "is", "was", "were"]);

// A leading framing phrase that ends at its first comma: "At <Org>, …", "After closing a client, …".
const FRAME = /^(?:at|in|for|during|after|before|while|when|with|across|on|over|from|within|throughout|through|since|as)\s[^,;:.!?]{1,120},\s+/iu;
const frameOf = (text: string) => text.slice(0, FRAME.exec(hideNameStops(text))?.[0].length ?? 0);
const MAX_FRAMES = 3;

// Without what follows its last letter. Read from the end: a pattern for it took seconds on a long
// run of digits or underscores.
const bare = (word: string) => {
  const letters = [...word.toLocaleLowerCase()];
  let end = letters.length;
  while (end > 0 && !/[\p{L}-]/u.test(letters[end - 1]!)) end -= 1;
  return letters.slice(0, end).join("");
};
const lowerFirst = (value: string) => /^\p{Lu}(?!\p{Lu})/u.test(value) ? `${value[0]!.toLocaleLowerCase()}${value.slice(1)}` : value;

export function isPastParticiple(word: string) {
  return (word.length >= 5 && word.endsWith("ed")) || IRREGULAR_PARTICIPLES.has(word);
}

// A participle that is passive here: never one of the active résumé verbs unless "by" follows it,
// so "was" cannot turn "Managed onboarding …" into "I was managed onboarding …".
export function isPassiveParticiple(word: string, next: string) {
  return isPastParticiple(word) && (!ACTIVE_PAST_VERBS.has(word) || next === "by");
}

export function isActiveCoverVerb(word: string) {
  if (ACTIVE_PAST_VERBS.has(word)) return true;
  if (PASSIVE_VERBS.has(word)) return false;
  if (IRREGULAR_PRESENT.has(word)) return true;
  const regular = [`${word}ed`, `${word}d`, `${word}${word.at(-1)}ed`, word.endsWith("y") ? `${word.slice(0, -1)}ied` : ""];
  return regular.some((value) => value && ACTIVE_PAST_VERBS.has(value)) || applicationDocumentFactStartsWithAction(word);
}

// Whether the words after this verb show that the applicant did it.
function didIt([first = "", ...rest]: readonly string[]): boolean {
  const verb = bare(first);
  // "Trained: CPR, first aid" is a heading.
  if (/[,;:.!?]$/u.test(first) || PASSIVE_VERBS.has(verb) || RECEIVED_VERBS.has(verb)) return false;
  if (NAMES_A_THING.test([first, ...rest.slice(0, 1)].join(" ").toLocaleLowerCase())) return false;
  if (WORKED_WITH_VERBS.has(verb) && WITH.has(bare(rest[0] ?? ""))) return bare(rest[1] ?? "") !== "by";
  if (!WORKED_ON_VERBS.has(verb) && !/^\p{L}{2,}[^e\P{L}]ed$/u.test(verb)) return false;
  // "Trained and supervised new hires", not "Trained and certified in CPR".
  if (WORKED_ON_VERBS.has(verb) && /^(?:and|&)$/iu.test(rest[0] ?? "")) {
    const second = bare(rest[1] ?? "");
    if (ALSO_DONE_TO_ME.has(verb) && !DONE_TO_OTHERS.has(second)) return false;
    return !PASSIVE_VERBS.has(second) && !RECEIVED_VERBS.has(second) && isPastParticiple(second) && opensWithObject(verb, rest.slice(2));
  }
  return opensWithObject(verb, rest);
}

// Present work an I already in the letter may stand before ("I configure software workflows …") when
// the fact is from a current role. These words are seldom the name of a thing, so they need only the
// evidence the past form needs.
const PRESENT_WORK = new Set((
  "adjust assess attend bathe calculate calibrate communicate compose configure diagnose disinfect dispense educate encourage enforce enroll ensure explain fabricate finalize gather greet inspect instruct interact interpret " +
  "liaise obtain participate persuade procure proofread remove renovate replace respond restore retrieve sanitize send specialize speak sterilize submit transcribe vaccinate verify"
).split(" "));
// Refuses what may be the name of a program or an event ("Fill the Boot volunteer", "Care for Kids"): a
// capitalized word, unless a plural comes right after it ("the Salesforce records", "Alzheimer's
// patients"). The PRESENT_WORK verbs and "travel to" don't need it.
const notNamed = (things: string) => `(?!(?:(?:the|an?|our)\\s+)?\\p{Lu}\\p{Ll}+(?:['’]s)?(?![\\p{Ll}'’-]|\\s+(?:and\\s+\\p{L}+\\s+)?${things}\\b))`;
const NOT_NAMED = new RegExp(`^${notNamed("\\p{Ll}+s")}`, "u");
// Live test 2026-12-19: "I care for about 25 patients a day" lost its I. What must follow these verbs to
// show work by itself: "Care plans", "Travel nurse" and "Assist manager with 10 years …" name things.
const SHOWS_PRESENT_WORK = new Map([
  ["assist", new RegExp(`^${notNamed("\\p{Ll}+s")}(?:\\S+\\s+){0,4}with\\s+(?!(?:over\\s+)?\\d+\\+?\\s+y(?:ea)?rs?\\b)`, "u")],
  ["care", new RegExp(`^for\\s+${notNamed("(?:adults|clients|families|members|patients|residents|veterans)")}`, "u")],
  ["draw", /^blood\b/u], ["take", /^care\s+of\s/u], ["travel", /^(?:between|to)\s/u]
]);
// Words in -ly that describe a thing before those verbs: "Daily care for 8 residents", "Elderly care".
const NOT_HOW = new Set("biweekly daily early elderly family friendly hourly monthly nightly quarterly weekly yearly".split(" "));
// These open names and records too ("Grade 5 students", "Type two diabetes", "Record $2M quarter"), so
// they need "the", "all" or the like after them, or vital signs.
const OPENS_A_NAME = new Set("code film form grade nurse plant plate record study type".split(" "));
const IRREGULAR_PAST = new Map(Object.entries({
  draw: "drew", give: "gave", keep: "kept", make: "made", meet: "met", send: "sent", speak: "spoke", sweep: "swept", take: "took", troubleshoot: "troubleshot"
}));
const pastOf = (word: string) => {
  const regular = word.endsWith("y") && !/[aeo]y$/u.test(word) ? `${word.slice(0, -1)}ied` : `${word}${word.endsWith("e") ? "d" : "ed"}`;
  return IRREGULAR_PAST.get(word) ?? [regular, `${word}${word.at(-1)}ed`].find((past) => WORKED_ON_VERBS.has(past)) ?? regular;
};

// Verbs seen after "and" that are on no list above.
const ALSO_WORK = new Set("demonstrate enter feed put seat set".split(" "));

// Whether the words after this present verb show that the applicant does it.
function doesIt([first = "", ...rest]: readonly string[]): boolean {
  const verb = bare(first), past = pastOf(verb), after = rest.join(" ");
  if (/[,;:.!?]$/u.test(first)) return false;
  if (SHOWS_PRESENT_WORK.get(verb)?.test(after)) return true;
  // "Inspect and repair pumps", not "Assess and care plans".
  const second = /^(?:and|&)$/iu.test(rest[0] ?? "") ? bare(rest[1] ?? "") : "";
  if (second && !isActiveCoverVerb(second) && !WORKED_ON_VERBS.has(pastOf(second)) && !ALSO_WORK.has(second)) return false;
  const object = second ? rest.slice(2) : rest;
  if (PRESENT_WORK.has(verb)) return didIt([past, ...second ? ["and", pastOf(second)] : [], ...object]);
  // "Treat 30 patients a day", "Open the store on weekends"; not "Plant 1" or "Grade A beef".
  if (!WORKED_ON_VERBS.has(past) || !NOT_NAMED.test(after) || /^(?:1|A)\s/u.test(after)) return false;
  if (OPENS_A_NAME.has(verb) && !POINTED_AT.has(bare(rest[0] ?? "")) && !/^vital signs\b/u.test(after)) return false;
  return opensWithObject(past, object, !/^(?:give|keep|take)$/u.test(verb));
}

// The words after an added I: an active verb (one -ly adverb may come first), "was" before a
// passive participle, or am/have/had/"do not", whose own placement the claim grammar checks.
function verbFollowsI(words: readonly string[], present: boolean) {
  const all = words.map(bare);
  const adverb = (all[0] ?? "").length > 3 && (all[0] ?? "").endsWith("ly") ? 1 : 0;
  const [first = "", second = "", third = ""] = all.slice(adverb);
  if (first === "was") return isPassiveParticiple(second, third);
  if (first === "am" || first === "have" || first === "had") return true;
  if (first === "do" || first === "does") return second === "not";
  return (isActiveCoverVerb(first) || didIt(words.slice(adverb)) ||
    (present && (doesIt(words) || (adverb > 0 && !(NOT_HOW.has(all[0]!) && SHOWS_PRESENT_WORK.has(first)) && doesIt(words.slice(1)))))) && second !== "by";
}

// Whether the sentence has an I where the verb rule puts one: at its start or after up to three
// leading framing phrases, directly before a verb the applicant performs.
export function firstPersonPlaced(text: string, { present = false }: { present?: boolean } = {}): boolean {
  let rest = text.trim();
  for (let frames = 0; frames <= MAX_FRAMES; frames += 1) {
    const subject = rest.match(/^i\s+/iu);
    if (subject) return verbFollowsI(rest.slice(subject[0].length).split(/\s+/u), present);
    const frame = frameOf(rest);
    if (!frame) return false;
    rest = rest.slice(frame.length);
  }
  return false;
}

// The sentence with I inserted before its leading verb (after any framing phrases), or with "I was"
// before a passive verb and its preposition ("Recognized for …" -> "I was recognized for …"), or
// null when there is no safe place for it. The caller still runs the truth check on the result.
export function firstPersonCoverSentence(text: string): string | null {
  const sentence = text.trim();
  if (!sentence || /^i\s/iu.test(sentence)) return null;
  let prefix = "";
  let rest = sentence;
  for (let frames = 0; frames <= MAX_FRAMES; frames += 1) {
    const words = rest.split(/\s+/u);
    const [verb = "", next = ""] = words.map(bare);
    if (PASSIVE_VERBS.has(verb) && PASSIVE_PREPOSITIONS.has(next)) return `${prefix}I was ${lowerFirst(rest)}`;
    const leading = !prefix && !PASSIVE_VERBS.has(verb) && applicationDocumentFactStartsWithAction(rest);
    if ((leading || ACTIVE_PAST_VERBS.has(verb) || didIt(words)) && next !== "by") return `${prefix}I ${lowerFirst(rest)}`;
    const frame = frameOf(rest);
    if (!frame) return null;
    prefix += frame;
    rest = rest.slice(frame.length);
  }
  return null;
}

export function opensWithPastAction(text: string) {
  return ACTIVE_PAST_VERBS.has(bare(text.trim().replace(/^I\s+(?:also\s+)?/u, "").split(/\s+/u)[0] ?? ""));
}

// Whether a line typed as one sentence needs only an I in front: a past action and, right after it,
// what it was done to ("Built a …", "Delivered 4 demos …"). Anything else that opens with such a word
// may say something else with an I ("Raised in Denver", "Managed care coordinator", "Motivated
// self-starter", "Founded in 2015, Contoso hired me"), so it gets none.
export function needsOnlyAnI(text: string) {
  const sentence = text.trim();
  return opensWithPastAction(sentence) && /^\p{L}+\s+(?:(?:an?|the|my|our)\s|(?!(?:19|20)\d\d\b)[~$]?\d\S*\s+(?!(?:times|minutes|hours|days|weeks|months|years)\b))/u.test(sentence) &&
    !/\b(?:I|me)\b|,\s+(?:the|an?|my|our|it|this|that|they|we)\b/u.test(sentence);
}

// A noun-phrase fact whose verb is a passive participle followed by "by" reads as a sentence with
// was or were before it ("<Team> playbooks adopted by 60+ coordinators: …" -> "… were adopted by
// …"); were after a plural noun, was otherwise. Null when anything before the participle could be a
// verb or a clause boundary.
export function pastPassiveCoverSentence(text: string): string | null {
  const words = text.trim().split(/\s+/u);
  for (let index = 1; index < Math.min(words.length - 1, 9); index += 1) {
    const word = bare(words[index]!);
    if (bare(words[index + 1]!) !== "by" || !isPastParticiple(word)) continue;
    const subject = words.slice(0, index);
    if (subject.some((value) => /[,;:]$/u.test(value) || /^i$/iu.test(value) || BE_OR_HAVE.has(bare(value)) ||
      ACTIVE_PAST_VERBS.has(bare(value)) || isPastParticiple(bare(value)))) return null;
    const be = /[^s]s$/u.test(bare(subject.at(-1)!)) ? "were" : "was";
    return [...subject, be, ...words.slice(index)].join(" ");
  }
  return null;
}
