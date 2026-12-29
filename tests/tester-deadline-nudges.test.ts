import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { after as afterAll, test, type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TesterLimitNotice } from "@/components/tester-limit/tester-limit-notice";
import { TesterThankYou } from "@/components/tester-limit/tester-thank-you";
import { TesterTimeUp } from "@/components/tester-limit/tester-time-up";
import { readTesterLimitConfig } from "@/lib/tester-limit/config";
import { pacificDate, parsePacificDay, startOfPacificDay } from "@/lib/tester-limit/days";
import { parseTesterInviteDateArgs, runSetTesterInviteDate, TesterInviteDateUsageError } from "@/lib/tester-limit/invite-date";
import {
  daysLeftPhrase,
  oneWeekNudge,
  quietFiveDaysNudge,
  quietTwoDaysNudge,
  testerNextStepLine,
  testerProgressMessage,
  testerTimeUpMessage
} from "@/lib/tester-limit/messages";
import { runTesterNudgeList, testerCameBackSince, testerFirstName } from "@/lib/tester-limit/nudge-list";
import { recordDueTesterNudges } from "@/lib/tester-limit/nudge-service";
import {
  decideTesterNudge,
  quietNudgeDedupeKey,
  testerJobsLink,
  testerNudgeMessage,
  type RecordedTesterNudge
} from "@/lib/tester-limit/nudges";
import {
  assertTesterCanSearch,
  assertTesterCanStartApplication,
  isTesterSearchStopped,
  loadTesterLimitState,
  recordTesterLastSeen,
  saveTesterFeedback,
  saveTesterFinalNote,
  testerStartDate,
  testerStillTestingUserWhere,
  TesterLimitError
} from "@/lib/tester-limit/service";
import {
  resolveTesterDeadline,
  resolveTesterLimitState,
  TESTER_DEADLINE_PASSED,
  TESTER_LIMIT_REACHED,
  testerProgressSentence,
  type TesterLimitState
} from "@/lib/tester-limit/state";

// Next's request storage reads this global when it loads, so set it before the cron route loads.
const globals = globalThis as { AsyncLocalStorage?: unknown };
const priorAsyncLocalStorage = globals.AsyncLocalStorage;
globals.AsyncLocalStorage = AsyncLocalStorage;
afterAll(() => { globals.AsyncLocalStorage = priorAsyncLocalStorage; });

const DAY = 86_400_000;
const HOUR = 3_600_000;
// Tuesday 29 December 2026, noon Pacific (PST, UTC-8).
const NOW = new Date("2026-12-29T20:00:00.000Z");
// A start day before every synthetic account, so deadlines count from the first sign-in.
const ON = { TESTER_LIMIT_ENABLED: "true", TESTER_DEADLINE_STARTS_ON: "2026-01-01" };
const CONFIG = readTesterLimitConfig({});
const APPLICATION_ID = "clz8w7m9a0000qwer1234tyui";

function daysAgo(days: number, from = NOW) {
  return new Date(from.getTime() - days * DAY);
}

function silenceLogs(t: TestContext) {
  const prior = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "silent";
  t.after(() => { if (prior === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = prior; });
}

function setEnv(t: TestContext, changes: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(changes)) {
    const prior = process.env[name];
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior; });
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

async function capturedExceptions(t: TestContext) {
  silenceLogs(t);
  const { logger } = await import("@/lib/monitoring/logger");
  const reported: Array<Record<string, unknown> | undefined> = [];
  t.mock.method(logger, "error", (_message: string, context?: Record<string, unknown>) => { reported.push(context); });
  return reported;
}

function testerState(options: {
  applied?: number;
  startedDaysAgo?: number;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  feedback?: boolean;
  exempt?: boolean;
  now?: Date;
  env?: Record<string, string | undefined>;
} = {}): TesterLimitState {
  const now = options.now ?? NOW;
  return resolveTesterLimitState({
    config: options.env ? readTesterLimitConfig(options.env) : CONFIG,
    exempt: options.exempt ?? false,
    applied: options.applied ?? 3,
    feedbackSubmittedAt: options.feedback ? daysAgo(1, now) : null,
    finishedAt: options.finishedAt ?? null,
    startedAt: options.startedAt === undefined ? daysAgo(options.startedDaysAgo ?? 3, now) : options.startedAt,
    now
  });
}

// ---------------------------------------------------------------------------------------------
// Start date and days left
// ---------------------------------------------------------------------------------------------

test("the start date is invitedAt when set, else the later of the first sign-in and TESTER_DEADLINE_STARTS_ON", () => {
  const createdAt = new Date("2026-12-01T18:00:00.000Z");
  const invitedAt = new Date("2026-12-10T08:00:00.000Z");
  const earlier = new Date("2026-11-01T07:00:00.000Z");
  const launch = new Date("2027-01-04T08:00:00.000Z");
  assert.equal(testerStartDate({ createdAt, testerProgress: { invitedAt } }, launch), invitedAt);
  assert.equal(testerStartDate({ createdAt, testerProgress: { invitedAt } }, null), invitedAt);
  assert.equal(testerStartDate({ createdAt, testerProgress: { invitedAt: null } }, earlier), createdAt);
  assert.equal(testerStartDate({ createdAt, testerProgress: null }, earlier), createdAt);
  // An account made before the start day counts from the start day, not the day it was made.
  assert.equal(testerStartDate({ createdAt, testerProgress: null }, launch), launch);
  // With no invite date and no start day set, there is no start date and so no deadline.
  assert.equal(testerStartDate({ createdAt, testerProgress: { invitedAt: null } }, null), null);
  assert.equal(testerStartDate(null, launch), null);
});

test("TESTER_DEADLINE_STARTS_ON is read as the start of that Pacific day; unset or not a date means none", () => {
  assert.equal(readTesterLimitConfig({}).deadlineStartsOn, null);
  assert.equal(readTesterLimitConfig({ TESTER_DEADLINE_STARTS_ON: "" }).deadlineStartsOn, null);
  assert.equal(readTesterLimitConfig({ TESTER_DEADLINE_STARTS_ON: "Jan 4" }).deadlineStartsOn, null);
  assert.equal(readTesterLimitConfig({ TESTER_DEADLINE_STARTS_ON: "2027-02-30" }).deadlineStartsOn, null);
  assert.deepEqual(readTesterLimitConfig({ TESTER_DEADLINE_STARTS_ON: " 2027-01-04 " }).deadlineStartsOn, new Date("2027-01-04T08:00:00.000Z"));
});

test("days left are Pacific days: 14 on the start day, 'the rest of today left' on day 14, passed the day after", () => {
  // Started 15 Dec (Pacific); the last day is 29 Dec.
  const started = new Date("2026-12-15T20:00:00.000Z");
  assert.deepEqual(resolveTesterDeadline(started, 14, started), {
    startedAt: started, startDay: "2026-12-15", lastDay: "2026-12-29", daysSinceStart: 0, daysLeft: 14, passed: false
  });
  assert.equal(resolveTesterDeadline(started, 14, new Date("2026-12-28T20:00:00.000Z")).daysLeft, 1);
  const lastDay = resolveTesterDeadline(started, 14, NOW);
  assert.equal(lastDay.daysLeft, 0);
  assert.equal(lastDay.passed, false);
  // 11:59 PM Pacific on the last day is still the last day; midnight Pacific is the next day.
  assert.equal(resolveTesterDeadline(started, 14, new Date("2026-12-30T07:59:00.000Z")).passed, false);
  assert.equal(resolveTesterDeadline(started, 14, new Date("2026-12-30T08:00:00.000Z")).passed, true);

  // A sign-in at 11:30 PM Pacific on 14 Dec is 07:30 UTC on 15 Dec: it starts on 14 Dec.
  assert.equal(pacificDate(new Date("2026-12-15T07:30:00.000Z")), "2026-12-14");
  assert.equal(resolveTesterDeadline(new Date("2026-12-15T07:30:00.000Z"), 14, NOW).passed, true);
  assert.equal(resolveTesterDeadline(new Date("2026-12-15T08:30:00.000Z"), 14, NOW).passed, false);

  // Across the March clock change the count is still in calendar days.
  const march = resolveTesterDeadline(new Date("2026-03-01T20:00:00.000Z"), 14, new Date("2026-03-15T19:00:00.000Z"));
  assert.equal(march.daysSinceStart, 14);
  assert.equal(march.daysLeft, 0);
  assert.equal(march.passed, false);

  assert.equal(parsePacificDay("2026-02-30"), null);
  assert.equal(startOfPacificDay(parsePacificDay("2026-12-28")!).toISOString(), "2026-12-28T08:00:00.000Z");
  assert.equal(startOfPacificDay(parsePacificDay("2026-07-04")!).toISOString(), "2026-07-04T07:00:00.000Z");
});

