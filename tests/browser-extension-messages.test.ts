import assert from "node:assert/strict";
import { test } from "node:test";

import {
  FILL_CHANNEL,
  PANEL_CHANNEL,
  isFromOwnExtensionPage,
  isFromOwnServiceWorker,
  parseFillCommand,
  parsePanelRequest,
  questionKey
} from "@/lib/browser-extension/messages";

const ID = "pjhmhcgokpjogapiojdkeiljjifecnhd";

test("content scripts take commands only from their own service worker", () => {
  assert.equal(isFromOwnServiceWorker({ id: ID }, ID), true);
  assert.equal(isFromOwnServiceWorker({ id: ID, tab: { id: 3 }, url: "https://jobs.lever.co/x" }, ID), false);
  assert.equal(isFromOwnServiceWorker({ id: "abcdefghijklmnopabcdefghijklmnop" }, ID), false);
  assert.equal(isFromOwnServiceWorker({}, ID), false);
});

test("the service worker takes requests only from its own extension pages", () => {
  assert.equal(isFromOwnExtensionPage({ id: ID, url: `chrome-extension://${ID}/side-panel.html`, origin: `chrome-extension://${ID}` }, ID), true);
  assert.equal(isFromOwnExtensionPage({ id: ID, url: `chrome-extension://${ID}/popup.html`, tab: { id: 1 } }, ID), true);
  assert.equal(isFromOwnExtensionPage({ id: ID, url: "https://jobs.ashbyhq.com/x", tab: { id: 2 }, origin: "https://jobs.ashbyhq.com" }, ID), false, "a content script");
  assert.equal(isFromOwnExtensionPage({ id: ID, url: `chrome-extension://${ID}/side-panel.html`, origin: "https://evil.example" }, ID), false);
  assert.equal(isFromOwnExtensionPage({ id: "abcdefghijklmnopabcdefghijklmnop", url: "chrome-extension://abcdefghijklmnopabcdefghijklmnop/x.html" }, ID), false);
  assert.equal(isFromOwnExtensionPage({ id: ID }, ID), false);
});

test("fill commands have exact shapes", () => {
  assert.deepEqual(parseFillCommand({ channel: FILL_CHANNEL, command: "READ" }), { channel: FILL_CHANNEL, command: "READ" });
  assert.ok(parseFillCommand({ channel: FILL_CHANNEL, command: "WRITE", writes: [] }));
  assert.ok(parseFillCommand({ channel: FILL_CHANNEL, command: "HIGHLIGHT", questions: ["Name"] }));
  for (const bad of [
    null,
    { channel: "other", command: "READ" },
    { channel: FILL_CHANNEL, command: "READ", extra: 1 },
    { channel: FILL_CHANNEL, command: "SUBMIT" },
    { channel: FILL_CHANNEL, command: "WRITE", writes: "x" },
    { channel: FILL_CHANNEL, command: "HIGHLIGHT", questions: [1] },
    { channel: FILL_CHANNEL, command: "SEAL", bindings: new Array(201).fill({}) }
  ]) {
    assert.equal(parseFillCommand(bad), null, JSON.stringify(bad)?.slice(0, 80));
  }
});

test("panel requests have exact shapes", () => {
  assert.ok(parsePanelRequest({ channel: PANEL_CHANNEL, request: "TAB_STATE", tabId: 7 }));
  // Yes names the Apply press the panel showed.
  assert.ok(parsePanelRequest({ channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7, armedAt: 1_766_400_000_000 }));
  for (const bad of [
    { channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7 },
    { channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7, armedAt: null },
    { channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7, armedAt: "1766400000000" },
    { channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7, armedAt: 0 },
    { channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7, armedAt: 1.5 },
    { channel: PANEL_CHANNEL, request: "TAB_STATE", tabId: -1 },
    { channel: PANEL_CHANNEL, request: "TAB_STATE", tabId: "7" },
    // QA-5: the panel no longer approves answers one by one.
    { channel: PANEL_CHANNEL, request: "APPROVE", tabId: 7, answerId: "clz8w7m9a0002qwer1234tyui" },
    { channel: PANEL_CHANNEL, request: "COMPLETE", tabId: 7, runId: "other" },
    { channel: PANEL_CHANNEL, request: "FILL_AGAIN", tabId: 7 },
    { channel: PANEL_CHANNEL, request: "SET_APP_ORIGIN" }
  ]) {
    assert.equal(parsePanelRequest(bad), null, JSON.stringify(bad));
  }
});

test("a question matches its label whichever required mark the form puts after it", () => {
  for (const label of ["Full name", "Full name*", "Full  name *", " Full name\n ✱ ", "Full name✱", "FULL NAME ＊"]) {
    assert.equal(questionKey(label), "full name", JSON.stringify(label));
  }
  assert.equal(questionKey("Rate 5* hotels"), "rate 5* hotels", "only a mark at the end");
  assert.equal(questionKey(null), "");
});
