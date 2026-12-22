import type { Prisma } from "@prisma/client";

import { parseSkills } from "@/lib/application-answers";
import {
  readReviewGaps,
  requirementIdForJobRef,
  type EvidenceCorrectionReview,
  type ReviewedDecision
} from "@/lib/jobs/evidence-correction-review";
import type { AcceptedEvidenceFact, AcceptedFactActionInput } from "@/lib/jobs/evidence-snapshot-contracts";
import { OWNER_FACT_MAX_CHARACTERS } from "@/lib/jobs/owner-fact-cleanup";
import { normalizeText } from "@/lib/normalize";
import { foldText, holdsText, savedQuestion, skillsFor, type AskedRequirement } from "@/lib/saved-answers/matching";
import { asksExperience, isOwnQuestion, onlySaysNo, onlyTellsExperience } from "@/lib/saved-answers/screen";

// D041: a line the user wrote in step 2 of the Apply page is also kept in their Answer Vault, so
// later jobs don't ask again. The job's own copy, its hashes and the score don't depend on this.

export type AnsweredLine = Readonly<{
  line: string;
  // The line this one was changed from, for a changed line.
  replaces: string | null;
  // The requirement it answers; null when an older changed line's can't be known.
  asked: AskedRequirement | null;
}>;

// The lines the user wrote in this save: new ones and changed ones. Never a line they only kept (its
// saved answer may have been deleted in Settings since) or removed, nor one picked from the résumé.
export function linesWritten(input: {
  review: EvidenceCorrectionReview;
  decisions: readonly ReviewedDecision[];
  acceptedFacts: readonly AcceptedEvidenceFact[];
  actions: readonly AcceptedFactActionInput[];
  job: { requirements: readonly string[]; preferredQualifications: readonly string[] };
  analysisOutput: unknown;
  // The listed requirement a saved line answers (evidence-correction-review.ts, answeredRequirementId).
  requirementIdOf: (originGapId: string | null) => string | null;
}): AnsweredLine[] {
  const asked = [...input.review.gaps, ...input.review.uncheckedRequirements];
  const added = input.decisions.flatMap((decision): AnsweredLine[] => {
    const gap = asked.find((candidate) => candidate.id === decision.gapId);
    return decision.status === "RESOLVED" && decision.provenance.kind === "OWNER_ATTESTED" && decision.fact && gap
      ? [{ line: decision.fact, replaces: null, asked: gap }]
      : [];
  });
  // An answered requirement isn't among the review's gaps, but the analysis may still list it.
  const gaps = readReviewGaps(input.analysisOutput);
  const changed = input.actions.flatMap((action, index): AnsweredLine[] => {
    const prior = input.acceptedFacts[index];
    if (action.action !== "REPLACE_OWNER_ATTESTATION" || !prior) return [];
    const id = input.requirementIdOf(prior.originGapId);
    const [list, position] = id?.split(":") ?? [];
    const requirement = (list === "requirement" ? input.job.requirements : input.job.preferredQualifications)[Number(position)];
    const gap = gaps.find((candidate) => id !== null && requirementIdForJobRef(candidate.jobRef) === id);
    return [{
      line: action.attestedFact.trim(),
      replaces: prior.fact,
      asked: gap ?? (id && requirement ? { requirement, missingKeywords: [] } : null)
    }];
  });
  return [...added, ...changed];
}

type Row = {
  id: string | null;
  category: string;
  question: string;
  normalizedQuestion: string;
  answer: string;
  skills: string[];
  sensitive: boolean;
  isActive: boolean;
};

