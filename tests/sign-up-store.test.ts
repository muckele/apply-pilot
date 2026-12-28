import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { PublicApiError } from "@/lib/api-errors";
import { LEGAL_DETAILS } from "@/lib/legal-details";
import { normalizeText } from "@/lib/normalize";
import { prisma } from "@/lib/prisma";
import { loadSignUpState, saveSignUpScreen } from "@/lib/sign-up/store";

type Call = { model: string; method: string; args: unknown };

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

// Stubs every Prisma call the store makes. Reads return the given rows; writes are recorded.
function fakeDb(
  t: TestContext,
  data: {
    user?: unknown;
    profile?: Record<string, unknown> | null;
    preference?: Record<string, unknown> | null;
    answers?: Array<Record<string, unknown>>;
    termsRow?: unknown;
    resume?: unknown;
  } = {}
) {
  const calls: Call[] = [];
  const record = (model: string, method: string, result: (args: unknown) => unknown) =>
    async (args: unknown) => { calls.push({ model, method, args }); return result(args); };
  stub(t, prisma, "$transaction", async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma));
  stub(t, prisma.user, "findUniqueOrThrow", record("user", "findUniqueOrThrow", () => data.user ?? { name: "Sam Example", email: "sam@example.test" }));
  stub(t, prisma.userProfile, "findUnique", record("userProfile", "findUnique", () => data.profile ?? null));
  stub(t, prisma.userProfile, "upsert", record("userProfile", "upsert", (args) => args));
  stub(t, prisma.jobDiscoveryPreference, "findUnique", record("jobDiscoveryPreference", "findUnique", () => data.preference ?? null));
  stub(t, prisma.jobDiscoveryPreference, "upsert", record("jobDiscoveryPreference", "upsert", (args) => args));
  stub(t, prisma.jobDiscoveryPreference, "update", record("jobDiscoveryPreference", "update", (args) => args));
  stub(t, prisma.applicationAnswer, "findMany", record("applicationAnswer", "findMany", () => data.answers ?? []));
  stub(t, prisma.applicationAnswer, "create", record("applicationAnswer", "create", (args) => args));
  stub(t, prisma.applicationAnswer, "update", record("applicationAnswer", "update", (args) => args));
  stub(t, prisma.applicationAnswer, "updateMany", record("applicationAnswer", "updateMany", (args) => args));
  stub(t, prisma.auditLog, "findFirst", record("auditLog", "findFirst", () => data.termsRow ?? null));
  stub(t, prisma.auditLog, "create", record("auditLog", "create", (args) => args));
  stub(t, prisma.resume, "findFirst", record("resume", "findFirst", () => data.resume ?? null));
  stub(t, prisma.resume, "findMany", record("resume", "findMany", () => []));
  const writes = () => calls.filter((call) => !/^find/u.test(call.method));
  return { calls, writes };
}

const ownerProfile = {
  preferredRoles: ["Data Analyst", "Analytics Engineer"],
  preferredLocations: ["Austin, TX"],
  remotePreference: "HYBRID",
  salaryTargetMin: 90_000,
  salaryTargetMax: null,
  location: "Austin, TX",
  availabilityNotes: null
};

test("confirming the saved roles unchanged writes nothing", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile, preference: { targetSearches: ["Data Analyst", "sql"], remoteOnly: false } });
  const result = await saveSignUpScreen("user-1", { screen: "roles", roles: ["Data Analyst", "Analytics Engineer"] });
  assert.deepEqual(result, { changed: false });
  assert.deepEqual(db.writes(), []);
});

test("new roles update the profile and the job searches, keeping the person's free searches", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile, preference: { targetSearches: ["Data Analyst", "sql"], remoteOnly: false } });
  const result = await saveSignUpScreen("user-1", { screen: "roles", roles: ["BI Analyst"] });
  assert.deepEqual(result, { changed: true });
  const profileWrite = db.writes().find((call) => call.model === "userProfile");
  assert.deepEqual((profileWrite?.args as { update: unknown }).update, { preferredRoles: ["BI Analyst"] });
  const searchWrite = db.writes().find((call) => call.model === "jobDiscoveryPreference");
  assert.deepEqual((searchWrite?.args as { update: unknown }).update, { targetSearches: ["BI Analyst", "sql"] });
  for (const call of db.calls) {
    const where = (call.args as { where?: { userId?: string } } | undefined)?.where;
    if (where) assert.equal(where.userId, "user-1", `${call.model}.${call.method} is scoped to the user`);
  }
});

