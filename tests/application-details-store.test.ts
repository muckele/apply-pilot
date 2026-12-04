import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { loadApplicationDetailsPage, saveApplicationDetailsPage } from "@/lib/application-details-store";
import { applicationDetailsPageInputSchema } from "@/lib/application-details-answers";
import { normalizeText } from "@/lib/normalize";
import { prisma } from "@/lib/prisma";
import { saveSignUpScreen } from "@/lib/sign-up/store";
import { SIGN_UP_VAULT_QUESTIONS } from "@/lib/sign-up/vault";

// Every value here is synthetic.

type Call = { model: string; method: string; args: unknown };

function stub(t: TestContext, owner: object, name: string, replacement: unknown) {
  const methods = owner as Record<string, unknown>;
  const original = methods[name];
  methods[name] = replacement;
  t.after(() => { methods[name] = original; });
}

function fakeDb(t: TestContext, data: { answers?: Array<Record<string, unknown>>; profile?: Record<string, unknown> | null; resumes?: unknown[] } = {}) {
  const calls: Call[] = [];
  const record = (model: string, method: string, result: (args: unknown) => unknown) =>
    async (args: unknown) => { calls.push({ model, method, args }); return result(args); };
  stub(t, prisma, "$transaction", async (fn: (tx: typeof prisma) => Promise<unknown>) => {
    calls.push({ model: "prisma", method: "$transaction", args: null });
    return fn(prisma);
  });
  stub(t, prisma.userProfile, "findUnique", record("userProfile", "findUnique", () => data.profile ?? null));
  stub(t, prisma.userProfile, "upsert", record("userProfile", "upsert", (args) => args));
  stub(t, prisma.applicationAnswer, "findMany", record("applicationAnswer", "findMany", () => data.answers ?? []));
  stub(t, prisma.applicationAnswer, "create", record("applicationAnswer", "create", (args) => args));
  stub(t, prisma.applicationAnswer, "update", record("applicationAnswer", "update", (args) => args));
  stub(t, prisma.applicationAnswer, "updateMany", record("applicationAnswer", "updateMany", (args) => args));
  stub(t, prisma.auditLog, "create", record("auditLog", "create", (args) => args));
  stub(t, prisma.resume, "findMany", record("resume", "findMany", () => data.resumes ?? []));
  const writes = () => calls.filter((call) => !/^find/u.test(call.method));
  return { calls, writes };
}

const CONTACT = {
  firstName: "Sam", lastName: "Example", fullName: "Sam Example", preferredName: "", email: "sam@example.test",
  phone: "+1 555 555 0100", linkedin: "", github: "", website: "", portfolio: ""
};

// The sign-up's location and work-eligibility rows, by question.
function signUpRows(calls: Call[]) {
  return calls
    .filter((call) => call.model === "applicationAnswer" && call.method === "create")
    .map((call) => (call.args as { data: Record<string, unknown> }).data)
    .filter((data) => SIGN_UP_VAULT_QUESTIONS.includes(String(data.normalizedQuestion)))
    .sort((left, right) => String(left.question).localeCompare(String(right.question)));
}

test("the page writes byte for byte the rows the sign-up writes for where you live and work eligibility", async (t) => {
  // Both start from an account with no saved rows.
  const db = fakeDb(t);
  await saveSignUpScreen("user-1", { screen: "details", details: CONTACT, city: "Plano", region: "TX", country: "United States" });
  await saveSignUpScreen("user-1", { screen: "work-auth", country: "United States", answer: "Yes" });
  await saveSignUpScreen("user-1", { screen: "sponsorship", country: "United States", answer: "No" });
  const fromSignUp = signUpRows(db.calls.splice(0));
  assert.equal(fromSignUp.length, 6);

  await saveApplicationDetailsPage("user-1", applicationDetailsPageInputSchema.parse({
    ...CONTACT,
    place: { city: "Plano", region: "TX", country: "United States" },
    workEligibility: [{ country: "United States", authorized: "Yes", sponsorship: "No" }]
  }));
  assert.deepEqual(signUpRows(db.calls), fromSignUp);
});

test("the page saves in one transaction, never touches the profile, and its audit row holds no answer", async (t) => {
  const db = fakeDb(t);
  await saveApplicationDetailsPage("user-1", applicationDetailsPageInputSchema.parse({
    ...CONTACT,
    place: { city: "Plano", region: "TX", country: "United States" },
    workEligibility: [{ country: "Canada", authorized: "No" }]
  }));
  assert.equal(db.calls.filter((call) => call.method === "$transaction").length, 1);
  assert.equal(db.writes().some((call) => call.model === "userProfile"), false);
  const audits = db.writes().filter((call) => call.model === "auditLog");
  assert.equal(audits.length, 1);
  const metadata = JSON.stringify((audits[0].args as { data: { metadata: unknown } }).data.metadata);
  for (const value of ["Plano", "United States", "Canada", "\"No\"", "sam@example.test"]) {
    assert.equal(metadata.includes(value), false, `the audit row never holds ${value}`);
  }
  for (const call of db.calls) {
    const where = (call.args as { where?: { userId?: string } } | undefined)?.where;
    if (where) assert.equal(where.userId, "user-1", `${call.model}.${call.method} is scoped to the user`);
    const created = (call.args as { data?: { userId?: string } } | undefined)?.data;
    if (call.method === "create" && call.model === "applicationAnswer") assert.equal(created?.userId, "user-1");
  }
});

test("loading reads the user's own rows and prefills where they live from the profile", async (t) => {
  const db = fakeDb(t, {
    profile: { location: "Halifax, NS" },
    answers: [{
      id: "a1", category: "WORK_AUTHORIZATION", question: "Are you legally authorized to work in Canada?",
      normalizedQuestion: normalizeText("Are you legally authorized to work in Canada?"), answer: "Yes",
      sensitive: false, isActive: true, updatedAt: new Date("2026-11-10T10:00:00.000Z")
    }]
  });
  const page = await loadApplicationDetailsPage("user-1");
  assert.deepEqual(page.place.fields.map(({ value, status }) => [value, status]), [
    ["Halifax", "FROM_PROFILE"], ["NS", "FROM_PROFILE"], ["Canada", "FROM_PROFILE"]
  ]);
  assert.deepEqual(page.workEligibility.countries.map(({ country, authorized }) => [country, authorized.answer]), [["Canada", "Yes"]]);
  assert.equal(page.details.fields.length, 10);
  for (const call of db.calls) {
    const where = (call.args as { where?: { userId?: string } } | undefined)?.where;
    assert.equal(where?.userId, "user-1", `${call.model}.${call.method} is scoped to the user`);
  }
});
