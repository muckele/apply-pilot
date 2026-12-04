import assert from "node:assert/strict";
import { test } from "node:test";

import {
  applicationFormInspectionReportSchema,
  buildNormalizedApplicationFormInspection,
  canonicalJson,
  canonicalizeFormComparisonText,
  FormInspectionDomainError,
  FORM_INSPECTION_SCHEMA_VERSION,
  FORM_INSPECTION_TEXT_LIMITS,
  hashDomainSeparated,
  hasVisibleBaseCharacter,
  MAX_CHOICES_PER_FIELD,
  MAX_CHOICES_TOTAL,
  MAX_FIELDS_TOTAL,
  MAX_FORMS,
  MAX_SECTIONS_PER_FORM,
  parseNormalizedApplicationFormSnapshot,
  sanitizeFormDisplayText,
  verifyNormalizedApplicationFormSnapshot
} from "@/lib/application-runs/form-inspection";

const EMPTY_CONSTRAINTS = {
  minLength: null,
  maxLength: null,
  min: null,
  max: null,
  step: null,
  acceptedFileTypes: [] as Array<"PDF" | "DOC" | "DOCX" | "RTF" | "TXT">,
  multiple: false
};

function field(overrides: Record<string, unknown> = {}) {
  return {
    question: "Portfolio URL",
    helpText: null,
    fieldType: "URL",
    unsupportedReason: null,
    required: true,
    autocomplete: "url",
    constraints: { ...EMPTY_CONSTRAINTS },
    choices: [],
    ...overrides
  };
}

function report(fields: Array<Record<string, unknown>> = [field()], overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: FORM_INSPECTION_SCHEMA_VERSION,
    forms: [
      {
        title: "Application",
        sections: [{ heading: "Candidate details", fields }]
      }
    ],
    ...overrides
  };
}

function build(input: unknown, authoritativeApplyHost = "jobs.example.com") {
  return buildNormalizedApplicationFormInspection({ authoritativeApplyHost, report: input });
}

function choiceField(question: string, count: number) {
  return field({
    question,
    fieldType: "SELECT_ONE",
    autocomplete: null,
    choices: Array.from({ length: count }, (_, index) => ({ label: `Country ${index}`, disabled: false }))
  });
}

test("the inspection schema rejects unknown authority at every object depth", () => {
  const base = report([
    field({
      fieldType: "SELECT_ONE",
      autocomplete: null,
      choices: [{ label: "One", disabled: false }]
    })
  ]);
  const invalid = [
    { ...base, rawHtml: "<form>" },
    { ...base, forms: [{ ...base.forms[0], id: "client-form" }] },
    {
      ...base,
      forms: [{ ...base.forms[0], sections: [{ ...base.forms[0].sections[0], selector: "#section" }] }]
    },
    {
      ...base,
      forms: [
        {
          ...base.forms[0],
          sections: [
            {
              ...base.forms[0].sections[0],
              fields: [{ ...base.forms[0].sections[0].fields[0], name: "attacker-authority" }]
            }
          ]
        }
      ]
    },
    {
      ...base,
      forms: [
        {
          ...base.forms[0],
          sections: [
            {
              ...base.forms[0].sections[0],
              fields: [
                {
                  ...base.forms[0].sections[0].fields[0],
                  constraints: { ...(base.forms[0].sections[0].fields[0].constraints as typeof EMPTY_CONSTRAINTS), value: "secret" }
                }
              ]
            }
          ]
        }
      ]
    },
    {
      ...base,
      forms: [
        {
          ...base.forms[0],
          sections: [
            {
              ...base.forms[0].sections[0],
              fields: [
                {
                  ...base.forms[0].sections[0].fields[0],
                  choices: [{ label: "One", disabled: false, rawOptionValue: "yes" }]
                }
              ]
            }
          ]
        }
      ]
    }
  ];
  for (const candidate of invalid) assert.equal(applicationFormInspectionReportSchema.safeParse(candidate).success, false);
});

test("all structural collection bounds fail closed without truncation", () => {
  const fiveForms = report(undefined, {
    forms: Array.from({ length: MAX_FORMS + 1 }, (_, index) => ({
      title: `Form ${index}`,
      sections: [{ heading: null, fields: [field({ question: `Question ${index}` })] }]
    }))
  });
  assert.equal(applicationFormInspectionReportSchema.safeParse(fiveForms).success, false);

  const tooManySections = report(undefined, {
    forms: [
      {
        title: null,
        sections: Array.from({ length: MAX_SECTIONS_PER_FORM + 1 }, (_, index) => ({
          heading: `Section ${index}`,
          fields: [field({ question: `Question ${index}` })]
        }))
      }
    ]
  });
  assert.equal(applicationFormInspectionReportSchema.safeParse(tooManySections).success, false);

  const twoHundred = Array.from({ length: MAX_FIELDS_TOTAL }, (_, index) => field({ question: `Question ${index}` }));
  assert.equal(applicationFormInspectionReportSchema.safeParse(report(twoHundred)).success, true);
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([...twoHundred, field({ question: `Question ${MAX_FIELDS_TOTAL}` })])
    ).success,
    false
  );
});

test("MAX_CHOICES_PER_FIELD is exactly 256 and country-sized controls are accepted", () => {
  assert.equal(MAX_CHOICES_PER_FIELD, 256);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([choiceField("Country", 249)])).success, true);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([choiceField("Country", 256)])).success, true);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([choiceField("Country", 257)])).success, false);
  const normalized = build(report([choiceField("Country", 249)]));
  assert.equal(normalized.snapshot.forms[0].sections[0].fields[0].choices.length, 249);
});

test("aggregate choice bounds accept 1000 and reject 1001", () => {
  const oneThousand = [250, 250, 250, 250].map((count, index) => choiceField(`Country ${index}`, count));
  assert.equal(MAX_CHOICES_TOTAL, 1_000);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report(oneThousand)).success, true);
  const oneThousandOne = [251, 250, 250, 250].map((count, index) => choiceField(`Country ${index}`, count));
  assert.equal(applicationFormInspectionReportSchema.safeParse(report(oneThousandOne)).success, false);
});

test("normalized text bounds are enforced after Unicode normalization", () => {
  const limits = FORM_INSPECTION_TEXT_LIMITS;
  assert.equal(applicationFormInspectionReportSchema.safeParse(report(undefined, { forms: [{ title: "a".repeat(limits.formOrSection.codePoints), sections: [{ heading: null, fields: [field()] }] }] })).success, true);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report(undefined, { forms: [{ title: "a".repeat(limits.formOrSection.codePoints + 1), sections: [{ heading: null, fields: [field()] }] }] })).success, false);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ question: "q".repeat(limits.question.codePoints) })])).success, true);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ question: "q".repeat(limits.question.codePoints + 1) })])).success, false);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ helpText: "h".repeat(limits.helpText.codePoints) })])).success, true);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ helpText: "h".repeat(limits.helpText.codePoints + 1) })])).success, false);
  const longChoice = field({ fieldType: "SELECT_ONE", autocomplete: null, choices: [{ label: "x".repeat(limits.choiceLabel.codePoints + 1), disabled: false }] });
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([longChoice])).success, false);
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ question: "Ａ".repeat(500) })])).success, true);
});

