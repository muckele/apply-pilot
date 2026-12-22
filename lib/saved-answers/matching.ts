import { typedSentences } from "@/lib/ai/must-have-lines";
import { parseSkills, SAVED_SKILL_MAX_CHARACTERS } from "@/lib/application-answers";
import { hasEvidenceNegationCue } from "@/lib/evidence-negation";
import { detectTechStack } from "@/lib/job-sources/utils";

// Saved answers (D041): what the user wrote about an experience once, kept in their Answer Vault
// (category EXPERIENCE) with the skills it shows, so a later job doesn't ask again. This module only
// decides which answer fits which requirement. Plain code: no AI, no database.

export const SAVED_QUESTION_MAX_CHARACTERS = 300;

export type SavedExperienceAnswer = Readonly<{
  id: string;
  question: string;
  answer: string;
  skills: readonly string[];
  updatedAt: string;
}>;

export type AskedRequirement = Readonly<{ requirement: string; missingKeywords: readonly string[] }>;

function oneLine(value: string) {
  return value.replace(/\s+/gu, " ").trim();
}

function positionOf(text: string, skill: string) {
  // "C" is not "C++" or "C#", and "Java" is not "JavaScript". One letter, or Go, is often part of a
  // longer name: "C-level", "R&D", "Go-to-market". "AI-powered" does name AI.
  const escaped = skill.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const joined = /^(?:.|go)$/iu.test(skill) ? "&-" : "";
  return text.search(new RegExp(`(?<![\\p{L}\\p{N}${joined}])${escaped}(?![\\p{L}\\p{N}+#${joined}])`, "u"));
}

const namedAt = (text: string, skill: string) => positionOf(text, skill) >= 0;

// "I ran Salesforce but never used HubSpot", "HubSpot instead of Salesforce", "HubSpot: none": naming
// a skill to say no to it.
function saysNoTo(line: string, skill: string) {
  // "no-shows" and "zero-downtime" are words of their own.
  return line.replace(/\b(?:no|non|zero)-(?=\p{L})/gu, "").split(/[.;\n]\s|\bbut\b/u).some((part) => {
    const at = positionOf(part, skill);
    return at >= 0 && (hasEvidenceNegationCue(part.slice(0, at)) || /\b(?:instead\s+of|rather\s+than|other\s+than)\s+(?:\S+\s+)?$/iu.test(part.slice(0, at)) || /^[\s:–—-]*(?:no|none|not|never)\b/u.test(part.slice(at + skill.length)));
  });
}

// Whether the text names the skill as a whole word. A skill with a capital letter needs its
// capitals: "Excel" is not "excel at", "Go" is not "go".
export function namesSkill(text: string, skill: string) {
  const wanted = oneLine(skill);
  if (!wanted) return false;
  return /\p{Lu}/u.test(wanted) ? namedAt(text, wanted) : namedAt(text.toLocaleLowerCase(), wanted.toLocaleLowerCase());
}

// Product names that are also ordinary words: only with their capitals is the line about the product
// ("Built it in Express", not "I express ideas well"). Any other name may be typed in lower case.
const ORDINARY_WORDS = new Set(
  "access airtable angular base box chef confluence drift excel express flask gong go harvest intercom linear make monday next notion outreach puppet react rest ruby rust segment slack snowflake spark spring square stripe swift teams unity word zoom".split(" ")
);

// Whether a line the user wrote names a skill as one they have.
export function showsSkill(line: string, skill: string) {
  const wanted = oneLine(skill).toLocaleLowerCase();
  if (!wanted || (ORDINARY_WORDS.has(wanted) && !namesSkill(line, skill))) return false;
  const typed = line.toLocaleLowerCase().replace(/’/gu, "'");
  return namedAt(typed, wanted) && !saysNoTo(typed, wanted);
}

export const foldText = (text: string) => oneLine(text).toLocaleLowerCase();

// Whether a text has all of another in it, as whole words. Case and spacing don't count.
export function holdsText(text: string, part: string) {
  const wanted = foldText(part);
  return Boolean(wanted) && namedAt(foldText(text), wanted);
}

