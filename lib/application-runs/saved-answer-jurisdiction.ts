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

// A question about the job's own country that doesn't name it (the owner's Figma form on
// Greenhouse, 2026-12-03: "Are you authorized to work in the country for which you applied?").
const JOB_PLACES = ["job", "role", "position", "opening", "vacancy"] as const;
const JOB_COUNTRY_PHRASES: readonly Phrase[] = [
  ["country", "for", "which", "you", "applied"],
  ["country", "for", "which", "you", "are", "applying"],
  ["country", "you", "applied"],
  ["country", "you", "are", "applying"],
  ["country", "you", "re", "applying"],
  ["this", "country"],
  ...JOB_PLACES.flatMap((place): Phrase[] => [
    ["country", "where", "this", place],
    ["country", "where", "the", place],
    ["country", "in", "which", "this", place],
    ["country", "in", "which", "the", place],
    ["country", "of", "this", place],
    ["country", "of", "the", place]
  ])
];

export function refersToJobCountry(question: string): boolean {
  const words = tokens(question);
  return JOB_COUNTRY_PHRASES.some((phrase) => containsPhrase(words, phrase));
}

// The country one part of a location is, when the whole part is a country's name ("United States",
// "USA", "US", "UK", "Canada"), or null.
function partCountry(words: readonly string[]): string | null {
  if (words.length === 1 && words[0] === "us") return "US";
  for (const [code, phrases] of COUNTRY_PHRASES) {
    if (phrases.some((phrase) => phrase.length === words.length && phrase.every((word, index) => words[index] === word))) {
      return code;
    }
  }
  return null;
}

// A location's parts: what commas, semicolons, slashes, bars, bullets, brackets, a spaced dash, "or"
// and "and" separate.
const LOCATION_PART_SEPARATORS = /[,;/|•·()[\]]|\s[-–—]\s|\s(?:or|and)\s/giu;

// The one country a job's location names ("United States", "Remote - US", "London, UK"), or null
// when it names none ("San Francisco, CA", "Remote") or more than one. A country counts only as a
// whole part of the location (security review 1): "New Mexico", "New South Wales" and "Northern
// Ireland" name no country, and a part that holds another country's name inside it ("New Mexico,
// United States") makes the location too unclear to use. In a location, a bare "US" is the
// country, never the pronoun.
export function jobLocationCountry(location: string | null): string | null {
  if (location === null) return null;
  const whole = new Set<string>();
  const inside = new Set<string>();
  for (const part of location.split(LOCATION_PART_SEPARATORS)) {
    const words = tokens(part);
    if (words.length === 0) continue;
    const country = partCountry(words);
    if (country !== null) {
      whole.add(country);
      continue;
    }
    for (const code of extractQuestionJurisdictions(part)) inside.add(code);
  }
  if (whole.size !== 1) return null;
  const [country] = [...whole];
  return [...inside].every((code) => code === country) ? country : null;
}

export type JurisdictionContext = Readonly<{
  // The one country the job's location names (jobLocationCountry), if any.
  jobCountry?: string | null;
}>;

// Saved answers naming exactly the form question's countries come first. Otherwise a saved answer
// applies only where one side names no country. A saved answer for another country never applies.
// A question about the job's own country that doesn't name it ("the country for which you
// applied") takes only the saved answer for the one country the job's location names; with none or
// more than one, nothing applies. A question that names no country at all is about the job's own
// country too when the job's location names one (security review 6): only that country's saved
// answer, or one that names no country, applies; another country's never does.
export function selectJurisdictionMatches<T extends Readonly<{ question: string }>>(
  fieldQuestion: string,
  candidates: readonly T[],
  context: JurisdictionContext = {}
): T[] {
  const named = candidates.map((candidate) => ({ candidate, countries: extractQuestionJurisdictions(candidate.question) }));
  const asked = extractQuestionJurisdictions(fieldQuestion);
  const jobCountry = context.jobCountry ?? null;
  if (asked.length === 0 && refersToJobCountry(fieldQuestion)) {
    if (jobCountry === null) return [];
    return named
      .filter(({ countries }) => sameCountries(countries, [jobCountry]))
      .map(({ candidate }) => candidate);
  }
  const wanted = asked.length === 0 && jobCountry !== null ? [jobCountry] : asked;
  const exact = named.filter(({ countries }) => sameCountries(countries, wanted));
  if (exact.length > 0) return exact.map(({ candidate }) => candidate);
  return named
    .filter(({ countries }) => countries.length === 0 || wanted.length === 0)
    .map(({ candidate }) => candidate);
}