test("the dedicated Unicode canonicalizer preserves meaning while removing unsafe formatting", () => {
  assert.equal(sanitizeFormDisplayText("  Café\u00a0Ａ＋Ｂ\u202e\n résumé?  "), "Café A+B résumé?");
  assert.equal(canonicalizeFormComparisonText("École—東京 №２"), "école—東京 no2");
  assert.notEqual(canonicalizeFormComparisonText("resume"), canonicalizeFormComparisonText("résumé"));
  assert.notEqual(canonicalizeFormComparisonText("東京"), canonicalizeFormComparisonText("大阪"));
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ question: "bad\ud800text" })])).success, false);
});

test("compatibility normalization cannot erase an untrusted classifier boundary", () => {
  for (const heading of [
    "The compa\u00a8ny owns the LinkedIn profile",
    "The compa\u00b4ny owns the LinkedIn profile",
    "The companyⒶowns the LinkedIn profile"
  ]) {
    const candidate = report([field({ question: "LinkedIn", fieldType: "URL" })], {
      forms: [
        {
          title: "Application",
          sections: [{ heading, fields: [field({ question: "LinkedIn", fieldType: "URL" })] }]
        }
      ]
    });
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(candidate).success,
      false,
      heading
    );
    assert.throws(() => build(candidate), heading);
  }

  for (const heading of [
    "The compa \u0308ny owns the LinkedIn profile",
    "The compa\tny owns the LinkedIn profile",
    "The compa\u00a0ny owns the LinkedIn profile"
  ]) {
    const canonicalizedBoundary = report(
      [field({ question: "LinkedIn", fieldType: "URL" })],
      {
        forms: [
          {
            title: "Application",
            sections: [
              {
                heading,
                fields: [field({ question: "LinkedIn", fieldType: "URL" })]
              }
            ]
          }
        ]
      }
    );
    const built = build(canonicalizedBoundary);
    const normalized = built.snapshot.forms[0].sections[0].fields[0];
    assert.notEqual(normalized.permittedDisposition, "PROPOSABLE", heading);
    assert.deepEqual(
      verifyNormalizedApplicationFormSnapshot({
        authoritativeApplyHost: "jobs.example.com",
        expectedFormFingerprint: built.formFingerprint,
        snapshot: built.snapshot
      }),
      built.snapshot
    );
  }
});

test("case and presentation whitespace do not alter identities or fingerprints", () => {
  const first = build(
    report([
      field({
        question: "LinkedIn URL",
        helpText: "Your PROFESSIONAL profile",
        choices: [],
        autocomplete: "url"
      })
    ])
  );
  const second = build(
    report([
      field({
        question: "  linkedin\nurl ",
        helpText: "your professional PROFILE",
        choices: [],
        autocomplete: "url"
      })
    ], {
      forms: [
        {
          title: "application",
          sections: [
            {
              heading: "candidate DETAILS",
              fields: [
                field({
                  question: "  linkedin\nurl ",
                  helpText: "your professional PROFILE",
                  choices: [],
                  autocomplete: "url"
                })
              ]
            }
          ]
        }
      ]
    })
  );
  const a = first.snapshot.forms[0].sections[0].fields[0];
  const b = second.snapshot.forms[0].sections[0].fields[0];
  assert.equal(a.normalizedFieldKey, b.normalizedFieldKey);
  assert.equal(a.fieldFingerprint, b.fieldFingerprint);
  assert.equal(first.formFingerprint, second.formFingerprint);
});

test("unsupported controls are inert and hidden controls are forbidden", () => {
  for (const unsupportedReason of ["PASSWORD", "RICH_TEXT", "CUSTOM_COMBOBOX"] as const) {
    const normalized = build(
      report([
        field({
          question: `Unsupported ${unsupportedReason}`,
          fieldType: "UNSUPPORTED",
          unsupportedReason,
          autocomplete: null
        })
      ])
    ).snapshot.forms[0].sections[0].fields[0];
    assert.equal(normalized.fieldType, "UNSUPPORTED");
    assert.equal(normalized.permittedDisposition, "UNSUPPORTED");
  }
  assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ fieldType: "HIDDEN" })])).success, false);

  const multiple = build(
    report([
      field({
        question: "Upload résumé",
        fieldType: "FILE_UPLOAD",
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, acceptedFileTypes: ["PDF"], multiple: true }
      })
    ])
  ).snapshot.forms[0].sections[0].fields[0];
  assert.equal(multiple.fieldType, "UNSUPPORTED");
  assert.equal(multiple.unsupportedReason, "MULTIPLE_FILE_UPLOAD");
  assert.equal(multiple.permittedDisposition, "UNSUPPORTED");
});

test("supported controls preserve classifier-origin unsupported reasons through verification", () => {
  for (const [question, expectedReason] of [
    ["Trace identifier", "UNKNOWN_QUESTION"],
    ["GitHub URL and GitLab URL", "AMBIGUOUS_FIELD"]
  ] as const) {
    const built = build(
      report([field({ question, fieldType: "URL", autocomplete: null })])
    );
    const normalized = built.snapshot.forms[0].sections[0].fields[0];
    assert.equal(normalized.fieldType, "URL");
    assert.equal(normalized.unsupportedReason, null);
    assert.equal(normalized.permittedDisposition, "UNSUPPORTED");
    assert.equal(normalized.dispositionReason, expectedReason);
    assert.deepEqual(parseNormalizedApplicationFormSnapshot(built.snapshot), built.snapshot);
    assert.deepEqual(
      verifyNormalizedApplicationFormSnapshot({
        authoritativeApplyHost: "jobs.example.com",
        expectedFormFingerprint: built.formFingerprint,
        snapshot: built.snapshot
      }),
      built.snapshot
    );
  }
});

test("constraint and control incompatibilities are rejected", () => {
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ constraints: { ...EMPTY_CONSTRAINTS, minLength: 10, maxLength: 2 } })])
    ).success,
    false
  );
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ fieldType: "NUMBER", constraints: { ...EMPTY_CONSTRAINTS, minLength: 1 } })])
    ).success,
    false
  );
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ fieldType: "TEXT", constraints: { ...EMPTY_CONSTRAINTS, min: "1" } })])
    ).success,
    false
  );
  assert.throws(
    () => build(report([field({ fieldType: "NUMBER", constraints: { ...EMPTY_CONSTRAINTS, min: "2", max: "1" } })])),
    FormInspectionDomainError
  );
});