test("TESTER_DEADLINE_DAYS sets the deadline, 14 by default; nudges and the free month are off by default", () => {
  assert.equal(CONFIG.deadlineDays, 14);
  assert.equal(CONFIG.nudgesEnabled, false);
  assert.equal(CONFIG.freeMonthOffer, true);
  assert.equal(readTesterLimitConfig({ TESTER_FREE_MONTH_OFFER: " FALSE " }).freeMonthOffer, false);
  const config = readTesterLimitConfig({ TESTER_DEADLINE_DAYS: "21", TESTER_NUDGES_ENABLED: "true", TESTER_FREE_MONTH_OFFER: " TRUE " });
  assert.equal(config.deadlineDays, 21);
  assert.equal(config.nudgesEnabled, true);
  assert.equal(config.freeMonthOffer, true);
  assert.equal(readTesterLimitConfig({ TESTER_DEADLINE_DAYS: "0" }).deadlineDays, 14);
  assert.equal(testerState({ startedDaysAgo: 15, env: { TESTER_DEADLINE_DAYS: "21" } }).status, "open");
});

// ---------------------------------------------------------------------------------------------
// The deadline in the state and the service
// ---------------------------------------------------------------------------------------------

test("after the deadline, searches and new applications stop; at 20 'finished' wins", () => {
  const late = testerState({ applied: 4, startedDaysAgo: 15 });
  assert.equal(late.status, "deadline_passed");
  assert.equal(late.startBlockedBy, TESTER_DEADLINE_PASSED);
  assert.equal(late.canSearch, false);
  assert.equal(late.recordFinish, false, "finishedAt means all 20, so a deadline end doesn't record it");

  const onTime = testerState({ applied: 4, startedDaysAgo: 14 });
  assert.equal(onTime.status, "open");
  assert.equal(onTime.canSearch, true);

  const done = testerState({ applied: 20, startedDaysAgo: 15 });
  assert.equal(done.status, "finished");
  assert.equal(done.startBlockedBy, TESTER_LIMIT_REACHED);

  // No known start date: no deadline (only stand-ins built without one).
  assert.equal(testerState({ startedAt: null }).deadline, null);
  // Exempt or off: no deadline either.
  assert.equal(testerState({ startedDaysAgo: 30, exempt: true }).status, "not_limited");
});

type Progress = {
  feedbackSubmittedAt: Date | null;
  finishedAt: Date | null;
  invitedAt?: Date | null;
  lastSeenAt?: Date | null;
};

/** A stand-in for the tables the tester limit reads, recording every write. */
function fakeDatabase(options: {
  email?: string | null;
  createdAt?: Date;
  applied?: number;
  progress?: Progress | null;
  createConflict?: boolean;
  writeFails?: boolean;
  readFails?: boolean;
} = {}) {
  const writes: Array<{ op: string; args: unknown }> = [];
  let progress: Progress | null = options.progress ?? null;
  const client = {
    user: {
      async findUnique(args: { select: Record<string, unknown> }) {
        if (options.readFails) throw new Error("database unavailable");
        return {
          email: options.email === undefined ? "tester@example.test" : options.email,
          createdAt: options.createdAt ?? daysAgo(3),
          testerProgress: progress,
          selected: Object.keys(args.select)
        };
      }
    },
    application: {
      async count() { return options.applied ?? 0; },
      async findFirst() { return null; }
    },
    applicationRun: {
      async findUnique() { return null; }
    },
    testerProgress: {
      async create(args: { data: Record<string, unknown> }) {
        writes.push({ op: "create", args });
        if (options.writeFails) throw new Error("connection reset");
        if (options.createConflict) throw Object.assign(new Error("unique"), { code: "P2002" });
        progress = { feedbackSubmittedAt: null, finishedAt: null, ...(args.data as Partial<Progress>) };
        return {};
      },
      async updateMany(args: unknown) {
        writes.push({ op: "updateMany", args });
        if (options.writeFails) throw new Error("connection reset");
        return { count: 1 };
      },
      async findUnique() { return progress; },
      async upsert(args: { create: Record<string, unknown>; update: Record<string, unknown> }) {
        writes.push({ op: "upsert", args });
        return { id: "progress-1", feedbackSubmittedAt: (args.update.feedbackSubmittedAt ?? args.create.feedbackSubmittedAt ?? null) };
      }
    }
  };
  return { client: client as never, writes };
}

const LATE = { createdAt: daysAgo(20) };

test("loadTesterLimitState counts the deadline from invitedAt over the first sign-in", async () => {
  const signedUpLongAgo = fakeDatabase({ applied: 4, createdAt: daysAgo(40), progress: { feedbackSubmittedAt: null, finishedAt: null, invitedAt: daysAgo(2) } });
  const state = await loadTesterLimitState("user-1", { prismaClient: signedUpLongAgo.client, env: ON, now: () => NOW });
  assert.equal(state.status, "open");
  assert.equal(state.deadline?.daysLeft, 12);

  const late = await loadTesterLimitState("user-1", { prismaClient: fakeDatabase({ applied: 4, ...LATE }).client, env: ON, now: () => NOW });
  assert.equal(late.status, "deadline_passed");
});

test("an account made before the start day is never timed out by the day it was made", async () => {
  const madeLongAgo = () => fakeDatabase({ applied: 4, createdAt: daysAgo(40) }).client;
  // No start day and no invite date: no deadline at all, so no time's-up screen.
  const unset = await loadTesterLimitState("user-1", { prismaClient: madeLongAgo(), env: { TESTER_LIMIT_ENABLED: "true" }, now: () => NOW });
  assert.equal(unset.status, "open");
  assert.equal(unset.deadline, null);
  // A launch day set (today here): the two weeks count from it, not from the account's first day.
  const launched = await loadTesterLimitState("user-1", {
    prismaClient: madeLongAgo(), env: { TESTER_LIMIT_ENABLED: "true", TESTER_DEADLINE_STARTS_ON: "2026-12-29" }, now: () => NOW
  });
  assert.equal(launched.status, "open");
  assert.equal(launched.deadline?.startDay, "2026-12-29");
  assert.equal(launched.deadline?.daysLeft, 14);
  // A tester who signs up after the launch day counts from their own first sign-in.
  const later = await loadTesterLimitState("user-1", {
    prismaClient: fakeDatabase({ applied: 0, createdAt: daysAgo(2) }).client,
    env: { TESTER_LIMIT_ENABLED: "true", TESTER_DEADLINE_STARTS_ON: "2026-12-20" },
    now: () => NOW
  });
  assert.equal(later.deadline?.daysLeft, 12);
});

test("after the deadline, starting an application is refused with TESTER_DEADLINE_PASSED and nothing is recorded", async () => {
  const database = fakeDatabase({ applied: 4, ...LATE });
  await assert.rejects(
    assertTesterCanStartApplication("user-1", { applicationId: APPLICATION_ID, idempotencyKey: "request-1" }, {
      prismaClient: database.client, env: ON, now: () => NOW
    }),
    (error: unknown) => error instanceof TesterLimitError && error.status === 403 && error.code === TESTER_DEADLINE_PASSED &&
      error.message === "Your testing time is over, so new applications have stopped. You can still see everything you applied to and leave feedback."
  );
  assert.deepEqual(database.writes, [], "no finishedAt for a deadline end");
});

test("after the deadline, searches stop with a clear 403", async () => {
  const options = { prismaClient: fakeDatabase({ applied: 4, ...LATE }).client, env: ON, now: () => NOW };
  assert.equal(await isTesterSearchStopped("user-1", options), true);
  await assert.rejects(
    assertTesterCanSearch("user-1", options),
    (error: unknown) => error instanceof TesterLimitError && error.status === 403 && error.code === TESTER_DEADLINE_PASSED &&
      /testing time is over, so Apply Pilot has stopped searching/.test(error.message)
  );
  const onTime = { prismaClient: fakeDatabase({ applied: 4 }).client, env: ON, now: () => NOW };
  assert.equal(await isTesterSearchStopped("user-1", onTime), false);
});

const ANSWERS = { wouldPay: "About $15.", inYourWay: "Nothing much.", tellFriend: "Yes." };

test("after the deadline the feedback form and the final note stay open, even under 10", async () => {
  const database = fakeDatabase({ applied: 3, ...LATE });
  const options = { prismaClient: database.client, env: ON, now: () => NOW };
  const saved = await saveTesterFeedback("user-1", ANSWERS, options);
  assert.equal(saved.firstSubmission, true);
  assert.equal(await saveTesterFinalNote("user-1", "Thanks!", options).then((result) => result.saved), true);
  assert.deepEqual(database.writes.map((write) => write.op), ["upsert", "upsert"]);

  // Before the deadline, under 10, the form is still closed.
  await assert.rejects(saveTesterFeedback("user-1", ANSWERS, { ...options, prismaClient: fakeDatabase({ applied: 3 }).client }), /opens after your first 10/);
  await assert.rejects(saveTesterFinalNote("user-1", "Hi", { ...options, prismaClient: fakeDatabase({ applied: 3 }).client }), /opens after your 20/);
});

