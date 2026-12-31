import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { NextRequest } from "next/server";

import { createApplicationRunsRouteHandlers } from "@/lib/application-runs/http/create-run";
import { appliedApplicationWhere, notAppliedApplicationWhere, ONBOARDING_APPLIED_STATUSES } from "@/lib/onboarding";
import { isTesterLimitExempt, readTesterLimitConfig } from "@/lib/tester-limit/config";
import { createTesterFeedbackRouteHandlers } from "@/lib/tester-limit/http/feedback";
import { TESTER_FEEDBACK_QUESTIONS, testerFeedbackBodySchema } from "@/lib/tester-limit/questions";
import {
  assertTesterCanSearch,
  assertTesterCanStartApplication,
  countTesterApplications,
  isTesterSearchStopped,
  loadTesterLimitState,
  saveTesterFeedback,
  saveTesterFinalNote,
  testerCountedApplicationWhere,
  testerInProgressApplicationWhere,
  TesterLimitError
} from "@/lib/tester-limit/service";
import {
  resolveTesterLimitState,
  TESTER_APPLICATIONS_IN_PROGRESS,
  TESTER_FEEDBACK_NEEDED,
  TESTER_LIMIT_REACHED,
  testerProgressLine,
  testerStartBlockMessage
} from "@/lib/tester-limit/state";

const APPLICATION_ID = "clz8w7m9a0000qwer1234tyui";
const DEFAULTS = readTesterLimitConfig({});
const SUBMITTED = new Date("2026-12-20T12:00:00.000Z");
const NOW = new Date("2026-12-29T12:00:00.000Z");

function state(applied: number, options: { feedback?: boolean; finishedAt?: Date | null; inProgress?: number } = {}) {
  return resolveTesterLimitState({
    config: DEFAULTS,
    exempt: false,
    applied,
    inProgress: options.inProgress,
    feedbackSubmittedAt: options.feedback ? SUBMITTED : null,
    finishedAt: options.finishedAt ?? null
  });
}

type Row = { feedbackSubmittedAt: Date | null; finishedAt: Date | null; feedbackAnswers?: unknown; finalNote?: string | null };

/** A stand-in for the four tables the tester limit reads, recording every call. */
function fakeDatabase(options: {
  email?: string | null;
  applied?: number;
  inProgress?: number;
  progress?: Row | null;
  runWithKey?: boolean;
  alreadyCounted?: boolean;
  createConflict?: boolean;
  recordFails?: boolean;
} = {}) {
  const calls: string[] = [];
  const counts: unknown[] = [];
  let progress: Row | null = options.progress ?? null;
  const writes: Array<{ op: string; args: unknown }> = [];
  const client = {
    user: {
      async findUnique(args: { where: { id: string } }) {
        calls.push("user.findUnique");
        assert.equal(args.where.id, "user-1");
        return { email: options.email === undefined ? "tester@example.test" : options.email, testerProgress: progress };
      }
    },
    application: {
      async count(args: { where: Record<string, unknown> }) {
        calls.push("application.count");
        counts.push(args.where);
        // The in-progress query has applicationRuns at the top; the tester count has it inside OR.
        return "applicationRuns" in args.where ? options.inProgress ?? 0 : options.applied ?? 0;
      },
      async findFirst(args: { where: Record<string, unknown> }) {
        calls.push("application.findFirst");
        assert.deepEqual(args.where, { id: APPLICATION_ID, ...testerCountedApplicationWhere("user-1") });
        return options.alreadyCounted ? { id: APPLICATION_ID } : null;
      }
    },
    applicationRun: {
      async findUnique() {
        calls.push("applicationRun.findUnique");
        return options.runWithKey ? { id: "run-1" } : null;
      }
    },
    testerProgress: {
      async create(args: { data: { finishedAt?: Date } }) {
        writes.push({ op: "create", args });
        if (options.recordFails) throw Object.assign(new Error("connection reset"), { code: "P1017" });
        if (options.createConflict) throw Object.assign(new Error("unique"), { code: "P2002" });
        progress = { feedbackSubmittedAt: null, finishedAt: args.data.finishedAt ?? null };
        return {};
      },
      async updateMany(args: unknown) {
        writes.push({ op: "updateMany", args });
        if (options.recordFails) throw new Error("database unavailable");
        return { count: 1 };
      },
      async findUnique() {
        calls.push("testerProgress.findUnique");
        return progress;
      },
      async upsert(args: { create: Partial<Row> & { userId: string }; update: Partial<Row> }) {
        writes.push({ op: "upsert", args });
        progress = progress
          ? { ...progress, ...args.update }
          : { ...args.create, feedbackSubmittedAt: args.create.feedbackSubmittedAt ?? null, finishedAt: args.create.finishedAt ?? null };
        return { id: "progress-1", feedbackSubmittedAt: progress.feedbackSubmittedAt };
      }
    }
  };
  return { client: client as never, calls, counts, writes };
}

