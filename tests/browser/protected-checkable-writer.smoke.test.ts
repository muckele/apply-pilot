import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, type Browser, type Page } from "playwright";

import { MISSING_CHROMIUM_MESSAGE } from "@/lib/application-browser/browser-runtime";
import {
  correlateProtectedApplicationFormExtraction,
  type CorrelatedProtectedApplicationFormExtraction
} from "@/lib/application-browser/form-inspection-correlation";
import {
  createProtectedApplicationBrowserSession,
  ProtectedBrowserSessionError,
  type ProtectedApplicationBrowserSession,
  type ProtectedCandidateFieldWriteRequest
} from "@/lib/application-browser/protected-browser-session";
import type { NormalizedApplicationFormField } from "@/lib/application-runs/form-inspection";

import {
  assertNoSubmission,
  checkableWriterFixture,
  createFormFillFixturePage,
  type FormFillTrapSnapshot
} from "./form-fill-fixtures";

// QA-2: the protected in-page writer learns radio groups and checkboxes. Every page here is
// a synthetic data: document; nothing reaches the network.

let browser: Browser;

before(async () => {
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    if (error instanceof Error && /executable.*(doesn'?t exist|missing|not found)|playwright install/i.test(error.message)) {
      throw new Error(MISSING_CHROMIUM_MESSAGE);
    }
    throw error;
  }
});

after(async () => {
  await browser?.close();
});

type CheckableFixture = Readonly<{
  page: Page;
  session: ProtectedApplicationBrowserSession;
  correlated: CorrelatedProtectedApplicationFormExtraction;
  traps(): Promise<FormFillTrapSnapshot>;
}>;

async function checkableFixture(): Promise<CheckableFixture> {
  let protectedSession: ProtectedApplicationBrowserSession | null = null;
  const fixture = await createFormFillFixturePage(browser, async (page) => {
    protectedSession = await createProtectedApplicationBrowserSession({ page });
  }, checkableWriterFixture());
  assert.ok(protectedSession);
  const session = protectedSession as ProtectedApplicationBrowserSession;
  await session.waitUntilReady();
  const extraction = await session.extractApplicationForm();
  try {
    const correlated = await correlateProtectedApplicationFormExtraction({
      extraction,
      authoritativeApplyHost: "fixture.invalid"
    });
    return { page: fixture.page, session, correlated, traps: fixture.traps };
  } catch (error) {
    await extraction.dispose().catch(() => undefined);
    await session.close().catch(() => undefined);
    await fixture.page.context().close().catch(() => undefined);
    throw error;
  }
}

async function cleanup(value: CheckableFixture): Promise<void> {
  await value.correlated.dispose().catch(() => undefined);
  await value.session.close();
  await value.page.context().close();
}

function fieldFor(value: CheckableFixture, question: string): NormalizedApplicationFormField {
  const matches = value.correlated.normalizedSnapshot.forms.flatMap((form) =>
    form.sections.flatMap((section) => section.fields)
  ).filter((field) => field.question === question);
  assert.equal(matches.length, 1, `expected one normalized field for ${question}`);
  return matches[0];
}

function keyFor(field: NormalizedApplicationFormField, label: string): string {
  const matches = field.choices.filter((choice) => choice.label === label);
  assert.equal(matches.length, 1, `expected one normalized choice for ${label}`);
  return matches[0].key;
}

function requestFor(
  field: NormalizedApplicationFormField,
  proposal: ProtectedCandidateFieldWriteRequest["proposal"]
): ProtectedCandidateFieldWriteRequest {
  return {
    normalizedFieldKey: field.normalizedFieldKey,
    fieldFingerprint: field.fieldFingerprint,
    fieldType: field.fieldType as ProtectedCandidateFieldWriteRequest["fieldType"],
    proposal
  };
}

async function checkedStates(page: Page, ids: readonly string[]): Promise<Record<string, boolean>> {
  return page.evaluate((controlIds) => Object.fromEntries(controlIds.map((id) => [
    id,
    (document.getElementById(id) as HTMLInputElement).checked
  ])), ids);
}

