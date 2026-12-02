import type { ExperienceLevel } from "@/lib/sign-up/answers";
import { normalizeText } from "@/lib/normalize";

/**
 * The "help me build it" branch: the person's own answers laid out as plain résumé text, which
 * then goes through the same master-résumé parse and truth checks as an upload. Nothing here adds
 * a word the person didn't type, apart from the section headings and "Present".
 */

export type BuilderJob = { title: string; company: string; start: string; end: string; current: boolean; did: string };
export type BuilderEducation = { school: string; credential: string; year: string };
export type ResumeBuilderAnswers = {
  name?: string;
  email?: string;
  jobs: BuilderJob[];
  education?: BuilderEducation | null;
  skills: string[];
};

const clean = (value: string | undefined | null) => (value ?? "").trim();

function jobBlock(job: BuilderJob): string[] {
  const heading = [clean(job.title), clean(job.company)].filter(Boolean).join(", ");
  const start = clean(job.start);
  const end = job.current ? "Present" : clean(job.end);
  const dates = start && end ? `${start} – ${end}` : start || (job.current ? "" : end);
  const did = clean(job.did)
    .split("\n")
    .map((line) => line.trim().replace(/^[•*-]\s*/u, ""))
    .filter(Boolean)
    .map((line) => `• ${line}`);
  return [heading, dates, ...did].filter(Boolean);
}

export function composeResumeText(answers: ResumeBuilderAnswers): string {
  const sections: string[][] = [];
  const header = [clean(answers.name), clean(answers.email)].filter(Boolean);
  if (header.length) sections.push(header);
  const jobs = answers.jobs.map(jobBlock).filter((block) => block.length);
  if (jobs.length) sections.push(["Experience", ...jobs.flatMap((block, index) => (index ? ["", ...block] : block))]);
  const education = answers.education;
  if (education) {
    const lines = [[clean(education.credential), clean(education.school)].filter(Boolean).join(", "), clean(education.year)].filter(Boolean);
    if (lines.length) sections.push(["Education", ...lines]);
  }
  const skills = answers.skills.map(clean).filter(Boolean);
  if (skills.length) sections.push(["Skills", skills.join(", ")]);
  return sections.map((lines) => lines.join("\n")).join("\n\n");
}

export const SKILL_VOCABULARY = [
  "Excel",
  "Google Sheets",
  "Microsoft Office",
  "PowerPoint",
  "SQL",
  "Python",
  "JavaScript",
  "Tableau",
  "Salesforce",
  "HubSpot",
  "QuickBooks",
  "Figma",
  "Canva",
  "Photoshop",
  "Customer service",
  "Sales",
  "Social media",
  "Marketing",
  "Data analysis",
  "Project management",
  "Scheduling",
  "Cash handling",
  "Inventory",
  "Bookkeeping",
  "Event planning",
  "Writing",
  "Editing",
  "Research"
] as const;

/** Skill chips the person's own words already name. Nothing is suggested that they didn't write. */
export function suggestSkills(texts: readonly string[], vocabulary: readonly string[] = SKILL_VOCABULARY): string[] {
  const haystack = ` ${normalizeText(texts.join(" "))} `;
  return vocabulary.filter((skill) => haystack.includes(` ${normalizeText(skill)} `));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthIndex(value: string | null | undefined, now: Date, allowPresent: boolean): number | null {
  const text = clean(value).toLowerCase();
  if (!text) return null;
  if (allowPresent && /\b(present|current|now|today)\b/u.test(text)) return now.getUTCFullYear() * 12 + now.getUTCMonth();
  const year = text.match(/\b(19|20)\d{2}\b/u);
  if (!year) return null;
  const named = MONTHS.findIndex((month) => text.includes(month));
  const numeric = text.match(/\b(0?[1-9]|1[0-2])[/.-](19|20)\d{2}\b/u);
  const month = named >= 0 ? named : numeric ? Number(numeric[1]) - 1 : 0;
  return Number(year[0]) * 12 + month;
}

/** Years worked, from a parsed résumé's work history, counting overlapping jobs once. */
export function yearsFromWorkHistory(workHistory: unknown, now: Date): number | null {
  if (!Array.isArray(workHistory)) return null;
  const spans: Array<[number, number]> = [];
  for (const item of workHistory) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const start = monthIndex(record.startDate as string, now, false);
    const end = monthIndex(record.endDate as string, now, true);
    if (start === null || end === null || end < start) continue;
    spans.push([start, end]);
  }
  if (!spans.length) return null;
  spans.sort((left, right) => left[0] - right[0]);
  let months = 0;
  let [currentStart, currentEnd] = spans[0];
  for (const [start, end] of spans.slice(1)) {
    if (start <= currentEnd) {
      currentEnd = Math.max(currentEnd, end);
    } else {
      months += currentEnd - currentStart;
      [currentStart, currentEnd] = [start, end];
    }
  }
  months += currentEnd - currentStart;
  return Math.floor(months / 12);
}

export function levelForYears(years: number): ExperienceLevel {
  if (years < 1) return "ENTRY";
  if (years <= 2) return "JUNIOR";
  if (years <= 4) return "MID";
  if (years <= 8) return "SENIOR";
  return "LEAD";
}
