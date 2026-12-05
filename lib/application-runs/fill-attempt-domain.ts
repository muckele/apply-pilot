import type { ApplicationAnswerProposal } from "@/lib/application-runs/answer-packet-domain";
import { isFillChipCheck, type FillChipCheck } from "@/lib/application-runs/fill-document-delivery";
import type { ApplicationFormFieldType } from "@/lib/application-runs/form-inspection";

export const FILL_LEASE_MS = 600_000;

export const FILL_ELIGIBLE_FIELD_TYPES = [
  "TEXT",
  "EMAIL",
  "TEL",
  "URL",
  "TEXTAREA",
  "SELECT_ONE",
  "RADIO_GROUP",
  "CHECKBOX_BOOLEAN",
  "CHECKBOX_GROUP",
  // QA-2c: the approved résumé or cover letter, delivered during the live attempt only.
  "FILE_UPLOAD"
] as const satisfies readonly ApplicationFormFieldType[];

export const FILL_STEP_RESULTS = [
  "FILLED",
  "PRESERVED_EXISTING",
  "MANUAL",
  "FAILED",
  "NOT_ATTEMPTED"
] as const;

export const FILL_ATTEMPT_OUTCOMES = ["COMPLETED", "STOPPED_EARLY", "RECOVERED_AFTER_LOSS"] as const;

export const FILL_ERROR_CODES = [
  "FILL_POLICY_DENIED",
  "FILL_REVIEW_REQUIRED",
  "FILL_ALREADY_IN_PROGRESS",
  "FILL_NO_ELIGIBLE_FIELDS",
  "FILL_STALE",
  "FILL_TARGET_TRUST_LOST",
  "FILL_UNEXPECTED_MUTATION",
  "FILL_WRITE_FAILED",
  "FILL_INTERNAL"
] as const;

export const STOPPED_EARLY_FILL_ERRORS = [
  "FILL_POLICY_DENIED",
  "FILL_STALE",
  "FILL_TARGET_TRUST_LOST",
  "FILL_UNEXPECTED_MUTATION",
  "FILL_WRITE_FAILED",
  "FILL_INTERNAL"
] as const satisfies readonly FillErrorCode[];

export type FillEligibleFieldType = (typeof FILL_ELIGIBLE_FIELD_TYPES)[number];
export type FillStepResult = (typeof FILL_STEP_RESULTS)[number];
export type FillAttemptOutcome = (typeof FILL_ATTEMPT_OUTCOMES)[number];
export type FillErrorCode = (typeof FILL_ERROR_CODES)[number];
export type StoppedEarlyFillError = (typeof STOPPED_EARLY_FILL_ERRORS)[number];

// Fix 1 (2026-12-03, the owner's Greenhouse run): a field whose own widget changed what Fill
// wrote, with nothing outside that field touched (the protected world's FIELD_UNVERIFIED), fails
// alone: "check this question". Fill goes on with the rest. Its step is FAILED with this code and
// may stand anywhere before the end of an attempt, in a COMPLETED one too. A FAILED step with any
// other code still ends the attempt.
export const FIELD_ONLY_FILL_ERROR = "FILL_WRITE_FAILED" as const satisfies StoppedEarlyFillError;

export function isFieldOnlyFillFailure(step: Readonly<{ result: unknown; errorCode: unknown }>): boolean {
  return step.result === "FAILED" && step.errorCode === FIELD_ONLY_FILL_ERROR;
}

const eligibleFieldTypes = new Set<string>(FILL_ELIGIBLE_FIELD_TYPES);
const fillStepResults = new Set<string>(FILL_STEP_RESULTS);
const fillErrorCodes = new Set<string>(FILL_ERROR_CODES);
const stoppedEarlyFillErrors = new Set<string>(STOPPED_EARLY_FILL_ERRORS);
const successfulFillStepResults = new Set<FillStepResult>([
  "FILLED",
  "PRESERVED_EXISTING",
  "MANUAL"
]);
const FIELD_KEY_PATTERN = /^[a-f0-9]{64}$/;

export class FillAttemptDomainError extends Error {
  readonly code = "FILL_INTERNAL" as const;