const ON = { TESTER_LIMIT_ENABLED: "true" };

const EXTRAS = { deadlineDays: 14, deadlineStartsOn: null, nudgesEnabled: false, freeMonthOffer: true };

test("settings: 20 applications and a feedback form after 10 by default; 'false' turns the limit off", () => {
  assert.deepEqual(readTesterLimitConfig({}), { enabled: true, limit: 20, feedbackAfter: 10, ...EXTRAS });
  assert.equal(readTesterLimitConfig({ TESTER_LIMIT_ENABLED: "false" }).enabled, false);
  assert.equal(readTesterLimitConfig({ TESTER_LIMIT_ENABLED: " FALSE " }).enabled, false);
  assert.equal(readTesterLimitConfig({ TESTER_LIMIT_ENABLED: "true" }).enabled, true);
  assert.deepEqual(readTesterLimitConfig({ TESTER_APPLICATION_LIMIT: "30", TESTER_FEEDBACK_AFTER: "5" }), { enabled: true, limit: 30, feedbackAfter: 5, ...EXTRAS });
  // Nonsense falls back to the defaults.
  assert.deepEqual(readTesterLimitConfig({ TESTER_APPLICATION_LIMIT: "-4", TESTER_FEEDBACK_AFTER: "ten" }), { enabled: true, limit: 20, feedbackAfter: 10, ...EXTRAS });
});

test("a feedback step at or past the limit is skipped", () => {
  assert.equal(readTesterLimitConfig({ TESTER_FEEDBACK_AFTER: "20" }).feedbackAfter, null);
  assert.equal(readTesterLimitConfig({ TESTER_APPLICATION_LIMIT: "8" }).feedbackAfter, null);
  const config = readTesterLimitConfig({ TESTER_FEEDBACK_AFTER: "25" });
  const at10 = resolveTesterLimitState({ config, exempt: false, applied: 10, feedbackSubmittedAt: null, finishedAt: null });
  assert.equal(at10.status, "open");
  assert.equal(at10.startBlockedBy, null);
  const at20 = resolveTesterLimitState({ config, exempt: false, applied: 20, feedbackSubmittedAt: null, finishedAt: null });
  assert.equal(at20.status, "finished");
  assert.equal(at20.startBlockedBy, TESTER_LIMIT_REACHED);
});

test("exempt emails are matched without regard to case or spaces", () => {
  const env = { TESTER_LIMIT_EXEMPT_EMAILS: " Owner@Example.test , second@example.test" };
  assert.equal(isTesterLimitExempt("owner@example.TEST", env), true);
  assert.equal(isTesterLimitExempt("second@example.test", env), true);
  assert.equal(isTesterLimitExempt("someone@example.test", env), false);
  assert.equal(isTesterLimitExempt(null, env), false);
  assert.equal(isTesterLimitExempt("owner@example.test", {}), false);
});

test("the tester count: applied (the onboarding definition) or a run that reached preparing", async () => {
  assert.deepEqual(appliedApplicationWhere("user-1"), {
    userId: "user-1",
    OR: [{ dateApplied: { not: null } }, { status: { in: [...ONBOARDING_APPLIED_STATUSES] } }]
  });
  assert.deepEqual(notAppliedApplicationWhere("user-1"), {
    userId: "user-1",
    dateApplied: null,
    status: { notIn: [...ONBOARDING_APPLIED_STATUSES] }
  });
  assert.equal(ONBOARDING_APPLIED_STATUSES.includes("SAVED"), false);
  assert.equal(ONBOARDING_APPLIED_STATUSES.includes("ARCHIVED"), false);
  assert.deepEqual(testerCountedApplicationWhere("user-1"), {
    userId: "user-1",
    OR: [appliedApplicationWhere("user-1"), { applicationRuns: { some: { firstPreparingAt: { not: null } } } }]
  });
  // Not yet counted, with a run under way: a run that reached preparing is counted already.
  assert.deepEqual(testerInProgressApplicationWhere("user-1"), {
    ...notAppliedApplicationWhere("user-1"),
    applicationRuns: { some: { activeRunKey: { not: null } }, none: { firstPreparingAt: { not: null } } }
  });
  const { client, counts } = fakeDatabase({ applied: 7 });
  assert.equal(await countTesterApplications("user-1", client), 7);
  assert.deepEqual(counts, [testerCountedApplicationWhere("user-1")]);
});