test("choice keys and fingerprints ignore choice order but bind disabled state", () => {
  const choices = [
    { label: "Yes", disabled: false },
    { label: "No", disabled: false }
  ];
  const first = build(report([field({ question: "Select availability", fieldType: "RADIO_GROUP", autocomplete: null, choices })]));
  const reordered = build(
    report([field({ question: "Select availability", fieldType: "RADIO_GROUP", autocomplete: null, choices: [...choices].reverse() })])
  );
  assert.deepEqual(first.snapshot, reordered.snapshot);
  assert.equal(first.formFingerprint, reordered.formFingerprint);

  const disabled = build(
    report([
      field({
        question: "Select availability",
        fieldType: "RADIO_GROUP",
        autocomplete: null,
        choices: [{ label: "Yes", disabled: true }, choices[1]]
      })
    ])
  );
  assert.notEqual(first.formFingerprint, disabled.formFingerprint);
});

test("duplicate canonical choices make only the field unsupported", () => {
  const normalized = build(
    report([
      field({
        question: "Choose one",
        fieldType: "SELECT_ONE",
        autocomplete: null,
        choices: [
          { label: "Café", disabled: false },
          { label: "  CAFÉ ", disabled: false }
        ]
      })
    ])
  ).snapshot.forms[0].sections[0].fields[0];
  assert.equal(normalized.fieldType, "UNSUPPORTED");
  assert.equal(normalized.unsupportedReason, "AMBIGUOUS_CHOICES");
  assert.deepEqual(normalized.choices, []);
});

test("field order is immaterial while material semantics alter fingerprints", () => {
  const fields = [field({ question: "LinkedIn URL" }), field({ question: "Available start date", fieldType: "DATE", autocomplete: null })];
  const first = build(report(fields));
  const reversed = build(report([...fields].reverse()));
  assert.deepEqual(first.snapshot, reversed.snapshot);
  assert.equal(first.formFingerprint, reversed.formFingerprint);

  const changed = build(report([fields[0], field({ ...fields[1], required: false, helpText: "Use YYYY-MM-DD" })]));
  assert.notEqual(first.formFingerprint, changed.formFingerprint);
});

test("confirmation semantics create distinct server-owned field identities", () => {
  const normalized = build(
    report([
      field({ question: "Email address", fieldType: "EMAIL", autocomplete: "email" }),
      field({ question: "Confirm email address", fieldType: "EMAIL", autocomplete: "email" })
    ])
  );
  const fields = normalized.snapshot.forms[0].sections[0].fields;
  assert.deepEqual(
    fields.map((item) => item.semanticFieldKey).sort(),
    ["contact.email", "contact.email.confirmation"]
  );
  assert.notEqual(fields[0].normalizedFieldKey, fields[1].normalizedFieldKey);
});

test("duplicate members are anonymous while a unique field survives", () => {
  const normalized = build(report([
    field({ question: "Portfolio URL" }),
    field({ question: "Portfolio URL" }),
    field({ question: "LinkedIn URL" })
  ]));
  const section = normalized.snapshot.forms[0].sections[0];
  assert.equal(normalized.snapshot.schemaVersion, 2);
  assert.equal(normalized.fieldCount, 3);
  assert.equal(normalized.uniqueFieldCount, 1);
  assert.equal(normalized.ambiguousQuestionCount, 2);
  assert.equal(normalized.ambiguousRequiredCount, 2);
  assert.equal(section.fields.length, 1);
  assert.equal(section.ambiguousMembers?.length, 2);
  assert.deepEqual(Object.keys(section.ambiguousMembers![0]).sort(), [
    "collisionKey", "memberIntegrityDigest", "required"
  ]);
  assert.equal(normalized.snapshot.ambiguityGroups?.length, 1);
  assert.equal(normalized.snapshot.ambiguityGroups?.[0].memberCount, 2);
  assert.deepEqual(parseNormalizedApplicationFormSnapshot(normalized.snapshot), normalized.snapshot);
});

test("ambiguous member reorder is canonical and cardinality or material changes freshness", () => {
  const first = field({ question: "Portfolio URL", helpText: "First" });
  const second = field({ question: "Portfolio URL", helpText: "Second" });
  const unique = field({ question: "LinkedIn URL" });
  const base = build(report([first, second, unique]));
  const reordered = build(report([second, unique, first]));
  assert.deepEqual(base.snapshot, reordered.snapshot);
  assert.equal(base.formFingerprint, reordered.formFingerprint);
  assert.notEqual(base.formFingerprint, build(report([first, second, second, unique])).formFingerprint);
  assert.notEqual(base.formFingerprint, build(report([first, { ...second, required: false }, unique])).formFingerprint);
});

test("an entirely ambiguous form has no unique fields and verifies as v2", () => {
  const normalized = build(report([field(), field()]));
  assert.equal(normalized.uniqueFieldCount, 0);
  assert.equal(normalized.snapshot.forms[0].sections[0].fields.length, 0);
  assert.equal(normalized.snapshot.ambiguityGroups?.[0].memberCount, 2);
  assert.deepEqual(verifyNormalizedApplicationFormSnapshot({
    authoritativeApplyHost: "jobs.example.com",
    expectedFormFingerprint: normalized.formFingerprint,
    snapshot: normalized.snapshot
  }), normalized.snapshot);
});

test("three duplicate members across sections form one global anonymous group", () => {
  const duplicate = field({ question: "Portfolio URL" });
  const input = report();
  input.forms[0].sections = [
    { heading: "Candidate details", fields: [duplicate, field({ question: "LinkedIn URL" })] },
    { heading: "Candidate details", fields: [duplicate, duplicate] }
  ];
  const built = build(input);
  assert.equal(built.uniqueFieldCount, 1);
  assert.equal(built.ambiguousQuestionCount, 3);
  assert.equal(built.snapshot.ambiguityGroups?.length, 1);
  assert.equal(built.snapshot.ambiguityGroups?.[0].memberCount, 3);
  assert.deepEqual(built.snapshot.forms[0].sections.map((section) => section.ambiguousMembers?.length).sort(), [1, 2]);
  assert.notEqual(built.formFingerprint, build(report([duplicate, duplicate, field({ question: "LinkedIn URL" })])).formFingerprint);
});

