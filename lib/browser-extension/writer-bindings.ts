import type {
  OpaqueExtractionCandidate,
  OpaqueProtectedChoiceReference,
  OpaqueProtectedFieldReference,
  ProtectedApplicationFormExtraction,
  ProtectedWriterTargetBinding
} from "@/lib/application-browser/protected-browser-session";
import { correlateProtectedApplicationFormExtraction } from "@/lib/application-browser/form-inspection-correlation";
import { applicationFormInspectionReportSchema } from "@/lib/application-runs/form-inspection";
import { PublicApiError } from "@/lib/api-errors";

// The extension never hashes. It sends the protected world's raw report, and the server derives
// the writer bindings with the companion's own correlation code (node:crypto stays here). The
// content script then seals exactly these bindings into the world, which checks each ordinal
// and field type against the live page before it will write anything.

export type ExtensionWriterBindings = Readonly<{
  formFingerprint: string;
  bindings: readonly ProtectedWriterTargetBinding[];
}>;

function opaque<T>(): T {
  return Object.freeze(Object.create(null)) as T;
}

function bindingsRefused(): PublicApiError {
  return new PublicApiError("This form could not be matched for Fill.", 422, { code: "FORM_CORRELATION_INVALID" });
}

export async function buildExtensionWriterBindings(input: Readonly<{
  report: unknown;
  authoritativeApplyHost: string;
}>): Promise<ExtensionWriterBindings> {
  const parsed = applicationFormInspectionReportSchema.safeParse(input.report);
  if (!parsed.success) throw bindingsRefused();
  const report = parsed.data;

  // One slot per field and per choice, in report order: what the companion's session builds.
  const fields = report.forms.flatMap((form, formIndex) =>
    form.sections.flatMap((section, sectionIndex) =>
      section.fields.map((field, fieldIndex) => Object.freeze({
        sourceOrdinal: Object.freeze({ form: formIndex, section: sectionIndex, field: fieldIndex }),
        reference: opaque<OpaqueProtectedFieldReference>(),
        choices: Object.freeze(field.choices.map((_, choiceIndex) => Object.freeze({
          sourceOrdinal: Object.freeze({ form: formIndex, section: sectionIndex, field: fieldIndex, choice: choiceIndex }),
          reference: opaque<OpaqueProtectedChoiceReference>()
        })))
      }))
    )
  );

  let sealed: readonly ProtectedWriterTargetBinding[] | null = null;
  const extraction: ProtectedApplicationFormExtraction = Object.freeze({
    candidate: opaque<OpaqueExtractionCandidate>(),
    report,
    fields: Object.freeze(fields),
    async sealWriterTargets(bindings: readonly ProtectedWriterTargetBinding[]) {
      sealed = bindings;
    },
    async dispose() {}
  });

  try {
    const correlated = await correlateProtectedApplicationFormExtraction({
      extraction,
      authoritativeApplyHost: input.authoritativeApplyHost
    });
    if (sealed === null) throw bindingsRefused();
    return Object.freeze({ formFingerprint: correlated.formFingerprint, bindings: sealed });
  } catch (error) {
    if (error instanceof PublicApiError) throw error;
    throw bindingsRefused();
  }
}