// ---------------------------------------------------------------------------------------------
// Last visit
// ---------------------------------------------------------------------------------------------

test("lastSeenAt: written at most once an hour, and only for a row that's empty or older", async () => {
  const recent = fakeDatabase({ progress: { feedbackSubmittedAt: null, finishedAt: null, lastSeenAt: new Date(NOW.getTime() - 30 * 60_000) } });
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: recent.client, env: ON, now: () => NOW }), "recent");
  assert.deepEqual(recent.writes, []);

  const old = fakeDatabase({ progress: { feedbackSubmittedAt: null, finishedAt: null, lastSeenAt: new Date(NOW.getTime() - 2 * HOUR) } });
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: old.client, env: ON, now: () => NOW }), "recorded");
  assert.deepEqual(old.writes, [{
    op: "updateMany",
    args: {
      where: { userId: "user-1", OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(NOW.getTime() - HOUR) } }] },
      data: { lastSeenAt: NOW }
    }
  }]);

  const empty = fakeDatabase({ progress: { feedbackSubmittedAt: null, finishedAt: null, lastSeenAt: null } });
  await recordTesterLastSeen("user-1", { prismaClient: empty.client, env: ON, now: () => NOW });
  assert.deepEqual(empty.writes.map((write) => write.op), ["updateMany"]);

  const noRow = fakeDatabase();
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: noRow.client, env: ON, now: () => NOW }), "recorded");
  assert.deepEqual(noRow.writes, [{ op: "create", args: { data: { userId: "user-1", lastSeenAt: NOW } } }]);

  // Two requests at once: the second create loses the race and updates instead.
  const raced = fakeDatabase({ createConflict: true });
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: raced.client, env: ON, now: () => NOW }), "recorded");
  assert.deepEqual(raced.writes.map((write) => write.op), ["create", "updateMany"]);
});

test("lastSeenAt: nothing for exempt emails or with the limit off", async () => {
  const exempt = fakeDatabase({ email: "Owner@example.test" });
  assert.equal(await recordTesterLastSeen("user-1", {
    prismaClient: exempt.client, env: { TESTER_LIMIT_EXEMPT_EMAILS: "owner@example.test" }, now: () => NOW
  }), "not_tester");
  assert.deepEqual(exempt.writes, []);

  const off = fakeDatabase({ readFails: true });
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: off.client, env: { TESTER_LIMIT_ENABLED: "false" } }), "off");
});

test("lastSeenAt: a failed read or write is reported and never thrown", async (t) => {
  const reported = await capturedExceptions(t);
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: fakeDatabase({ readFails: true }).client, env: ON, now: () => NOW }), "failed");
  assert.equal(await recordTesterLastSeen("user-1", { prismaClient: fakeDatabase({ writeFails: true }).client, env: ON, now: () => NOW }), "failed");
  assert.equal(reported.length, 2);
  for (const context of reported) {
    assert.equal(context?.source, "tester-limit.record-last-seen");
    assert.equal(context?.userId, "user-1");
  }
});

test("every product page records the last visit through the page guard", () => {
  const guard = readFileSync("lib/page-context.ts", "utf8");
  assert.match(guard, /await recordTesterLastSeen\(userId\);\n  startDailyJobSearch\(userId\);/);
});

// ---------------------------------------------------------------------------------------------
// Nudge rules
// ---------------------------------------------------------------------------------------------

function nudge(kind: string, dueOn: string, awayFrom?: Date): RecordedTesterNudge {
  return { kind, dueOn, dedupeKey: awayFrom ? quietNudgeDedupeKey(kind as never, awayFrom) : kind };
}

function decide(
  options: Parameters<typeof testerState>[0] & { lastSeenAt?: Date | null; lastActivityAt?: Date | null; recorded?: RecordedTesterNudge[] } = {}
) {
  const now = options.now ?? NOW;
  return decideTesterNudge({
    state: testerState(options),
    now,
    lastSeenAt: options.lastSeenAt === undefined ? new Date(now.getTime() - HOUR) : options.lastSeenAt,
    lastActivityAt: options.lastActivityAt ?? null,
    recorded: options.recorded ?? []
  });
}

test("quiet time counts from the latest of last visit, application change and start date", () => {
  // Signed up 4 days ago, no last visit recorded yet (from before this was built), applied yesterday.
  assert.equal(decide({ applied: 2, startedDaysAgo: 4, lastSeenAt: null, lastActivityAt: daysAgo(1) }), null);
  const fromActivity = decide({ applied: 2, startedDaysAgo: 4, lastSeenAt: null, lastActivityAt: daysAgo(3) });
  assert.equal(fromActivity?.kind, "QUIET_2_DAYS");
  assert.equal(fromActivity?.awayFrom?.toISOString(), daysAgo(3).toISOString());
  // A last visit older than a newer start date (a re-invite) counts from the start date.
  assert.equal(decide({ applied: 0, startedDaysAgo: 1, lastSeenAt: daysAgo(6) }), null);
});

const AWAY_3_DAYS = daysAgo(3);

test("nudges: none after 20, after the deadline, or for exempt emails", () => {
  assert.equal(decide({ applied: 20, startedDaysAgo: 8, lastSeenAt: AWAY_3_DAYS }), null);
  assert.equal(decide({ applied: 12, startedDaysAgo: 8, finishedAt: daysAgo(1), lastSeenAt: AWAY_3_DAYS }), null);
  assert.equal(decide({ applied: 2, startedDaysAgo: 15, lastSeenAt: AWAY_3_DAYS }), null);
  assert.equal(decide({ applied: 2, startedDaysAgo: 8, exempt: true, lastSeenAt: AWAY_3_DAYS }), null);
  assert.equal(decide({ applied: 2, startedDaysAgo: 8, env: { TESTER_LIMIT_ENABLED: "false" }, lastSeenAt: AWAY_3_DAYS }), null);
});

test("nudges: one week in, only under 10, once ever", () => {
  assert.deepEqual(decide({ applied: 9, startedDaysAgo: 7 }), { kind: "ONE_WEEK", dueOn: "2026-12-29", awayFrom: null, dedupeKey: "ONE_WEEK" });
  assert.equal(decide({ applied: 9, startedDaysAgo: 6 }), null, "not before day 7");
  assert.equal(decide({ applied: 10, startedDaysAgo: 7 }), null, "not at 10");
  assert.equal(decide({ applied: 10, startedDaysAgo: 7, feedback: true }), null, "not at 10 with feedback either");
  assert.deepEqual(decide({ applied: 0, startedDaysAgo: 12 })?.kind, "ONE_WEEK", "on or after day 7");
  assert.equal(decide({ applied: 2, startedDaysAgo: 9, recorded: [nudge("ONE_WEEK", "2026-12-27")] }), null, "once ever");
});

test("nudges: 2 days away, then 5 days away in the same stretch, then nothing more", () => {
  const awayFrom = new Date(NOW.getTime() - 2 * DAY - HOUR);
  assert.deepEqual(decide({ startedDaysAgo: 4, lastSeenAt: awayFrom }), {
    kind: "QUIET_2_DAYS", dueOn: "2026-12-29", awayFrom, dedupeKey: `QUIET_2_DAYS:${awayFrom.toISOString()}`
  });
  assert.equal(decide({ startedDaysAgo: 4, lastSeenAt: new Date(NOW.getTime() - 47 * HOUR) }), null, "two full days");

  const fiveAway = new Date(NOW.getTime() - 5 * DAY - HOUR);
  const twoSent = nudge("QUIET_2_DAYS", "2026-12-26", fiveAway);
  assert.deepEqual(decide({ startedDaysAgo: 6, lastSeenAt: fiveAway, recorded: [twoSent] })?.kind, "QUIET_5_DAYS");
  assert.equal(decide({ startedDaysAgo: 6, lastSeenAt: new Date(NOW.getTime() - 4 * DAY), recorded: [nudge("QUIET_2_DAYS", "2026-12-27", new Date(NOW.getTime() - 4 * DAY))] }), null);
  // Five days away with no 2-day nudge yet: the 2-day one comes first.
  assert.equal(decide({ startedDaysAgo: 6, lastSeenAt: fiveAway })?.kind, "QUIET_2_DAYS");
  // Both sent for this stretch: nothing more, however long they stay away.
  assert.equal(decide({
    startedDaysAgo: 13,
    lastSeenAt: daysAgo(12),
    recorded: [nudge("ONE_WEEK", "2026-12-23"), nudge("QUIET_2_DAYS", "2026-12-19", daysAgo(12)), nudge("QUIET_5_DAYS", "2026-12-22", daysAgo(12))]
  }), null);
});