test("ambiguous upload and differing select choices remain anonymous but freshness-sensitive", () => {
  const upload = field({ question: "Upload resume", fieldType: "FILE_UPLOAD", autocomplete: null });
  const uploads = build(report([upload, upload]));
  assert.equal(uploads.uniqueFieldCount, 0);
  assert.equal(uploads.snapshot.forms[0].sections[0].fields.length, 0);
  const select = field({
    question: "Preferred location", fieldType: "SELECT_ONE", autocomplete: null,
    choices: [{ label: "Remote", disabled: false }]
  });
  const alternate = { ...select, choices: [{ label: "Hybrid", disabled: false }] };
  const first = build(report([select, alternate]));
  assert.equal(first.ambiguousQuestionCount, 2);
  assert.equal(first.uniqueFieldCount, 0);
  assert.notEqual(first.formFingerprint, build(report([select, select])).formFingerprint);
  assert.equal(first.formFingerprint, build(report([alternate, select])).formFingerprint);
});

test("raw unsupported reasons remain in anonymous member integrity when normalized disposition is equal", () => {
  const password = field({ question: "Extra answer", fieldType: "UNSUPPORTED", unsupportedReason: "PASSWORD", autocomplete: null });
  const richText = { ...password, unsupportedReason: "RICH_TEXT" };
  const first = build(report([password, richText]));
  const second = build(report([password, password]));
  assert.equal(first.ambiguousQuestionCount, 2);
  assert.notEqual(first.formFingerprint, second.formFingerprint);
});

test("tampered anonymous group counts and member commitments fail stored verification", () => {
  const built = build(report([field(), field()]));
  const count = JSON.parse(JSON.stringify(built.snapshot));
  count.ambiguityGroups![0].memberCount = 3;
  assert.throws(() => parseNormalizedApplicationFormSnapshot(count));
  const member = JSON.parse(JSON.stringify(built.snapshot));
  member.forms[0].sections[0].ambiguousMembers![0].memberIntegrityDigest = "0".repeat(64);
  assert.throws(() => parseNormalizedApplicationFormSnapshot(member));
});

test("legacy v1 snapshots verify only in their original fingerprint domain", () => {
  const v2 = build(report([field({ question: "LinkedIn URL" })]));
  const form = v2.snapshot.forms[0];
  const section = form.sections[0];
  const heading = canonicalizeFormComparisonText(section.heading ?? "");
  const sectionKey = hashDomainSeparated("application-form-section-key:v1\0", {
    fieldKeys: section.fields.map((entry) => entry.normalizedFieldKey), heading
  });
  const title = canonicalizeFormComparisonText(form.title ?? "");
  const formKey = hashDomainSeparated("application-form-form-key:v1\0", { sectionKeys: [sectionKey], title });
  const v1 = {
    schemaVersion: 1, normalizerVersion: 1, classifierVersion: v2.snapshot.classifierVersion,
    fingerprintVersion: 1,
    forms: [{ formKey, title: form.title, sections: [{ sectionKey, heading: section.heading, fields: section.fields }] }]
  };
  assert.deepEqual(parseNormalizedApplicationFormSnapshot(v1), v1);
  assert.throws(() => parseNormalizedApplicationFormSnapshot({ ...v1, schemaVersion: 2 }));
});

test("a v2 section cannot erase all observed field occurrences", () => {
  const snapshot = JSON.parse(JSON.stringify(build(report([field()])).snapshot));
  const form = snapshot.forms[0];
  const section = form.sections[0];
  section.fields = [];
  section.sectionKey = hashDomainSeparated("application-form-section-key:v2\0", {
    fieldKeys: [], heading: canonicalizeFormComparisonText(section.heading ?? ""), ambiguousMembers: []
  });
  form.formKey = hashDomainSeparated("application-form-form-key:v2\0", {
    sectionKeys: [section.sectionKey], title: canonicalizeFormComparisonText(form.title ?? "")
  });
  assert.throws(() => parseNormalizedApplicationFormSnapshot(snapshot));
});

test("the authoritative host is explicit fingerprint material and URL parts are not input", () => {
  const input = report([field()]);
  assert.notEqual(build(input, "jobs.example.com").formFingerprint, build(input, "careers.example.com").formFingerprint);
  assert.equal(applicationFormInspectionReportSchema.safeParse({ ...input, applyUrl: "https://jobs.example.com/path?q=1#x" }).success, false);
});

test("the normalized snapshot contains no client, source, browser, or proposal authority", () => {
  const snapshot = build(report([field()])).snapshot;
  const keys = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        keys.add(key);
        visit(child);
      }
    }
  };
  visit(snapshot);
  for (const forbidden of [
    "rawHtml",
    "dom",
    "selector",
    "id",
    "name",
    "value",
    "currentValue",
    "rawOptionValue",
    "sourceId",
    "sourceIds",
    "evidenceIds",
    "proposal",
    "adapterHint",
    "applyUrl"
  ]) {
    assert.equal(keys.has(forbidden), false, `snapshot unexpectedly contained ${forbidden}`);
  }
});

test("raw and normalized Unicode bounds both fail closed", () => {
  const removableOversize = `${"\0".repeat(FORM_INSPECTION_TEXT_LIMITS.question.codePoints + 1)}Q`;
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(report([field({ question: removableOversize })])).success,
    false
  );
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ question: "😀".repeat(FORM_INSPECTION_TEXT_LIMITS.question.codePoints) })])
    ).success,
    true
  );
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ question: "😀".repeat(FORM_INSPECTION_TEXT_LIMITS.question.codePoints + 1) })])
    ).success,
    false
  );
});

test("canonical JSON rejects array accessors without invoking them", () => {
  let getterCalls = 0;
  const accessorArray = ["placeholder"];
  Object.defineProperty(accessorArray, "0", {
    configurable: true,
    enumerable: true,
    get() {
      getterCalls += 1;
      return "dynamic";
    }
  });
  assert.throws(() => canonicalJson(accessorArray));
  assert.equal(getterCalls, 0);
});

