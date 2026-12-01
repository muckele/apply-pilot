import {
  parseApplicationAnswerProposal,
  type ApplicationAnswerProposal
} from "@/lib/application-runs/answer-packet-domain";
import {
  FILL_ELIGIBLE_FIELD_TYPES,
  FillAttemptDomainError
} from "@/lib/application-runs/fill-attempt-domain";

// Server and companion only: this module pulls in the answer-packet hashing (node:crypto),
// so the browser bundle keeps importing fill-attempt-domain alone.

const eligibleFieldTypes = new Set<string>(FILL_ELIGIBLE_FIELD_TYPES);

function invalidFillDomain(): never {
  throw new FillAttemptDomainError();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// The exact proposal each writable type hands the in-page writer: one scalar for text-like
// types, one option for SELECT_ONE and RADIO_GROUP, 1-20 sorted distinct options for
// CHECKBOX_GROUP, and a tick for CHECKBOX_BOOLEAN. Anything else is an internal error.
export type FillWriterProposal =
  | Readonly<{ kind: "SCALAR"; value: string }>
  | Readonly<{ kind: "OPTIONS"; optionKeys: readonly [string] }>
  | Readonly<{ kind: "OPTIONS"; optionKeys: readonly string[] }>
  | Readonly<{ kind: "BOOLEAN"; value: true }>;

export function parseFillWriterProposal(value: unknown, fieldType: string): FillWriterProposal {
  if (!isRecord(value) || !eligibleFieldTypes.has(fieldType)) invalidFillDomain();
  let proposal: ApplicationAnswerProposal;
  try {
    proposal = parseApplicationAnswerProposal(value);
  } catch {
    invalidFillDomain();
  }
  if (fieldType === "SELECT_ONE" || fieldType === "RADIO_GROUP") {
    if (!hasExactKeys(value, ["kind", "optionKeys"]) || proposal.kind !== "OPTIONS" || proposal.optionKeys.length !== 1) {
      invalidFillDomain();
    }
    return Object.freeze({
      kind: "OPTIONS" as const,
      optionKeys: Object.freeze([proposal.optionKeys[0]]) as readonly [string]
    });
  }
  if (fieldType === "CHECKBOX_GROUP") {
    if (!hasExactKeys(value, ["kind", "optionKeys"]) || proposal.kind !== "OPTIONS" || proposal.optionKeys.length < 1) {
      invalidFillDomain();
    }
    return Object.freeze({ kind: "OPTIONS" as const, optionKeys: Object.freeze([...proposal.optionKeys]) });
  }
  if (fieldType === "CHECKBOX_BOOLEAN") {
    if (!hasExactKeys(value, ["kind", "value"]) || proposal.kind !== "BOOLEAN" || proposal.value !== true) {
      invalidFillDomain();
    }
    return Object.freeze({ kind: "BOOLEAN" as const, value: true as const });
  }
  if (!hasExactKeys(value, ["kind", "value"]) || proposal.kind !== "SCALAR") invalidFillDomain();
  return Object.freeze({ kind: "SCALAR" as const, value: proposal.value });
}