test("a new user's first roles create the profile with empty lists, not nulls", async (t) => {
  const db = fakeDb(t);
  await saveSignUpScreen("user-2", { screen: "roles", roles: ["Data Analyst"] });
  const create = (db.writes().find((call) => call.model === "userProfile")?.args as { create: Record<string, unknown> }).create;
  assert.equal(create.userId, "user-2");
  assert.deepEqual(create.preferredRoles, ["Data Analyst"]);
  for (const list of ["preferredLocations", "industriesOfInterest", "dealBreakers", "skillsToEmphasize", "skillsNotToExaggerate"]) {
    assert.deepEqual(create[list], [], list);
  }
  const search = db.writes().find((call) => call.model === "jobDiscoveryPreference")?.args as { create: Record<string, unknown> };
  assert.deepEqual(search.create.targetSearches, ["Data Analyst"]);
});

test("choosing Remote saves the work style and turns on remote-only searches", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile, preference: { targetSearches: ["Data Analyst"], remoteOnly: false } });
  await saveSignUpScreen("user-1", { screen: "where", workStyle: "REMOTE", places: ["Austin, TX"] });
  const profile = db.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { remotePreference: "REMOTE" });
  const search = db.writes().find((call) => call.model === "jobDiscoveryPreference")?.args as { data: unknown };
  assert.deepEqual(search.data, { remoteOnly: true });
});

test("a minimum above the maximum is refused before anything is saved", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile });
  await assert.rejects(
    saveSignUpScreen("user-1", { screen: "salary", salaryMin: 120_000, salaryMax: 100_000 }),
    (error: unknown) => error instanceof PublicApiError && error.status === 422
  );
  assert.deepEqual(db.writes(), []);
});

test("the terms tick is recorded once, with its date, as a consent record", async (t) => {
  const first = fakeDb(t);
  assert.deepEqual(await saveSignUpScreen("user-1", { screen: "save", termsAccepted: true }), { changed: true });
  const audit = first.writes().find((call) => call.model === "auditLog")?.args as { data: Record<string, unknown> };
  assert.equal(audit.data.userId, "user-1");
  assert.equal(audit.data.action, "sign-up.terms-accepted");
  assert.deepEqual(audit.data.metadata, { source: "sign-up", termsVersion: LEGAL_DETAILS.effectiveDate });
});

test("an existing terms record is not written again", async (t) => {
  const db = fakeDb(t, { termsRow: { id: "log-1" } });
  assert.deepEqual(await saveSignUpScreen("user-1", { screen: "save", termsAccepted: true }), { changed: false });
  assert.deepEqual(db.writes(), []);
});

test("a sponsorship answer becomes one saved answer naming its country, and touches nothing else", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile });
  await saveSignUpScreen("user-1", { screen: "sponsorship", country: "United States", answer: "No" });
  const writes = db.writes();
  const create = writes.find((call) => call.model === "applicationAnswer")?.args as { data: Record<string, unknown> };
  assert.deepEqual(create.data, {
    userId: "user-1",
    category: "WORK_AUTHORIZATION",
    question: "Will you now or in the future require visa sponsorship to work in the United States?",
    normalizedQuestion: normalizeText("Will you now or in the future require visa sponsorship to work in the United States?"),
    answer: "No",
    sensitive: false,
    isActive: true
  });
  assert.equal(writes.some((call) => call.model === "userProfile" || call.model === "jobDiscoveryPreference"), false);
  const audit = writes.find((call) => call.model === "auditLog")?.args as { data: { metadata: unknown } };
  assert.doesNotMatch(JSON.stringify(audit.data.metadata), /"No"/u, "the audit record never holds the answer");
});

test("the salary is also kept as the person's own Desired salary answer", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile });
  await saveSignUpScreen("user-1", { screen: "salary", salaryMin: 95_000, salaryMax: 110_000 });
  const profile = db.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { salaryTargetMin: 95_000, salaryTargetMax: 110_000 });
  const answer = db.writes().find((call) => call.model === "applicationAnswer")?.args as { data: Record<string, unknown> };
  assert.equal(answer.data.category, "COMPENSATION");
  assert.equal(answer.data.question, "Desired salary");
  assert.equal(answer.data.answer, "95000-110000");
});

test("the start-date answer fills an empty availability note but never overwrites one", async (t) => {
  const empty = fakeDb(t, { profile: ownerProfile });
  await saveSignUpScreen("user-1", { screen: "start", relocate: "No", startDate: "In 2 weeks" });
  const profile = empty.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { availabilityNotes: "In 2 weeks" });
});