test("normalized snapshots reject tampering, noncanonical order, and fingerprint mismatch", () => {
  const built = build(
    report([
      field({ question: "LinkedIn URL" }),
      field({ question: "Available start date", fieldType: "DATE", autocomplete: null })
    ])
  );
  assert.deepEqual(parseNormalizedApplicationFormSnapshot(structuredClone(built.snapshot)), built.snapshot);
  assert.deepEqual(
    verifyNormalizedApplicationFormSnapshot({
      authoritativeApplyHost: "jobs.example.com",
      expectedFormFingerprint: built.formFingerprint,
      snapshot: structuredClone(built.snapshot)
    }),
    built.snapshot
  );

  const mutateFirstField = (patch: Record<string, unknown>) => {
    const snapshot = structuredClone(built.snapshot) as unknown as {
      forms: Array<{ sections: Array<{ fields: Array<Record<string, unknown>> }> }>;
    };
    Object.assign(snapshot.forms[0].sections[0].fields[0], patch);
    return snapshot;
  };
  for (const snapshot of [
    mutateFirstField({ normalizedQuestion: "tampered" }),
    mutateFirstField({ semanticFieldKey: "professional.website" }),
    mutateFirstField({ classification: "CONTACT" }),
    mutateFirstField({ permittedDisposition: "EXCLUDED", dispositionReason: "POLICY_EXCLUDED" })
  ]) {
    assert.throws(() => parseNormalizedApplicationFormSnapshot(snapshot));
  }

  const reordered = structuredClone(built.snapshot) as unknown as {
    forms: Array<{ sections: Array<{ fields: Array<unknown> }> }>;
  };
  reordered.forms[0].sections[0].fields.reverse();
  assert.throws(() => parseNormalizedApplicationFormSnapshot(reordered));

  const extraAuthority = structuredClone(built.snapshot) as unknown as {
    forms: Array<{ sections: Array<{ fields: Array<Record<string, unknown>> }> }>;
  };
  extraAuthority.forms[0].sections[0].fields[0].sourceId = "forbidden";
  assert.throws(() => parseNormalizedApplicationFormSnapshot(extraAuthority));
  assert.throws(() =>
    verifyNormalizedApplicationFormSnapshot({
      authoritativeApplyHost: "jobs.example.com",
      expectedFormFingerprint: "0".repeat(64),
      snapshot: built.snapshot
    })
  );
});

test("normalized constraints and sensitive unsupported controls retain closed semantics", () => {
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ constraints: { ...EMPTY_CONSTRAINTS, minLength: 0, maxLength: 4_000 } })])
    ).success,
    true
  );
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ constraints: { ...EMPTY_CONSTRAINTS, maxLength: 4_001 } })])
    ).success,
    false
  );
  assert.doesNotThrow(() =>
    build(
      report([
        field({
          fieldType: "NUMBER",
          constraints: { ...EMPTY_CONSTRAINTS, min: "1".repeat(64), step: "1" }
        })
      ])
    )
  );
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(
      report([field({ fieldType: "NUMBER", constraints: { ...EMPTY_CONSTRAINTS, min: "1".repeat(65) } })])
    ).success,
    false
  );
  assert.throws(() =>
    build(report([field({ fieldType: "DATE", constraints: { ...EMPTY_CONSTRAINTS, min: "2023-02-29" } })]))
  );
  assert.throws(() =>
    build(report([field({ fieldType: "NUMBER", constraints: { ...EMPTY_CONSTRAINTS, step: "0" } })]))
  );

  const sensitiveUnsupported = build(
    report([
      field({
        question: "Voluntary disability status",
        fieldType: "UNSUPPORTED",
        unsupportedReason: "PASSWORD",
        autocomplete: null
      })
    ])
  ).snapshot.forms[0].sections[0].fields[0];
  assert.equal(sensitiveUnsupported.classification, "DISABILITY");
  assert.equal(sensitiveUnsupported.permittedDisposition, "EXCLUDED");
  assert.equal(sensitiveUnsupported.dispositionReason, "POLICY_EXCLUDED");
});

test("the narrow invisible-text policy removes separator controls without breaking legitimate Unicode", () => {
  const strippedInvisibleIdentities = [
    "\u00ad",
    "\u061c",
    "\u115f",
    "\u1160",
    "\u180e",
    "\u200b",
    "\u2060",
    "\u2061",
    "\u2064",
    "\u2065",
    "\u206a",
    "\u206f",
    "\u3164",
    "\ufeff",
    "\uffa0"
  ] as const;
  for (const invisible of strippedInvisibleIdentities) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({ question: invisible })])).success,
      false
    );
    assert.throws(() => build(report([field({ question: invisible })])));
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(
        report([
          field({
            question: "Choice",
            fieldType: "SELECT_ONE",
            autocomplete: null,
            choices: [{ label: invisible, disabled: false }]
          })
        ])
      ).success,
      false
    );
    assert.equal(sanitizeFormDisplayText(`Y${invisible}es`), "Yes");

    const combining = `e${invisible}\u0301`;
    const sanitized = sanitizeFormDisplayText(combining);
    assert.equal(sanitized, "é");
    assert.equal(sanitizeFormDisplayText(sanitized), sanitized);
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(
        report([field({ question: combining, helpText: combining })])
      ).success,
      false
    );
    assert.throws(() => build(report([field({ question: combining, helpText: combining })])));

    for (const helpText of [
      `Your comp${invisible}any LinkedIn profile`,
      `The${invisible}company owns the LinkedIn profile`
    ]) {
      const unsafeReport = report([field({ question: "LinkedIn", helpText })]);
      assert.equal(applicationFormInspectionReportSchema.safeParse(unsafeReport).success, false);
      assert.throws(() => build(unsafeReport));
    }
  }
  const blankBases = ["\u115f", "\u1160", "\u2800", "\u3164", "\uffa0"] as const;
  for (const blankBase of blankBases) {
    assert.equal(hasVisibleBaseCharacter(blankBase), false);
  }
  for (const markOnly of ["\u200c", "\u200d", "\u0301", "\ufe0f", ...blankBases]) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({ question: markOnly })])).success,
      false
    );
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(
        report([
          field({
            question: "Choice",
            fieldType: "SELECT_ONE",
            autocomplete: null,
            choices: [{ label: markOnly, disabled: false }]
          })
        ])
      ).success,
      false
    );
  }

  for (const invisible of strippedInvisibleIdentities) {
    const collisionReport = report(
      [
        field({
          question: "Choose one",
          fieldType: "SELECT_ONE",
          autocomplete: null,
          choices: [
            { label: "Yes", disabled: false },
            { label: `Y${invisible}es`, disabled: false }
          ]
        })
      ]
    );
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(collisionReport).success,
      false,
      JSON.stringify(invisible)
    );
    assert.throws(() => build(collisionReport), JSON.stringify(invisible));
  }

  const legitimateTexts = [
    "العَرَبِيَّة",
    "עברית",
    "안녕하세요",
    "e\u0301",
    "A\u034f\u0301",
    "ក\u17b4",
    "ᠠ\u180b",
    "👩‍💻",
    "✈️",
    "🏴\u{e0067}\u{e0062}\u{e007f}",
    "क्‍ष",
    "می\u200cروم",
    "⠋\u2800⠕"
  ] as const;
  for (const text of legitimateTexts) {
    assert.equal(applicationFormInspectionReportSchema.safeParse(report([field({ question: text })])).success, true);
  }
  assert.equal(sanitizeFormDisplayText("👩‍💻"), "👩‍💻");
  assert.equal(sanitizeFormDisplayText("می\u200cروم"), "می\u200cروم");

  for (const invisible of [
    "\u034f",
    "\u17b4",
    "\u180b",
    "\u200c",
    "\u200d",
    "\ufe0f",
    "\u{e0020}",
    "\u2800"
  ]) {
    const hostileLink = build(
      report([
        field({ question: "LinkedIn", helpText: `Your comp${invisible}any LinkedIn profile` })
      ])
    ).snapshot.forms[0].sections[0].fields[0];
    const boundaryLink = build(
      report([field({ question: "LinkedIn", helpText: `The${invisible}company owns the LinkedIn profile` })])
    ).snapshot.forms[0].sections[0].fields[0];
    const mixedLink = build(
      report([
        field({
          question: "LinkedIn",
          helpText: `The${invisible}co${invisible}mpany owns the LinkedIn profile`
        })
      ])
    ).snapshot.forms[0].sections[0].fields[0];
    assert.notEqual(hostileLink.permittedDisposition, "PROPOSABLE");
    assert.notEqual(boundaryLink.permittedDisposition, "PROPOSABLE");
    assert.notEqual(mixedLink.permittedDisposition, "PROPOSABLE");

    const hostileDocument = build(
      report([
        field({
          question: "Upload your resume",
          helpText: `Resume for the recr${invisible}uiter`,
          fieldType: "FILE_UPLOAD",
          autocomplete: null
        })
      ])
    ).snapshot.forms[0].sections[0].fields[0];
    const boundaryDocument = build(
      report([
        field({
          question: "Upload your resume",
          helpText: `Resume for the${invisible}recruiter`,
          fieldType: "FILE_UPLOAD",
          autocomplete: null
        })
      ])
    ).snapshot.forms[0].sections[0].fields[0];
    assert.notEqual(hostileDocument.permittedDisposition, "PROPOSABLE");
    assert.notEqual(boundaryDocument.permittedDisposition, "PROPOSABLE");
  }

  const baseline = build(report([field({ question: "Visible question" })]));
  for (const blankBase of blankBases) {
    const tampered = structuredClone(baseline.snapshot) as unknown as {
      forms: Array<{ sections: Array<{ fields: Array<{ question: string | null }> }> }>;
    };
    tampered.forms[0].sections[0].fields[0].question = blankBase;
    assert.throws(() => parseNormalizedApplicationFormSnapshot(tampered), JSON.stringify(blankBase));
  }

  for (const legitimate of legitimateTexts) {
    const normalized = build(report([field({ helpText: legitimate })])).snapshot.forms[0].sections[0]
      .fields[0];
    assert.equal(normalized.helpText, sanitizeFormDisplayText(legitimate));
  }
});