test("the progress line, the limit and finishedAt all read the one tester count", async () => {
  const database = fakeDatabase({ applied: 20 });
  const result = await loadTesterLimitState("user-1", { prismaClient: database.client, env: ON, now: () => NOW });
  assert.deepEqual(database.counts, [testerCountedApplicationWhere("user-1")]);
  assert.equal(result.used, 20);
  assert.equal(result.status, "finished");
  assert.equal(testerProgressLine(result), "20 of 20 test applications used");
  assert.deepEqual(database.writes.map((write) => write.op), ["create"]);
});

test("a failed finishedAt write is reported, and the page or search still gets the state", async (t: TestContext) => {
  const prior = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "silent";
  t.after(() => { if (prior === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = prior; });
  const { logger } = await import("@/lib/monitoring/logger");
  const reported: Array<[string, Record<string, unknown> | undefined]> = [];
  t.mock.method(logger, "error", (message: string, context?: Record<string, unknown>) => { reported.push([message, context]); });

  const fresh = fakeDatabase({ applied: 20, recordFails: true });
  const result = await loadTesterLimitState("user-1", { prismaClient: fresh.client, env: ON, now: () => NOW });
  assert.equal(result.status, "finished");
  assert.equal(result.canSearch, false);
  assert.deepEqual(fresh.writes.map((write) => write.op), ["create"]);

  const withRow = fakeDatabase({ applied: 20, recordFails: true, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } });
  assert.equal(await isTesterSearchStopped("user-1", { prismaClient: withRow.client, env: ON, now: () => NOW }), true);
  await assert.rejects(
    assertTesterCanSearch("user-1", { prismaClient: withRow.client, env: ON, now: () => NOW }),
    (error: unknown) => error instanceof TesterLimitError && error.code === TESTER_LIMIT_REACHED
  );

  assert.equal(reported.length, 3);
  for (const [message, context] of reported) {
    assert.equal(message, "exception.captured");
    assert.equal(context?.source, "tester-limit.record-finished");
    assert.equal(context?.userId, "user-1");
  }
});

test("under 10 a tester may start applications and search", () => {
  const nine = state(9);
  assert.equal(nine.status, "open");
  assert.equal(nine.startBlockedBy, null);
  assert.equal(nine.canSearch, true);
  assert.equal(testerProgressLine(nine), "9 of 20 test applications used");
});

test("at 10 with no feedback, new applications wait for the form but searches go on", () => {
  const ten = state(10);
  assert.equal(ten.status, "feedback_needed");
  assert.equal(ten.startBlockedBy, TESTER_FEEDBACK_NEEDED);
  assert.equal(ten.canSearch, true);
  assert.equal(
    testerStartBlockMessage(ten, TESTER_FEEDBACK_NEEDED),
    "You've used your first 10 test applications. Answer a few quick questions to unlock 10 more."
  );
});

test("at 10 with feedback, applications go on until 20", () => {
  const ten = state(10, { feedback: true });
  assert.equal(ten.status, "open");
  assert.equal(ten.startBlockedBy, null);
  assert.equal(state(19, { feedback: true }).startBlockedBy, null);
});

test("at 20 applications and searches stop, even with feedback, and finishing never goes back", () => {
  const twenty = state(20, { feedback: true });
  assert.equal(twenty.status, "finished");
  assert.equal(twenty.startBlockedBy, TESTER_LIMIT_REACHED);
  assert.equal(twenty.canSearch, false);
  assert.equal(twenty.recordFinish, true);
  assert.equal(testerProgressLine(state(23, { feedback: true })), "20 of 20 test applications used");
  // Recorded as finished, then the count fell (an application moved back to Saved): still finished.
  const later = state(18, { feedback: true, finishedAt: SUBMITTED });
  assert.equal(later.status, "finished");
  assert.equal(later.canSearch, false);
  assert.equal(later.recordFinish, false);
});

