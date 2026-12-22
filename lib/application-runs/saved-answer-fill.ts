// What an extension Fill may type without the user's OK on each answer (QA-5, D039 decision 2).
// This is the one place to extend it. Session (companion) Fills never use it: they fill only what
// the user approved. Before asking it, fill-attempt.ts has already refused anything that isn't a
// proposable, non-sensitive answer from the current, unaltered packet, any question only the
// user can answer, and any field the user rejected anywhere in the run.
//
// The owner's rule (2026-12-02), for extension runs only:
// - SAVED_ANSWER: the user's own saved answers, i.e. their confirmed application details (D034)
//   and the sign-up's saved answers (QA-1, decision 1), from the Answer Vault, which only the
//   user writes. None of these families ever goes to AI. The vault's experience answers can
//   (D041: a line in step 2 of a job, or a fact for a written question that names their skill);
//   their family isn't listed below, so Fill never types them as saved.
// - WRITTEN_ANSWER: an AI-written answer that passed QA-3's truth checks, filled with its
//   "Written by Apply Pilot — check it" marker;
// - DOCUMENT: the run's own selected, approved résumé or cover letter, on a file field (QA-2c).
// Anything else waits for the user's own OK.

export type UnreviewedFillKind = "SAVED_ANSWER" | "WRITTEN_ANSWER" | "DOCUMENT";

// The Answer Vault families. Shared with the side panel, so the two agree.
export const SAVED_ANSWER_FILL_CLASSIFICATIONS: ReadonlySet<string> = new Set([
  "CONTACT",
  "PROFESSIONAL_LINK",
  "AVAILABILITY",
  "RELOCATION",
  "WORK_AUTHORIZATION",
  "SPONSORSHIP",
  "COMPENSATION",
  "DEMOGRAPHIC",
  "DISABILITY",
  "VETERAN"
]);

// The written questions QA-3 drafts, and the plain text fields they may be typed into.
export const WRITTEN_ANSWER_FILL_CLASSIFICATIONS: ReadonlySet<string> = new Set(["UNKNOWN", "EXPERIENCE", "SKILL"]);
const WRITTEN_ANSWER_FIELD_TYPES: ReadonlySet<string> = new Set(["TEXT", "TEXTAREA"]);
// QA-3's drafts arrive with this (existing) source type once they are wired into the packet.
export const WRITTEN_ANSWER_SOURCE_TYPE = "GENERATED_WITH_EVIDENCE";

export type UnreviewedFillAnswer = Readonly<{
  sourceType: string | null;
  sourceIds: readonly string[];
  classification: string | null;
  fieldType: string | null;
  proposal: unknown;
}>;

export type UnreviewedFillRun = Readonly<{
  resumeVersionId: string | null;
  coverLetterVersionId: string | null;
}>;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function extensionUnreviewedFillKind(
  answer: UnreviewedFillAnswer,
  run: UnreviewedFillRun
): UnreviewedFillKind | null {
  const proposal = record(answer.proposal);
  const source = String(answer.sourceType);
  if (source === "ANSWER_VAULT") {
    return SAVED_ANSWER_FILL_CLASSIFICATIONS.has(String(answer.classification)) ? "SAVED_ANSWER" : null;
  }
  if (source === WRITTEN_ANSWER_SOURCE_TYPE) {
    return WRITTEN_ANSWER_FILL_CLASSIFICATIONS.has(String(answer.classification)) &&
      WRITTEN_ANSWER_FIELD_TYPES.has(String(answer.fieldType)) &&
      proposal?.kind === "SCALAR"
      ? "WRITTEN_ANSWER"
      : null;
  }
  if (source === "TAILORED_RESUME" || source === "COVER_LETTER") {
    // Only the very document this run was prepared with.
    const bound = source === "TAILORED_RESUME" ? run.resumeVersionId : run.coverLetterVersionId;
    return answer.classification === "DOCUMENT" &&
      proposal?.kind === "DOCUMENT_REFERENCE" &&
      proposal.artifactType === (source === "TAILORED_RESUME" ? "RESUME" : "COVER_LETTER") &&
      typeof bound === "string" &&
      proposal.documentId === bound &&
      answer.sourceIds.length === 1 &&
      answer.sourceIds[0] === bound
      ? "DOCUMENT"
      : null;
  }
  return null;
}