test("nudges: never seen, the quiet stretch counts from the start date", () => {
  const started = new Date(NOW.getTime() - 2 * DAY - HOUR);
  const due = decideTesterNudge({
    state: testerState({ startedAt: started }),
    now: NOW,
    lastSeenAt: null,
    recorded: []
  });
  assert.equal(due?.kind, "QUIET_2_DAYS");
  assert.equal(due?.awayFrom, started);
});

test("nudges: coming back starts a new stretch", () => {
  const oldStretch = daysAgo(9);
  const recorded = [nudge("QUIET_2_DAYS", "2026-12-22", oldStretch), nudge("QUIET_5_DAYS", "2026-12-25", oldStretch), nudge("ONE_WEEK", "2026-12-26")];
  const back = new Date(NOW.getTime() - 2 * DAY - HOUR);
  const due = decide({ startedDaysAgo: 12, lastSeenAt: back, recorded });
  assert.equal(due?.kind, "QUIET_2_DAYS");
  assert.equal(due?.dedupeKey, quietNudgeDedupeKey("QUIET_2_DAYS", back));
});

test("nudges: at most one a day; one week wins a tie and the quiet one waits", () => {
  assert.equal(decide({ startedDaysAgo: 8, lastSeenAt: AWAY_3_DAYS, recorded: [nudge("SOME_LATER_KIND", "2026-12-29")] }), null);

  const tie = decide({ applied: 3, startedDaysAgo: 7, lastSeenAt: AWAY_3_DAYS });
  assert.equal(tie?.kind, "ONE_WEEK");
  // The next day, the quiet one still waits (2-day gap); the day after, it comes.
  const afterOneWeek = [nudge("ONE_WEEK", "2026-12-29")];
  assert.equal(decide({ applied: 3, startedDaysAgo: 8, now: new Date(NOW.getTime() + DAY), lastSeenAt: AWAY_3_DAYS, recorded: afterOneWeek }), null);
  assert.equal(
    decide({ applied: 3, startedDaysAgo: 9, now: new Date(NOW.getTime() + 2 * DAY), lastSeenAt: AWAY_3_DAYS, recorded: afterOneWeek })?.kind,
    "QUIET_2_DAYS"
  );
});

test("nudges: never a quiet nudge within 2 days after any other nudge", () => {
  const oldStretch = daysAgo(6);
  const newStretch = new Date(NOW.getTime() - 2 * DAY - HOUR);
  const yesterday = [nudge("QUIET_2_DAYS", "2026-12-28", oldStretch)];
  assert.equal(decide({ applied: 12, feedback: true, startedDaysAgo: 8, lastSeenAt: newStretch, recorded: yesterday }), null);
  const twoDaysAgo = [nudge("QUIET_2_DAYS", "2026-12-27", oldStretch)];
  assert.equal(decide({ applied: 12, feedback: true, startedDaysAgo: 8, lastSeenAt: newStretch, recorded: twoDaysAgo })?.kind, "QUIET_2_DAYS");
  // One week isn't a quiet nudge: it may follow a quiet one the next day.
  assert.equal(decide({ applied: 3, startedDaysAgo: 7, recorded: yesterday })?.kind, "ONE_WEEK");
});

// ---------------------------------------------------------------------------------------------
// The nudge phase
// ---------------------------------------------------------------------------------------------

type PhaseUser = {
  id: string;
  email: string | null;
  createdAt: Date;
  testerProgress: (Progress & { lastSeenAt: Date | null }) | null;
  testerNudges: RecordedTesterNudge[];
};

function phaseDatabase(users: PhaseUser[], options: { applied?: Record<string, number>; failCountFor?: string; conflictFor?: string } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const finds: unknown[] = [];
  const client = {
    user: {
      async findMany(args: unknown) { finds.push(args); return users; }
    },
    application: {
      async count(args: { where: { userId: string } }) {
        if (args.where.userId === options.failCountFor) throw new Error("count failed");
        return options.applied?.[args.where.userId] ?? 2;
      }
    },
    testerNudge: {
      async create(args: { data: Record<string, unknown> }) {
        if (args.data.userId === options.conflictFor) throw Object.assign(new Error("unique"), { code: "P2002" });
        created.push(args.data);
        return { id: `nudge-${created.length}` };
      }
    }
  };
  return { client: client as never, created, finds };
}

function phaseUser(id: string, overrides: Partial<PhaseUser> = {}): PhaseUser {
  return {
    id,
    email: `${id}@example.test`,
    createdAt: daysAgo(4),
    testerProgress: { feedbackSubmittedAt: null, finishedAt: null, invitedAt: null, lastSeenAt: new Date(NOW.getTime() - 2 * DAY - HOUR) },
    testerNudges: [],
    ...overrides
  };
}

// A start day well before every synthetic account, so these tests count from the first sign-in.
const NUDGES_ON = { TESTER_NUDGES_ENABLED: "true", TESTER_DEADLINE_STARTS_ON: "2026-01-01" };

test("the nudge phase is off by default and reads nothing", async () => {
  const untouchable = new Proxy({}, { get() { throw new Error("must not touch the database"); } });
  const summary = await recordDueTesterNudges({ prismaClient: untouchable as never, env: {} });
  assert.deepEqual(summary, { enabled: false, considered: 0, recorded: 0, byKind: {}, failed: 0, deferred: 0 });
  const limitOff = await recordDueTesterNudges({ prismaClient: untouchable as never, env: { ...NUDGES_ON, TESTER_LIMIT_ENABLED: "false" } });
  assert.equal(limitOff.enabled, false);
});

test("the nudge phase records due nudges only (no sentAt), skipping exempt and unapproved people", async (t) => {
  await capturedExceptions(t);
  const database = phaseDatabase([
    phaseUser("quiet"),
    phaseUser("week", { createdAt: daysAgo(7), testerProgress: { feedbackSubmittedAt: null, finishedAt: null, invitedAt: null, lastSeenAt: daysAgo(0.1) } }),
    phaseUser("owner", { email: "OWNER@example.test" }),
    phaseUser("not-allowed"),
    phaseUser("broken"),
    phaseUser("raced"),
    phaseUser("busy", { testerProgress: { feedbackSubmittedAt: null, finishedAt: null, invitedAt: null, lastSeenAt: daysAgo(0.1) } })
  ], { failCountFor: "broken", conflictFor: "raced" });
  const summary = await recordDueTesterNudges({
    prismaClient: database.client,
    env: { ...NUDGES_ON, TESTER_LIMIT_EXEMPT_EMAILS: "owner@example.test" },
    now: () => NOW,
    isAllowed: (email) => email !== "not-allowed@example.test"
  });
  assert.deepEqual(database.finds, [{
    where: testerStillTestingUserWhere(NOW, 14, readTesterLimitConfig(NUDGES_ON).deadlineStartsOn),
    select: {
      id: true,
      email: true,
      createdAt: true,
      testerProgress: { select: { feedbackSubmittedAt: true, finishedAt: true, invitedAt: true, lastSeenAt: true } },
      testerNudges: { select: { kind: true, dueOn: true, dedupeKey: true } },
      applications: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 }
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 200
  }]);
  assert.deepEqual(database.created, [
    { userId: "quiet", kind: "QUIET_2_DAYS", dueOn: "2026-12-29", awayFrom: new Date(NOW.getTime() - 2 * DAY - HOUR), dedupeKey: `QUIET_2_DAYS:${new Date(NOW.getTime() - 2 * DAY - HOUR).toISOString()}` },
    { userId: "week", kind: "ONE_WEEK", dueOn: "2026-12-29", awayFrom: null, dedupeKey: "ONE_WEEK" }
  ]);
  assert.equal(database.created.some((data) => "sentAt" in data), false);
  assert.deepEqual(summary, { enabled: true, considered: 5, recorded: 2, byKind: { QUIET_2_DAYS: 1, ONE_WEEK: 1 }, failed: 1, deferred: 0 });
});

test("the nudge phase never throws: a failed query is reported in the summary", async (t) => {
  const reported = await capturedExceptions(t);
  const client = { user: { async findMany() { throw new Error("database unavailable"); } } };
  const summary = await recordDueTesterNudges({ prismaClient: client as never, env: NUDGES_ON, now: () => NOW });
  assert.equal(summary.enabled, true);
  assert.equal(summary.failed, 1);
  assert.equal(summary.error, "database unavailable");
  assert.equal(reported[0]?.source, "tester-limit.nudges");
});

