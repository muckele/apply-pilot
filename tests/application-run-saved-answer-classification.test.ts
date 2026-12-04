import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  CLASSIFIER_VERSION,
  classifyApplicationQuestion,
  permittedDispositionForClassification,
  type ClassificationInput
} from "@/lib/application-runs/question-classification";

// QA-1 (D039): Fill proposes more of the applicant's own answers. All labels below are synthetic.

function classify(question: string | null, overrides: Partial<ClassificationInput> = {}) {
  return classifyApplicationQuestion({
    question,
    sectionHeading: null,
    helpText: null,
    autocomplete: null,
    fieldType: "TEXT",
    ...overrides
  });
}

function proposable(classification: string, semanticFieldKey: string) {
  return { classification, semanticFieldKey, permittedDisposition: "PROPOSABLE", dispositionReason: null };
}

test("QA-1 (3), QA-2c (4), the location typeahead (5) and work-from questions (6) bump the classifier version so older inspections go stale", () => {
  assert.equal(CLASSIFIER_VERSION, 7);
});

// Version 7 (security review 3): Greenhouse's yes/no dropdowns are fillable now. A saved yes or no
// answers the question as it was saved; a question asked the other way round would take the
// opposite of the truth, so it stays for the applicant.
test("a work-authorization or sponsorship question asked the other way round is never answered from the saved answer", () => {
  for (const question of [
    "Do you not require sponsorship?",
    "Are you able to work without visa sponsorship?",
    "Can you work in the US without visa sponsorship now and in the future?",
    "Don't you need sponsorship?",
    "You won't need sponsorship, right?",
    "Are you not authorized to work in the US?",
    "Are you legally authorized to work in the United States without restrictions?"
  ]) {
    for (const fieldType of ["TEXT", "SELECT_ONE"] as const) {
      assert.notEqual(classify(question, { fieldType }).permittedDisposition, "PROPOSABLE", `${question} ${fieldType}`);
    }
  }
  // Help can turn it around too.
  for (const [question, helpText] of [
    ["Visa sponsorship required?", "Answer Yes if you do not require sponsorship"],
    ["Visa sponsorship", "Answer Yes if you do not require sponsorship"],
    ["Will you require visa sponsorship to work in the United States?", "Select No if you can't work without it"],
    ["Are you legally authorized to work in the United States?", "Answer No if you are not"],
    // Focused review 2: help is only ever the answers' format; anything else keeps it manual.
    ["Visa sponsorship required?", "Select Yes only if you are already authorized"],
    ["Are you authorized to work in the United States?", "Answer Yes if you are unauthorized"],
    ["Are you authorized to work in the United States?", "We are unable to sponsor visas for this role."],
    ["Will you now or in the future require visa sponsorship to work in the United States?", "This includes OPT and H-1B."]
  ] as const) {
    for (const fieldType of ["TEXT", "SELECT_ONE"] as const) {
      assert.notEqual(classify(question, { helpText, fieldType }).permittedDisposition, "PROPOSABLE", `${question} | ${helpText}`);
    }
  }
  // Re-check R2: wordings that turn it around with no "not" at all.
  for (const question of [
    "Are you exempt from needing visa sponsorship?",
    "Is visa sponsorship unnecessary for you?",
    "Are you free from any requirement for visa sponsorship?",
    "Are you independent of any visa sponsorship requirement?",
    "Is your right to work in the United States free of sponsorship?",
    // Focused review 2.
    "Do you lack authorization to work in the United States?",
    "Are you independent from visa sponsorship?",
    "Can you start work absent visa sponsorship?",
    "Is visa sponsorship optional for you?",
    "Are you ineligible to work in the United States?",
    "Are you unauthorized to work in the United States?",
    "Can the visa sponsorship requirement be waived for you?",
    // The focused review's fix check: wordings no word list foresees. Only a question asked the
    // usual way takes the saved answer.
    "Would you decline visa sponsorship?",
    "Can you forgo visa sponsorship?",
    "Are you excused from visa sponsorship requirements?",
    "Have you been denied work authorization in the United States?",
    "Has your work authorization in the United States expired?"
  ]) {
    for (const fieldType of ["TEXT", "SELECT_ONE"] as const) {
      assert.notEqual(classify(question, { fieldType }).permittedDisposition, "PROPOSABLE", `${question} ${fieldType}`);
    }
  }
  for (const question of [
    "Will you now or in the future require visa sponsorship to work in the United States?",
    "Will you now or in the future require sponsorship to work in the country for which you applied?",
    "Are you legally authorized to work in the United States?",
    "Are you authorized to work in the country for which you applied?",
    // Re-check R7: a trailing list of the answers is not the question asked the other way round.
    "Are you authorized to work in the United States? (Yes/No)",
    "Are you authorized to work in the United States? (Yes or No)",
    "Will you now or in the future require visa sponsorship to work in the United States? (Y/N)",
    "Will you now or in the future require visa sponsorship to work in the United States? Yes / No"
  ]) {
    for (const fieldType of ["TEXT", "SELECT_ONE"] as const) {
      assert.equal(classify(question, { fieldType }).permittedDisposition, "PROPOSABLE", `${question} ${fieldType}`);
    }
  }
  for (const helpText of ["(Yes/No)", "Please answer Yes or No.", "Select one", "Yes/No question", ""]) {
    for (const fieldType of ["TEXT", "SELECT_ONE"] as const) {
      assert.equal(
        classify("Are you authorized to work in the United States?", { helpText, fieldType }).permittedDisposition,
        "PROPOSABLE",
        helpText
      );
    }
  }
  // A generic label takes its question from its help, which must then be asked the usual way too.
  for (const [question, helpText] of [
    ["Please select", "Will you require visa sponsorship? Select Yes only if you are already authorized"],
    ["Select one", "Will you require visa sponsorship? Answer Yes if you are already authorized"]
  ] as const) {
    assert.notEqual(classify(question, { helpText }).permittedDisposition, "PROPOSABLE", `${question} | ${helpText}`);
  }
  // A section heading can turn it around too.
  assert.notEqual(
    classify("Visa sponsorship required?", { sectionHeading: "Answer Yes if you do not need sponsorship" }).permittedDisposition,
    "PROPOSABLE"
  );
  // The usual ways of asking still take the saved answer.
  for (const question of [
    "Are you legally authorized to work in the United States of America?",
    "Do you have the right to work in the UK?",
    "Legally authorized to work in this country?",
    "Are you eligible to work in the European Union?",
    "Will you now or later require sponsorship?",
    "Will you require us to sponsor your visa?",
    "Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?",
    "Visa sponsorship required?",
    "Do you need sponsorship to work there?"
  ]) {
    assert.equal(classify(question).permittedDisposition, "PROPOSABLE", question);
  }
  // Only a trailing list of the two answers is set aside: a "no" anywhere else still counts.
  for (const question of [
    "Are you authorized to work in the United States with no restrictions? (Yes/No)",
    "No sponsorship needed? (Yes/No)"
  ]) {
    assert.notEqual(classify(question).permittedDisposition, "PROPOSABLE", question);
  }
});