test("malformed high and low surrogate variants fail at the raw text boundary", () => {
  for (const malformed of ["\udc00", "before\udc00after", "before\ud800after", "\ud800\ud800", "\udc00\udfff"]) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({ question: malformed })])).success,
      false,
      JSON.stringify(malformed)
    );
  }
});

test("length constraints reject negative zero consistently in raw, builder, and normalized snapshots", () => {
  for (const invalid of [-0, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
    const candidate = report([field({ constraints: { ...EMPTY_CONSTRAINTS, minLength: invalid } })]);
    assert.equal(applicationFormInspectionReportSchema.safeParse(candidate).success, false);
    assert.throws(() => build(candidate));
  }
  for (const valid of [0, 4_000]) {
    const candidate = report([field({ constraints: { ...EMPTY_CONSTRAINTS, minLength: valid } })]);
    assert.equal(applicationFormInspectionReportSchema.safeParse(candidate).success, true);
    assert.doesNotThrow(() => build(candidate));
  }

  const built = build(report([field({ constraints: { ...EMPTY_CONSTRAINTS, minLength: 0 } })]));
  const tampered = structuredClone(built.snapshot) as unknown as {
    forms: Array<{ sections: Array<{ fields: Array<{ constraints: { minLength: number | null } }> }> }>;
  };
  tampered.forms[0].sections[0].fields[0].constraints.minLength = -0;
  assert.throws(() => parseNormalizedApplicationFormSnapshot(tampered));
  assert.throws(() => canonicalJson(-0));
});

test("classification-sensitive duplicate choices build and reverify against the final unsupported type", () => {
  const cases = [
    ["LinkedIn", "PROFESSIONAL_LINK"],
    ["Availability", "AVAILABILITY"],
    ["Voluntary disability status", "DISABILITY"],
    ["Choose one", "UNKNOWN"]
  ] as const;

  for (const [question, expectedClassification] of cases) {
    const built = build(
      report([
        field({
          question,
          fieldType: "SELECT_ONE",
          autocomplete: null,
          choices: [
            { label: "Café", disabled: false },
            { label: " CAFÉ ", disabled: true }
          ]
        })
      ])
    );
    const normalized = built.snapshot.forms[0].sections[0].fields[0];
    assert.equal(normalized.fieldType, "UNSUPPORTED", question);
    assert.equal(normalized.unsupportedReason, "AMBIGUOUS_CHOICES", question);
    assert.equal(normalized.classification, expectedClassification, question);
    assert.notEqual(normalized.permittedDisposition, "PROPOSABLE", question);
    assert.deepEqual(normalized.choices, []);
    assert.deepEqual(parseNormalizedApplicationFormSnapshot(structuredClone(built.snapshot)), built.snapshot);
    assert.deepEqual(
      verifyNormalizedApplicationFormSnapshot({
        authoritativeApplyHost: "jobs.example.com",
        expectedFormFingerprint: built.formFingerprint,
        snapshot: structuredClone(built.snapshot)
      }),
      built.snapshot
    );
  }
});

test("form and section presentation order is immaterial", () => {
  const forms = [
    {
      title: "First",
      sections: [
        { heading: "Links", fields: [field({ question: "LinkedIn URL" })] },
        {
          heading: "Timing",
          fields: [field({ question: "When can you start?", fieldType: "DATE", autocomplete: null })]
        }
      ]
    },
    {
      title: "Second",
      sections: [{ heading: "Contact", fields: [field({ question: "Email address", fieldType: "EMAIL", autocomplete: "email" })] }]
    }
  ];
  const baseline = build(report(undefined, { forms }));
  const reorderedForms = build(report(undefined, { forms: [...forms].reverse() }));
  const reorderedSections = build(
    report(undefined, {
      forms: [{ ...forms[0], sections: [...forms[0].sections].reverse() }, forms[1]]
    })
  );
  assert.deepEqual(reorderedForms.snapshot, baseline.snapshot);
  assert.equal(reorderedForms.formFingerprint, baseline.formFingerprint);
  assert.deepEqual(reorderedSections.snapshot, baseline.snapshot);
  assert.equal(reorderedSections.formFingerprint, baseline.formFingerprint);
});

test("each field-fingerprint material input changes identity one at a time", () => {
  const fingerprint = (candidate: Record<string, unknown>) =>
    build(report([candidate as unknown as ReturnType<typeof field>])).snapshot.forms[0].sections[0].fields[0]
      .fieldFingerprint;
  const choiceBase = field({
    question: "Availability",
    fieldType: "SELECT_ONE",
    autocomplete: null,
    choices: [
      { label: "Morning", disabled: false },
      { label: "Evening", disabled: false }
    ]
  });
  const choiceFingerprint = fingerprint(choiceBase);
  for (const mutant of [
    { ...choiceBase, required: false },
    { ...choiceBase, helpText: "Choose one schedule" },
    {
      ...choiceBase,
      choices: [
        { label: "Morning", disabled: true },
        { label: "Evening", disabled: false }
      ]
    },
    {
      ...choiceBase,
      choices: [
        { label: "Morning", disabled: false },
        { label: "Night", disabled: false }
      ]
    },
    { ...choiceBase, fieldType: "RADIO_GROUP" }
  ]) {
    assert.notEqual(fingerprint(mutant), choiceFingerprint);
  }

  const textBase = field({ question: "Portfolio URL", fieldType: "URL", autocomplete: null });
  assert.notEqual(fingerprint({ ...textBase, autocomplete: "url" }), fingerprint(textBase));
  const constrained = field({ question: "Profile", fieldType: "TEXT", autocomplete: null });
  assert.notEqual(
    fingerprint({ ...constrained, constraints: { ...EMPTY_CONSTRAINTS, maxLength: 100 } }),
    fingerprint(constrained)
  );
});

test("canonical JSON handles object descriptors and Unicode keys without hidden execution", () => {
  let getterCalls = 0;
  const accessor: Record<string, unknown> = {};
  Object.defineProperty(accessor, "value", {
    enumerable: true,
    get() {
      getterCalls += 1;
      return "dynamic";
    }
  });
  assert.throws(() => canonicalJson(accessor));
  assert.equal(getterCalls, 0);

  const symbolKeyed = { visible: true } as Record<PropertyKey, unknown>;
  symbolKeyed[Symbol("hidden")] = true;
  assert.throws(() => canonicalJson(symbolKeyed));
  assert.throws(() => canonicalJson(Object.assign(Object.create({ inherited: true }), { own: true })));
  assert.equal(canonicalJson({ "😀": 3, "é": 2, a: 1 }), "{\"a\":1,\"é\":2,\"😀\":3}");
});

// The location typeahead: the reader marks a combobox text input that names its suggestion list
// (`constraints.typeahead`). Only the applicant's own location may be one; any other typeahead
// is normalized exactly as an unsupported custom combobox, so nothing proposes for it.
test("a Location typeahead keeps its marker; any other typeahead is an unsupported combobox", () => {
  const location = build(report([
    field({
      question: "Location",
      helpText: "City, State, Country",
      fieldType: "TEXT",
      autocomplete: null,
      required: true,
      constraints: { ...EMPTY_CONSTRAINTS, typeahead: true }
    })
  ])).snapshot.forms[0].sections[0].fields[0];
  assert.equal(location.fieldType, "TEXT");
  assert.equal(location.semanticFieldKey, "contact.location");
  assert.equal(location.permittedDisposition, "PROPOSABLE");
  assert.equal(location.unsupportedReason, null);
  assert.equal(location.constraints.typeahead, true);

  // A plain text Location field has no marker, so fields without one keep their identities.
  const plain = build(report([
    field({ question: "Location", helpText: "City, State, Country", fieldType: "TEXT", autocomplete: null })
  ])).snapshot.forms[0].sections[0].fields[0];
  assert.equal("typeahead" in plain.constraints, false);
  assert.notEqual(plain.fieldFingerprint, location.fieldFingerprint);
  assert.equal(plain.normalizedFieldKey, location.normalizedFieldKey);

  for (const question of ["School", "Email address", "Country", "City", null]) {
    const other = build(report([
      field({
        question,
        fieldType: "TEXT",
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, maxLength: 100, typeahead: true }
      })
    ])).snapshot.forms[0].sections[0].fields[0];
    assert.equal(other.fieldType, "UNSUPPORTED", String(question));
    assert.equal(other.unsupportedReason, "CUSTOM_COMBOBOX", String(question));
    assert.equal(other.permittedDisposition, "UNSUPPORTED", String(question));
    assert.equal(other.dispositionReason, "UNSUPPORTED_CONTROL", String(question));
    assert.deepEqual(other.constraints, { ...EMPTY_CONSTRAINTS }, String(question));
  }
});

