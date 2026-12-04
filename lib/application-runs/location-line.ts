// Fix 3 (2026-12-03, the owner's Figma form on Greenhouse: "From where do you intend to work?",
// help "Please list city and state. (ie: San Francisco, CA)"). A location typed into a text field
// reads "City, ST": the applicant's saved Location line (sign-up's locationLine, "City, Region"),
// with a U.S. state's or D.C.'s full name shortened to its postal code when their saved country is
// the United States, and a Canadian province's or territory's when it is Canada (security review
// F3: "Tbilisi, Georgia" stays as saved). Anything else (a code already, another country, no
// saved country, a country alone) is typed exactly as saved. Nothing is invented.

const UNITED_STATES_NAMES = new Set(["united states", "united states of america", "usa", "us", "u.s.", "u.s.a."]);
const CANADA_NAMES = new Set(["canada"]);

const US_REGION_CODES: ReadonlyMap<string, string> = new Map([
  ["alabama", "AL"], ["alaska", "AK"], ["arizona", "AZ"], ["arkansas", "AR"], ["california", "CA"],
  ["colorado", "CO"], ["connecticut", "CT"], ["delaware", "DE"], ["florida", "FL"], ["georgia", "GA"],
  ["hawaii", "HI"], ["idaho", "ID"], ["illinois", "IL"], ["indiana", "IN"], ["iowa", "IA"],
  ["kansas", "KS"], ["kentucky", "KY"], ["louisiana", "LA"], ["maine", "ME"], ["maryland", "MD"],
  ["massachusetts", "MA"], ["michigan", "MI"], ["minnesota", "MN"], ["mississippi", "MS"],
  ["missouri", "MO"], ["montana", "MT"], ["nebraska", "NE"], ["nevada", "NV"], ["new hampshire", "NH"],
  ["new jersey", "NJ"], ["new mexico", "NM"], ["new york", "NY"], ["north carolina", "NC"],
  ["north dakota", "ND"], ["ohio", "OH"], ["oklahoma", "OK"], ["oregon", "OR"], ["pennsylvania", "PA"],
  ["rhode island", "RI"], ["south carolina", "SC"], ["south dakota", "SD"], ["tennessee", "TN"],
  ["texas", "TX"], ["utah", "UT"], ["vermont", "VT"], ["virginia", "VA"], ["washington", "WA"],
  ["west virginia", "WV"], ["wisconsin", "WI"], ["wyoming", "WY"], ["district of columbia", "DC"]
]);

const CANADA_REGION_CODES: ReadonlyMap<string, string> = new Map([
  ["alberta", "AB"], ["british columbia", "BC"], ["manitoba", "MB"], ["new brunswick", "NB"],
  ["newfoundland and labrador", "NL"], ["nova scotia", "NS"], ["northwest territories", "NT"],
  ["nunavut", "NU"], ["ontario", "ON"], ["prince edward island", "PE"], ["quebec", "QC"], ["québec", "QC"],
  ["saskatchewan", "SK"], ["yukon", "YT"]
]);

function comparable(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
}

export function cityAndRegionCode(savedLine: string, savedCountry: string | null): string {
  const country = savedCountry === null ? "" : comparable(savedCountry);
  const codes = UNITED_STATES_NAMES.has(country) ? US_REGION_CODES : CANADA_NAMES.has(country) ? CANADA_REGION_CODES : null;
  if (codes === null) return savedLine;
  const parts = savedLine.split(",").map((part) => part.trim());
  if (parts.length !== 2 || parts.some((part) => part.length === 0)) return savedLine;
  const [city, region] = parts;
  const code = codes.get(comparable(region));
  return code ? `${city}, ${code}` : savedLine;
}