test("a plain Name label asks for the applicant's full name", () => {
  for (const question of ["Name", "Name *", "Your name", "What is your name?", "Please enter your name"]) {
    assert.deepEqual(classify(question), proposable("CONTACT", "contact.name.full"), question);
  }
  assert.deepEqual(classify("Full name"), proposable("CONTACT", "contact.name.full"));
  assert.deepEqual(classify("First name"), proposable("CONTACT", "contact.name.given"));
  assert.deepEqual(classify("Last name"), proposable("CONTACT", "contact.name.family"));
  assert.deepEqual(classify("Preferred name"), proposable("CONTACT", "contact.name.preferred"));
});

test("someone else's name, or a name that is not a person's, is never the applicant's full name", () => {
  const cases: ReadonlyArray<readonly [string, Partial<ClassificationInput>]> = [
    ["Reference name", {}],
    ["Company name", {}],
    ["Referrer name", {}],
    ["Manager name", {}],
    ["School name", {}],
    ["Name of your current employer", {}],
    ["Project name", {}],
    ["Name", { sectionHeading: "Reference 1" }],
    ["Name", { sectionHeading: "Emergency contact" }],
    ["Name", { helpText: "Who referred you to this role?" }]
  ];
  for (const [question, overrides] of cases) {
    assert.notEqual(classify(question, overrides).permittedDisposition, "PROPOSABLE", `${question} ${JSON.stringify(overrides)}`);
  }
});