function assertNoInteractionAuthority(traps: FormFillTrapSnapshot): void {
  assert.equal(traps.checkedSetter, 0, "the world must not use the page's checked setter");
  assert.equal(traps.filesSetter, 0, "the world must not use the page's files setter");
  assert.equal(traps.eventConstructor, 0);
  assert.equal(traps.dispatchEvent, 0);
  assert.equal(traps.beforeinput, 0);
  assert.equal(traps.click, 0, "the writer never clicks anything, Submit included");
  assert.equal(traps.focus, 0);
  assert.equal(traps.keyboard, 0);
  assert.equal(traps.pointer, 0);
  assert.equal(traps.mouse, 0);
  assertNoSubmission(traps);
}

function ownedEvents(id: string): FormFillTrapSnapshot["eventDetails"] {
  return ["input", "change"].map((type) => ({
    target: id,
    type,
    bubbles: true,
    cancelable: false,
    composed: false,
    isTrusted: false
  }));
}

test("an empty radio group gets exactly the approved option, with owned input and change only", async () => {
  const value = await checkableFixture();
  try {
    const field = fieldFor(value, "Preferred contact method");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(field, { kind: "OPTIONS", optionKeys: [keyFor(field, "Phone")] })
      ),
      { status: "FILLED" }
    );
    assert.deepEqual(await checkedStates(value.page, ["contact-email", "contact-phone"]), {
      "contact-email": false,
      "contact-phone": true
    });
    const traps = await value.traps();
    assert.deepEqual(traps.eventLog, ["contact-phone:input", "contact-phone:change"]);
    assert.deepEqual(traps.eventDetails, ownedEvents("contact-phone"));
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a pre-selected radio stays, including a hidden checked member of the same group", async () => {
  const value = await checkableFixture();
  try {
    const team = fieldFor(value, "Preferred team size");
    const floor = fieldFor(value, "Preferred office floor");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(team, { kind: "OPTIONS", optionKeys: [keyFor(team, "Large")] })
      ),
      { status: "PRESERVED_EXISTING" }
    );
    const floorResult = await value.session.writeCandidateField(
      value.correlated.candidate,
      requestFor(floor, { kind: "OPTIONS", optionKeys: [keyFor(floor, "Low")] })
    );
    assert.deepEqual(floorResult, { status: "PRESERVED_EXISTING" });
    assert.equal(JSON.stringify(floorResult).includes("SECRET-HIDDEN-FLOOR"), false);
    assert.deepEqual(
      await checkedStates(value.page, ["team-small", "team-large", "floor-low", "floor-high", "floor-hidden"]),
      {
        "team-small": true,
        "team-large": false,
        "floor-low": false,
        "floor-high": false,
        "floor-hidden": true
      }
    );
    const traps = await value.traps();
    assert.equal(traps.input, 0);
    assert.equal(traps.change, 0);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a single checkbox is ticked when approved, and an already-ticked one is preserved", async () => {
  const value = await checkableFixture();
  try {
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(fieldFor(value, "Email me about this role"), { kind: "BOOLEAN", value: true })
      ),
      { status: "FILLED" }
    );
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(fieldFor(value, "Send me job alerts"), { kind: "BOOLEAN", value: true })
      ),
      { status: "PRESERVED_EXISTING" }
    );
    assert.deepEqual(await checkedStates(value.page, ["updates", "alerts"]), { updates: true, alerts: true });
    const traps = await value.traps();
    assert.deepEqual(traps.eventDetails, ownedEvents("updates"));
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a checkbox group gets exactly the approved options, and a group with any tick is preserved", async () => {
  const value = await checkableFixture();
  try {
    const offices = fieldFor(value, "Which offices could you work from?");
    const languages = fieldFor(value, "Which languages do you speak?");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(offices, {
          kind: "OPTIONS",
          optionKeys: [keyFor(offices, "New York"), keyFor(offices, "Remote")]
        })
      ),
      { status: "FILLED" }
    );
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(languages, { kind: "OPTIONS", optionKeys: [keyFor(languages, "Spanish")] })
      ),
      { status: "PRESERVED_EXISTING" }
    );
    assert.deepEqual(
      await checkedStates(value.page, ["office-nyc", "office-sf", "office-remote", "lang-en", "lang-es"]),
      {
        "office-nyc": true,
        "office-sf": false,
        "office-remote": true,
        "lang-en": true,
        "lang-es": false
      }
    );
    const traps = await value.traps();
    assert.deepEqual(traps.eventLog, [
      "office-nyc:input",
      "office-nyc:change",
      "office-remote:input",
      "office-remote:change"
    ]);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a disabled approved radio option stays manual and nothing is written", async () => {
  const value = await checkableFixture();
  try {
    const desk = fieldFor(value, "Preferred desk");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(desk, { kind: "OPTIONS", optionKeys: [keyFor(desk, "Sitting")] })
      ),
      { status: "MANUAL", reason: "UNWRITABLE" }
    );
    assert.deepEqual(await checkedStates(value.page, ["desk-standing", "desk-sitting"]), {
      "desk-standing": false,
      "desk-sitting": false
    });
    const traps = await value.traps();
    assert.equal(traps.input + traps.change, 0);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a widget that refuses the value fails only that field (FIELD_UNVERIFIED), is not retried, and the next field is still written", async () => {
  const value = await checkableFixture();
  try {
    const shift = fieldFor(value, "Preferred shift");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(shift, { kind: "OPTIONS", optionKeys: [keyFor(shift, "Night")] })
      ),
      { status: "FAILED", reason: "FIELD_UNVERIFIED" }
    );
    assert.deepEqual(await checkedStates(value.page, ["shift-day", "shift-night"]), {
      "shift-day": false,
      "shift-night": false
    });
    const contact = fieldFor(value, "Preferred contact method");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(contact, { kind: "OPTIONS", optionKeys: [keyFor(contact, "Email")] })
      ),
      { status: "FILLED" }
    );
    const traps = await value.traps();
    assert.deepEqual(traps.eventLog, ["shift-night:input", "shift-night:change", "contact-email:input", "contact-email:change"]);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a replaced radio group means nothing is written", async () => {
  const value = await checkableFixture();
  try {
    const field = fieldFor(value, "Preferred contact method");
    await value.page.evaluate(() => {
      const group = document.getElementById("contact-group")!;
      group.replaceWith(group.cloneNode(true));
    });
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(field, { kind: "OPTIONS", optionKeys: [keyFor(field, "Email")] })
      ),
      { status: "FAILED", reason: "CANDIDATE_INVALID" }
    );
    assert.deepEqual(await checkedStates(value.page, ["contact-email", "contact-phone"]), {
      "contact-email": false,
      "contact-phone": false
    });
    const traps = await value.traps();
    assert.equal(traps.input + traps.change, 0);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("an unknown option key fails closed and an unticked Boolean is never a write", async () => {
  const value = await checkableFixture();
  try {
    const offices = fieldFor(value, "Which offices could you work from?");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(offices, { kind: "OPTIONS", optionKeys: ["a".repeat(64)] })
      ),
      { status: "FAILED", reason: "TARGET_INVALID" }
    );
    const fresh = await checkableFixture();
    try {
      await assert.rejects(
        fresh.session.writeCandidateField(
          fresh.correlated.candidate,
          requestFor(fieldFor(fresh, "Email me about this role"), {
            kind: "BOOLEAN",
            value: false
          } as unknown as ProtectedCandidateFieldWriteRequest["proposal"])
        ),
        (error: unknown) => error instanceof ProtectedBrowserSessionError
      );
      assert.equal((await checkedStates(fresh.page, ["updates"])).updates, false);
      assertNoInteractionAuthority(await fresh.traps());
    } finally {
      await cleanup(fresh);
    }
    assert.deepEqual(
      await checkedStates(value.page, ["office-nyc", "office-sf", "office-remote"]),
      { "office-nyc": false, "office-sf": false, "office-remote": false }
    );
    assertNoInteractionAuthority(await value.traps());
  } finally {
    await cleanup(value);
  }
});