test("runs already under way count toward the start check, so several at once can't pass a step", () => {
  assert.equal(state(8, { inProgress: 2 }).startBlockedBy, TESTER_APPLICATIONS_IN_PROGRESS);
  assert.equal(state(8, { inProgress: 2 }).status, "open");
  assert.equal(state(8, { inProgress: 1 }).startBlockedBy, null);
  assert.equal(state(17, { feedback: true, inProgress: 3 }).startBlockedBy, TESTER_APPLICATIONS_IN_PROGRESS);
  assert.equal(state(17, { feedback: true, inProgress: 2 }).startBlockedBy, null);
});

test("exempt or switched off: nothing is limited", () => {
  for (const facts of [{ exempt: true, config: DEFAULTS }, { exempt: false, config: readTesterLimitConfig({ TESTER_LIMIT_ENABLED: "false" }) }]) {
    const result = resolveTesterLimitState({ ...facts, applied: 50, feedbackSubmittedAt: null, finishedAt: SUBMITTED });
    assert.equal(result.status, "not_limited");
    assert.equal(result.startBlockedBy, null);
    assert.equal(result.canSearch, true);
    assert.equal(testerProgressLine(result), null);
  }
});

test("finishedAt is recorded the first time a tester is seen at 20, and only then", async () => {
  const fresh = fakeDatabase({ applied: 20 });
  await loadTesterLimitState("user-1", { prismaClient: fresh.client, env: ON, now: () => NOW });
  assert.deepEqual(fresh.writes, [{ op: "create", args: { data: { userId: "user-1", finishedAt: NOW } } }]);

  // A row from the feedback form: only a row still without finishedAt is updated.
  const withRow = fakeDatabase({ applied: 21, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } });
  await loadTesterLimitState("user-1", { prismaClient: withRow.client, env: ON, now: () => NOW });
  assert.deepEqual(withRow.writes, [{ op: "updateMany", args: { where: { userId: "user-1", finishedAt: null }, data: { finishedAt: NOW } } }]);

  // Two requests at once: the second create loses the race and updates the open row instead.
  const raced = fakeDatabase({ applied: 20, createConflict: true });
  await loadTesterLimitState("user-1", { prismaClient: raced.client, env: ON, now: () => NOW });
  assert.deepEqual(raced.writes.map((write) => write.op), ["create", "updateMany"]);

  const already = fakeDatabase({ applied: 25, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: SUBMITTED } });
  const result = await loadTesterLimitState("user-1", { prismaClient: already.client, env: ON, now: () => NOW });
  assert.equal(result.status, "finished");
  assert.deepEqual(already.writes, []);

  const under = fakeDatabase({ applied: 12, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } });
  await loadTesterLimitState("user-1", { prismaClient: under.client, env: ON, now: () => NOW });
  assert.deepEqual(under.writes, []);
});

test("an exempt email is never counted, and a switched-off limit reads nothing at all", async () => {
  const exempt = fakeDatabase({ email: "OWNER@example.test", applied: 40 });
  const state = await loadTesterLimitState("user-1", {
    prismaClient: exempt.client,
    env: { TESTER_LIMIT_EXEMPT_EMAILS: "owner@example.test" }
  });
  assert.equal(state.status, "not_limited");
  assert.deepEqual(exempt.calls, ["user.findUnique"]);

  const off = fakeDatabase({ applied: 40 });
  const offState = await loadTesterLimitState("user-1", { prismaClient: off.client, env: { TESTER_LIMIT_ENABLED: "false" } });
  assert.equal(offState.status, "not_limited");
  assert.deepEqual(off.calls, []);
  await assertTesterCanStartApplication("user-1", { applicationId: APPLICATION_ID, idempotencyKey: "request-1" }, {
    prismaClient: off.client, env: { TESTER_LIMIT_ENABLED: "false" }
  });
  assert.deepEqual(off.calls, []);
});

async function startError(database: ReturnType<typeof fakeDatabase>, env: Record<string, string | undefined> = ON) {
  try {
    await assertTesterCanStartApplication("user-1", { applicationId: APPLICATION_ID, idempotencyKey: "request-1" }, {
      prismaClient: database.client, env, now: () => NOW
    });
    return null;
  } catch (error) {
    return error;
  }
}