  constructor() {
    super("Fill attempt persistence is invalid.");
    this.name = "FillAttemptDomainError";
  }
}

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

function isFillStepResult(value: unknown): value is FillStepResult {
  return typeof value === "string" && fillStepResults.has(value);
}

function isFillErrorCode(value: unknown): value is FillErrorCode {
  return typeof value === "string" && fillErrorCodes.has(value);
}

export function isStoppedEarlyFillError(value: unknown): value is StoppedEarlyFillError {
  return typeof value === "string" && stoppedEarlyFillErrors.has(value);
}

function isAttemptStepKey(stepKey: string, fillAttemptId: string): boolean {
  const prefix = `fill:${fillAttemptId}:`;
  return stepKey.startsWith(prefix) && FIELD_KEY_PATTERN.test(stepKey.slice(prefix.length));
}

export type VerifiedFillCandidate = Readonly<{
  normalizedFieldKey: string;
  fieldFingerprint: string;
  fieldType: ApplicationFormFieldType;
  proposal: ApplicationAnswerProposal | null;
}>;

export type FillEligibleField = Readonly<{
  normalizedFieldKey: string;
  fieldFingerprint: string;
  fieldType: FillEligibleFieldType;
  proposal: ApplicationAnswerProposal;
}>;

// The widgets that wait on the page between Fill's calls: Greenhouse's react-select dropdowns and
// the location typeahead (the field's own `constraints`).
export type FillWaitingWidget = "CUSTOM_SELECT" | "TYPEAHEAD";

export function projectVerifiedFillCandidates(
  candidates: readonly VerifiedFillCandidate[],
  waitingWidget: (candidate: FillEligibleField) => FillWaitingWidget | null = () => null
): FillEligibleField[] {
  const eligible = candidates.filter(
    (candidate): candidate is FillEligibleField =>
      candidate.proposal !== null &&
      eligibleFieldTypes.has(candidate.fieldType) &&
      // Only a document reference fills a file upload, and it fills nothing else.
      (candidate.fieldType === "FILE_UPLOAD") === (candidate.proposal.kind === "DOCUMENT_REFERENCE") &&
      // Unticked is a checkbox's empty state, so an approved "no" has nothing to write.
      !(candidate.proposal.kind === "BOOLEAN" && candidate.proposal.value === false)
  );
  // Order: every other answer first, in form order, written answers included; then phone
  // numbers, whose widgets (intl-tel-input on Greenhouse) react most to Fill's write; then the
  // react-select dropdowns, which wait for their own list (the phone's Country is often set by the
  // phone widget by then, and is kept); then the location typeahead; and the attachments last
  // (owner, 2026-12-04: Greenhouse's upload widget swaps its input for a chip with the file's
  // name, so a file widget's reaction must never cost another field). A widget's reaction inside
  // its own field fails only that field (Fix 1), but a reaction anywhere else still stops the
  // Fill, so what is worth most is written before the fragile widgets.
  const plain = eligible.filter(
    (candidate) => waitingWidget(candidate) === null && candidate.fieldType !== "FILE_UPLOAD"
  );
  return [
    ...plain.filter((candidate) => candidate.fieldType !== "TEL"),
    ...plain.filter((candidate) => candidate.fieldType === "TEL"),
    ...eligible.filter((candidate) => candidate.fieldType !== "FILE_UPLOAD" && waitingWidget(candidate) === "CUSTOM_SELECT"),
    ...eligible.filter((candidate) => candidate.fieldType !== "FILE_UPLOAD" && waitingWidget(candidate) === "TYPEAHEAD"),
    ...eligible.filter((candidate) => candidate.fieldType === "FILE_UPLOAD")
  ];
}

export type FillStepPersistence = Readonly<{
  status: "SUCCEEDED" | "SKIPPED" | "FAILED";
  redactedValueSummary: FillStepResult;
  errorCategory: FillErrorCode | null;
}>;

