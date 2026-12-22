// The length limit an employer writes in a question or its help text ("200 characters or less",
// "150 words max"), which many forms state without setting the field's maxLength. Plain code.
//
// Each number followed by "characters" or "words" is read with only the few words around it, so
// the work stays linear on long employer text. A minimum ("at least 200 characters") and a number
// with no limit wording ("about 200 words") are not limits.

export type AnswerLimit = Readonly<{ characters: number | null; words: number | null }>;

const NUMBER = "\\d{1,3}(?:,\\d{3}){1,2}|\\d{1,6}";
const UNIT = "characters?|chars?|words?";
// "200 characters", "100-200 words", "between 100 and 200 characters", "200 max characters".
const MENTION = new RegExp(`(?<![\\d.,])(?:(${NUMBER}) ?([-–—]|to|and) ?)?(${NUMBER})(?: ?- ?| )?(max(?:imum)? )?(${UNIT})\\b`, "giu");
// "Character limit: 200", "Max characters: 200". With a unit after the number, MENTION reads it.
const LABELLED = new RegExp(
  `(?<!\\d[ -]?)\\b(?:(${UNIT})[ -](?:limit|max(?:imum)?)|(?:max(?:imum)?|limit)\\.?(?: number of)? \\(?(${UNIT})\\)?)` +
  `(?: (?:allowed|is|of))?[ :=]{0,3}\\(?(${NUMBER})(?!,?\\d)(?! ?-?(?:max|char|word))`,
  "giu"
);
const AROUND = 60;
// So few that the number is often about something else in the question ("ad copy limited to 30
// characters", "a game with up to 12 characters"): then the wording has to be plain.
const FEW = { characters: 100, words: 10 };