test("starting a new application: allowed under 10, refused at 10 without feedback, allowed at 10 with it", async () => {
  assert.equal(await startError(fakeDatabase({ applied: 9 })), null);
  const refused = await startError(fakeDatabase({ applied: 10 }));
  assert.ok(refused instanceof TesterLimitError);
  assert.equal(refused.status, 403);
  assert.equal(refused.code, TESTER_FEEDBACK_NEEDED);
  assert.deepEqual(refused.details, { code: TESTER_FEEDBACK_NEEDED, used: 10, limit: 20 });
  assert.equal(await startError(fakeDatabase({ applied: 10, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } })), null);
});

test("starting a new application at 20 is refused even with feedback", async () => {
  const refused = await startError(fakeDatabase({ applied: 20, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } }));
  assert.ok(refused instanceof TesterLimitError);
  assert.equal(refused.code, TESTER_LIMIT_REACHED);
});

test("a replayed create request and a new run for an application already counted are not new applications", async () => {
  const replay = fakeDatabase({ applied: 25, runWithKey: true });
  assert.equal(await startError(replay), null);
  assert.deepEqual(replay.calls, ["applicationRun.findUnique"]);

  const again = fakeDatabase({ applied: 25, alreadyCounted: true });
  assert.equal(await startError(again), null);
  assert.deepEqual(again.calls, ["applicationRun.findUnique", "application.findFirst"]);
});

test("cancelling instead of confirming doesn't get around the limit", async () => {
  // An application whose earlier runs were cancelled before preparing isn't counted, so a new
  // run for it goes through the limit like any new application.
  const cancelledDraft = fakeDatabase({ applied: 20, alreadyCounted: false });
  const refused = await startError(cancelledDraft);
  assert.ok(refused instanceof TesterLimitError);
  assert.equal(refused.code, TESTER_LIMIT_REACHED);
  assert.deepEqual(cancelledDraft.calls.slice(0, 2), ["applicationRun.findUnique", "application.findFirst"]);

  // At 10 without feedback, the same: the form comes first.
  const paused = await startError(fakeDatabase({ applied: 10, alreadyCounted: false }));
  assert.ok(paused instanceof TesterLimitError);
  assert.equal(paused.code, TESTER_FEEDBACK_NEEDED);

  // A cancelled run that had reached preparing still counts: it's in the tester count, so 20
  // such applications finish the tester even though none was confirmed.
  const where = JSON.stringify(testerCountedApplicationWhere("user-1"));
  assert.match(where, /"firstPreparingAt":\{"not":null\}/);
  assert.doesNotMatch(where, /activeRunKey/);
});

test("the start check counts applications with a run under way", async () => {
  const database = fakeDatabase({ applied: 9, inProgress: 1 });
  const refused = await startError(database);
  assert.ok(refused instanceof TesterLimitError);
  assert.equal(refused.code, TESTER_APPLICATIONS_IN_PROGRESS);
  assert.ok(database.counts.some((where) => JSON.stringify(where).includes("\"activeRunKey\":{\"not\":null}")));
  assert.deepEqual(database.counts, [testerCountedApplicationWhere("user-1"), testerInProgressApplicationWhere("user-1")]);
});

test("an exempt tester and a switched-off limit start applications at any count", async () => {
  assert.equal(await startError(fakeDatabase({ email: "owner@example.test", applied: 40 }), {
    TESTER_LIMIT_EXEMPT_EMAILS: "owner@example.test"
  }), null);
  assert.equal(await startError(fakeDatabase({ applied: 40 }), { TESTER_LIMIT_ENABLED: "false" }), null);
});

test("searches: allowed at 10 without feedback, refused with a clear error at 20", async () => {
  await assertTesterCanSearch("user-1", { prismaClient: fakeDatabase({ applied: 10 }).client, env: ON });
  assert.equal(await isTesterSearchStopped("user-1", { prismaClient: fakeDatabase({ applied: 19 }).client, env: ON }), false);
  assert.equal(await isTesterSearchStopped("user-1", { prismaClient: fakeDatabase({ applied: 20 }).client, env: ON }), true);
  await assert.rejects(
    assertTesterCanSearch("user-1", { prismaClient: fakeDatabase({ applied: 20 }).client, env: ON }),
    (error: unknown) => error instanceof TesterLimitError && error.status === 403 && error.code === TESTER_LIMIT_REACHED &&
      /stopped searching/.test(error.message)
  );
});