export function mapFillStepResultToPersistence(input: {
  result: unknown;
  errorCode: unknown;
}): FillStepPersistence {
  if (!isFillStepResult(input.result)) invalidFillDomain();

  if (input.result === "FAILED") {
    if (!isFillErrorCode(input.errorCode)) invalidFillDomain();
    return {
      status: "FAILED",
      redactedValueSummary: "FAILED",
      errorCategory: input.errorCode
    };
  }

  if (input.errorCode !== null) invalidFillDomain();
  return {
    status: input.result === "FILLED" ? "SUCCEEDED" : "SKIPPED",
    redactedValueSummary: input.result,
    errorCategory: null
  };
}

export type PersistedFillStepIdentity = Readonly<{
  fillAttemptId: string;
  stepKey: string;
}>;

// chipCheck: why the protected world's file-chip rule didn't count a sent document (a closed code),
// only on a FAILED / FILL_WRITE_FAILED step. Diagnostic only: it never changes an outcome.
export type FillFinalizationStepAssertion = Readonly<{
  stepKey: string;
  result: FillStepResult;
  errorCode: FillErrorCode | null;
  chipCheck?: FillChipCheck;
}>;

// A finalize step may say why a file's chip didn't count only on a FAILED / FILL_WRITE_FAILED step.
export function isAllowedStepChipCheck(step: Readonly<{ result: unknown; errorCode: unknown; chipCheck?: unknown }>): boolean {
  return step.chipCheck === undefined ||
    (isFillChipCheck(step.chipCheck) && step.result === "FAILED" && step.errorCode === "FILL_WRITE_FAILED");
}

export type FillFinalizationAssertion = Readonly<{
  fillAttemptId: string;
  outcome: "COMPLETED" | "STOPPED_EARLY";
  errorCode: StoppedEarlyFillError | null;
  steps: readonly FillFinalizationStepAssertion[];
}>;

export type FillFinalizationReconciliation = Readonly<{
  outcome: "COMPLETED" | "STOPPED_EARLY";
  errorCategory: StoppedEarlyFillError | null;
  steps: readonly (FillStepPersistence & { stepKey: string; chipCheck?: FillChipCheck })[];
}>;

function parseFinalizationAssertion(value: unknown): FillFinalizationAssertion {
  if (!isRecord(value) || !hasExactKeys(value, ["fillAttemptId", "outcome", "errorCode", "steps"])) {
    invalidFillDomain();
  }
  if (
    typeof value.fillAttemptId !== "string" ||
    (value.outcome !== "COMPLETED" && value.outcome !== "STOPPED_EARLY") ||
    !Array.isArray(value.steps)
  ) {
    invalidFillDomain();
  }

  const steps = value.steps.map((step): FillFinalizationStepAssertion => {
    if (
      !isRecord(step) ||
      !(hasExactKeys(step, ["stepKey", "result", "errorCode"]) || hasExactKeys(step, ["stepKey", "result", "errorCode", "chipCheck"]))
    ) {
      invalidFillDomain();
    }
    if (
      typeof step.stepKey !== "string" ||
      !isFillStepResult(step.result) ||
      (step.errorCode !== null && !isFillErrorCode(step.errorCode)) ||
      ("chipCheck" in step && !isFillChipCheck(step.chipCheck)) ||
      !isAllowedStepChipCheck({ result: step.result, errorCode: step.errorCode, chipCheck: step.chipCheck })
    ) {
      invalidFillDomain();
    }
    return {
      stepKey: step.stepKey,
      result: step.result,
      errorCode: step.errorCode,
      ...(isFillChipCheck(step.chipCheck) ? { chipCheck: step.chipCheck } : {})
    };
  });

  if (
    (value.outcome === "COMPLETED" && value.errorCode !== null) ||
    (value.outcome === "STOPPED_EARLY" && !isStoppedEarlyFillError(value.errorCode))
  ) {
    invalidFillDomain();
  }

  return {
    fillAttemptId: value.fillAttemptId,
    outcome: value.outcome,
    errorCode: value.errorCode as StoppedEarlyFillError | null,
    steps
  };
}

