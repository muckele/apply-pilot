import type { ApplicationDocumentPayload } from "@/lib/ai/application-document-claims";
import { buildApplicationDocumentFactCatalog } from "@/lib/ai/application-document-facts";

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
    factIds: facts.filter((fact) => refs.includes(fact.ref)).map((fact) => fact.factId)
  }));
  return `Must-have lines (job requirements only these owner-attested facts show): ${JSON.stringify(listed)}`;
}

const GENERIC = new Set(
  "a an the and or of to in for on at by with from as is are be experience experienced proven strong skill skills ability knowledge working years year plus preferred required".split(" ")
);
export function jobWords(value: string) {
  return value.toLocaleLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter((word) => word && !GENERIC.has(word))
    .map((word) => word.length > 4 ? word.replace(/(?:ing|ed|es|s)$/u, "") : word);
}

// Two saved lines often say the same thing ("ran 4 demos a day", "delivered 4 live demos a day").
// A line says nothing new when one or two shown lines together hold every number in it and nearly
// all of its words; a short line is judged against one line only, since its few words could be
// scattered across unrelated ones.
const REPEATED_SHARE = 0.85;
const SHORT_LINE_WORDS = 6;
export function saysNothingNew(text: string, shown: readonly string[]) {
  const words = [...new Set(jobWords(text))].filter((word) => word !== "i");
  const held = shown.map((line) => new Set(jobWords(line)));
  const repeats = (left: Set<string>, right: Set<string>) => {
    const found = words.filter((word) => left.has(word) || right.has(word));
    return found.length >= words.length * REPEATED_SHARE &&
      words.every((word) => !/\p{N}/u.test(word) || found.includes(word));
  };
  return held.some((left, index) =>
    (words.length < SHORT_LINE_WORDS ? [left] : held.slice(index)).some((right) => repeats(left, right)));
}