test("a checkbox group stops before a box the page ticked itself mid-write", async () => {
  const value = await checkableFixture();
  try {
    const days = fieldFor(value, "Which weekdays suit you?");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(days, { kind: "OPTIONS", optionKeys: [keyFor(days, "Monday"), keyFor(days, "Tuesday")].sort() })
      ),
      { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" }
    );
    const traps = await value.traps();
    const first = traps.eventLog[0]?.split(":")[0];
    assert.ok(first === "day-mon" || first === "day-tue");
    assert.deepEqual(traps.eventLog, [`${first}:input`, `${first}:change`], "no events reach the box the page ticked");
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a checkbox group with a hidden ticked member is preserved", async () => {
  const value = await checkableFixture();
  try {
    const tools = fieldFor(value, "Which tools do you use?");
    const result = await value.session.writeCandidateField(
      value.correlated.candidate,
      requestFor(tools, { kind: "OPTIONS", optionKeys: [keyFor(tools, "Git")] })
    );
    assert.deepEqual(result, { status: "PRESERVED_EXISTING" });
    assert.equal(JSON.stringify(result).includes("SECRET-HIDDEN-TOOL"), false);
    assert.deepEqual(await checkedStates(value.page, ["tool-git", "tool-sql", "tool-hidden"]), {
      "tool-git": false,
      "tool-sql": false,
      "tool-hidden": true
    });
    const traps = await value.traps();
    assert.equal(traps.input + traps.change, 0);
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("a box the page turns into another group's radio mid-write is never ticked", async () => {
  const value = await checkableFixture();
  try {
    const cities = fieldFor(value, "Which cities suit you?");
    assert.deepEqual(
      await value.session.writeCandidateField(
        value.correlated.candidate,
        requestFor(cities, { kind: "OPTIONS", optionKeys: [keyFor(cities, "Austin"), keyFor(cities, "Boston")].sort() })
      ),
      { status: "FAILED", reason: "UNEXPECTED_ACTIVITY" }
    );
    assert.equal((await checkedStates(value.page, ["team-small"]))["team-small"], true, "the existing radio answer stays");
    const traps = await value.traps();
    assert.equal(traps.eventLog.length, 2, "only the first box received owned events");
    assertNoInteractionAuthority(traps);
  } finally {
    await cleanup(value);
  }
});

test("controls that shadow form.elements and document.forms do not change what inspection sees", async () => {
  let protectedSession: ProtectedApplicationBrowserSession | null = null;
  const fixture = await createFormFillFixturePage(browser, async (page) => {
    protectedSession = await createProtectedApplicationBrowserSession({ page });
  }, checkableWriterFixture().replace(
    '<button id="submit-control" type="submit">Submit application</button>',
    '<input type="hidden" name="elements" value="x"><img name="forms" alt=""><button id="submit-control" type="submit">Submit application</button>'
  ));
  const session = protectedSession as unknown as ProtectedApplicationBrowserSession;
  try {
    await session.waitUntilReady();
    const extraction = await session.extractApplicationForm();
    const correlated = await correlateProtectedApplicationFormExtraction({
      extraction,
      authoritativeApplyHost: "fixture.invalid"
    });
    const value: CheckableFixture = { page: fixture.page, session, correlated, traps: fixture.traps };
    const field = fieldFor(value, "Preferred contact method");
    assert.deepEqual(
      await session.writeCandidateField(
        correlated.candidate,
        requestFor(field, { kind: "OPTIONS", optionKeys: [keyFor(field, "Email")] })
      ),
      { status: "FILLED" }
    );
    await correlated.dispose();
  } finally {
    await session.close().catch(() => undefined);
    await fixture.page.context().close();
  }
});