test("a written availability note is kept when the start date is answered", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, availabilityNotes: "After a two-week notice period" } });
  await saveSignUpScreen("user-1", { screen: "start", relocate: "No", startDate: "In 2 weeks" });
  assert.equal(db.writes().some((call) => call.model === "userProfile"), false);
  assert.equal(db.writes().filter((call) => call.model === "applicationAnswer").length, 2);
});

test("details save the contact rows, where the person lives as City, State or region, Country and Location, and the profile location", async (t) => {
  const db = fakeDb(t, { profile: ownerProfile });
  await saveSignUpScreen("user-1", {
    screen: "details",
    city: "Denver",
    region: "CO",
    country: "United States",
    details: {
      firstName: "Sam", lastName: "Example", fullName: "Sam Example", preferredName: "", email: "sam@example.test",
      phone: "+1 555 555 0100", linkedin: "", github: "", website: "", portfolio: ""
    }
  });
  const saved = db.writes()
    .filter((call) => call.model === "applicationAnswer" && call.method === "create")
    .map((call) => (call.args as { data: { category: string; question: string; answer: string; sensitive: boolean } }).data);
  assert.ok(saved.some((row) => row.question === "Email address" && row.answer === "sam@example.test"));
  for (const [question, answer] of [["City", "Denver"], ["State or region", "CO"], ["Country", "United States"], ["Location", "Denver, CO"]]) {
    assert.ok(saved.some((row) => row.category === "CONTACT" && row.question === question && row.answer === answer && !row.sensitive), question);
  }
  const profile = db.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { location: "Denver, CO" });
});

test("details that break the contact rules are refused", async (t) => {
  fakeDb(t, { profile: ownerProfile });
  await assert.rejects(saveSignUpScreen("user-1", {
    screen: "details",
    city: "",
    region: "",
    country: "",
    details: { firstName: "Sam", email: "not-an-email" }
  }));
});

test("the owner's saved profile and answers prefill the flow", async (t) => {
  fakeDb(t, {
    profile: ownerProfile,
    answers: [
      { id: "a1", category: "WORK_AUTHORIZATION", question: "Will you now or in the future require visa sponsorship to work in Canada?", normalizedQuestion: normalizeText("Will you now or in the future require visa sponsorship to work in Canada?"), answer: "No", sensitive: false, isActive: true, updatedAt: new Date() },
      { id: "a3", category: "WORK_AUTHORIZATION", question: "Are you legally authorized to work in Canada?", normalizedQuestion: normalizeText("Are you legally authorized to work in Canada?"), answer: "Yes", sensitive: false, isActive: true, updatedAt: new Date() },
      { id: "a4", category: "CONTACT", question: "City", normalizedQuestion: "city", answer: "Austin", sensitive: false, isActive: true, updatedAt: new Date() },
      { id: "a2", category: "EEO", question: "Gender", normalizedQuestion: "gender", answer: "Female", sensitive: true, isActive: false, updatedAt: new Date() }
    ],
    termsRow: { id: "log-1" },
    resume: {
      id: "r1", title: "Master Resume", parsedAt: new Date("2026-11-01"), rawText: "", summary: null, skills: ["SQL"], achievements: [],
      workHistory: [{ title: "Analyst", company: "Example Co", startDate: "2020", endDate: "Present" }],
      projects: [], education: [{ institution: "Example University", credential: "BS" }], certifications: []
    }
  });
  const state = await loadSignUpState("user-1", new Date("2026-12-01T00:00:00Z"));
  assert.deepEqual(state.answers.roles, ["Data Analyst", "Analytics Engineer"]);
  assert.equal(state.answers.workStyle, "HYBRID");
  assert.deepEqual(state.answers.places, ["Austin, TX"]);
  assert.equal(state.answers.salaryMin, 90_000);
  assert.equal(state.answers.workAuthCountry, "Canada");
  assert.equal(state.answers.workAuthorized, "Yes");
  assert.equal(state.answers.sponsorship, "No");
  assert.equal(state.answers.city, "Austin");
  assert.equal(state.answers.gender, undefined, "a turned-off answer is not prefilled");
  assert.equal(state.answers.yearsExperience, 6);
  assert.equal(state.termsAccepted, true);
  assert.deepEqual(state.masterResume?.jobs, [{ title: "Analyst", company: "Example Co", dates: "2020 – Present" }]);
  assert.deepEqual(state.masterResume?.skills, ["SQL"]);
  assert.equal(state.account.email, "sam@example.test");
});