test("a combined GitHub-or-website label is one link field", () => {
  for (const question of [
    "GitHub or personal website",
    "Github or personal website",
    "GitHub / Personal website",
    "GitHub or website",
    "GitHub or personal website URL",
    "Personal website or GitHub",
    "Website or GitHub",
    "Your GitHub or personal website"
  ]) {
    for (const fieldType of ["URL", "TEXT"] as const) {
      assert.deepEqual(
        classify(question, { fieldType }),
        proposable("PROFESSIONAL_LINK", "professional.code_profile_or_website"),
        `${question} (${fieldType})`
      );
    }
  }
  assert.deepEqual(classify("GitHub profile", { fieldType: "URL" }), proposable("PROFESSIONAL_LINK", "professional.code_profile"));
  assert.deepEqual(classify("Personal website", { fieldType: "URL" }), proposable("PROFESSIONAL_LINK", "professional.website"));
});

test("other link combinations and other people's websites stay unproposable", () => {
  for (const question of [
    "LinkedIn or GitHub",
    "GitHub or GitLab",
    "GitHub or portfolio",
    "Company website",
    "Company website or GitHub",
    "Project website or GitHub",
    "Your manager's GitHub or personal website"
  ]) {
    assert.notEqual(classify(question, { fieldType: "URL" }).permittedDisposition, "PROPOSABLE", question);
  }
});

test("city, state or region, country and location are the applicant's own location details", () => {
  const cases: ReadonlyArray<readonly [string, ClassificationInput["fieldType"], string]> = [
    ["City", "TEXT", "contact.address.city"],
    ["Current city", "TEXT", "contact.address.city"],
    ["State", "TEXT", "contact.address.region"],
    ["State/Province", "TEXT", "contact.address.region"],
    ["State or province", "SELECT_ONE", "contact.address.region"],
    ["Province", "TEXT", "contact.address.region"],
    ["Region", "TEXT", "contact.address.region"],
    ["Country", "TEXT", "contact.address.country"],
    ["Country", "SELECT_ONE", "contact.address.country"],
    ["Country of residence", "SELECT_ONE", "contact.address.country"],
    ["Location", "TEXT", "contact.location"],
    ["Current location", "TEXT", "contact.location"],
    ["Where are you located?", "TEXT", "contact.location"],
    ["What is your location?", "TEXT", "contact.location"]
  ];
  for (const [question, fieldType, semanticFieldKey] of cases) {
    assert.deepEqual(classify(question, { fieldType }), proposable("CONTACT", semanticFieldKey), question);
  }
});

test("location fields about someone or something else stay unproposable", () => {
  const cases: ReadonlyArray<readonly [string, Partial<ClassificationInput>]> = [
    ["Country of citizenship", { fieldType: "SELECT_ONE" }],
    ["Country code", { fieldType: "SELECT_ONE" }],
    ["Office location", {}],
    ["Preferred location", {}],
    ["Preferred work location", {}],
    ["Which office location are you applying for?", { fieldType: "SELECT_ONE" }],
    ["Company city", {}],
    ["School city", {}],
    ["City", { sectionHeading: "Emergency contact" }],
    ["Country", { sectionHeading: "Reference 1" }],
    ["State", { sectionHeading: "Education" }]
  ];
  for (const [question, overrides] of cases) {
    assert.notEqual(classify(question, overrides).permittedDisposition, "PROPOSABLE", `${question} ${JSON.stringify(overrides)}`);
  }
  assert.equal(classify("Country of citizenship", { fieldType: "SELECT_ONE" }).permittedDisposition, "EXCLUDED");
});

// The owner's live Ashby form (2026-12-03): a required "Location" typeahead whose help text is
// the format "City, State, Country". Greenhouse labels its location autocomplete "Location (City)".
test("a Location field whose help text only names the location's parts is the applicant's location", () => {
  // A "/" in help text stays a security boundary ("State/Province" there is still ambiguous).
  for (const helpText of ["City, State, Country", "City, State or Province, Country", "City, Country", "City and country", "City, state or region, country"]) {
    assert.deepEqual(classify("Location", { helpText }), proposable("CONTACT", "contact.location"), helpText);
  }
  for (const question of ["City, State, Country", "City, State/Province, Country", "Location (City)", "Location (city, country)"]) {
    assert.deepEqual(classify(question), proposable("CONTACT", "contact.location"), question);
  }
});