export async function keepAnswers(tx: Prisma.TransactionClient, userId: string, lines: readonly AnsweredLine[]) {
  const worthKeeping = lines.filter(({ line, asked }) => onlyTellsExperience(line) && (!asked || asksExperience(asked.requirement, line)));
  const noes = lines.filter(({ line }) => onlySaysNo(line));
  if (!worthKeeping.length && !noes.length) return;

  const rows: Row[] = await tx.applicationAnswer.findMany({
    where: { userId },
    select: { id: true, category: true, question: true, normalizedQuestion: true, answer: true, skills: true, sensitive: true, isActive: true },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }]
  });
  const isExperience = (row: Row) => row.category === "EXPERIENCE" && (!isOwnQuestion(row.question) || row.skills.length > 0);
  const isTheirs = (row: Row) => isExperience(row) && !isOwnQuestion(row.question) && !row.sensitive;
  const mayChange = (row: Row) => isTheirs(row) && row.isActive;
  const sameText = (row: Row, line: string | null) => line !== null && foldText(row.answer) === foldText(line);
  const sameQuestion = (row: Row, asked: AskedRequirement | null) => asked !== null && foldText(row.question) === foldText(savedQuestion(asked.requirement));
  const changes: { created: number; updated: number; paused?: number } = { created: 0, updated: 0 };

  async function update(row: Row, answer: string, skills: string[]) {
    if (row.answer === answer && row.skills.join("\n") === skills.join("\n")) return;
    const wasActive = row.isActive;
    Object.assign(row, { answer, skills, isActive: true });
    // Kept a moment ago in this same save: it isn't in the list we read, so find it by its question.
    const { count } = await tx.applicationAnswer.updateMany({
      where: {
        ...(row.id ? { id: row.id } : { normalizedQuestion: row.normalizedQuestion }),
        userId, category: "EXPERIENCE", isActive: wasActive, sensitive: false
      },
      data: { answer, skills, isActive: true }
    });
    changes.updated += count;
  }

  // New words for a saved answer. A skill only the old words showed goes with them; one the user
  // added by hand stays.
  const rewrite = (row: Row, line: string, skills: string[]) =>
    update(row, line, parseSkills([...row.skills.filter((skill) => holdsText(line, skill) || !holdsText(row.answer, skill)), ...skills]));

  // The user now says they don't have it: the answer that said they do is paused, not deleted, so it
  // never comes back unless they turn it on again in Settings.
  for (const { replaces, asked } of noes) {
    for (const row of rows.filter((row) => mayChange(row) && (sameText(row, replaces) || sameQuestion(row, asked)))) {
      row.isActive = false;
      const { count } = await tx.applicationAnswer.updateMany({
        where: { id: row.id!, userId, category: "EXPERIENCE", isActive: true, sensitive: false },
        data: { isActive: false }
      });
      changes.paused = (changes.paused ?? 0) + count;
    }
  }

  for (const { line, replaces, asked } of worthKeeping) {
    const skills = asked ? skillsFor(line, asked) : [];
    const from = replaces === null ? undefined : rows.find((row) => mayChange(row) && sameText(row, replaces));

    // Already saved, or a shortened form of a longer saved answer: at most it gains a skill the line
    // names. Not when the user has just changed that very answer (from): what they took out goes.
    const holds = rows.find((row) => isExperience(row) && sameText(row, line)) ??
      rows.find((row) => row !== from && isExperience(row) && holdsText(row.answer, line) && onlyTellsExperience(row.answer));
    if (holds) {
      if (mayChange(holds)) await update(holds, holds.answer, parseSkills([...holds.skills, ...skills.filter((skill) => holdsText(line, skill))]));
      continue;
    }
    if (from) {
      await rewrite(from, line, skills);
      continue;
    }
    if (!asked) continue;

    const question = savedQuestion(asked.requirement);
    const normalizedQuestion = normalizeText(question);
    const taken = rows.find((row) => row.normalizedQuestion === normalizedQuestion);
    if (taken) {
      // Not for another question that only normalizes alike ("C#", "C++"), nor over an answer longer
      // than step 2's box: that one was written in Settings, and step 2 says it stays there. A paused
      // answer is replaced and used again: this is the user's newer answer to the same question.
      if (isTheirs(taken) && sameQuestion(taken, asked) && taken.answer.length <= OWNER_FACT_MAX_CHARACTERS) {
        await rewrite(taken, line, skills);
      }
      continue;
    }
    if (!normalizedQuestion || isOwnQuestion(question)) continue;
    const row = { category: "EXPERIENCE", question, normalizedQuestion, answer: line, skills };
    // skipDuplicates: a question that got its row since we read them doesn't fail this save. (Two saves
    // at the same moment can still end in a retry message from the transaction; nothing is lost.)
    const { count } = await tx.applicationAnswer.createMany({ data: [{ userId, ...row }], skipDuplicates: true });
    changes.created += count;
    rows.push({ id: null, ...row, sensitive: false, isActive: true });
  }

  if (!changes.created && !changes.updated && !changes.paused) return;
  await tx.auditLog.create({
    data: { userId, action: "application-answer.keep", resource: "ApplicationAnswer", metadata: changes }
  });
}
