// QA-1 (D039): a saved work-authorization or sponsorship answer is about one country. Fill uses it
// only for a form question about the same country, or where one side names no country. Plain
// string matching; nothing here is AI and nothing leaves the server.

type Phrase = readonly string[];

const COUNTRY_PHRASES: ReadonlyArray<readonly [string, readonly Phrase[]]> = [
  ["US", [["united", "states"], ["usa"], ["u", "s", "a"], ["u", "s"]]],
  ["GB", [["united", "kingdom"], ["uk"], ["u", "k"], ["great", "britain"], ["britain"], ["england"], ["scotland"], ["wales"]]],
  ["EU", [["european", "union"], ["eu"]]],
  ["EEA", [["european", "economic", "area"], ["eea"]]],
  ["CA", [["canada"]]],
  ["MX", [["mexico"]]],
  ["BR", [["brazil"]]],
  ["AR", [["argentina"]]],
  ["CL", [["chile"]]],
  ["CO", [["colombia"]]],
  ["PE", [["peru"]]],
  ["CR", [["costa", "rica"]]],
  ["PR", [["puerto", "rico"]]],
  ["IE", [["ireland"]]],
  ["DE", [["germany"]]],
  ["FR", [["france"]]],
  ["ES", [["spain"]]],
  ["PT", [["portugal"]]],
  ["IT", [["italy"]]],
  ["NL", [["netherlands"]]],
  ["BE", [["belgium"]]],
  ["LU", [["luxembourg"]]],
  ["CH", [["switzerland"]]],
  ["AT", [["austria"]]],
  ["SE", [["sweden"]]],
  ["NO", [["norway"]]],
  ["DK", [["denmark"]]],
  ["FI", [["finland"]]],
  ["IS", [["iceland"]]],
  ["EE", [["estonia"]]],
  ["LV", [["latvia"]]],
  ["LT", [["lithuania"]]],
  ["PL", [["poland"]]],
  ["CZ", [["czech", "republic"], ["czechia"]]],
  ["RO", [["romania"]]],
  ["HU", [["hungary"]]],
  ["GR", [["greece"]]],
  ["UA", [["ukraine"]]],
  ["TR", [["turkey"], ["türkiye"]]],
  ["IL", [["israel"]]],
  ["AE", [["united", "arab", "emirates"], ["uae"]]],
  ["SA", [["saudi", "arabia"]]],
  ["EG", [["egypt"]]],
  ["MA", [["morocco"]]],
  ["NG", [["nigeria"]]],
  ["GH", [["ghana"]]],
  ["KE", [["kenya"]]],
  ["ZA", [["south", "africa"]]],
  ["IN", [["india"]]],
  ["PK", [["pakistan"]]],
  ["BD", [["bangladesh"]]],
  ["LK", [["sri", "lanka"]]],
  ["SG", [["singapore"]]],
  ["MY", [["malaysia"]]],
  ["ID", [["indonesia"]]],
  ["PH", [["philippines"]]],
  ["VN", [["vietnam"], ["viet", "nam"]]],
  ["TH", [["thailand"]]],
  ["JP", [["japan"]]],
  ["KR", [["south", "korea"], ["korea"]]],
  ["CN", [["china"]]],
  ["HK", [["hong", "kong"]]],
  ["TW", [["taiwan"]]],
  ["AU", [["australia"]]],
  ["NZ", [["new", "zealand"]]]
];

// "US" is also the pronoun ("work for us"). It names the country only after these words.
const US_PRONOUN_COUNTRY_PREFIXES = new Set(["the", "in", "within", "across", "outside", "inside"]);

function tokens(value: string): string[] {
  return value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function containsPhrase(words: readonly string[], phrase: Phrase): boolean {
  for (let start = 0; start + phrase.length <= words.length; start += 1) {
    if (phrase.every((word, offset) => words[start + offset] === word)) return true;
  }
  return false;
}

export function extractQuestionJurisdictions(question: string): readonly string[] {
  const words = tokens(question);
  const found = new Set<string>();
  for (const [code, phrases] of COUNTRY_PHRASES) {
    if (phrases.some((phrase) => containsPhrase(words, phrase))) found.add(code);
  }
  if (words.some((word, index) => word === "us" && US_PRONOUN_COUNTRY_PREFIXES.has(words[index - 1] ?? ""))) {
    found.add("US");
  }
  return [...found].sort();
}

function sameCountries(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((code, index) => code === right[index]);
}

// Saved answers naming exactly the form question's countries come first. Otherwise a saved answer
// applies only where one side names no country. A saved answer for another country never applies.
export function selectJurisdictionMatches<T extends Readonly<{ question: string }>>(
  fieldQuestion: string,
  candidates: readonly T[]
): T[] {
  const wanted = extractQuestionJurisdictions(fieldQuestion);
  const named = candidates.map((candidate) => ({ candidate, countries: extractQuestionJurisdictions(candidate.question) }));
  const exact = named.filter(({ countries }) => sameCountries(countries, wanted));
  if (exact.length > 0) return exact.map(({ candidate }) => candidate);
  return named
    .filter(({ countries }) => countries.length === 0 || wanted.length === 0)
    .map(({ candidate }) => candidate);
}