test("help text that says more than the location's parts keeps a Location field ambiguous or someone else's", () => {
  const cases: ReadonlyArray<readonly [string, Partial<ClassificationInput>]> = [
    ["Location", { helpText: "City of the office you want to work in" }],
    ["Location", { helpText: "Your manager's city, state, country" }],
    ["Location", { helpText: "City, State, Country of your reference" }],
    ["Office location", { helpText: "City, State, Country" }],
    ["Preferred location", { helpText: "City, State, Country" }],
    ["Location", { helpText: "City, State, Country", sectionHeading: "Emergency contact" }],
    ["City, State, Country", { sectionHeading: "Reference 1" }],
    ["Company location (City)", {}]
  ];
  for (const [question, overrides] of cases) {
    assert.notEqual(classify(question, overrides).permittedDisposition, "PROPOSABLE", `${question} ${JSON.stringify(overrides)}`);
  }
  // The plain parts keep their own meanings.
  assert.deepEqual(classify("City", { helpText: "City, State, Country" }).semanticFieldKey === "contact.location", false);
});

const EEO_SECTION = "Voluntary Self-Identification";
const EEO_HELP =
  "We are an equal opportunity employer. All qualified applicants will receive consideration for employment " +
  "without regard to race, color, religion, sex, national origin, disability or protected veteran status.";

test("work authorization, sponsorship and voluntary self-identification are proposable only as the applicant's saved answer", () => {
  const cases: ReadonlyArray<readonly [string, Partial<ClassificationInput>, string, string]> = [
    ["Are you legally authorized to work in the United States?", {}, "WORK_AUTHORIZATION", "eligibility.work_authorization"],
    ["Are you legally authorized to work?", { fieldType: "SELECT_ONE" }, "WORK_AUTHORIZATION", "eligibility.work_authorization"],
    ["Will you now or in the future require visa sponsorship?", {}, "SPONSORSHIP", "eligibility.sponsorship"],
    [
      "Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?",
      { fieldType: "SELECT_ONE" },
      "SPONSORSHIP",
      "eligibility.sponsorship"
    ],
    ["Gender", { fieldType: "SELECT_ONE", sectionHeading: EEO_SECTION, helpText: EEO_HELP }, "DEMOGRAPHIC", "demographic.gender"],
    ["Gender identity", { fieldType: "SELECT_ONE" }, "DEMOGRAPHIC", "demographic.gender"],
    ["Race/Ethnicity", { fieldType: "SELECT_ONE", sectionHeading: EEO_SECTION }, "DEMOGRAPHIC", "demographic.race_ethnicity"],
    ["Pronouns", {}, "DEMOGRAPHIC", "demographic.pronouns"],
    ["Disability status", { fieldType: "SELECT_ONE", sectionHeading: EEO_SECTION }, "DISABILITY", "eligibility.disability_status"],
    ["Veteran status", { fieldType: "SELECT_ONE", sectionHeading: EEO_SECTION }, "VETERAN", "eligibility.veteran_status"],
    ["Protected veteran status", { fieldType: "TEXTAREA" }, "VETERAN", "eligibility.veteran_status"]
  ];
  for (const [question, overrides, classification, semanticFieldKey] of cases) {
    assert.deepEqual(classify(question, overrides), proposable(classification, semanticFieldKey), question);
  }
});

test("start date, notice period, relocation and salary expectation are proposable from saved answers", () => {
  assert.deepEqual(classify("When can you start?"), proposable("AVAILABILITY", "availability.start_date"));
  assert.deepEqual(classify("Notice period"), proposable("AVAILABILITY", "availability.notice_period"));
  assert.deepEqual(classify("Are you willing to relocate?"), proposable("RELOCATION", "relocation.willingness"));
  assert.deepEqual(
    classify("Are you willing to relocate?", { fieldType: "SELECT_ONE" }),
    proposable("RELOCATION", "relocation.willingness")
  );
  assert.deepEqual(classify("Desired salary"), proposable("COMPENSATION", "compensation.expectation"));
  assert.deepEqual(classify("What are your salary expectations?"), proposable("COMPENSATION", "compensation.expectation"));
});

test("saved-answer questions stay unproposable on controls Fill cannot set yet", () => {
  for (const fieldType of ["RADIO_GROUP", "CHECKBOX_BOOLEAN", "CHECKBOX_GROUP", "SELECT_MANY", "NUMBER", "DATE", "UNSUPPORTED"] as const) {
    assert.deepEqual(
      classify("Are you legally authorized to work in the United States?", { fieldType }),
      {
        classification: "WORK_AUTHORIZATION",
        semanticFieldKey: "eligibility.work_authorization",
        permittedDisposition: "EXCLUDED",
        dispositionReason: "POLICY_EXCLUDED"
      },
      fieldType
    );
    assert.equal(classify("Veteran status", { fieldType }).permittedDisposition, "EXCLUDED", fieldType);
    assert.notEqual(classify("Are you willing to relocate?", { fieldType }).permittedDisposition, "PROPOSABLE", fieldType);
  }
});

