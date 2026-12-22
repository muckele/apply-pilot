export const applicationAnswerCategories = [
  "GENERAL",
  "WORK_AUTHORIZATION",
  "AVAILABILITY",
  "COMPENSATION",
  "EXPERIENCE",
  "CONTACT",
  "LINKS",
  "EEO",
  "OTHER"
] as const;

export function formatApplicationAnswerCategory(value: string) {
  return value
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^\w/, (letter) => letter.toUpperCase());
}

// The skills an EXPERIENCE answer is saved under (D041).
export const SAVED_SKILL_MAX_CHARACTERS = 60;
export const SAVED_SKILLS_MAX = 12;

export function parseSkills(value: string | readonly string[]) {
  const seen = new Set<string>();
  return (typeof value === "string" ? value.split(/[,\n]/u) : value)
    .map((skill) => skill.replace(/\s+/gu, " ").trim())
    .filter((skill) => {
      const key = skill.toLocaleLowerCase();
      if (!skill || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, SAVED_SKILLS_MAX);
}