test("the typeahead marker is only ever true, only on a text input, and survives verification", () => {
  for (const constraints of [
    { ...EMPTY_CONSTRAINTS, typeahead: false },
    { ...EMPTY_CONSTRAINTS, typeahead: "yes" }
  ]) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({ question: "Location", fieldType: "TEXT", autocomplete: null, constraints })])).success,
      false,
      JSON.stringify(constraints)
    );
  }
  for (const fieldType of ["EMAIL", "URL", "TEXTAREA", "UNSUPPORTED"]) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({
        question: "Location",
        fieldType,
        unsupportedReason: fieldType === "UNSUPPORTED" ? "CUSTOM_COMBOBOX" : null,
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, typeahead: true }
      })])).success,
      false,
      fieldType
    );
  }

  const built = build(report([
    field({ question: "Location", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, typeahead: true } }),
    field({ question: "School", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, typeahead: true } })
  ]));
  assert.deepEqual(parseNormalizedApplicationFormSnapshot(structuredClone(built.snapshot)), built.snapshot);
  assert.deepEqual(verifyNormalizedApplicationFormSnapshot({
    authoritativeApplyHost: "jobs.example.com",
    snapshot: structuredClone(built.snapshot),
    expectedFormFingerprint: built.formFingerprint
  }), built.snapshot);

  // A stored snapshot cannot move the marker onto another field, or drop it from the location.
  const fields = built.snapshot.forms[0].sections[0].fields;
  const locationIndex = fields.findIndex((candidate) => candidate.semanticFieldKey === "contact.location");
  const dropped = structuredClone(built.snapshot) as unknown as { forms: Array<{ sections: Array<{ fields: Array<{ constraints: Record<string, unknown> }> }> }> };
  delete dropped.forms[0].sections[0].fields[locationIndex].constraints.typeahead;
  assert.throws(() => parseNormalizedApplicationFormSnapshot(dropped));
  const moved = structuredClone(built.snapshot) as unknown as { forms: Array<{ sections: Array<{ fields: Array<{ constraints: Record<string, unknown> }> }> }> };
  moved.forms[0].sections[0].fields[1 - locationIndex].constraints.typeahead = true;
  assert.throws(() => parseNormalizedApplicationFormSnapshot(moved));
});

