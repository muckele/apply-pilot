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

test("after a Fill the note counts what was filled and names what is left, never an answer", () => {
  const note = buildPageNote(filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "PRESERVED_EXISTING" }));
  assert.ok(note);
  assert.equal(note.tone, "ok");
  assert.equal(note.message, "Apply Pilot filled 2 answers. 2 are left for you; they're outlined. Check everything, then press Submit.");
  assert.deepEqual(note.leftForYou, ["Why Linear?", "Resume"]);
  const serialized = JSON.stringify(note);
  for (const value of SECRET_VALUES) assert.equal(serialized.includes(value), false, value);
});

test("the counts read naturally for one, and for nothing left", () => {
  assert.equal(
    buildPageNote(filled({ [key("a")]: "FILLED", [key("b")]: "FILLED", [key("c")]: "FILLED", [key("d")]: "FILLED" }))?.message,
    "Apply Pilot filled 4 answers. 1 is left for you; it's outlined. Check everything, then press Submit."
  );
  const all = filled(Object.fromEntries(["a", "b", "c", "d", "e"].map((letter) => [key(letter), "FILLED"])));
  assert.equal(buildPageNote(all)?.message, "Apply Pilot filled 5 answers. Check everything, then press Submit.");
  assert.equal(
    buildPageNote(filled({ [key("a")]: "FILLED" }))?.message,
    "Apply Pilot filled 1 answer. 4 are left for you; they're outlined. Check everything, then press Submit."
  );
});

test("a stopped Fill, a gate, a failure or the wrong page is one plain sentence with what to do", () => {
  const stopped = buildPageNote(filled({ [key("a")]: "FILLED" }, "FILL_TARGET_TRUST_LOST"));
  assert.equal(stopped?.tone, "wait");
  assert.match(stopped?.message ?? "", /stopped partway because the form changed/);

  const waiting = buildPageNote({ ...base("WAITING"), outcome: { phase: "WAITING", gate: "FILL_STALE", packet: PACKET } });
  assert.equal(waiting?.tone, "wait");
  assert.match(waiting?.message ?? "", /changed\. Check them on the Apply page, then press Apply again\./);
  assert.deepEqual(waiting?.leftForYou, []);

  const failed = buildPageNote({ ...base("FAILED"), error: "SIGNED_OUT" });
  assert.equal(failed?.tone, "error");
  assert.match(failed?.message ?? "", /Sign in to Apply Pilot/);

  const wrong = buildPageNote({ ...base("WRONG_PAGE") });
  assert.match(wrong?.message ?? "", /isn't the exact form you opened from Apply Pilot/);

  for (const phase of ["ARMED", "FILLING", "COMPLETED"] as const) {
    assert.equal(buildPageNote(base(phase)), null, phase);
  }
  assert.equal(buildPageNote(null), null);
});

test("labels are plain text: direction-override characters from the page are dropped", () => {
  const tricky = answer("f", "Why\u202Eetis ruo\u202C us? \u2066x\u2069 \u200Fok", null);
  const note = buildPageNote({ ...base("FILLED"), outcome: { phase: "FILLED", packet: { ...PACKET, answers: [tricky] }, fieldResults: {}, stoppedCode: null } });
  assert.deepEqual(note?.leftForYou, ["Whyetis ruo us? x ok"]);
});

test("long label lists are cut short", () => {
  const answers = Array.from({ length: 12 }, (_, index) => answer(String.fromCharCode(102 + index), `Question ${index + 1}`, null));
  const note = buildPageNote({ ...base("FILLED"), outcome: { phase: "FILLED", packet: { ...PACKET, answers }, fieldResults: {}, stoppedCode: null } });
  assert.equal(note?.leftForYou.length, 8);
  assert.equal(note?.leftForYou[7], "and 5 more");
});

function page() {
  const dom = new JSDOM("<!doctype html><html><body><form id=\"application\"><label for=\"name\">Name</label><input id=\"name\" value=\"typed\"></form></body></html>");
  return dom.window.document;
}

test("the note sits outside the employer's form, in a closed shadow root, as text only", () => {
  const doc = page();
  const note = { tone: "ok" as const, message: "Apply Pilot filled 2 answers.", leftForYou: ["<img src=x onerror=alert(1)>", "Why Linear?"], writtenByApplyPilot: [] };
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
  renderPageNote(doc, { tone: "wait", message: "First.", leftForYou: [], writtenByApplyPilot: [] });
  const root = renderPageNote(doc, { tone: "error", message: "Second.", leftForYou: [], writtenByApplyPilot: [] });
  assert.equal(doc.querySelectorAll("[data-apply-pilot-note]").length, 1);
  assert.equal((root.textContent ?? "").includes("First."), false);
  root.querySelector("button")!.dispatchEvent(new doc.defaultView!.Event("click"));
  assert.equal(doc.querySelectorAll("[data-apply-pilot-note]").length, 0);
});

test("note commands have an exact, bounded shape", () => {
  const good = { channel: NOTE_CHANNEL, command: "NOTE", note: { tone: "ok", message: "Filled.", leftForYou: ["Why Linear?"], writtenByApplyPilot: ["Why this team?"] } };
  assert.ok(parseNoteCommand(good));
  for (const bad of [
    { ...good, extra: 1 },
    { ...good, command: "WRITE" },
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
  const note = buildPageNote({
    ...base("FILLED"),
    outcome: { phase: "FILLED", packet, fieldResults: { [key("a")]: "FILLED", [key("f")]: "FILLED", [key("g")]: "PRESERVED_EXISTING" } as never, stoppedCode: null }
  });
  assert.deepEqual(note?.writtenByApplyPilot, ["Why this team?"]);
  assert.equal(JSON.stringify(note).includes("careful tools"), false, "never the text itself");
  assert.deepEqual(buildPageNote(filled({ [key("a")]: "FILLED" }))?.writtenByApplyPilot, []);

  const root = renderPageNote(page(), note!);
  assert.match(root.textContent ?? "", /Written by Apply Pilot — check these: ?Why this team\?/);
});