test("a brand-new account starts with nothing prefilled except the account email", async (t) => {
  fakeDb(t);
  const state = await loadSignUpState("user-2", new Date("2026-12-01T00:00:00Z"));
  assert.deepEqual(state.answers, {});
  assert.equal(state.masterResume, null);
  assert.equal(state.termsAccepted, false);
});

test("the first three answers go to the profile, only what was given and only when it changed", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, employmentStatus: null, searchStatus: "OPEN", nextMovePriorities: [] } });
  await saveSignUpScreen("user-1", { screen: "where-you-are", workStatus: "STUDENT", searchStatus: "OPEN", priorities: ["FIRST_JOB", "REMOTE"] });
  const profile = db.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { employmentStatus: "STUDENT", nextMovePriorities: ["FIRST_JOB", "REMOTE"] });
});

test("an unchanged first answer writes nothing", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, searchStatus: "OPEN" } });
  assert.deepEqual(await saveSignUpScreen("user-1", { screen: "where-you-are", searchStatus: "OPEN" }), { changed: false });
  assert.deepEqual(db.writes(), []);
});

test("experience saves the years as a saved answer and the level on the profile", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, experienceLevel: null } });
  await saveSignUpScreen("user-1", { screen: "experience", yearsExperience: 6, experienceLevel: "SENIOR" });
  const profile = db.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { experienceLevel: "SENIOR" });
  const answer = db.writes().find((call) => call.model === "applicationAnswer")?.args as { data: { answer: string } };
  assert.equal(answer.data.answer, "6");
});

test("pain points go to the profile", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, applicationPainPoints: [] } });
  await saveSignUpScreen("user-1", { screen: "pain-points", painPoints: ["SLOW_FORMS", "NO_REPLIES"] });
  const profile = db.writes().find((call) => call.model === "userProfile")?.args as { update: unknown };
  assert.deepEqual(profile.update, { applicationPainPoints: ["SLOW_FORMS", "NO_REPLIES"] });
});

test("the screen the person is on is saved, so another device resumes there, without an audit row per move", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, signUpStep: "roles" } });
  assert.deepEqual(await saveSignUpScreen("user-1", { screen: "step", step: "roles" }), { changed: false });
  assert.deepEqual(db.writes(), []);
  await saveSignUpScreen("user-1", { screen: "step", step: "where" });
  assert.deepEqual(db.writes().map((call) => call.model), ["userProfile"]);
  assert.deepEqual((db.writes()[0].args as { update: unknown }).update, { signUpStep: "where" });
});

test("finishing is recorded once", async (t) => {
  const first = fakeDb(t, { profile: { ...ownerProfile, signUpCompletedAt: null } });
  assert.deepEqual(await saveSignUpScreen("user-1", { screen: "complete" }), { changed: true });
  const update = (first.writes().find((call) => call.model === "userProfile")?.args as { update: Record<string, unknown> }).update;
  assert.ok(update.signUpCompletedAt instanceof Date);
  assert.equal(update.signUpStep, "jobs");
});

test("finishing again keeps the first date", async (t) => {
  const db = fakeDb(t, { profile: { ...ownerProfile, signUpCompletedAt: new Date("2026-12-01T10:00:00Z") } });
  assert.deepEqual(await saveSignUpScreen("user-1", { screen: "complete" }), { changed: false });
  assert.deepEqual(db.writes(), []);
});

test("the profile's own sign-up answers, step and finish prefill the flow", async (t) => {
  fakeDb(t, {
    profile: {
      ...ownerProfile,
      employmentStatus: "SELF_EMPLOYED",
      searchStatus: "ACTIVE",
      nextMovePriorities: ["MOVE_UP"],
      experienceLevel: "SENIOR",
      applicationPainPoints: ["TOO_MANY"],
      signUpStep: "salary",
      signUpCompletedAt: null
    }
  });
  const state = await loadSignUpState("user-1", new Date("2026-12-01T00:00:00Z"));
  assert.equal(state.answers.workStatus, "SELF_EMPLOYED");
  assert.equal(state.answers.searchStatus, "ACTIVE");
  assert.deepEqual(state.answers.priorities, ["MOVE_UP"]);
  assert.equal(state.answers.level, "SENIOR");
  assert.deepEqual(state.answers.painPoints, ["TOO_MANY"]);
  assert.equal(state.resumeStep, "salary");
  assert.equal(state.completed, false);
});