test("citizenship, criminal history, date of birth and other protected questions stay excluded", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["What is your citizenship?", "CITIZENSHIP_IMMIGRATION"],
    ["Are you a permanent resident?", "CITIZENSHIP_IMMIGRATION"],
    ["Immigration status", "CITIZENSHIP_IMMIGRATION"],
    ["Have you ever been convicted of a felony?", "CRIMINAL_HISTORY"],
    ["Date of birth", "DEMOGRAPHIC"],
    ["Sexual orientation", "DEMOGRAPHIC"],
    ["Marital status", "DEMOGRAPHIC"],
    ["Age", "DEMOGRAPHIC"],
    ["Religion", "DEMOGRAPHIC"]
  ];
  for (const [question, classification] of cases) {
    for (const fieldType of ["TEXT", "SELECT_ONE"] as const) {
      const result = classify(question, { fieldType });
      assert.equal(result.classification, classification, question);
      assert.equal(result.permittedDisposition, "EXCLUDED", `${question} (${fieldType})`);
      assert.equal(result.dispositionReason, "POLICY_EXCLUDED", question);
    }
  }
  assert.deepEqual(classify("I certify the above is accurate", { fieldType: "CHECKBOX_BOOLEAN" }), {
    classification: "LEGAL_ATTESTATION",
    semanticFieldKey: "attestation.certification",
    permittedDisposition: "MANUAL_ONLY",
    dispositionReason: "LEGAL_ATTESTATION"
  });
});

test("a saved answer is never offered for a compound, attested or someone else's sensitive question", () => {
  const cases: ReadonlyArray<readonly [string, Partial<ClassificationInput>]> = [
    ["I certify that I am legally authorized to work in the United States", {}],
    ["Are you authorized to work in the US without sponsorship?", {}],
    ["Are you authorized to work in the US without visa sponsorship?", {}],
    ["Will you require sponsorship to obtain work authorization?", {}],
    ["What is your visa status, and will you require sponsorship?", {}],
    ["Do you require sponsorship? Please describe your current visa status.", {}],
    ["Are you a citizen or legally authorized to work?", {}],
    ["State your veteran status and disability status", {}],
    ["Gender and race/ethnicity", { fieldType: "SELECT_ONE" }],
    ["Spouse's veteran status", { fieldType: "SELECT_ONE" }],
    ["Gender", { fieldType: "SELECT_ONE", sectionHeading: "Emergency contact" }],
    ["Veteran status", { fieldType: "SELECT_ONE", sectionHeading: "Dependent information" }],
    ["What is your current and expected salary?", {}],
    ["Current salary", {}],
    ["Are you willing to relocate to Austin, Texas?", {}],
    ["Are you legally authorized to work? Enter your social security number", {}]
  ];
  for (const [question, overrides] of cases) {
    assert.notEqual(classify(question, overrides).permittedDisposition, "PROPOSABLE", `${question} ${JSON.stringify(overrides)}`);
  }
});

test("class ceilings used for the Apply Kit's sensitive labels are unchanged", () => {
  for (const classification of [
    "CITIZENSHIP_IMMIGRATION",
    "WORK_AUTHORIZATION",
    "SPONSORSHIP",
    "COMPENSATION",
    "DEMOGRAPHIC",
    "DISABILITY",
    "VETERAN",
    "CRIMINAL_HISTORY"
  ] as const) {
    assert.equal(permittedDispositionForClassification(classification), "EXCLUDED", classification);
  }
  assert.equal(permittedDispositionForClassification("RELOCATION"), "MANUAL_ONLY");
});

test("the classifier, packet builder and saved-answer matching never import AI code", () => {
  for (const path of [
    "lib/application-runs/question-classification.ts",
    "lib/application-runs/answer-packet-service.ts",
    "lib/application-runs/saved-answer-jurisdiction.ts",
    // QA-3's drafts reach the packet as data through these two, with no AI code (D039).
    "lib/application-runs/written-answer-packet.ts",
    "lib/application-runs/written-question-screen.ts"
  ]) {
    const source = readFileSync(path, "utf8");
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);
    for (const specifier of imports) {
      assert.equal(/(^|\/)ai(\/|$)|gemini|openai|anthropic/i.test(specifier), false, `${path} imports ${specifier}`);
    }
  }
});