// Greenhouse's react-select dropdowns (the owner's Figma trial, 2026-12-03): the reader marks a
// react-select combobox (`constraints.customSelect`: SEARCHABLE when it can be typed into, FIXED
// when it can only be opened). Only the applicant's saved Country, location, work authorization
// and sponsorship may keep it. Every other react-select (EEO, "worked here before", anything
// unknown) is normalized exactly as before: an unsupported custom combobox, so nothing proposes
// for it and no answer is ever written for it.
test("a react-select keeps its marker only for Country, location, work authorization and sponsorship", () => {
  const kept = [
    ["Country*", "contact.address.country"],
    ["Location (City)*", "contact.location"],
    ["Are you authorized to work in the country for which you applied?*", "eligibility.work_authorization"],
    ["Will you now or in the future require sponsorship to work in the United States?", "eligibility.sponsorship"]
  ] as const;
  for (const [question, semanticFieldKey] of kept) {
    for (const mode of ["SEARCHABLE", "FIXED"] as const) {
      const built = build(report([
        field({ question, fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: mode } })
      ])).snapshot.forms[0].sections[0].fields[0];
      assert.equal(built.fieldType, "TEXT", question);
      assert.equal(built.semanticFieldKey, semanticFieldKey, question);
      assert.equal(built.permittedDisposition, "PROPOSABLE", question);
      assert.equal(built.constraints.customSelect, mode, question);
    }
  }

  for (const question of [
    "Gender",
    "Veteran Status",
    "Disability Status",
    "Are you Hispanic/Latino?",
    "Race/Ethnicity",
    "Have you ever worked for Acme Synthetic before, as an employee or a contractor/consultant?",
    "How did you hear about us?",
    "Email",
    "LinkedIn Profile",
    null
  ]) {
    const other = build(report([
      field({ question, fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } })
    ])).snapshot.forms[0].sections[0].fields[0];
    assert.equal(other.fieldType, "UNSUPPORTED", String(question));
    assert.equal(other.unsupportedReason, "CUSTOM_COMBOBOX", String(question));
    assert.notEqual(other.permittedDisposition, "PROPOSABLE", String(question));
    assert.deepEqual(other.constraints, { ...EMPTY_CONSTRAINTS }, String(question));
  }
  // EEO stays excluded by policy (the classifier's own reason), as it was before.
  for (const question of ["Gender", "Veteran Status", "Disability Status"]) {
    const eeo = build(report([
      field({ question, fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } })
    ])).snapshot.forms[0].sections[0].fields[0];
    assert.equal(eeo.permittedDisposition, "EXCLUDED", question);
    assert.equal(eeo.dispositionReason, "POLICY_EXCLUDED", question);
  }
});

// The owner's Figma form asks the location twice: "Location (City)" from a react-select and "From
// where do you intend to work?" as text. They are two fields, not one ambiguous question.
test("a react-select is its own field beside a text field with the same meaning", () => {
  const built = build(report([
    field({ question: "Location (City)*", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } }),
    field({
      question: "From where do you intend to work?*",
      helpText: "Please list city and state. (ie: San Francisco, CA)",
      fieldType: "TEXT",
      autocomplete: null
    })
  ]));
  const fields = built.snapshot.forms[0].sections[0].fields;
  assert.equal(built.ambiguousQuestionCount, 0);
  assert.equal(fields.length, 2);
  assert.ok(fields.every((candidate) => candidate.semanticFieldKey === "contact.location"));
  assert.notEqual(fields[0].normalizedFieldKey, fields[1].normalizedFieldKey);
  assert.deepEqual(parseNormalizedApplicationFormSnapshot(structuredClone(built.snapshot)), built.snapshot);
  // Two react-selects with the same meaning are still ambiguous: neither is a unique field.
  const twice = build(report([
    field({ question: "Country", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } }),
    field({ question: "Country of residence", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } })
  ]));
  assert.equal(twice.uniqueFieldCount, 0);
  assert.equal(twice.ambiguousQuestionCount, 2);
});

test("the react-select marker is only SEARCHABLE or FIXED, only on a text input, and survives verification", () => {
  for (const customSelect of [true, "", "searchable", "OPEN"]) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({ question: "Country", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect } })])).success,
      false,
      JSON.stringify(customSelect)
    );
  }
  for (const fieldType of ["EMAIL", "URL", "TEXTAREA", "TEL", "UNSUPPORTED"]) {
    assert.equal(
      applicationFormInspectionReportSchema.safeParse(report([field({
        question: "Country",
        fieldType,
        unsupportedReason: fieldType === "UNSUPPORTED" ? "CUSTOM_COMBOBOX" : null,
        autocomplete: null,
        constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" }
      })])).success,
      false,
      fieldType
    );
  }
  // A react-select is never also a typeahead.
  assert.equal(
    applicationFormInspectionReportSchema.safeParse(report([field({
      question: "Location",
      fieldType: "TEXT",
      autocomplete: null,
      constraints: { ...EMPTY_CONSTRAINTS, typeahead: true, customSelect: "SEARCHABLE" }
    })])).success,
    false
  );

  const built = build(report([
    field({ question: "Country", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } }),
    field({ question: "School", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "SEARCHABLE" } }),
    field({ question: "Location (City)", fieldType: "TEXT", autocomplete: null, constraints: { ...EMPTY_CONSTRAINTS, customSelect: "FIXED" } })
  ]));
  assert.deepEqual(parseNormalizedApplicationFormSnapshot(structuredClone(built.snapshot)), built.snapshot);
  assert.deepEqual(verifyNormalizedApplicationFormSnapshot({
    authoritativeApplyHost: "jobs.example.com",
    snapshot: structuredClone(built.snapshot),
    expectedFormFingerprint: built.formFingerprint
  }), built.snapshot);

  // A stored snapshot cannot move the marker onto another field, change it, or drop it.
  type Mutable = { forms: Array<{ sections: Array<{ fields: Array<{ constraints: Record<string, unknown> }> }> }> };
  const fields = built.snapshot.forms[0].sections[0].fields;
  const countryIndex = fields.findIndex((candidate) => candidate.semanticFieldKey === "contact.address.country");
  const unsupportedIndex = fields.findIndex((candidate) => candidate.fieldType === "UNSUPPORTED");
  const dropped = structuredClone(built.snapshot) as unknown as Mutable;
  delete dropped.forms[0].sections[0].fields[countryIndex].constraints.customSelect;
  assert.throws(() => parseNormalizedApplicationFormSnapshot(dropped));
  const changed = structuredClone(built.snapshot) as unknown as Mutable;
  changed.forms[0].sections[0].fields[countryIndex].constraints.customSelect = "OPEN";
  assert.throws(() => parseNormalizedApplicationFormSnapshot(changed));
  const moved = structuredClone(built.snapshot) as unknown as Mutable;
  moved.forms[0].sections[0].fields[unsupportedIndex].constraints.customSelect = "SEARCHABLE";
  assert.throws(() => parseNormalizedApplicationFormSnapshot(moved));
});