function runRequest(body: unknown) {
  return new NextRequest("http://localhost/api/application-runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

test("POST /api/application-runs refuses a paused tester with a stable code and creates nothing", async () => {
  let created = 0;
  const handlers = createApplicationRunsRouteHandlers({
    requireUserId: async () => "user-1",
    checkRateLimit: async () => undefined,
    createApplicationRun: async () => { created += 1; throw new Error("must not run"); },
    assertTesterCanStartApplication: (userId, input) =>
      assertTesterCanStartApplication(userId, input, { prismaClient: fakeDatabase({ applied: 10 }).client, env: ON })
  });
  const response = await handlers.POST(runRequest({ applicationId: APPLICATION_ID, idempotencyKey: "request-123" }));
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.code, TESTER_FEEDBACK_NEEDED);
  assert.equal(body.error, "You've used your first 10 test applications. Answer a few quick questions to unlock 10 more.");
  assert.equal(created, 0);
});

test("POST /api/application-runs passes the parsed request to the tester check before creating", async () => {
  const seen: unknown[] = [];
  const handlers = createApplicationRunsRouteHandlers({
    requireUserId: async () => "user-1",
    checkRateLimit: async () => undefined,
    createApplicationRun: async () => ({ run: { id: "run-1" } as never, replayed: false }),
    assertTesterCanStartApplication: async (userId, input) => { seen.push([userId, input]); }
  });
  const response = await handlers.POST(runRequest({ applicationId: APPLICATION_ID, idempotencyKey: "request-123" }));
  assert.equal(response.status, 201);
  assert.deepEqual(seen, [["user-1", { applicationId: APPLICATION_ID, idempotencyKey: "request-123" }]]);
});

const GOOD_ANSWERS = {
  wouldPay: "About $20, because it saves me an hour a day.",
  inYourWay: "  The résumé upload was slow.  ",
  tellFriend: "Yes, my brother is looking."
};

test("the feedback form: three open questions are required, the free box is optional", () => {
  assert.deepEqual(TESTER_FEEDBACK_QUESTIONS.map((question) => [question.id, question.label, question.required]), [
    ["wouldPay", "How much would you pay a month for this, and why?", true],
    ["inYourWay", "What got in your way?", true],
    ["tellFriend", "Would you tell a friend who's job hunting about this?", true],
    ["anythingElse", "Anything else you want to tell us? Write whatever you like.", false]
  ]);
  const parsed = testerFeedbackBodySchema.parse({ form: "feedback", answers: GOOD_ANSWERS });
  assert.deepEqual(parsed, { form: "feedback", answers: { ...GOOD_ANSWERS, inYourWay: "The résumé upload was slow." } });
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, wouldPay: undefined } }).success, false);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, tellFriend: "   " } }).success, false);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, inYourWay: 5 } }).success, false);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, anythingElse: "Love it." } }).success, true);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, anythingElse: "  " } }).success, true);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, extra: "x" } }).success, false);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "feedback", answers: { ...GOOD_ANSWERS, anythingElse: "x".repeat(2001) } }).success, false);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "final_note", finalNote: "   " }).success, false);
  assert.equal(testerFeedbackBodySchema.safeParse({ form: "final_note", finalNote: "Great tool." }).success, true);
});

