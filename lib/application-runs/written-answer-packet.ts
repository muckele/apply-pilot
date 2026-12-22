import {
  assertWrittenAnswerDraftWithinPermitted,
  computeApplicationAnswerSourceFingerprint,
  parseCompatibleApplicationAnswerProposal,
  type ApplicationAnswerPacketAnswerProjection
} from "@/lib/application-runs/answer-packet-domain";
import {
  hashDomainSeparated,
  type NormalizedApplicationFormField,
  type NormalizedApplicationFormSnapshot
} from "@/lib/application-runs/form-inspection";
import { fitsAnswerLimit, type AnswerLimit } from "@/lib/application-runs/stated-limit";
import {
  WRITTEN_BY_APPLY_PILOT,
  isInstructionLike,
  isSensitiveWording,
  screenWrittenQuestion,
  writtenQuestionsFromSnapshot
} from "@/lib/application-runs/written-question-screen";

// QA-3's written answers in the run's answer packet (D039, Quick Apply spec §5). A written question
// the truth checks could answer from the applicant's own facts becomes a proposal from the existing
// GENERATED_WITH_EVIDENCE source, so there is no schema change. The proposal is the plain text the
// writer types; the claims and their citations are bound into the row's source fingerprint. The
// row requires review, and the public packet marks it "Written by Apply Pilot — check it".
//
// This module, like the packet builder that uses it, has no AI code in it: the Gemini drafter
// (lib/ai/written-answers.ts) is handed in by the form-inspection route, and its answers arrive
// here as plain data.
//
// A question takes a draft only if all of these hold, each checked here again rather than trusted
// from the drafter: QA-3's own screen would draft it (an open, essay-style question; never a
// sensitive, saved-answer, closed, short-answer, unclear or instruction-like one), the classifier
// left it for the user as an UNKNOWN long-answer or an EXPERIENCE or SKILL text question, the
// drafter returned a marked DRAFTED answer whose text holds every claim it cites and no sensitive
// or instruction-like wording and fits the question's length limit, and the text is a safe
// proposal value. Anything else stays exactly
// as the packet has it today.

export const WRITTEN_ANSWER_SOURCE_TYPE = "GENERATED_WITH_EVIDENCE" as const;
const DRAFT_DIGEST_DOMAIN = "application-written-answer-draft:v1\0";

// The master résumé the facts came from, and its revision.
export type WrittenAnswerDraftSource = Readonly<{ sourceId: string; sourceRevision: string }>;

type Claim = Readonly<{ claim: string; citations: readonly Readonly<{ ref: string; excerpt: string }>[] }>;

// One answer as the drafter returns it (lib/ai/written-answers.ts#WrittenAnswer has this shape).
export type DraftedWrittenAnswer = Readonly<{
  questionId: string;
  status: "DRAFTED" | "NO_ANSWER";
  answer: string | null;
  claims: readonly Claim[];
  marker: Readonly<{ source: string }> | null;
}>;

type Draft = Readonly<{ answer: string; claims: readonly Claim[] }>;

export type WrittenAnswerDrafts = Readonly<{
  source: WrittenAnswerDraftSource;
  byFieldKey: ReadonlyMap<string, Draft>;
}>;

export function writtenAnswerDraftsFor(
  snapshot: NormalizedApplicationFormSnapshot,
  source: WrittenAnswerDraftSource,
  answers: readonly DraftedWrittenAnswer[]
): WrittenAnswerDrafts {
  const limits = new Map<string, AnswerLimit>();
  for (const question of writtenQuestionsFromSnapshot(snapshot)) {
    const screened = screenWrittenQuestion(question);
    if (screened.kind === "draftable") limits.set(question.questionId, { characters: screened.maxChars, words: screened.maxWords });
  }
  const byFieldKey = new Map<string, Draft>();
  for (const answer of answers) {
    const limit = limits.get(answer.questionId);
    if (
      !limit ||
      answer.status !== "DRAFTED" ||
      answer.marker?.source !== WRITTEN_BY_APPLY_PILOT.source ||
      typeof answer.answer !== "string" ||
      answer.claims.length === 0 ||
      // The drafter's own output checks, run again on the finished text.
      isSensitiveWording(answer.answer) ||
      isInstructionLike(answer.answer) ||
      answer.claims.some((entry) => !answer.answer!.includes(entry.claim)) ||
      !fitsAnswerLimit(answer.answer, limit) ||
      byFieldKey.has(answer.questionId)
    ) {
      continue;
    }
    byFieldKey.set(answer.questionId, Object.freeze({ answer: answer.answer, claims: answer.claims }));
  }
  return Object.freeze({ source, byFieldKey });
}

function draftDigest(draft: Draft): string {
  return hashDomainSeparated(DRAFT_DIGEST_DOMAIN, {
    answer: draft.answer,
    claims: draft.claims.map((entry) => ({
      claim: entry.claim,
      citations: entry.citations.map((citation) => ({ ref: citation.ref, excerpt: citation.excerpt }))
    }))
  });
}

// The packet answer for one field from its draft, or null when the field keeps today's answer.
export function draftedPacketAnswer(
  field: NormalizedApplicationFormField,
  drafts: WrittenAnswerDrafts | null
): ApplicationAnswerPacketAnswerProjection | null {
  const draft = drafts?.byFieldKey.get(field.normalizedFieldKey);
  if (!drafts || !draft) return null;
  try {
    assertWrittenAnswerDraftWithinPermitted({
      classification: field.classification,
      fieldType: field.fieldType,
      permittedDisposition: field.permittedDisposition,
      permittedDispositionReason: field.dispositionReason
    });
    const proposal = parseCompatibleApplicationAnswerProposal({ kind: "SCALAR", value: draft.answer }, {
      expectedField: {
        normalizedFieldKey: field.normalizedFieldKey,
        fieldFingerprint: field.fieldFingerprint,
        fieldType: field.fieldType,
        semanticFieldKey: field.semanticFieldKey
      },
      frozenField: {
        normalizedFieldKey: field.normalizedFieldKey,
        fieldFingerprint: field.fieldFingerprint,
        fieldType: field.fieldType,
        semanticFieldKey: field.semanticFieldKey,
        choices: field.choices.map((choice) => ({ key: choice.key, disabled: choice.disabled }))
      }
    });
    const { sourceFingerprint } = computeApplicationAnswerSourceFingerprint({
      sourceType: WRITTEN_ANSWER_SOURCE_TYPE,
      sourceId: drafts.source.sourceId,
      sourceRevision: drafts.source.sourceRevision,
      sourceCategory: "WRITTEN_ANSWER",
      exactValue: draftDigest(draft)
    });
    return {
      normalizedFieldKey: field.normalizedFieldKey,
      normalizedQuestion: field.normalizedQuestion,
      semanticFieldKey: field.semanticFieldKey,
      fieldFingerprint: field.fieldFingerprint,
      fieldType: field.fieldType,
      classification: field.classification,
      disposition: "PROPOSABLE",
      dispositionReason: null,
      proposal,
      sourceType: WRITTEN_ANSWER_SOURCE_TYPE,
      sourceIds: [drafts.source.sourceId],
      evidenceIds: [],
      sourceFingerprint,
      // A draft claims no confidence: the user reads it on the form before pressing Submit.
      confidence: 0,
      required: field.required,
      requiresReview: true,
      sensitive: false,
      valueRedacted: false
    };
  } catch {
    // Not a safe draft for this field (the ceiling, the value, or the source): leave it for the user.
    return null;
  }
}
