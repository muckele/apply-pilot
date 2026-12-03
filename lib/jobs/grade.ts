export type GradeLetter = "A" | "B" | "C" | "D";

export const GRADE_EXPLANATION = "Apply Pilot's grade of how well your résumé fits this job. Not the employer's.";

/** The lowest fit of each grade (D036 item 4): A from 85, B from 70, C from 55, D below. */
export const GRADE_MINIMUM = { A: 85, B: 70, C: 55 } as const;

/** A from 85, B from 70, C from 55, D below. Anything but an integer 0-100 gives null. */
export function gradeLetter(score: number | null | undefined): GradeLetter | null {
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 100) return null;
  if (score >= GRADE_MINIMUM.A) return "A";
  if (score >= GRADE_MINIMUM.B) return "B";
  if (score >= GRADE_MINIMUM.C) return "C";
  return "D";
}

// D040: Fill works on A and B matches. What a B says, and D037's message for a C or D.
export const B_GRADE_NOTE = "A stretch, but you can apply. Fill works on A and B matches.";
export const NOT_A_GOOD_FIT = "This may not be a good fit. Let's look at other jobs.";
