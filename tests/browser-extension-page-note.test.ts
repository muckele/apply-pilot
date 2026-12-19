import assert from "node:assert/strict";
import { test } from "node:test";

import { JSDOM } from "jsdom";

import type { PublicPacket, PublicPacketAnswer } from "@/lib/browser-extension/api-client";
import { parseNoteCommand, NOTE_CHANNEL } from "@/lib/browser-extension/messages";
import { buildPageNote } from "@/lib/browser-extension/page-note";
import { renderPageNote } from "@/lib/browser-extension/page-note-dom";
import type { ExtensionTabState } from "@/lib/browser-extension/panel-model";

// The note Apply Pilot puts on the employer's form after a Fill, so the user sees what happened
// without opening the side panel. Counts and question labels only; never an answer.

const RUN = {
  id: "clz8w7m9a0002qwer1234tyui",
  state: "READY",
  stateVersion: 4,
  applyUrl: "https://jobs.ashbyhq.com/synthetic-co/1/application",
  applyHost: "jobs.ashbyhq.com",
  formInspectionVersion: 1,
  answerPacketVersion: 1,
  jobTitle: "Synthetic Role",
  company: "Synthetic Co"
};

const SECRET_VALUES = ["Sam Synthetic", "sam.synthetic@example.com", "https://www.linkedin.com/in/sam-synthetic"];

function answer(letter: string, question: string, value: string | null): PublicPacketAnswer {
  return {
    id: `answer${letter}`.padEnd(25, "x"),
    normalizedFieldKey: letter.repeat(64),
    question,
    fieldType: "TEXT",
    classification: "CONTACT",
    disposition: value ? "PROPOSABLE" : "MANUAL_ONLY",
    dispositionReason: null,
    choices: [],
    proposal: value ? { kind: "SCALAR", value } : null,
    required: true,
    requiresReview: Boolean(value),
    sensitive: false,
    valueRedacted: false,
    status: "PENDING",
    reviewedByUser: false,
    reviewedAt: null
  };
}

const PACKET: PublicPacket = {
  inspectionVersion: 1,
  answerPacketVersion: 1,
  packetHash: "0".repeat(64),
  reviewedAt: null,
  summary: {},
  answers: [
    answer("a", "Name", SECRET_VALUES[0]),
    answer("b", "Email", SECRET_VALUES[1]),
    answer("c", "LinkedIn", SECRET_VALUES[2]),
    answer("d", "Why Linear?", null),
    answer("e", "Resume", null)
  ]
};

function base(phase: ExtensionTabState["phase"]): ExtensionTabState {
  return { runId: RUN.id, ticket: "t", phase, run: RUN, outcome: null, error: null, fillStarted: true };
}

function filled(results: Record<string, string>, stoppedCode: string | null = null): ExtensionTabState {
  return { ...base("FILLED"), outcome: { phase: "FILLED", packet: PACKET, fieldResults: results as never, stoppedCode } };
}

const key = (letter: string) => letter.repeat(64);

const ORIGIN = "https://apply-pilot-sepia.vercel.app";

function noteFor(state: ExtensionTabState | null) {
  return buildPageNote(state, ORIGIN);
}

test("after a Fill the note counts what was filled and names what is left, never an answer", () => {
  const note = noteFor(filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "PRESERVED_EXISTING" }));
  assert.ok(note);
  assert.equal(note.tone, "ok");
  assert.equal(note.message, "Apply Pilot filled 2 answers. 2 are left for you; they're outlined. Check everything, then press Submit.");
  assert.deepEqual(note.leftForYou, ["Why Linear?", "Resume"]);
  const serialized = JSON.stringify(note);
  for (const value of SECRET_VALUES) assert.equal(serialized.includes(value), false, value);
});

