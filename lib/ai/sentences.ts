// The one way the documents cut text into sentences: the fact catalog, the truth checks, the letter's
// grouping and the résumé's lines must all cut in the same places.
//
// Live bug, 2026-12-22: the built-in splitter ends a sentence at any full stop with a capital after it,
// so "At St. Example's Clinic, I trained 12 nurses." was two facts, "At St." and "Example's Clinic, …".
// The catalog lists equal facts once, so another line's "At St." was dropped or moved to another job,
// and a résumé could hold "Example's Clinic." alone. The pieces of such a name are now put back together.
//
// A wrong join is worse than a wrong cut: a claim may mix the words of one sentence, so "Cared for 25
// patients with MS. Trained 12 aides." read as one would allow "Trained 25 patients with MS." So a piece
// goes on only when it can't end there: "at St.", "a U.S.", or "While at Example Inc." before "I". What comes
// after is no proof, since "for U.S." may go on as "Example Bank for 2 years." or "Team Lead for 2 years."
// The one exception is a short list of names no sentence opens with, such as "the U.S. Army". In doubt the
// text stays cut, as it always was, and text with none of these abbreviations is cut exactly as before.
// Only the two pieces decide, never the sentence before them: the catalog reads a saved line alone and the
// letter reads it after another sentence, and a line cut in two ways would drop out of the letter.

const builtIn = new Intl.Segmenter("en", { granularity: "sentence" });

const BEFORE_A_NAME = "St|Ste|Mt|Ft|Dr|Mr|Mrs|Ms|Sr|Jr";
const AFTER_A_COMPANY = "Inc|Corp|Co|Ltd";
const NAME_STOPS = new RegExp(`(?<![\\p{L}\\p{N}])(?:${BEFORE_A_NAME}|${AFTER_A_COMPANY}|(?:\\p{Lu}\\.)*\\p{Lu})\\.(?=[\\s,]|$)`, "gu");
// The text with "'" for each full stop in such a name, as long as before, for patterns that end at a full stop.
export const hideNameStops = (text: string) => text.replace(NAME_STOPS, (name) => name.replaceAll(".", "'"));

// Not the surnames that look like one: "Dr. Reed".
export const PAST_VERBS = "(?!(?:ahmed|alfred|creed|fred|jared|mohammed|reed|saeed|syed|ted|wilfred|winifred)(?!\\p{L}))\\p{L}+ed|" +
  "began|bought|brought|built|cut|did|drew|drove|dug|fed|flew|found|gave|got|grew|held|kept|led|made|met|oversaw|paid|put|ran|rebuilt|rode|sent|set|sold|spent|spoke|swept|taught|took|won|wore|wrote";
const VERB = new RegExp(`^(?:${PAST_VERBS}|` +
  "advise|analyze|answer|assist|audit|automate|bill|book|build|buy|call|care|check|clean|close|coach|collaborate|configure|consult|cook|coordinate|create|debug|deliver|design|develop|document|drive|earn|enter|file|fix|give|grow|" +
  "guide|handle|haul|help|hire|hold|implement|improve|inspect|install|investigate|keep|lead|load|maintain|make|manage|mentor|monitor|move|negotiate|onboard|operate|order|organize|oversee|own|pack|partner|plan|prepare|present|process|" +
  "provide|reduce|repair|reproduce|resolve|respond|review|run|schedule|sell|serve|service|ship|speak|supervise|support|take|teach|test|track|train|translate|troubleshoot|use|wire|work|write)$", "iu");