const SPACES_NOTE = /^,? ?\(?(?:incl|excl|with|without)[a-z.]{0,8} spaces\)?/iu;
// "60 words per minute" is a speed.
const SPEED = /^ ?(?:per|\/|an?) ?(?:second|min|minute|hour|day)\b/iu;
const MINIMUM_AFTER = /^[ ,([-]{0,3}(?:min(?:imum)?|or (?:more|longer|greater|above)|and (?:up|above)|at least)\b/iu;
const MINIMUM_BEFORE =
  /(?:\bat least|\bmin(?:imum)?\.?(?: (?:length|characters?|words?|count|required|requirement)){0,2}(?: (?:of|is))?|\b(?:no|not) (?:under|(?:less|fewer|shorter) than))[ :=(-]{0,3}$/iu;
const MAXIMUM_AFTER =
  /^[ ,([-]{0,3}(?:or (?:less|fewer|under|below|shorter)|and under|(?:is (?:the |our )?)?(?:max(?:imum)?|limit)|at most|tops|only|allowed|permitted|remaining|left)\b/iu;
const MAXIMUM_BEFORE = new RegExp(`(?:${[
  "\\bmax(?:imum)?\\.?(?: [a-z]+){0,3}",
  "\\blimit(?:ed|s)?(?:(?: [a-z'’]+){0,4} (?:is|of|to|at))?",
  "\\b(?:keep|restrict)(?: [a-z'’]+){1,4} to",
  "\\bup to|\\bat most|\\bwithin|≤|<=",
  "(?:\\b(?:no|not|never|cannot|without)|n['’]t)(?: [a-z]+){0,3} (?:exceed|exceeding|over|above|beyond|(?:more|longer|greater) than)",
  // A live counter: "0/200 characters".
  "\\b0 ?(?:\\/|of|out of)"
].join("|")})(?: an?)?[ :=(-]{0,3}$`, "iu");
// Plain also for a few: "Keep it within 80 characters", and "Describe yourself in 5 words." at the end.
const KEEP_BEFORE = /(?:^|[.:;([?!–—-] ?|\bplease )keep(?: [a-z'’]+){1,4} (?:within|under|below)(?: an?)? ?$/iu;
const IN_FEW_BEFORE = /\bin(?: (?:under|(?:less|fewer) than))? ?$/iu;
// The looser wordings, where they open their own phrase: "Up to 50 characters", "Tagline (within 60 characters)".
const LOOSE_BEFORE = /(?:\blimited(?: [a-z'’]+){0,4}|\bup to|\bwithin)(?: an?)?[ :=(-]{0,3}$/iu;
const LOOSE_ALONE = /(?:^|[.:;([?!–—]) ?(?:limited to|up to|within)(?: an?)?[ :=(-]{0,3}$/iu;
const UNDER_BEFORE = /(?:\b(?:under|below|(?:less|fewer|shorter) than)|<)(?: an?)?[ (]{0,2}$/iu;
const IN_BEFORE = /\bin ?$/iu;
// The mention stands on its own: "(200 characters)", "Headline: 60 characters", or "What did you build? 200 characters."
const ALONE_BEFORE = /(?:^|[([?!:–—-]|(?<!\bapprox|\bca)\.) ?$/iu;
const ALONE_AFTER = /^ ?(?:$|[)\].;])/u;

const isWords = (unit: string) => /^w/iu.test(unit);

function count(value: string) {
  return Number(value.replaceAll(",", ""));
}

function limitAt(text: string, match: RegExpMatchArray): number | null {
  const [mention, low, separator, high, max, unit] = match;
  const value = count(high!);
  const end = match.index! + mention.length;
  const after = text.slice(end, end + AROUND).replace(SPACES_NOTE, "");
  const textBefore = (at: number) => text.slice(Math.max(0, at - AROUND), at);
  let before = textBefore(match.index!);
  if (SPEED.test(after)) return null;
  if (max) return value;
  if (MINIMUM_AFTER.test(after)) return null;
  const alone = ALONE_BEFORE.test(before) && ALONE_AFTER.test(after);
  if (value < FEW[isWords(unit!) ? "words" : "characters"]) {
    if (MINIMUM_BEFORE.test(before)) return null;
    if (KEEP_BEFORE.test(before) || (IN_FEW_BEFORE.test(before) && ALONE_AFTER.test(after))) return UNDER_BEFORE.test(before) ? value - 1 : value;
    return alone || MAXIMUM_AFTER.test(after) || LOOSE_ALONE.test(before) ||
      (MAXIMUM_BEFORE.test(before) && !LOOSE_BEFORE.test(before)) ? value : null;
  }
  if (low) {
    if (count(low) < value && (separator!.toLowerCase() !== "and" || /\bbetween ?$/iu.test(before))) return value;
    before = textBefore(end - mention.length + mention.indexOf(high!, low.length));
  }
  if (MINIMUM_BEFORE.test(before)) return null;
  if (UNDER_BEFORE.test(before)) return value - 1;
  const stated = MAXIMUM_BEFORE.test(before) || MAXIMUM_AFTER.test(after) ||
    (IN_BEFORE.test(before) && /s$/iu.test(unit!)) ||
    alone;
  return stated ? value : null;
}

// The smallest limit the text states, in characters and in words.
export function statedLimit(value: string | null | undefined): AnswerLimit {
  const text = value?.replace(/\s/gu, " ").replace(/\(s\)/giu, "s") ?? "";
  const limits = { characters: null as number | null, words: null as number | null };
  const add = (unit: string, limit: number | null) => {
    if (limit === null || limit < 1) return;
    const key = isWords(unit) ? "words" : "characters";
    limits[key] = Math.min(limits[key] ?? limit, limit);
  };
  for (const match of text.matchAll(MENTION)) add(match[5]!, limitAt(text, match));
  for (const match of text.matchAll(LABELLED)) add((match[1] ?? match[2])!, count(match[3]!));
  return limits;
}

export function countWords(text: string) {
  return text.split(/\s+/u).filter(Boolean).length;
}

export function fitsAnswerLimit(answer: string, limit: AnswerLimit) {
  return (limit.characters === null || answer.length <= limit.characters) &&
    (limit.words === null || countWords(answer) <= limit.words);
}