function feedbackRequest(body: unknown) {
  return new NextRequest("http://localhost/api/tester-feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
}

function feedbackHandlers(database: ReturnType<typeof fakeDatabase>, rateKeys: string[] = []) {
  const options = { prismaClient: database.client, env: ON, now: () => NOW };
  return createTesterFeedbackRouteHandlers({
    requireUserId: async () => "user-1",
    checkRateLimit: async (key: string) => { rateKeys.push(key); },
    saveTesterFeedback: (userId, answers) => saveTesterFeedback(userId, answers, options),
    saveTesterFinalNote: (userId, finalNote) => saveTesterFinalNote(userId, finalNote, options)
  });
}

test("POST /api/tester-feedback validates the answers and saves nothing when they're wrong", async () => {
  const database = fakeDatabase({ applied: 10 });
  const rateKeys: string[] = [];
  const response = await feedbackHandlers(database, rateKeys).POST(feedbackRequest({ form: "feedback", answers: { ...GOOD_ANSWERS, wouldPay: "" } }));
  assert.equal(response.status, 422);
  assert.deepEqual(rateKeys, ["tester-feedback:user-1"]);
  assert.deepEqual(database.writes, []);
});

test("POST /api/tester-feedback at 10 saves the answers and the first time sent, which unlocks the next 10", async () => {
  const database = fakeDatabase({ applied: 10 });
  const response = await feedbackHandlers(database).POST(feedbackRequest({ form: "feedback", answers: GOOD_ANSWERS }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.saved, true);
  assert.equal(body.firstSubmission, true);
  const [write] = database.writes as Array<{ op: string; args: { create: Record<string, unknown> } }>;
  assert.equal(write.op, "upsert");
  assert.equal((write.args.create.feedbackAnswers as Record<string, unknown>).inYourWay, "The résumé upload was slow.");
  assert.equal(write.args.create.feedbackSubmittedAt, NOW);
  assert.equal(await startError(database), null, "the next application can start");

  // An empty free box is left out of the saved Json rather than saved as undefined.
  const blankBox = fakeDatabase({ applied: 10 });
  await feedbackHandlers(blankBox).POST(feedbackRequest({ form: "feedback", answers: { ...GOOD_ANSWERS, anythingElse: "   " } }));
  const saved = (blankBox.writes[0] as { args: { create: { feedbackAnswers: Record<string, unknown> }; update: { feedbackAnswers: Record<string, unknown> } } }).args;
  assert.deepEqual(Object.keys(saved.create.feedbackAnswers).sort(), ["inYourWay", "tellFriend", "wouldPay"]);
  assert.equal("anythingElse" in saved.update.feedbackAnswers, false);

  // Sending it again updates the answers and keeps the first time.
  const again = fakeDatabase({ applied: 12, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } });
  await feedbackHandlers(again).POST(feedbackRequest({ form: "feedback", answers: GOOD_ANSWERS }));
  const update = (again.writes[0] as { args: { update: { feedbackSubmittedAt: Date } } }).args.update;
  assert.equal(update.feedbackSubmittedAt, SUBMITTED);
});

test("POST /api/tester-feedback before 10 applications says the form isn't open yet", async () => {
  const database = fakeDatabase({ applied: 3 });
  const response = await feedbackHandlers(database).POST(feedbackRequest({ form: "feedback", answers: GOOD_ANSWERS }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "TESTER_FEEDBACK_NOT_OPEN");
  assert.deepEqual(database.writes, []);
});

test("the final note is only for a tester who finished, and the feedback form stays open after 20", async () => {
  const early = fakeDatabase({ applied: 15, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: null } });
  const refused = await feedbackHandlers(early).POST(feedbackRequest({ form: "final_note", finalNote: "Thanks" }));
  assert.equal(refused.status, 409);
  assert.deepEqual(early.writes, []);

  const finished = fakeDatabase({ applied: 20, progress: { feedbackSubmittedAt: SUBMITTED, finishedAt: SUBMITTED } });
  const note = await feedbackHandlers(finished).POST(feedbackRequest({ form: "final_note", finalNote: "  Loved it.  " }));
  assert.equal(note.status, 200);
  assert.deepEqual((finished.writes[0] as { args: unknown }).args, {
    where: { userId: "user-1" }, create: { userId: "user-1", finalNote: "Loved it." }, update: { finalNote: "Loved it." }, select: { id: true }
  });
  const form = await feedbackHandlers(finished).POST(feedbackRequest({ form: "feedback", answers: GOOD_ANSWERS }));
  assert.equal(form.status, 200);
});

test("with no feedback step, the form opens only once the tester finishes", async () => {
  const env = { TESTER_FEEDBACK_AFTER: "20" };
  await assert.rejects(saveTesterFeedback("user-1", GOOD_ANSWERS, { prismaClient: fakeDatabase({ applied: 12 }).client, env }), /opens after your 20/);
  await saveTesterFeedback("user-1", GOOD_ANSWERS, { prismaClient: fakeDatabase({ applied: 20 }).client, env, now: () => NOW });
  assert.equal(await startError(fakeDatabase({ applied: 15 }), env), null, "nothing pauses at 10");
});

test("a TesterLimitError reads as a clear 403 through the shared API error response", async (t: TestContext) => {
  const prior = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "silent";
  t.after(() => { if (prior === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = prior; });
  const { apiErrorResponse } = await import("@/lib/user-context");
  const response = apiErrorResponse(new TesterLimitError(TESTER_LIMIT_REACHED, "Stopped.", { used: 20, limit: 20 }));
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Stopped.", code: TESTER_LIMIT_REACHED, used: 20, limit: 20 });
});