// "Co-led" and "Cross-trained" too.
const isVerb = (word: string) => !/['’]s\P{L}*$/iu.test(word) && VERB.test(word.replace(/^.*-(?=\p{L})|^\P{L}+/u, "").replace(/\P{L}+$/u, ""));
// Words that may stand before a name inside a sentence.
const BEFORE = /^(?:after|and|as|at|before|but|by|for|from|in|joined|left|near|of|on|or|then|to|under|until|when|while|with)$/iu;
// Words that open a sentence and never go on with a name.
const OPENS_A_SENTENCE = /^(?:a|about|after|all|also|although|an|and|as|at|because|before|both|but|by|currently|during|each|every|finally|for|from|he|her|his|however|i|if|in|it|its|later|many|most|my|no|now|on|once|our|over|previously|recently|she|since|so|some|that|the|their|then|there|these|they|this|those|through|to|today|under|until|we|when|where|while|with|within|without|you|your)$/iu;

// What may follow a name inside its sentence. "U.S. Army veteran with …" and "U.S. Navy contracts grew …" are new
// sentences. The catalog also cuts a line before "and led" or "then led", and the name must be cut the same
// there as in "… the U.S. Army." alone, or the first part of the line has no source in the letter.
const GOES_ON = "(?=\\s*(?:$|[^\\p{L}\\p{N}\\s'’])|\\s+(?:\\d|(?:after|also|as|at|before|but|by|during|for|from|in|on|plus|since|then|to|until|when|where|which|while|who|with|I)\\b|" +
  `(?:and|or)\\s+(?:(?:also|later|then|\\p{Ll}+ly)\\s+)*(?:${PAST_VERBS}|I)\\b))`;
const AFTER_US = new RegExp("^(?:Air Force|Army|Coast Guard|Government|Marine Corps|Marines|Navy|Postal Service|" +
  `Department of (?:(?:and|of|the|\\p{Lu}\\p{L}+)\\s+)*\\p{Lu}\\p{L}+)${GOES_ON}`, "u");
// After "Example Co.", unless "Inc." is the magazine.
const LIMITED = /^(?:Ltd|Inc(?!\.?\s+(?:5000?|featured|listed|magazine|named|ranked)\b))(?!\p{L})/u;
// "Example Inc. (Riverton)", "Example Inc. (2019 – 2021)".
const IN_BRACKETS = /^\((?:(?:[\p{Lu}\p{N}][^\s().]*|&|and|of|the|–|-)(?:\s+(?=[^\s)])|(?=\))))+\)(?!\s*(?!I\s)\p{Lu})/u;
// "At Example Inc.", "In 2021 at Example, Inc.", "While I worked at Example Inc.": before "I", its sentence has
// only begun. "Since 2019, Support Lead at Example Inc." can end, and so can "During my degree I worked at
// Example Inc.", so no job title fits, and no more words than such an opening needs.
const NOT_WHO = "(?!(?:I|he|it|she|they|we|you)\\s)", OPENING_WORD = `${NOT_WHO}(?!(?:${PAST_VERBS})\\s)[^\\s,;.]+\\s+`;
const ONLY_BEGUN = new RegExp(`^(?:[Ii]n the U\\.S\\.|(?:[Ww]h(?:en|ile)\\s+I\\s+(?:${NOT_WHO}[^\\s,;.]+\\s+){1,3}|(?:[Ww]hile|[Aa]s an?|[Dd]uring my)\\s+(?:${OPENING_WORD}){0,3}|` +
  "(?:[Ff]or|[Ff]rom|[Ii]n|[Ss]ince|[Uu]ntil)(?:\\s+(?:\\d+|to|until|months?|years?))+,?\\s+)?" +
  "(?:[Aa]t|[Ff]or|[Ww]ith)\\s+(?:(?:&|and|of|the|(?!I\\s)[\\p{Lu}\\p{N}][^\\s,]*)\\s+)*(?!I\\s)[\\p{Lu}\\p{N}][^\\s,]*(?:,|\\s+&)?\\s+(?:Inc|Corp|Co|Ltd)\\.)$", "u");

// "120,000 Sq. Ft.", "Example Jr. Dr." and "on M.L.K. Dr.": "Ft." and "Dr." belong to what is before them and open no name.
const TWO_STOPS = /(?<!\p{L})(?:(?:[Bb]d|[Cc]u|[Ll]in|[Ss]q)\.\s+Ft|(?:[JS]r\.|on\s+(?:\p{Lu}\.){3})\s+(?:Dr|St))\.\s*$/u;