async function runCron(t: TestContext, env: Record<string, string | undefined>) {
  const { prisma } = await import("@/lib/prisma");
  const { NextRequest } = await import("next/server");
  setEnv(t, {
    CRON_SECRET: "synthetic-cron-secret",
    AUTH_ALLOWED_EMAILS: "",
    AUTH_ALLOW_PUBLIC_SIGNUPS: "false",
    LOG_LEVEL: "silent",
    TESTER_LIMIT_ENABLED: undefined,
    TESTER_LIMIT_EXEMPT_EMAILS: undefined,
    TESTER_NUDGES_ENABLED: undefined,
    ...env
  });
  const userQueries: string[] = [];
  stub(t, prisma.jobDiscoveryPreference, "findMany", async () => []);
  stub(t, prisma.jobSource, "findMany", async () => []);
  stub(t, prisma.user, "findMany", async () => { userQueries.push("user.findMany"); throw new Error("database unavailable"); });
  const { GET } = await import("@/app/api/cron/job-discovery/route");
  const response = await GET(new NextRequest("http://localhost/api/cron/job-discovery", {
    headers: { authorization: "Bearer synthetic-cron-secret" }
  }));
  return { response, body: await response.json(), userQueries };
}

test("the nudge phase records nothing for a tester with no start date (no invite date, start day unset)", async () => {
  const database = phaseDatabase([phaseUser("quiet"), phaseUser("invited", {
    testerProgress: { feedbackSubmittedAt: null, finishedAt: null, invitedAt: daysAgo(4), lastSeenAt: new Date(NOW.getTime() - 2 * DAY - HOUR) }
  })]);
  const summary = await recordDueTesterNudges({ prismaClient: database.client, env: { TESTER_NUDGES_ENABLED: "true" }, now: () => NOW });
  assert.equal(summary.considered, 2);
  assert.deepEqual(database.created.map((nudge) => [nudge.userId, nudge.kind]), [["invited", "QUIET_2_DAYS"]]);
});

test("the cron's nudge phase is off by default", async (t) => {
  const { response, body, userQueries } = await runCron(t, {});
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.testerNudges.enabled, false);
  assert.deepEqual(userQueries, []);
});

test("a failing nudge phase can't break the cron: the searches' result stands and the failure is reported", async (t) => {
  const reported = await capturedExceptions(t);
  const { response, body, userQueries } = await runCron(t, { TESTER_NUDGES_ENABLED: "true" });
  assert.deepEqual(reported.map((context) => context?.source), ["tester-limit.nudges"]);
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.failed, 0);
  assert.deepEqual(userQueries, ["user.findMany"]);
  assert.equal(body.testerNudges.enabled, true);
  assert.equal(body.testerNudges.failed, 1);
  assert.equal(body.testerNudges.error, "database unavailable");
});

// ---------------------------------------------------------------------------------------------
// The list script
// ---------------------------------------------------------------------------------------------

type ListRow = {
  id: string;
  userId: string;
  kind: string;
  dueOn: string;
  awayFrom?: Date | null;
  user: {
    email: string;
    name: string | null;
    createdAt: Date;
    testerProgress: { feedbackSubmittedAt: Date | null; lastSeenAt?: Date | null } | null;
    applications?: { updatedAt: Date }[];
  };
};

function listDatabase(customRows?: ListRow[]) {
  const updates: unknown[] = [];
  const jobCounts: unknown[] = [];
  const rows: ListRow[] = customRows ?? [
    {
      id: "nudge-1",
      userId: "user-1",
      kind: "QUIET_2_DAYS",
      dueOn: "2026-12-29",
      user: { email: "sam@example.test", name: "Sam Rivera", createdAt: daysAgo(4), testerProgress: null }
    },
    {
      id: "nudge-2",
      userId: "user-2",
      kind: "ONE_WEEK",
      dueOn: "2026-12-29",
      user: { email: "lee@example.test", name: null, createdAt: daysAgo(20), testerProgress: null }
    }
  ];
  const client = {
    testerNudge: {
      async findMany(args: { where: unknown }) {
        assert.deepEqual(args.where, { sentAt: null });
        return rows;
      },
      async updateMany(args: { where: { id: { in: string[] } } }) { updates.push(args); return { count: args.where.id.in.length }; }
    },
    application: { async count(args: { where: { userId: string } }) { return args.where.userId === "user-1" ? 6 : 2; } },
    jobPosting: {
      async count(args: { where: { userId: string } }) {
        jobCounts.push(args.where);
        return args.where.userId === "user-5" ? 3 : 0;
      }
    }
  };
  return { client: client as never, updates, jobCounts };
}

// A start day before every synthetic account, so deadlines count from the first sign-in.
const LIST_ENV = { APP_BASE_URL: "https://apply.example.test", TESTER_DEADLINE_STARTS_ON: "2026-01-01" };

test("the nudge list prints each unsent nudge with email, first name and the full message, and writes nothing", async () => {
  const database = listDatabase();
  const { output, marked } = await runTesterNudgeList([], { prismaClient: database.client, env: LIST_ENV, now: NOW });
  assert.equal(marked, 0);
  assert.deepEqual(database.updates, []);
  assert.match(output, /^2 unsent tester nudges\./);
  assert.ok(output.includes("To: sam@example.test\nFirst name: Sam\n"));
  assert.ok(output.includes(`Subject: You're 6 of 20 in. Keep it rolling\n\n${quietTwoDaysNudge({
    firstName: "Sam", used: 6, limit: 20, daysLeft: 10, link: "https://apply.example.test/jobs", freeMonth: true, feedbackAfter: 10
  }).body}`));
  // Lee has no name and their time is over: "there", and a note, and no word of unlocking more.
  assert.ok(output.includes("Hi there,"));
  assert.match(output, /Note: this tester has since finished or their testing time is over/);
  const lee = output.split("To: ").find((entry) => entry.includes("Hi there,"));
  assert.ok(lee && !lee.includes("feedback form"));
  assert.ok(output.includes("4 more and a two-minute feedback form unlock the last 10.")); // Sam's, still ahead
});

test("the 5-day nudge's subject mentions picking up only when the tester's Jobs list has some", async () => {
  const fiveDay = (userId: string): ListRow => ({
    id: `nudge-${userId}`,
    userId,
    kind: "QUIET_5_DAYS",
    dueOn: "2026-12-29",
    user: { email: `${userId}@example.test`, name: "Ana", createdAt: daysAgo(6), testerProgress: null }
  });
  const database = listDatabase([fiveDay("user-5"), fiveDay("user-6")]);
  const { output } = await runTesterNudgeList([], { prismaClient: database.client, env: LIST_ENV, now: NOW });
  assert.deepEqual(database.jobCounts, [{ userId: "user-5" }, { userId: "user-6" }]);
  assert.ok(output.includes("Subject: Pick up right where you left off"));
  assert.ok(output.includes("Subject: How is Apply Pilot working for you?"));
  assert.equal(output.split("right where you left off").length - 1, 1); // user-5's subject only
  // Other nudges don't read the Jobs list.
  const other = listDatabase();
  await runTesterNudgeList([], { prismaClient: other.client, env: LIST_ENV, now: NOW });
  assert.deepEqual(other.jobCounts, []);
});

test("the one-week nudge mentions the feedback unlock only while it is still ahead", async () => {
  const week = (feedbackSubmittedAt: Date | null): ListRow[] => [
    {
      id: "nudge-3",
      userId: "user-3",
      kind: "ONE_WEEK",
      dueOn: "2026-12-29",
      user: { email: "kim@example.test", name: "Kim Lo", createdAt: daysAgo(7), testerProgress: { feedbackSubmittedAt } }
    }
  ];
  const ahead = await runTesterNudgeList([], { prismaClient: listDatabase(week(null)).client, env: LIST_ENV, now: NOW });
  assert.ok(ahead.output.includes("Subject: 2 applications down, 8 to unlock the last 10"));
  assert.ok(ahead.output.includes("You've done 2 of 20 applications so far. Nice work! 8 more and a two-minute feedback form unlock the last 10."));
  const sent = await runTesterNudgeList([], { prismaClient: listDatabase(week(daysAgo(1))).client, env: LIST_ENV, now: NOW });
  assert.ok(sent.output.includes("You've done 2 of 20 applications so far. Nice work! Only 18 to go."));
  assert.ok(!sent.output.includes("feedback form"));
});

