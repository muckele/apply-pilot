import assert from "node:assert/strict";
import { test } from "node:test";

import { NextRequest } from "next/server";

import {
  APPLY_TICKET_HEADER,
  createApplyPressWrittenAnswersConsent,
  createPublishApplicationRunFormInspectionRouteHandlers
} from "@/lib/application-runs/http/form-inspection";
import type { ApplicationRunActor } from "@/lib/application-runs/http/run-actor";
import { signApplyTicket } from "@/lib/browser-extension/apply-ticket";

// D039 decision 3 and follow-up item 3: the Apply press is the confirmation for drafting the
// form's written questions with Gemini, so the user is not asked a second time. The press is
// proved by the Apply ticket Apply Pilot rendered for this user and run, and only the extension's
// own publish may carry it. Everything here is synthetic.

const SECRET = "synthetic-route-secret-0123456789";
const RUN = "clz8w7m9a0002qwer1234tyui";
const OTHER_RUN = "clz8w7m9a0009qwer1234tyui";
const NOW = new Date("2026-12-02T12:00:00.000Z");
const CONSENT = { highCostConfirmed: true, dataSharingConfirmed: true };

const ticket = (userId: string, runId: string, expiresAt = new Date(NOW.getTime() + 60_000)) =>
  signApplyTicket({ secret: SECRET, userId, runId, expiresAt });

function request(headers: Record<string, string>) {
  return new NextRequest(`http://localhost/api/application-runs/${RUN}/form-inspection`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      expectedStateVersion: 4,
      expectedFormInspectionVersion: 0,
      expectedAnswerPacketVersion: 0,
      observedUrl: "https://jobs.ashbyhq.com/synthetic-co/1/application",
      inspectionReport: { schemaVersion: 2, forms: [] }
    })
  });
}

const PACKET = {
  inspectionVersion: 1,
  packetVersion: 1,
  packetHash: "c".repeat(64),
  reviewedAt: null,
  createdAt: NOW,
  summary: {
    fieldCount: 0, observedFieldCount: 0, ambiguousQuestionCount: 0, ambiguousRequiredCount: 0, proposableCount: 0,
    pendingReviewCount: 0, approvedCount: 0, rejectedCount: 0, manualOnlyCount: 0, excludedCount: 0,
    unsupportedCount: 0, manualRequiredCount: 0, readyForRunResolution: false
  },
  answers: []
};

async function publishAs(actor: ApplicationRunActor, headers: Record<string, string>) {
  const inputs: Array<Record<string, unknown>> = [];
  const handlers = createPublishApplicationRunFormInspectionRouteHandlers({
    requireActor: async () => actor,
    checkRateLimit: async () => {},
    publishFormInspectionAndAnswerPacket: (async (input: Record<string, unknown>) => {
      inputs.push(input);
      return {
        replayed: false, runId: RUN, state: "REVIEW_REQUIRED", stateVersion: 5, inspectionVersion: 1, packetVersion: 1,
        packetHash: PACKET.packetHash, packet: PACKET,
        writtenAnswers: input.writtenAnswers ? { draftedCount: 3, unavailableCode: null } : null
      };
    }) as never,
    writtenAnswersConsent: createApplyPressWrittenAnswersConsent({ secret: () => SECRET, now: () => NOW })
  });
  const response = await handlers.POST(request(headers), { params: Promise.resolve({ id: RUN }) });
  return { response, input: inputs[0], body: await response.json() as Record<string, unknown> };
}

const extension = (userId = "user-b"): ApplicationRunActor => ({ userId, kind: "EXTENSION", tokenId: "tok-1" });
const session = (userId = "user-b"): ApplicationRunActor => ({ userId, kind: "SESSION", tokenId: null });

test("the extension's publish with this run's Apply ticket carries the press's consent to draft", async () => {
  const { response, input, body } = await publishAs(extension(), { [APPLY_TICKET_HEADER]: ticket("user-b", RUN) });
  assert.equal(response.status, 201);
  assert.deepEqual(input.writtenAnswers, CONSENT);
  assert.equal(input.userId, "user-b");
  assert.deepEqual(body.writtenAnswers, { draftedCount: 3, unavailableCode: null });
});

test("no ticket, a ticket for another run or user, an expired or forged ticket: nothing is drafted", async () => {
  const cases: Array<[string, Record<string, string>]> = [
    ["no ticket", {}],
    ["another run", { [APPLY_TICKET_HEADER]: ticket("user-b", OTHER_RUN) }],
    ["another user", { [APPLY_TICKET_HEADER]: ticket("user-a", RUN) }],
    ["expired", { [APPLY_TICKET_HEADER]: ticket("user-b", RUN, new Date(NOW.getTime() - 1_000)) }],
    ["forged", { [APPLY_TICKET_HEADER]: `${Math.floor(NOW.getTime() / 1000) + 60}.${"A".repeat(43)}` }],
    ["garbage", { [APPLY_TICKET_HEADER]: "not-a-ticket" }]
  ];
  for (const [label, headers] of cases) {
    const { response, input, body } = await publishAs(extension(), headers);
    assert.equal(response.status, 201, label);
    assert.equal("writtenAnswers" in input, false, label);
    assert.equal(body.writtenAnswers, null, label);
  }
});

test("a signed-in browser session never carries the consent, even with a valid ticket: companion runs are unchanged", async () => {
  const { input } = await publishAs(session(), { [APPLY_TICKET_HEADER]: ticket("user-b", RUN) });
  assert.equal("writtenAnswers" in input, false);
});

test("consent needs the server's own signing secret", async () => {
  const consent = createApplyPressWrittenAnswersConsent({ secret: () => "", now: () => NOW });
  assert.equal(consent({ actor: extension(), runId: RUN, ticket: ticket("user-b", RUN) }), false);
});
