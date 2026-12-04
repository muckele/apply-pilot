// QA-1 (D039): a saved work-authorization or sponsorship answer is about one country. Fill uses it
// only for a form question about the same country, or where one side names no country. Plain
// string matching; nothing here is AI and nothing leaves the server.

type Phrase = readonly string[];

const COUNTRY_PHRASES: ReadonlyArray<readonly [string, readonly Phrase[]]> = [
  ["US", [["united", "states"], ["united", "states", "of", "america"], ["usa"], ["u", "s", "a"], ["u", "s"]]],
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

// A location's places: what semicolons, slashes, bars, bullets, "or" and "and" separate. Each
// place's parts: what commas, brackets and a spaced dash separate.
const LOCATION_PLACE_SEPARATORS = /[;/|•·]|\s(?:or|and)\s/giu;
const LOCATION_PART_SEPARATORS = /[,()[\]]|\s[-–—]\s/gu;

// Words around a country in a location that say how, not where ("Remote US", "US-Remote",
// "Remote in the US", "Anywhere in the United States", "Hybrid in Canada").
const LOCATION_FILLER_WORDS = new Set([
  "remote", "remotely", "hybrid", "onsite", "on", "site", "office", "in", "the", "only", "based",
  "anywhere", "within", "across", "fully", "distributed", "virtual", "wfh"
]);

// The re-check's R3 (the owner's ruling, 2026-12-03): a part that is a US state or a Canadian
// province, by its postal code or its name, names that country ("San Francisco, CA" is the United
// States). Georgia is also a country, so its name alone names neither.
const US_STATE_CODES = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga", "hi", "id", "il", "in", "ia", "ks", "ky",
  "la", "me", "md", "ma", "mi", "mn", "ms", "mo", "mt", "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd",
  "oh", "ok", "or", "pa", "ri", "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy", "dc"
]);
const US_STATE_NAMES: readonly Phrase[] = [
  ["alabama"], ["alaska"], ["arizona"], ["arkansas"], ["california"], ["colorado"], ["connecticut"],
  ["delaware"], ["florida"], ["hawaii"], ["idaho"], ["illinois"], ["indiana"], ["iowa"], ["kansas"],
  ["kentucky"], ["louisiana"], ["maine"], ["maryland"], ["massachusetts"], ["michigan"], ["minnesota"],
  ["mississippi"], ["missouri"], ["montana"], ["nebraska"], ["nevada"], ["new", "hampshire"],
  ["new", "jersey"], ["new", "mexico"], ["new", "york"], ["north", "carolina"], ["north", "dakota"],
  ["ohio"], ["oklahoma"], ["oregon"], ["pennsylvania"], ["rhode", "island"], ["south", "carolina"],
  ["south", "dakota"], ["tennessee"], ["texas"], ["utah"], ["vermont"], ["virginia"], ["washington"],
  ["west", "virginia"], ["wisconsin"], ["wyoming"], ["district", "of", "columbia"], ["d", "c"],
  ["washington", "dc"], ["washington", "d", "c"]
];
const CA_PROVINCE_CODES = new Set(["ab", "bc", "mb", "nb", "nl", "ns", "nt", "nu", "on", "pe", "qc", "sk", "yt"]);
const CA_PROVINCE_NAMES: readonly Phrase[] = [
  ["alberta"], ["british", "columbia"], ["manitoba"], ["new", "brunswick"], ["newfoundland"],
  ["labrador"], ["nova", "scotia"], ["ontario"], ["prince", "edward", "island"], ["quebec"], ["québec"],
  ["saskatchewan"], ["northwest", "territories"], ["nunavut"], ["yukon"]
];

function samePhrase(words: readonly string[], phrase: Phrase): boolean {
  return phrase.length === words.length && phrase.every((word, index) => words[index] === word);
}