// Whether the text before a cut and the text after it are one sentence.
function goesOn(before: string, after: string) {
  if (/[\r\n]\s*$/u.test(before)) return false;
  const text = before.slice(before.lastIndexOf(";") + 1).trim().replace(/^[-*•▪◦–—]\s+/u, "");
  const words = text.split(/\s+/u);
  const last = words.at(-1)!.replace(/^[^\p{L}\p{N}]+/u, "");
  const initial = /^\p{Lu}\.$/u.test(last);
  if (/^\p{Lu}\p{Ll}\.\s*$/u.test(after) && TWO_STOPS.test(before + after)) return true;
  // The word before "St.", "U.S." or "J. P."; "|" parts a job's own line.
  const previous = (initial ? text.replace(/(?:(?:^|\s)\p{Lu}\.)+$/u, "").trim().split(/\s+/u) : words.slice(0, -1)).at(-1) ?? "";
  const at = /^at$/iu.test(previous);
  // "MS." and "MT." can be an illness, a degree or a state, so capitals are a title only in "AT ST. EXAMPLE'S".
  const title = new RegExp(`^(?:${BEFORE_A_NAME})\\.$`, "u").test(last) || (at && /^(?:st|mt|ft|dr)\.$/iu.test(last));
  const company = new RegExp(`^(?:${AFTER_A_COMPANY})\\.$`, "u").test(last);
  if (!title && !company && !initial && last !== "U.S.") return false;
  if (after.startsWith("(")) return company && IN_BRACKETS.test(after) && !isVerb(after.split(/[\s)]/u)[0]!);
  const next = /^[^\p{L}\p{N}]*(\p{Lu}[^\s]*)/u.exec(after)?.[1];
  if (!next) return false;
  if (/^I(?=[\s'’])/u.test(after) && ONLY_BEGUN.test(text)) return true;
  if (company) return last === "Co." && LIMITED.test(after);

  // "Dr. Sample hired me", but not "Idaho; Mt.", "SQL; R." or "Canada; Mexico; U.S."
  if (!previous && before.includes(";") && (!title || last === "Mt.")) return false;
  if (title && !previous) return true;
  if (OPENS_A_SENTENCE.test(next.replace(/\P{L}.*$/u, ""))) return false;
  if (at && words.length === 2) return true; // "At Mt. Cook Hospital"
  if (isVerb(next)) return false;
  // "I am good at C.", "I managed 40 accounts at X."
  if (at) return !/^[CRX]\.$/u.test(last) || words.at(-2) !== previous;
  if (title) {
    if (previous === "|" || /^Mrs?\.$/u.test(last)) return true;
    if (/^(?:Ms|[SJ]r)\.$/u.test(last)) return false;
    // "Mt." may be a state: "in Idaho and Mt."
    if (previous === "Mount" || (BEFORE.test(previous) && !(last === "Mt." && /^(?:and|from|in|of|or|to)$/iu.test(previous)))) return true;
    // "Nurse, St. Example's Clinic", but "Installed 14 pumps in Billings, Mt."
    if (/[^\p{L}\p{N}.'’]$/u.test(previous) || words.at(-1) !== last) return /^(?:St|Ste|Ft|Dr)\.$/u.test(last);
    // "assisted Dr. Sample", "Assisted Dr. Sample", but "on Cook St."
    return /^(?:St|Ste|Dr)\.$/u.test(last) && isVerb(previous) && (words.length === 2 || /^\p{Ll}/u.test(previous)) || (last === "Dr." && /^\p{Ll}+ing$/u.test(previous));
  }
  if (previous === "|") return /^[^|]*\|/u.test(after);
  if (initial) return false;
  // "U.S. Example Bank hired me", "a U.S. bank"
  return !previous || /^an?$/iu.test(previous) || (AFTER_US.test(after) && !/\b(?:across|around|outside|over|through|throughout|within)\s+(?:the\s+)?U\.S\.$/iu.test(text));
}

// Used like an Intl.Segmenter: each sentence, with the space after it, and where it starts.
export const sentenceSegmenter = {
  segment(text: string) {
    const sentences: Array<{ segment: string; index: number }> = [];
    for (const { segment, index } of builtIn.segment(text)) {
      const before = sentences.at(-1);
      if (before && goesOn(before.segment, segment)) before.segment += segment;
      else sentences.push({ segment, index });
    }
    return sentences;
  }
};