function hasUniqueValues(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

// A step Fill went through: filled, kept, left to the user, or a field-only failure (Fix 1).
function isWentThroughStep(step: Readonly<{ result: FillStepResult; errorCode: FillErrorCode | null }>): boolean {
  return (successfulFillStepResults.has(step.result) && step.errorCode === null) || isFieldOnlyFillFailure(step);
}

export function isValidCompletedStepPattern(
  steps: readonly Readonly<{ result: FillStepResult; errorCode: FillErrorCode | null }>[]
): boolean {
  return steps.length > 0 && steps.every(isWentThroughStep);
}

// Steps Fill went through, then the stop: at most one FAILED step with the stopping error, then
// any NOT_ATTEMPTED steps. The stop is there: the FAILED step, or at least one NOT_ATTEMPTED.
export function isValidStoppedStepPattern(
  steps: readonly Readonly<{ result: FillStepResult; errorCode: FillErrorCode | null }>[],
  stoppingError: StoppedEarlyFillError
): boolean {
  let end = steps.length;
  while (end > 0 && steps[end - 1].result === "NOT_ATTEMPTED") {
    if (steps[end - 1].errorCode !== null) return false;
    end -= 1;
  }
  let stopped = end < steps.length;
  if (end > 0 && steps[end - 1].result === "FAILED" && steps[end - 1].errorCode === stoppingError) {
    end -= 1;
    stopped = true;
  }
  if (!stopped) return false;
  for (let index = 0; index < end; index += 1) {
    if (!isWentThroughStep(steps[index])) return false;
  }
  return true;
}

export function isValidEvidenceStaleStopPattern(
  steps: readonly FillFinalizationStepAssertion[]
): boolean {
  return steps.some((step) => step.result === "NOT_ATTEMPTED") &&
    steps.every((step) => step.result !== "FAILED" || isFieldOnlyFillFailure(step)) &&
    isValidStoppedStepPattern(steps, "FILL_STALE");
}

export function reconcileFillFinalization(input: {
  fillAttemptId: string;
  persistedSteps: readonly PersistedFillStepIdentity[];
  assertion: unknown;
}): FillFinalizationReconciliation {
  const assertion = parseFinalizationAssertion(input.assertion);
  if (
    typeof input.fillAttemptId !== "string" ||
    assertion.fillAttemptId !== input.fillAttemptId ||
    input.persistedSteps.length === 0 ||
    assertion.steps.length !== input.persistedSteps.length
  ) {
    invalidFillDomain();
  }

  const persistedKeys = input.persistedSteps.map((step) => step.stepKey);
  const clientKeys = assertion.steps.map((step) => step.stepKey);
  if (!hasUniqueValues(persistedKeys) || !hasUniqueValues(clientKeys)) invalidFillDomain();

  for (let index = 0; index < input.persistedSteps.length; index += 1) {
    const persisted = input.persistedSteps[index];
    if (
      persisted.fillAttemptId !== input.fillAttemptId ||
      !isAttemptStepKey(persisted.stepKey, input.fillAttemptId) ||
      clientKeys[index] !== persisted.stepKey
    ) {
      invalidFillDomain();
    }
  }

  if (
    assertion.outcome === "COMPLETED"
      ? !isValidCompletedStepPattern(assertion.steps)
      : assertion.errorCode === "FILL_STALE"
        ? !isValidEvidenceStaleStopPattern(assertion.steps)
        : !isValidStoppedStepPattern(assertion.steps, assertion.errorCode as StoppedEarlyFillError)
  ) {
    invalidFillDomain();
  }

  return {
    outcome: assertion.outcome,
    errorCategory: assertion.errorCode,
    steps: assertion.steps.map((step) => ({
      stepKey: step.stepKey,
      ...mapFillStepResultToPersistence({ result: step.result, errorCode: step.errorCode }),
      ...(step.chipCheck !== undefined ? { chipCheck: step.chipCheck } : {})
    }))
  };
}

export type TerminalFillAttemptOutcome = Readonly<{
  outcome: FillAttemptOutcome | null;
  errorCode: FillErrorCode | null;
}>;

type PersistedFillStepFact = Readonly<{
  stepKey: string;
  status: string;
  redactedValueSummary: FillStepResult;
  errorCategory: FillErrorCode | null;
}>;

function unavailableOutcome(): TerminalFillAttemptOutcome {
  return { outcome: null, errorCode: "FILL_INTERNAL" };
}

function parsePersistedStepFact(value: unknown): PersistedFillStepFact & { result: FillStepResult } {
  if (
    !isRecord(value) ||
    typeof value.stepKey !== "string" ||
    typeof value.status !== "string" ||
    !isFillStepResult(value.redactedValueSummary) ||
    (value.errorCategory !== null && !isFillErrorCode(value.errorCategory))
  ) {
    invalidFillDomain();
  }
  const expected = mapFillStepResultToPersistence({
    result: value.redactedValueSummary,
    errorCode: value.errorCategory
  });
  if (
    value.status !== expected.status ||
    value.redactedValueSummary !== expected.redactedValueSummary ||
    value.errorCategory !== expected.errorCategory
  ) {
    invalidFillDomain();
  }
  return {
    stepKey: value.stepKey,
    status: value.status,
    redactedValueSummary: value.redactedValueSummary,
    errorCategory: value.errorCategory,
    result: value.redactedValueSummary
  };
}

function isRecoveryConsistent(
  steps: readonly (PersistedFillStepFact & { result: FillStepResult })[]
): boolean {
  let unresolvedStarted = false;
  let unresolvedCount = 0;
  for (const step of steps) {
    if (successfulFillStepResults.has(step.result)) {
      if (unresolvedStarted || step.errorCategory !== null) return false;
      continue;
    }
    if (step.result !== "FAILED" || step.errorCategory !== "FILL_STALE") return false;
    unresolvedStarted = true;
    unresolvedCount += 1;
  }
  return unresolvedCount > 0;
}

export function deriveTerminalFillAttemptOutcome(input: unknown): TerminalFillAttemptOutcome {
  if (isRecord(input) && input.state === "CANCELLED") {
    return { outcome: null, errorCode: null };
  }

  try {
    if (
      !isRecord(input) ||
      input.state !== "READY_FOR_USER_SUBMISSION" ||
      typeof input.fillAttemptId !== "string" ||
      input.fillAttemptId.length === 0 ||
      !Array.isArray(input.canonicalStepKeys) ||
      !Array.isArray(input.steps) ||
      input.canonicalStepKeys.length === 0 ||
      input.canonicalStepKeys.length !== input.steps.length
    ) {
      return unavailableOutcome();
    }

    const canonicalStepKeys = input.canonicalStepKeys;
    if (
      canonicalStepKeys.some((key) => typeof key !== "string") ||
      !hasUniqueValues(canonicalStepKeys as string[]) ||
      (canonicalStepKeys as string[]).some((key) => !isAttemptStepKey(key, input.fillAttemptId as string))
    ) {
      return unavailableOutcome();
    }

    const steps = input.steps.map(parsePersistedStepFact);
    if (
      !hasUniqueValues(steps.map((step) => step.stepKey)) ||
      steps.some((step, index) => step.stepKey !== canonicalStepKeys[index])
    ) {
      return unavailableOutcome();
    }

    if (input.errorCategory === null) {
      return isValidCompletedStepPattern(
        steps.map((step) => ({ result: step.result, errorCode: step.errorCategory }))
      )
        ? { outcome: "COMPLETED", errorCode: null }
        : unavailableOutcome();
    }

    if (input.errorCategory === "FILL_STALE") {
      if (isRecoveryConsistent(steps)) {
        return { outcome: "RECOVERED_AFTER_LOSS", errorCode: "FILL_STALE" };
      }
      const assertions = steps.map((step) => ({
        stepKey: step.stepKey,
        result: step.result,
        errorCode: step.errorCategory
      }));
      return isValidEvidenceStaleStopPattern(assertions)
        ? { outcome: "STOPPED_EARLY", errorCode: "FILL_STALE" }
        : unavailableOutcome();
    }

    if (isStoppedEarlyFillError(input.errorCategory)) {
      const assertions = steps.map((step) => ({
        stepKey: step.stepKey,
        result: step.result,
        errorCode: step.errorCategory
      }));
      return isValidStoppedStepPattern(assertions, input.errorCategory)
        ? { outcome: "STOPPED_EARLY", errorCode: input.errorCategory }
        : unavailableOutcome();
    }

    return unavailableOutcome();
  } catch {
    return unavailableOutcome();
  }
}