// The country a whole part's region is in: "US" for a US state, "CA" for a Canadian province, or null.
function partRegionCountry(words: readonly string[]): string | null {
  if (words.length === 1 && US_STATE_CODES.has(words[0])) return "US";
  if (words.length === 1 && CA_PROVINCE_CODES.has(words[0])) return "CA";
  if (US_STATE_NAMES.some((phrase) => samePhrase(words, phrase))) return "US";
  if (CA_PROVINCE_NAMES.some((phrase) => samePhrase(words, phrase))) return "CA";
  return null;
}

// The country one part of a location is, when the whole part is a country's name ("United States",
// "USA", "US", "UK", "Canada"), with only words like "remote" around it, or null.
function partCountry(words: readonly string[]): string | null {
  const place = words.filter((word) => !LOCATION_FILLER_WORDS.has(word));
  if (place.length === 0) return null;
  if (place.length === 1 && place[0] === "us") return "US";
  for (const [code, phrases] of COUNTRY_PHRASES) {
    if (phrases.some((phrase) => samePhrase(place, phrase))) return code;
  }
  return null;
}

// The country a whole text names ("United States", "USA", "UK", "Canada"), or null: the saved
// Country's code, for the phone's dial code (phone-line.ts).
export function namedCountry(value: string): string | null {
  return partCountry(tokens(value));
}

// A state or province code that is also an ISO 3166-1 country code (Israel's IL, Germany's DE,
// India's IN, Malta's MT, Slovakia's SK…) names neither (focused review 1 and its fix check): "Tel
// Aviv, IL" is not Illinois. That includes "CA" (Canada's code as well as California's): an earlier
// ruling read "San Francisco, CA" as the United States, but then "Toronto, CA" would take a saved
// US answer, so on 2026-12-04 CA joined this list. "San Francisco, California" still names the US.
const AMBIGUOUS_REGION_CODES = new Set([
  "al", "ar", "az", "ca", "co", "de", "ga", "id", "il", "in", "ky", "la", "ma", "md", "me", "mn", "mo", "ms", "mt",
  "nc", "ne", "pa", "sc", "sd", "tn", "va",
  "nl", "nu", "pe", "sk", "yt"
]);

function isAmbiguousRegionCode(words: readonly string[] | undefined): boolean {
  return words !== undefined && words.length === 1 && AMBIGUOUS_REGION_CODES.has(words[0]);
}

function regionCountry(words: readonly string[] | undefined): string | null {
  return words === undefined || isAmbiguousRegionCode(words) ? null : partRegionCountry(words);
}

// The countries one place of a location names (its whole parts, and names inside other parts), or
// null when the place is unclear. `byName` holds the countries a part names by their own name, and
// `ambiguousCodes` the codes that may be a region or a country ("ca", "il") that nothing in the
// place settled.
type PlaceCountries = Readonly<{ named: Set<string>; inside: Set<string>; byName: Set<string>; ambiguousCodes: readonly string[] }>;

function placeCountries(parts: readonly (readonly string[])[]): PlaceCountries | null {
  const named = new Set<string>();
  const inside = new Set<string>();
  // A code that may be a region or a country ("CA": California or Canada) is settled only by a
  // country's own name ("Chicago, IL, United States"), never by a region's name: "Ontario, CA" may
  // be Ontario, California, so it names no country.
  const byName = new Set<string>();
  const ambiguousCodes: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const words = parts[index];
    const region = regionCountry(words);
    if (region !== null) {
      named.add(region);
      continue;
    }
    if (isAmbiguousRegionCode(words)) {
      ambiguousCodes.push(words[0]);
      continue;
    }
    const country = partCountry(words);
    if (country !== null) {
      const next = parts[index + 1];
      const nextRegion = regionCountry(next);
      // A country right before another country's state ("Mexico, MO", "Australia, WA") is a town
      // or a foreign region: unclear (re-check R4, and its fix check). So is one right before a
      // code that may be another country's ("Peru, IN"), unless it is that country's own
      // ("Germany, DE", "Canada, ON").
      if (nextRegion !== null && nextRegion !== country) return null;
      if (isAmbiguousRegionCode(next) && next![0] !== country.toLowerCase()) return null;
      named.add(country);
      byName.add(country);
      continue;
    }
    for (const code of extractQuestionJurisdictions(words.join(" "))) inside.add(code);
    if (words.includes("us")) inside.add("US");
  }
  if (ambiguousCodes.length > 0 && byName.size === 0 && named.size > 0) return null;
  return { named, inside, byName, ambiguousCodes };
}