// The vault's question for a line: the requirement it answers, cut at a word when it is very long.
export function savedQuestion(requirement: string) {
  const text = oneLine(requirement);
  if (text.length <= SAVED_QUESTION_MAX_CHARACTERS) return text;
  return text.slice(0, SAVED_QUESTION_MAX_CHARACTERS + 1).replace(/\s+\S*$/u, "").slice(0, SAVED_QUESTION_MAX_CHARACTERS);
}

const asSkills = (names: readonly string[]) => parseSkills(names.filter((skill) =>
  /\p{L}/u.test(skill) && !/\d\s*\+|\byears?\b|\byrs?\b/iu.test(skill) && oneLine(skill).length <= SAVED_SKILL_MAX_CHARACTERS));

// The skills a new line is saved under: those the requirement asks for and the line names. A line
// that names none of them ("Managed 3,000 accounts in it") takes the only skill the score missed, and
// no skill when it missed several: one posting listing Salesforce and HubSpot doesn't make a
// Salesforce line HubSpot experience. A skill the line says no to is never one of them.
export function skillsFor(line: string, asked: AskedRequirement) {
  const missed = asSkills(asked.missingKeywords);
  // detectTechStack also finds names inside words: "REST" in "interest".
  const wanted = asSkills([...missed, ...detectTechStack(asked.requirement).filter((skill) => namesSkill(asked.requirement, skill))]);
  const typed = line.toLocaleLowerCase();
  const only = missed.length === 1 && wanted.length === 1 && !hasEvidenceNegationCue(typed.replace(/’/gu, "'")) && !namedAt(typed, missed[0]!.toLocaleLowerCase());
  return only ? missed : wanted.filter((skill) => showsSkill(line, skill));
}

function sameQuestion(saved: SavedExperienceAnswer, asked: AskedRequirement) {
  return foldText(saved.question) === foldText(savedQuestion(asked.requirement));
}

// `same`: given for this very requirement. `sure`: that, or it names a skill the requirement asks for,
// so what the user confirmed once is what this job asks. An answer that only carries the skill as a
// tag still comes back, but the user confirms it again. So does one for a skill that is also an
// ordinary word, because the requirement may mean the word ("Access control", "Make cold calls").
export type MatchedAnswer = SavedExperienceAnswer & Readonly<{ same: boolean; sure: boolean }>;

// The best saved answer for each requirement, or null: the one given for the same requirement, then
// one the user needn't confirm again, then the one with the most matching skills, then the newest.
// Each answer is used once.
export function matchSavedAnswers(
  asked: readonly AskedRequirement[],
  saved: readonly SavedExperienceAnswer[]
): Array<MatchedAnswer | null> {
  const fits = asked.flatMap((requirement, index) => {
    const text = [requirement.requirement, ...requirement.missingKeywords].join("\n");
    return saved.flatMap((entry) => {
      const same = sameQuestion(entry, requirement);
      const skills = entry.skills.filter((skill) => namesSkill(text, skill));
      const sure = same || skills.some((skill) => !ORDINARY_WORDS.has(foldText(skill)) && showsSkill(entry.answer, skill));
      return same || skills.length ? [{ index, entry: { ...entry, same, sure }, skills: skills.length }] : [];
    });
  }).sort((left, right) =>
    Number(right.entry.same) - Number(left.entry.same) ||
    Number(right.entry.sure) - Number(left.entry.sure) ||
    right.skills - left.skills ||
    right.entry.updatedAt.localeCompare(left.entry.updatedAt) ||
    left.index - right.index);
  const found: Array<MatchedAnswer | null> = asked.map(() => null);
  const used = new Set<string>();
  for (const { index, entry } of fits) {
    if (found[index] || used.has(entry.id)) continue;
    found[index] = entry;
    used.add(entry.id);
  }
  return found;
}

// A saved answer in a box with a limit: its first whole sentences, never cut inside one. Null when
// not even the first sentence fits.
export function fitWholeSentences(answer: string, maxCharacters: number): { text: string; shortened: boolean } | null {
  const sentences = typedSentences(answer).map(oneLine);
  const kept = [...sentences];
  while (kept.length && kept.join(" ").length > maxCharacters) kept.pop();
  return kept.length ? { text: kept.join(" "), shortened: kept.length < sentences.length } : null;
}