test("the nudge list marks nudges sent only with both --mark-sent and --apply", async () => {
  for (const argv of [["--mark-sent"], ["--apply"]]) {
    const database = listDatabase();
    const { output, marked } = await runTesterNudgeList(argv, { prismaClient: database.client, env: LIST_ENV, now: NOW });
    assert.equal(marked, 0);
    assert.deepEqual(database.updates, [], argv.join(" "));
    if (argv[0] === "--mark-sent") assert.match(output, /Dry run: nothing was changed\. Add --apply to mark 1 as sent\. 1 left unsent, because they're no longer needed \(see the notes above\)\./);
  }
  const database = listDatabase();
  const { output, marked } = await runTesterNudgeList(["--mark-sent", "--apply"], { prismaClient: database.client, env: LIST_ENV, now: NOW });
  // Only the nudge that still applies is marked; the one for a tester who is done stays unsent.
  assert.equal(marked, 1);
  assert.deepEqual(database.updates, [{ where: { id: { in: ["nudge-1"] }, sentAt: null }, data: { sentAt: NOW } }]);
  assert.match(output, /Marked 1 as sent\. 1 left unsent/);
});

test("the nudge list marks a 2-day or 5-day nudge no longer needed once the tester has been back", async () => {
  const awayFrom = daysAgo(3);
  const quiet = (id: string, extra: Partial<ListRow["user"]>): ListRow => ({
    id,
    userId: "user-1",
    kind: "QUIET_2_DAYS",
    dueOn: "2026-12-29",
    awayFrom,
    user: { email: "sam@example.test", name: "Sam", createdAt: daysAgo(4), testerProgress: null, ...extra }
  });
  const rows = [
    quiet("visited", { testerProgress: { feedbackSubmittedAt: null, lastSeenAt: daysAgo(1) } }),
    quiet("applied", { applications: [{ updatedAt: daysAgo(0.5) }] }),
    quiet("still-away", { testerProgress: { feedbackSubmittedAt: null, lastSeenAt: awayFrom }, applications: [{ updatedAt: daysAgo(3.5) }] })
  ];
  const database = listDatabase(rows);
  const { output, marked } = await runTesterNudgeList(["--mark-sent", "--apply"], { prismaClient: database.client, env: LIST_ENV, now: NOW });
  assert.equal(output.split("has been back since this nudge was recorded, so it's no longer needed.").length - 1, 2);
  assert.equal(marked, 1);
  assert.deepEqual(database.updates, [{ where: { id: { in: ["still-away"] }, sentAt: null }, data: { sentAt: NOW } }]);
  assert.match(output, /Marked 1 as sent\. 2 left unsent, because they're no longer needed/);
  // The one-week nudge has no away time, so a visit doesn't make it stale.
  assert.equal(testerCameBackSince(null, daysAgo(0), daysAgo(0)), false);
  assert.equal(testerCameBackSince(awayFrom, awayFrom, null), false);
});

test("the list script and its npm script are wired, and the script only calls the list command", () => {
  const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
  assert.equal(packageJson.scripts["tester:nudges"], "tsx scripts/list-tester-nudges.ts");
  assert.equal(packageJson.scripts["tester:invite-date"], "tsx scripts/set-tester-invite-date.ts");
  const script = readFileSync("scripts/list-tester-nudges.ts", "utf8");
  assert.match(script, /runTesterNudgeList\(process\.argv\.slice\(2\), \{ prismaClient: prisma \}\)/);
  assert.doesNotMatch(script, /\.(update|create|delete|upsert)\w*\(/);
});

test("first names and the Jobs link", () => {
  assert.equal(testerFirstName("  Sam   Rivera "), "Sam");
  assert.equal(testerFirstName(""), null);
  assert.equal(testerFirstName(null), null);
  assert.equal(testerJobsLink({ APP_BASE_URL: "https://apply.example.test/", AUTH_URL: "https://other.example.test" }), "https://apply.example.test/jobs");
  assert.equal(testerJobsLink({ AUTH_URL: "https://auth.example.test/api/auth", NEXTAUTH_URL: "https://next.example.test" }), "https://auth.example.test/jobs");
  assert.equal(testerJobsLink({ APP_BASE_URL: "not a url", NEXTAUTH_URL: "https://next.example.test" }), "https://next.example.test/jobs");
  assert.equal(testerJobsLink({}), null);
  assert.equal(testerNudgeMessage("UNKNOWN", { used: 1, limit: 20, daysLeft: 3, freeMonth: false }), null);
});

// ---------------------------------------------------------------------------------------------
// The invite date script
// ---------------------------------------------------------------------------------------------

function inviteDatabase(found = true) {
  const writes: unknown[] = [];
  const client = {
    user: {
      async findFirst(args: unknown) {
        assert.deepEqual(args, {
          where: { email: { equals: "pat@example.test", mode: "insensitive" } },
          select: { id: true, email: true, createdAt: true, testerProgress: { select: { invitedAt: true } } }
        });
        return found ? { id: "user-9", email: "pat@example.test", createdAt: new Date("2026-12-20T18:00:00.000Z"), testerProgress: null } : null;
      }
    },
    testerProgress: { async upsert(args: unknown) { writes.push(args); return { id: "progress-9" }; } }
  };
  return { client: client as never, writes };
}

test("the invite date script shows the change and writes only with --apply", async () => {
  const argv = ["--email", "Pat@Example.test", "--date", "2026-12-28"];
  const dry = inviteDatabase();
  const shown = await runSetTesterInviteDate(argv, { prismaClient: dry.client });
  assert.equal(shown.written, false);
  assert.deepEqual(dry.writes, []);
  assert.match(shown.output, /invitedAt now: not set/);
  assert.match(shown.output, /invitedAt after: 2026-12-28 \(2026-12-28T08:00:00\.000Z\)/);
  assert.match(shown.output, /Dry run: nothing was changed/);

  const applied = inviteDatabase();
  const saved = await runSetTesterInviteDate([...argv, "--apply"], { prismaClient: applied.client });
  assert.equal(saved.written, true);
  const invitedAt = new Date("2026-12-28T08:00:00.000Z");
  assert.deepEqual(applied.writes, [{
    where: { userId: "user-9" }, create: { userId: "user-9", invitedAt }, update: { invitedAt }, select: { id: true }
  }]);

  const missing = inviteDatabase(false);
  const none = await runSetTesterInviteDate([...argv, "--apply"], { prismaClient: missing.client });
  assert.equal(none.written, false);
  assert.deepEqual(missing.writes, []);
});

test("the invite date script refuses a missing email or a bad date", () => {
  assert.throws(() => parseTesterInviteDateArgs(["--date", "2026-12-28"]), TesterInviteDateUsageError);
  assert.throws(() => parseTesterInviteDateArgs(["--email", "pat@example.test", "--date", "12/28/2026"]), TesterInviteDateUsageError);
  assert.throws(() => parseTesterInviteDateArgs(["--email", "pat@example.test", "--date", "2026-02-31"]), TesterInviteDateUsageError);
  assert.equal(parseTesterInviteDateArgs(["--email", "pat@example.test", "--date", "2026-12-28"]).apply, false);
});

// ---------------------------------------------------------------------------------------------
// Wording
// ---------------------------------------------------------------------------------------------

const MESSAGE = {
  firstName: "Sam", used: 6, limit: 20, daysLeft: 8, link: "https://apply.example.test/jobs", feedbackLink: "https://apply.example.test/feedback", freeMonth: false
};
const FREE = "Finish all 20 and your first month is free when we launch.";

test("the progress line: a start at 0, a cheer at 1, a countdown to the unlock, the halfway pointer, and to go", () => {
  const ahead = { ...MESSAGE, feedbackAfter: 10 };
  assert.equal(testerProgressMessage({ ...ahead, used: 0 }), "0 of 20 done, with 8 days left. Pick any job to start your first one.");
  // On the last day, at 0: say so, not "with the rest of today left".
  assert.equal(testerProgressMessage({ ...ahead, used: 0, daysLeft: 0 }), "0 of 20 done, and today is your last day. Pick any job to start your first one.");
  assert.equal(testerProgressMessage({ ...ahead, used: 1 }), "Nice, your first application is done. You're rolling! 1 of 20, with 8 days left.");
  assert.equal(testerProgressMessage(ahead), "6 of 20 done, with 8 days left. 4 more and a two-minute feedback form unlock the last 10.");
  assert.equal(testerProgressMessage({ ...ahead, used: 9 }), "9 of 20 done, with 8 days left. 1 more and a two-minute feedback form unlock the last 10.");
  assert.equal(testerProgressMessage({ ...ahead, used: 10 }), "You're halfway there! 10 of 20 done, with 8 days left. A two-minute feedback form unlocks the last 10.");
  // A started application that finishes past the unlock: no "halfway", and the form unlocks what is left.
  assert.equal(testerProgressMessage({ ...ahead, used: 11 }), "11 of 20 done, with 8 days left. A two-minute feedback form unlocks the last 9.");
  assert.equal(testerProgressMessage({ ...ahead, used: 19 }), "19 of 20 done, with 8 days left. A two-minute feedback form unlocks your last application.");
  // Form sent (or off): what is left.
  assert.equal(testerProgressMessage({ ...MESSAGE, used: 14, daysLeft: 5 }), "14 of 20 done, with 5 days left. Only 6 to go.");
  assert.equal(testerProgressMessage({ ...MESSAGE, used: 19 }), "19 of 20 done, with 8 days left. Just 1 to go!");
  assert.equal(testerProgressMessage({ ...MESSAGE, daysLeft: 1 }), "6 of 20 done, with 1 day left. Only 14 to go.");
  assert.equal(testerProgressMessage({ ...MESSAGE, daysLeft: 0 }), "6 of 20 done, with the rest of today left. Only 14 to go.");
  assert.equal(testerProgressMessage({ ...ahead, freeMonth: true }), `6 of 20 done, with 8 days left. 4 more and a two-minute feedback form unlock the last 10. ${FREE}`);
  assert.equal(daysLeftPhrase(14), "14 days left");
  assert.equal(
    testerProgressSentence(testerState({ applied: 6, startedDaysAgo: 6, env: { TESTER_FREE_MONTH_OFFER: "false" } })),
    "6 of 20 done, with 8 days left. 4 more and a two-minute feedback form unlock the last 10."
  );
  assert.equal(
    testerProgressSentence(testerState({ applied: 6, startedDaysAgo: 6, env: { TESTER_FREE_MONTH_OFFER: "true" } })),
    `6 of 20 done, with 8 days left. 4 more and a two-minute feedback form unlock the last 10. ${FREE}`
  );
  // Once the form is sent, the line counts what is left.
  assert.equal(
    testerProgressSentence(testerState({ applied: 12, startedDaysAgo: 6, feedback: true, env: { TESTER_FREE_MONTH_OFFER: "false" } })),
    "12 of 20 done, with 8 days left. Only 8 to go."
  );
});

test("the next-step line: the countdown, the form, what is left, and nothing at 0 or 20", () => {
  assert.equal(testerNextStepLine({ used: 6, limit: 20, feedbackAfter: 10 }), "4 more and a two-minute feedback form unlock the last 10.");
  assert.equal(testerNextStepLine({ used: 10, limit: 20, feedbackAfter: 10 }), "You're halfway there! The two-minute feedback form unlocks the last 10.");
  assert.equal(testerNextStepLine({ used: 11, limit: 20, feedbackAfter: 10 }), "The two-minute feedback form unlocks the last 9.");
  assert.equal(testerNextStepLine({ used: 4, limit: 30, feedbackAfter: 5 }), "1 more and a two-minute feedback form unlock the last 25.");
  assert.equal(testerNextStepLine({ used: 5, limit: 30, feedbackAfter: 5 }), "The two-minute feedback form unlocks the last 25.");
  assert.equal(testerNextStepLine({ used: 3, limit: 20, feedbackAfter: 19 }), "16 more and a two-minute feedback form unlock your last application.");
  assert.equal(testerNextStepLine({ used: 14, limit: 20, feedbackAfter: null }), "Only 6 to go.");
  assert.equal(testerNextStepLine({ used: 19, limit: 20 }), "Only 1 to go.");
  assert.equal(testerNextStepLine({ used: 0, limit: 20, feedbackAfter: 10 }), null);
  assert.equal(testerNextStepLine({ used: 20, limit: 20 }), null);
  // A form set at or past the limit is not in play.
  assert.equal(testerNextStepLine({ used: 6, limit: 20, feedbackAfter: 20 }), "Only 14 to go.");
});

test("the one-week email, word for word, at 0, 1 and some", () => {
  const ahead = { ...MESSAGE, daysLeft: 7, feedbackAfter: 10 };
  assert.deepEqual(oneWeekNudge(ahead), {
    subject: "6 applications down, 4 to unlock the last 10",
    body: "Hi Sam,\n\nYou've done 6 of 20 applications so far. Nice work! 4 more and a two-minute feedback form unlock the last 10. You have 7 days left, and every application you try helps me make Apply Pilot better.\n\nPick up where you left off: https://apply.example.test/jobs\n\nMathew"
  });
  assert.deepEqual(oneWeekNudge({ ...ahead, used: 1 }), {
    subject: "1 application down, 9 to unlock the last 10",
    body: "Hi Sam,\n\nYour first application is done. Nice work, you're rolling! 9 more and a two-minute feedback form unlock the last 10. You have 7 days left, and every application you try helps me make Apply Pilot better.\n\nPick up where you left off: https://apply.example.test/jobs\n\nMathew"
  });
  assert.deepEqual(oneWeekNudge({ ...ahead, used: 0, firstName: null, freeMonth: true }), {
    subject: "One week into your Apply Pilot test",
    body: `Hi there,\n\nThanks for joining the Apply Pilot test. You have 7 days left to try your 20 test applications, and your first one is the best place to start. After 10, a two-minute feedback form unlocks the last 10.\n\n${FREE}\n\nStart here: https://apply.example.test/jobs\n\nMathew`
  });
  // With the form sent or off: no word of it, and the subject counts in the singular.
  const off = oneWeekNudge({ ...MESSAGE, used: 1, daysLeft: 1, feedbackAfter: null });
  assert.equal(off.subject, "1 application down in your Apply Pilot test");
  assert.equal(off.body, "Hi Sam,\n\nYour first application is done. Nice work, you're rolling! Only 19 to go. You have 1 day left, and every application you try helps me make Apply Pilot better.\n\nPick up where you left off: https://apply.example.test/jobs\n\nMathew");
  assert.ok(!oneWeekNudge({ ...MESSAGE, used: 0, feedbackAfter: null }).body.includes("feedback form"));
  assert.ok(!oneWeekNudge({ ...MESSAGE, feedbackAfter: 20 }).body.includes("feedback form"));
});

test("the 2-day email, word for word, at 0 and some", () => {
  const ahead = { ...MESSAGE, feedbackAfter: 10 };
  assert.deepEqual(quietTwoDaysNudge(ahead), {
    subject: "You're 6 of 20 in. Keep it rolling",
    body: "Hi Sam,\n\nYou've already done 6 of 20 applications. Nice work! 4 more and a two-minute feedback form unlock the last 10. Open Apply Pilot and it will find fresh jobs that match what you're looking for. You have 8 days left.\n\nHere's your Jobs page: https://apply.example.test/jobs\n\nThanks for helping me test it.\nMathew"
  });
  assert.deepEqual(quietTwoDaysNudge({ ...ahead, used: 0 }), {
    subject: "Ready for your first Apply Pilot application?",
    body: "Hi Sam,\n\nYour Apply Pilot test is ready when you are. Open it and it will find fresh jobs that match what you're looking for, and your first application is the best place to start. You have 8 days left.\n\nHere's your Jobs page: https://apply.example.test/jobs\n\nThanks for helping me test it.\nMathew"
  });
  // At 10 with the form still to send: point to the form, not to fresh jobs they can't apply to yet.
  assert.deepEqual(quietTwoDaysNudge({ ...ahead, used: 10 }), {
    subject: "You're halfway there: 10 of 20 done",
    body: "Hi Sam,\n\nYou've already done 10 of 20 applications. Nice work! You're halfway there! The two-minute feedback form unlocks the last 10. You have 8 days left.\n\nHere's the form: https://apply.example.test/feedback\n\nThanks for helping me test it.\nMathew"
  });
  // Past the unlock with the form still to send (a started one finished): no "halfway".
  assert.equal(quietTwoDaysNudge({ ...ahead, used: 12 }).subject, "12 of 20 done. Your feedback form is next");
  assert.match(quietTwoDaysNudge({ ...ahead, used: 12 }).body, /The two-minute feedback form unlocks the last 8\. You have/);
  // At 19 with the form still to send: the form unlocks their last one.
  assert.match(quietTwoDaysNudge({ ...ahead, used: 19 }).body, /Nice work! The two-minute feedback form unlocks your last application\. You have 8 days left\.\n\nHere's the form: /);
  // With no form link given, the form-next nudges fall back to the Jobs link.
  assert.match(quietTwoDaysNudge({ ...ahead, used: 10, feedbackLink: undefined }).body, /Here's the form: https:\/\/apply\.example\.test\/jobs/);
  assert.match(quietTwoDaysNudge({ ...MESSAGE, used: 15 }).body, /Nice work! Only 5 to go\. Open/);
  assert.match(quietTwoDaysNudge({ ...ahead, daysLeft: 1 }).body, /You have 1 day left\./);
  assert.match(quietTwoDaysNudge({ ...ahead, daysLeft: 0 }).body, /You have the rest of today left\./);
  assert.match(quietTwoDaysNudge({ ...ahead, firstName: "   " }).body, /^Hi there,/);
  assert.ok(quietTwoDaysNudge({ ...ahead, freeMonth: true }).body.includes(`8 days left.\n\n${FREE}\n\nHere's your Jobs page:`));
});

test("the 5-day email, word for word, with and without jobs on the list", () => {
  const ahead = { ...MESSAGE, daysLeft: 5, feedbackAfter: 10 };
  assert.deepEqual(quietFiveDaysNudge({ ...ahead, hasJobs: true }), {
    subject: "Pick up right where you left off",
    body: "Hi Sam,\n\nI'd love to hear how Apply Pilot is working for you. You've done 6 of 20 applications, and that progress is saved. 4 more and a two-minute feedback form unlock the last 10. You have 5 days left.\n\nPick up here: https://apply.example.test/jobs\n\nIf something got in your way, just reply and tell me.\nMathew"
  });
  assert.deepEqual(quietFiveDaysNudge({ ...ahead, used: 0, hasJobs: false }), {
    subject: "How is Apply Pilot working for you?",
    body: "Hi Sam,\n\nI'd love to hear how Apply Pilot is working for you. You have 5 days left to try your 20 test applications, and there's still time to give it a try.\n\nStart here: https://apply.example.test/jobs\n\nIf something got in your way, just reply and tell me.\nMathew"
  });
  // At 0 with jobs on the list: nothing to "pick up" yet.
  assert.equal(quietFiveDaysNudge({ ...ahead, used: 0, hasJobs: true }).subject, "Your Apply Pilot jobs are ready when you are");
  assert.deepEqual(quietFiveDaysNudge({ ...ahead, used: 0, hasJobs: true }), {
    subject: "Your Apply Pilot jobs are ready when you are",
    body: "Hi Sam,\n\nI'd love to hear how Apply Pilot is working for you. You have 5 days left to try your 20 test applications, and there's still time to give it a try.\n\nStart here: https://apply.example.test/jobs\n\nIf something got in your way, just reply and tell me.\nMathew"
  });
  // At 10 with the form still to send: point to the form.
  assert.deepEqual(quietFiveDaysNudge({ ...ahead, used: 10, hasJobs: true }), {
    subject: "You're halfway there: 10 of 20 done",
    body: "Hi Sam,\n\nI'd love to hear how Apply Pilot is working for you. You've done 10 of 20 applications, and that progress is saved. You're halfway there! The two-minute feedback form unlocks the last 10. You have 5 days left.\n\nHere's the form: https://apply.example.test/feedback\n\nIf something got in your way, just reply and tell me.\nMathew"
  });
  // Form sent: back to the usual wording.
  assert.equal(quietFiveDaysNudge({ ...MESSAGE, daysLeft: 5, used: 10, hasJobs: true }).subject, "Pick up right where you left off");
  assert.ok(quietFiveDaysNudge({ ...ahead, hasJobs: true, freeMonth: true }).body.includes(`5 days left.\n\n${FREE}\n\nPick up here:`));
  assert.doesNotMatch(quietFiveDaysNudge(MESSAGE).body, /free/);
});

test("the time's-up wording, with and without feedback", () => {
  assert.deepEqual(testerTimeUpMessage({ used: 7, feedbackSubmitted: false }), {
    heading: "Thanks for testing Apply Pilot",
    text: "Your testing time is over. You tried 7 applications, and they're all still here for you to look at.",
    feedback: "Tell us how it went below. It takes about two minutes."
  });
  assert.equal(testerTimeUpMessage({ used: 7, feedbackSubmitted: true }).feedback, "Thanks for your feedback.");
});

test("the time's up line reads right at 0 and 1 applications", () => {
  assert.equal(testerTimeUpMessage({ used: 0, feedbackSubmitted: false }).text, "Your testing time is over. Thanks for giving Apply Pilot a look.");
  assert.equal(
    testerTimeUpMessage({ used: 1, feedbackSubmitted: false }).text,
    "Your testing time is over. You tried 1 application, and it's still here for you to look at."
  );
});

// ---------------------------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------------------------

function text(html: string) {
  return html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
}

test("the time's-up screen: heading, text, and a feedback link until feedback is sent", () => {
  const late = testerState({ applied: 7, startedDaysAgo: 15 });
  const html = renderToStaticMarkup(createElement(TesterTimeUp, { state: late }));
  assert.match(html, /<h1[^>]*>Thanks for testing Apply Pilot<\/h1>/);
  assert.ok(text(html).includes("Your testing time is over. You tried 7 applications, and they're all still here for you to look at."));
  assert.ok(text(html).includes("Tell us how it went below. It takes about two minutes."));
  assert.match(html, /href="\/feedback"/);
  assert.match(html, /href="\/applications"/);

  const thanked = renderToStaticMarkup(createElement(TesterTimeUp, { state: testerState({ applied: 7, startedDaysAgo: 15, feedback: true }) }));
  assert.ok(text(thanked).includes("Thanks for your feedback."));
  assert.doesNotMatch(text(thanked), /Tell us how it went below/);
});

test("the thank-you at 20 keeps its heading and says the free month was earned, unless the offer is off", () => {
  const off = renderToStaticMarkup(createElement(TesterThankYou, { state: testerState({ applied: 20, env: { TESTER_FREE_MONTH_OFFER: "false" } }) }));
  assert.match(off, /<h1[^>]*>Thank you for your assistance<\/h1>/);
  assert.doesNotMatch(text(off), /free/);
  const on = renderToStaticMarkup(createElement(TesterThankYou, { state: testerState({ applied: 20 }) }));
  assert.ok(text(on).includes("You've earned one free month when Apply Pilot launches."));
  assert.doesNotMatch(text(on), /Finish all/);
});

test("the Jobs page notice shows the new progress line, and the time's-up notice on the Apply page", () => {
  const notice = text(renderToStaticMarkup(createElement(TesterLimitNotice, { state: testerState({ applied: 4, startedDaysAgo: 13 }) })));
  assert.equal(notice, `4 of 20 done, with 1 day left. 6 more and a two-minute feedback form unlock the last 10. ${FREE}`);
  // At the unlock, the progress line is the heading and the link follows, said once.
  const pausedHtml = renderToStaticMarkup(createElement(TesterLimitNotice, { state: testerState({ applied: 10, startedDaysAgo: 3 }) }));
  // "Two minutes" is said once, in the progress line; the link ends the sentence.
  assert.equal(text(pausedHtml), `You're halfway there! 10 of 20 done, with 11 days left. A two-minute feedback form unlocks the last 10. ${FREE} Answer the questions .`);
  assert.ok(pausedHtml.includes(">Answer the questions</a>.</p>"));
  // With no start date, the notice keeps the plain heading and count.
  const noDate = text(renderToStaticMarkup(createElement(TesterLimitNotice, { state: testerState({ applied: 10, startedAt: null }) })));
  assert.equal(noDate, "You've used your first 10 test applications. Answer a few quick questions to unlock 10 more. Answer the questions (about two minutes). 10 of 20 test applications used.");
  const late = text(renderToStaticMarkup(createElement(TesterLimitNotice, { state: testerState({ applied: 4, startedDaysAgo: 15 }) })));
  assert.ok(late.startsWith("Your testing time is over, so new applications have stopped."));
});

test("the Jobs page shows the time's-up screen in place of jobs, and Prepare explains the new refusal", () => {
  const jobs = readFileSync("app/(product)/jobs/page.tsx", "utf8");
  assert.match(jobs, /if \(testerLimit\.status === "deadline_passed"\) return <TesterTimeUp state=\{testerLimit\} \/>;/);
  const prepare = readFileSync("components/apply-page/prepare-step.tsx", "utf8");
  assert.match(prepare, /\[TESTER_DEADLINE_PASSED\]: "Your testing time is over, so no new application was started\. Thank you for testing!"/);
  assert.match(prepare, /TESTER_APPLICATIONS_IN_PROGRESS, TESTER_DEADLINE_PASSED\n\]\);/);
  const feedback = readFileSync("app/(product)/feedback/page.tsx", "utf8");
  assert.match(feedback, /showFinalNote=\{over \|\| !state\.limited\}/);
});

test("the account export includes the tester nudges", () => {
  const route = readFileSync("app/api/account/export/route.ts", "utf8");
  assert.match(route, /prisma\.testerNudge\.findMany\(\{ where: \{ userId \}, orderBy: \{ createdAt: "asc" \} \}\)/);
  assert.match(route, /testerProgress,\n      testerNudges,\n      auditLogs\n    \};/);
});