// Whether a code is one of a country's own states or provinces ("ca" and "ny" are the United
// States'; "sk" and "pe" are Canada's).
function isRegionCodeOf(code: string, country: string): boolean {
  return (country === "US" && US_STATE_CODES.has(code)) || (country === "CA" && CA_PROVINCE_CODES.has(code));
}

// The one country a job's location names ("United States", "Remote - US", "London, UK",
// "San Francisco, California", "Toronto, ON"), or null when it names none ("Remote") or more than one.
// - A country counts only as a whole part of the location (security review 1): "New South Wales"
//   and "Northern Ireland" name no country, and a part that holds another country's name inside it
//   makes the location too unclear to use. In a location, a bare "US" is the country, never the
//   pronoun.
// - A US state or Canadian province, by code or name, names its country (re-check R3), except a
//   code that is also a country's code (focused review 1).
// - A country right before another country's state or province ("Mexico, MO", "Australia, WA")
//   is unclear (re-check R4).
// - Several places ("New York, NY; London") must each name a country, all the same one. A place
//   whose only signal is a code that may be a region or a country ("San Francisco, CA") is settled
//   by another place that names the country by its own name, when the code is one of that
//   country's states or provinces: "San Francisco, CA • New York, NY • United States" is the United
//   States (production, 2026-12-04); "Toronto, CA • London, UK", "San Francisco, CA • Berlin, DE"
//   and "San Francisco, CA • New York, NY" name none.
export function jobLocationCountry(location: string | null): string | null {
  if (location === null) return null;
  const places = location
    .split(LOCATION_PLACE_SEPARATORS)
    .map((place) => place.split(LOCATION_PART_SEPARATORS).map(tokens).filter((words) => words.length > 0))
    .filter((parts) => parts.length > 0);
  const named = new Set<string>();
  const inside = new Set<string>();
  const byName = new Set<string>();
  // The codes of places that named nothing but such a code, for another place to settle.
  const unsettledCodes: string[] = [];
  for (const parts of places) {
    const found = placeCountries(parts);
    if (found === null) return null;
    if (places.length > 1 && found.named.size === 0) {
      if (found.ambiguousCodes.length === 0 || found.inside.size > 0) return null;
      unsettledCodes.push(...found.ambiguousCodes);
      continue;
    }
    for (const code of found.named) named.add(code);
    for (const code of found.inside) inside.add(code);
    for (const code of found.byName) byName.add(code);
  }
  if (named.size !== 1) return null;
  const [country] = [...named];
  if (unsettledCodes.length > 0 && !(byName.has(country) && unsettledCodes.every((code) => isRegionCodeOf(code, country)))) {
    return null;
  }
  return [...inside].every((code) => code === country) ? country : null;
}

export type JurisdictionContext = Readonly<{
  // The one country the job's location names (jobLocationCountry), if any.
  jobCountry?: string | null;
}>;

// Saved answers naming exactly the form question's countries come first. Otherwise a saved answer
// applies only where it names no country. A saved answer for another country never applies.
// A question about the job's own country that doesn't name it ("the country for which you
// applied") takes only the saved answer for the one country the job's location names; with none or
// more than one, nothing applies. A question that names no country at all is about the job's own
// country too when the job's location names one (security review 6): only that country's saved
// answer, or one that names no country, applies; another country's never does. When the job's
// country is unknown, such a question takes only a saved answer that names no country (re-check R3,
// the owner's ruling: QA-1's fallback to any one country's answer is gone).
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
  const exact = wanted.length === 0 ? [] : named.filter(({ countries }) => sameCountries(countries, wanted));
  if (exact.length > 0) return exact.map(({ candidate }) => candidate);
  return named
    .filter(({ countries }) => countries.length === 0)
    .map(({ candidate }) => candidate);
}