test("the counts read naturally for one, and for nothing left", () => {
  assert.equal(
    noteFor(filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED" }))?.message,
    "Apply Pilot filled 4 answers. 1 is left for you; it's outlined. Check everything, then press Submit."
  );
  const all = filled(Object.fromEntries(["a", "b", "c", "d", "e"].map((letter) => [key(letter), "FILLED"])));
  assert.equal(noteFor(all)?.message, "Apply Pilot filled 5 answers. Check everything, then press Submit.");
  assert.equal(
    noteFor(filled({ [key("a")]: "FILLED" }))?.message,
    "Apply Pilot filled 1 answer. 4 are left for you; they're outlined. Check everything, then press Submit."
  );
});

// 2026-12-04, the Figma run: the only stop was the last step, the résumé, whose upload showed the
// file's name. The note names it among the fields to check; it doesn't say Fill stopped partway.
test("a stop only at a last résumé that shows its name: the note asks to check it, never 'stopped partway' or a code", () => {
  const state = filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED", [key("e")]: "FAILED" }, "FILL_WRITE_FAILED");
  if (state.outcome?.phase !== "FILLED") throw new Error("fixture");
  state.outcome = { ...state.outcome, lastFileUnconfirmed: true };
  const note = noteFor(state);
  assert.ok(note);
  assert.equal(note.tone, "ok");
  assert.equal(note.message, "Apply Pilot filled 4 answers. 1 is left for you; it's outlined. Check everything, then press Submit.");
  assert.deepEqual(note.leftForYou, ["Resume"]);
  assert.equal(JSON.stringify(note).includes("FILL_WRITE_FAILED"), false, "no code on the employer's page");
  // Without that, the same stop is a stop.
  state.outcome = { ...state.outcome, lastFileUnconfirmed: undefined };
  assert.match(noteFor(state)?.message ?? "", /stopped partway because the form changed/);
});

test("a stopped Fill, a gate, a failure or the wrong page is one plain sentence with what to do", () => {
  const stopped = noteFor(filled({ [key("a")]: "FILLED" }, "FILL_TARGET_TRUST_LOST"));
  assert.equal(stopped?.tone, "wait");
  assert.match(stopped?.message ?? "", /stopped partway because the form changed/);

  const waiting = noteFor({ ...base("WAITING"), outcome: { phase: "WAITING", gate: "FILL_STALE", packet: PACKET, runState: "READY" } });
  assert.equal(waiting?.tone, "wait");
  assert.match(waiting?.message ?? "", /changed\. Check them on the Apply page, then press Apply again\./);
  assert.deepEqual(waiting?.leftForYou, []);

  const failed = noteFor({ ...base("FAILED"), error: "SIGNED_OUT" });
  assert.equal(failed?.tone, "error");
  assert.match(failed?.message ?? "", /Sign in to Apply Pilot/);

  const wrong = noteFor({ ...base("WRONG_PAGE") });
  assert.match(wrong?.message ?? "", /isn't the exact form you opened from Apply Pilot/);

  for (const phase of ["ARMED", "FILLING", "COMPLETED"] as const) {
    assert.equal(noteFor(base(phase)), null, phase);
  }
  assert.equal(noteFor(null), null);
});

test("labels are plain text: direction-override characters from the page are dropped", () => {
  const tricky = answer("f", "Why\u202Eetis ruo\u202C us? \u2066x\u2069 \u200Fok", null);
  const note = noteFor({ ...base("FILLED"), outcome: { phase: "FILLED", packet: { ...PACKET, answers: [tricky] }, fieldResults: {}, stoppedCode: null } });
  assert.deepEqual(note?.leftForYou, ["Whyetis ruo us? x ok"]);
});

test("long label lists are cut short", () => {
  const answers = Array.from({ length: 12 }, (_, index) => answer(String.fromCharCode(102 + index), `Question ${index + 1}`, null));
  const note = noteFor({ ...base("FILLED"), outcome: { phase: "FILLED", packet: { ...PACKET, answers }, fieldResults: {}, stoppedCode: null } });
  assert.equal(note?.leftForYou.length, 8);
  assert.equal(note?.leftForYou[7], "and 5 more");
});

function page() {
  const dom = new JSDOM("<!doctype html><html><body><form id=\"application\"><label for=\"name\">Name</label><input id=\"name\" value=\"typed\"></form></body></html>");
  return dom.window.document;
}

test("the note sits outside the employer's form, in a closed shadow root, as text only", () => {
  const doc = page();
  const note = { tone: "ok" as const, message: "Apply Pilot filled 2 answers.", leftForYou: ["<img src=x onerror=alert(1)>", "Why Linear?"], writtenByApplyPilot: [], saveOnce: [] };
  const root = renderPageNote(doc, note);
  const hosts = doc.querySelectorAll("[data-apply-pilot-note]");
  assert.equal(hosts.length, 1);
  // A plain element: a page can't register a custom element for it and grab the closed root.
  assert.equal(hosts[0].tagName, "DIV");
  assert.equal(hosts[0].tagName.includes("-"), false);
  assert.equal(hosts[0].parentElement?.tagName, "HTML", "not inside the page's body or form");
  assert.equal(hosts[0].shadowRoot === null, true, "closed: page scripts can't read it");
  assert.equal(doc.getElementById("application")?.contains(hosts[0]) ?? false, false);

  assert.match(root.textContent ?? "", /Apply Pilot filled 2 answers\./);
  assert.match(root.textContent ?? "", /<img src=x onerror=alert\(1\)>/, "labels are text");
  assert.equal(root.querySelectorAll("img, a, input, select, textarea, form, iframe, script").length, 0);
  assert.deepEqual(Array.from(root.querySelectorAll("button")).map((button) => button.textContent), ["Hide"]);
  assert.equal((doc.getElementById("name") as HTMLInputElement).value, "typed", "the form is untouched");
});

test("a second note replaces the first, and Hide removes it", () => {
  const doc = page();
  renderPageNote(doc, { tone: "wait", message: "First.", leftForYou: [], writtenByApplyPilot: [], saveOnce: [] });
  const root = renderPageNote(doc, { tone: "error", message: "Second.", leftForYou: [], writtenByApplyPilot: [], saveOnce: [] });
  assert.equal(doc.querySelectorAll("[data-apply-pilot-note]").length, 1);
  assert.equal((root.textContent ?? "").includes("First."), false);
  root.querySelector("button")!.dispatchEvent(new doc.defaultView!.Event("click"));
  assert.equal(doc.querySelectorAll("[data-apply-pilot-note]").length, 0);
});

test("note commands have an exact, bounded shape", () => {
  const good = { channel: NOTE_CHANNEL, command: "NOTE", note: { tone: "ok", message: "Filled.", leftForYou: ["Why Linear?"], writtenByApplyPilot: ["Why this team?"], saveOnce: [] } };
  assert.ok(parseNoteCommand(good));
  const location = { kind: "LOCATION", href: `${ORIGIN}/settings/application-details#location` };
  const work = { kind: "WORK_ELIGIBILITY", href: `${ORIGIN}/settings/application-details#work-eligibility` };
  assert.ok(parseNoteCommand({ ...good, note: { ...good.note, saveOnce: [location, work] } }));
  for (const bad of [
    { ...good, extra: 1 },
    { ...good, command: "WRITE" },
    // "Save it once": only the two reviewed links, once each, to an allowed Apply Pilot origin.
    { ...good, note: { ...good.note, saveOnce: undefined } },
    { ...good, note: { ...good.note, saveOnce: [location, location] } },
    { ...good, note: { ...good.note, saveOnce: [location, work, location] } },
    { ...good, note: { ...good.note, saveOnce: [{ ...location, href: `${ORIGIN}/settings/application-details?run=1#location` }] } },
    { ...good, note: { ...good.note, saveOnce: [{ ...location, href: "https://example.com/settings/application-details#location" }] } },
    { ...good, note: { ...good.note, saveOnce: [{ ...location, href: "javascript:alert(1)" }] } },
    { ...good, note: { ...good.note, saveOnce: [{ ...location, kind: "PHONE" }] } },
    { ...good, note: { ...good.note, saveOnce: [{ ...location, text: "Click me" }] } },
    { ...good, note: { ...good.note, saveOnce: "LOCATION" } },
    { ...good, note: { ...good.note, tone: "danger" } },
    { ...good, note: { ...good.note, message: "x".repeat(601) } },
    { ...good, note: { ...good.note, leftForYou: Array(9).fill("q") } },
    { ...good, note: { ...good.note, leftForYou: [1] } },
    { ...good, note: { ...good.note, writtenByApplyPilot: Array(9).fill("q") } },
    { ...good, note: { ...good.note, writtenByApplyPilot: "Why this team?" } },
    { ...good, note: { tone: "ok", message: "Filled.", leftForYou: [] } },
    { ...good, note: { ...good.note, html: "<b>x</b>" } },
    { ...good, channel: "apply-pilot-fill/v1" }
  ]) {
    assert.equal(parseNoteCommand(bad), null, JSON.stringify(bad).slice(0, 80));
  }
});

test("answers Apply Pilot wrote are named on the form too, to be checked: labels only", () => {
  const written = { ...answer("f", "Why this team?", "I like building careful tools."), classification: "EXPERIENCE", requiresReview: true };
  const notTyped = { ...answer("g", "Tell us about a hard problem", "A draft that wasn't typed."), classification: "SKILL", requiresReview: true };
  const packet = { ...PACKET, answers: [...PACKET.answers, written, notTyped] };
  const note = noteFor({
    ...base("FILLED"),
    outcome: { phase: "FILLED", packet, fieldResults: { [key("a")]: "FILLED", [key("f")]: "FILLED", [key("g")]: "PRESERVED_EXISTING" } as never, stoppedCode: null }
  });
  assert.deepEqual(note?.writtenByApplyPilot, ["Why this team?"]);
  assert.equal(JSON.stringify(note).includes("careful tools"), false, "never the text itself");
  assert.deepEqual(noteFor(filled({ [key("a")]: "FILLED" }))?.writtenByApplyPilot, []);

  const root = renderPageNote(page(), note!);
  assert.match(root.textContent ?? "", /Written by Apply Pilot — check these: ?Why this team\?/);
});

// "Save it once" (owner, 2026-12-04, after the Figma run left the city, the country, "where will you
// work from" and work authorization because nothing was saved or confirmed).
// The server says nothing is saved for each of them (`nothingSaved`).
// "absent" is an older server, which doesn't say.
function savedOnceRows(nothingSaved: boolean | "absent" = true): PublicPacketAnswer[] {
  const left = (letter: string, question: string, overrides: Partial<PublicPacketAnswer>): PublicPacketAnswer => ({
    ...answer(letter, question, null),
    disposition: "MANUAL_ONLY",
    ...(nothingSaved === "absent" ? {} : { nothingSaved }),
    ...overrides
  });
  return [
    answer("a", "Name", SECRET_VALUES[0]),
    left("b", "Location (City)", { semanticFieldKey: "contact.location", dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT" }),
    left("c", "Country", { semanticFieldKey: "contact.address.country", dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT" }),
    left("d", "From where do you intend to work?", { semanticFieldKey: "contact.location", dispositionReason: "UNCONFIRMED_APPLICANT_CONTACT" }),
    left("e", "Are you authorized to work in the country for which you applied?", {
      classification: "WORK_AUTHORIZATION",
      semanticFieldKey: "eligibility.work_authorization",
      dispositionReason: "NO_ELIGIBLE_SOURCE"
    }),
    left("f", "Gender", { classification: "DEMOGRAPHIC", semanticFieldKey: "demographic.gender", disposition: "EXCLUDED", dispositionReason: "POLICY_EXCLUDED" })
  ];
}

test("fields left only because nothing is saved or confirmed add one 'save it once' link per kind, with no data in it", () => {
  const note = noteFor({
    ...base("FILLED"),
    outcome: { phase: "FILLED", packet: { ...PACKET, answers: savedOnceRows() }, fieldResults: { [key("a")]: "FILLED" } as never, stoppedCode: null }
  });
  assert.deepEqual(note?.saveOnce, [
    { kind: "LOCATION", href: `${ORIGIN}/settings/application-details#location` },
    { kind: "WORK_ELIGIBILITY", href: `${ORIGIN}/settings/application-details#work-eligibility` }
  ]);
  // The list of what is left is unchanged, and still names no answer.
  assert.deepEqual(note?.leftForYou, [
    "Location (City)",
    "Country",
    "From where do you intend to work?",
    "Are you authorized to work in the country for which you applied?",
    "Gender"
  ]);
  for (const value of SECRET_VALUES) assert.equal(JSON.stringify(note).includes(value), false, value);
  assert.ok(parseNoteCommand({ channel: NOTE_CHANNEL, command: "NOTE", note }), "the service worker's note passes the content script's check");

  // A stopped Fill says it too.
  const stopped = noteFor({
    ...base("FILLED"),
    outcome: { phase: "FILLED", packet: { ...PACKET, answers: savedOnceRows() }, fieldResults: {}, stoppedCode: "FILL_WRITE_FAILED" }
  });
  assert.equal(stopped?.saveOnce.length, 2);

  // Fields left for other reasons keep today's note.
  assert.deepEqual(noteFor(filled({ [key("a")]: "FILLED" }))?.saveOnce, []);
  // An origin the extension may not use gives no link at all.
  const elsewhere = buildPageNote({
    ...base("FILLED"),
    outcome: { phase: "FILLED", packet: { ...PACKET, answers: savedOnceRows() }, fieldResults: {}, stoppedCode: null }
  }, "https://example.com");
  assert.deepEqual(elsewhere?.saveOnce, []);
});

// 2026-12-04, the owner's next Figma run: the work-authorization answers were saved, but the job's
// country was unclear, and the note still said "Save whether you can work here once.".
test("fields whose answers are saved but don't fit this job keep the plain 'left for you' wording, with no link", () => {
  for (const nothingSaved of [false, "absent"] as const) {
    const note = noteFor({
      ...base("FILLED"),
      outcome: { phase: "FILLED", packet: { ...PACKET, answers: savedOnceRows(nothingSaved) }, fieldResults: { [key("a")]: "FILLED" } as never, stoppedCode: null }
    });
    assert.deepEqual(note?.saveOnce, [], String(nothingSaved));
    assert.deepEqual(note?.leftForYou, [
      "Location (City)",
      "Country",
      "From where do you intend to work?",
      "Are you authorized to work in the country for which you applied?",
      "Gender"
    ], String(nothingSaved));
    assert.equal(renderPageNote(page(), note!).querySelectorAll("a").length, 0, String(nothingSaved));
  }
});

test("the 'save it once' lines are links that open Apply Pilot in a new tab, inside the closed note, with no new buttons", () => {
  const doc = page();
  const root = renderPageNote(doc, {
    tone: "ok",
    message: "Apply Pilot filled 4 answers.",
    leftForYou: ["Location (City)", "Are you authorized to work in the country for which you applied?"],
    writtenByApplyPilot: [],
    saveOnce: [
      { kind: "LOCATION", href: `${ORIGIN}/settings/application-details#location` },
      { kind: "WORK_ELIGIBILITY", href: `${ORIGIN}/settings/application-details#work-eligibility` }
    ]
  });
  const links = Array.from(root.querySelectorAll("a"));
  assert.deepEqual(links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]), [
    ["Save your city and country once and Apply Pilot fills them on every form.", `${ORIGIN}/settings/application-details#location`, "_blank", "noopener noreferrer"],
    ["Save whether you can work here once.", `${ORIGIN}/settings/application-details#work-eligibility`, "_blank", "noopener noreferrer"]
  ]);
  assert.deepEqual(Array.from(root.querySelectorAll("button")).map((button) => button.textContent), ["Hide"], "no button that changes anything");
  assert.equal(root.querySelectorAll("img, input, select, textarea, form, iframe, script").length, 0);
  assert.equal(doc.querySelectorAll("[data-apply-pilot-note]")[0].shadowRoot, null, "still closed");
  assert.equal(doc.querySelectorAll("a").length, 0, "nothing is added to the employer's page itself");

  // The renderer itself refuses any other link: no line, no link.
  const tampered = renderPageNote(doc, {
    tone: "ok",
    message: "Filled.",
    leftForYou: [],
    writtenByApplyPilot: [],
    saveOnce: [{ kind: "LOCATION", href: "https://example.com/settings/application-details#location" }]
  });
  assert.equal(tampered.querySelectorAll("a").length, 0);
});

test("a filled form the server has no record of says to check every answer, and keeps its lists", () => {
  const written = { ...answer("f", "Why this team?", "I like building careful tools."), classification: "EXPERIENCE", requiresReview: true };
  const note = noteFor({
    ...base("FILLED"),
    outcome: {
      phase: "FILLED", packet: { ...PACKET, answers: [...PACKET.answers, written] }, unrecorded: true, stoppedCode: null,
      fieldResults: { [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("f")]: "FILLED" } as never
    }
  });
  assert.equal(note?.tone, "wait");
  assert.equal(note?.message, "Apply Pilot filled this form but couldn't save its record of it. Check every answer, then press Submit.");
  assert.deepEqual(note?.leftForYou, ["Why Linear?", "Resume"]);
  assert.deepEqual(note?.writtenByApplyPilot, ["Why this team?"]);
});

test("a reloaded form's note says so, in one sentence", () => {
  const note = noteFor({ ...filled({ [key("a")]: "FILLED" }), phase: "RELOADED" });
  assert.equal(note?.tone, "wait");
  assert.match(note?.message ?? "", /^This page was reloaded/);
  assert.deepEqual(note?.leftForYou, []);
});
