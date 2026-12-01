import type { Prisma, RemotePreference } from "@prisma/client";

import { PublicApiError } from "@/lib/api-errors";
import { applicationDetailsInputSchema, type ApplicationDetailsView } from "@/lib/application-details";
import { loadApplicationDetails, saveApplicationDetails } from "@/lib/application-details-store";
import { prisma } from "@/lib/prisma";
import { getMasterResumeDetail, type MasterResumeDetailDto } from "@/lib/resumes/master-resume-detail";
import {
  LEVEL_OPTIONS,
  PAIN_POINT_OPTIONS,
  PRIORITY_OPTIONS,
  SEARCH_STATUS_OPTIONS,
  WORK_AUTH_COUNTRIES,
  WORK_STATUS_OPTIONS,
  desiredSalaryAnswer,
  offeredValue,
  offeredValues,
  locationLine,
  mergeTargetSearches,
  type SignUpAnswers,
  type SignUpSave,
  type WorkStyle
} from "@/lib/sign-up/answers";
import { yearsFromWorkHistory } from "@/lib/sign-up/resume-builder";
import { isSignUpScreenKey, type SignUpScreenKey } from "@/lib/sign-up/screens";
import {
  SIGN_UP_VAULT_ENTRIES,
  SIGN_UP_VAULT_QUESTIONS,
  planVaultSave,
  sponsorshipEntry,
  workAuthorizationEntry,
  type SignUpVaultKey,
  type VaultEntry,
  type VaultRow
} from "@/lib/sign-up/vault";
import { normalizeText } from "@/lib/normalize";

/**
 * Loads and saves the sign-up's answers in the stores Apply Pilot already has: the profile, the
 * job searches, "Your application details" and the Answer Vault. Every query is scoped to the
 * signed-in user, and every save compares first: an answer confirmed unchanged writes nothing,
 * so the owner's paid job-match scores never go stale from a prefilled confirm.
 */

type Db = Prisma.TransactionClient | typeof prisma;

export const TERMS_ACCEPTED_ACTION = "sign-up.terms-accepted";

export type ResumeSummary = {
  title: string;
  jobs: Array<{ title: string; company: string; dates: string }>;
  education: string[];
  skills: string[];
};

export type SignUpServerState = {
  answers: SignUpAnswers;
  masterResume: ResumeSummary | null;
  details: ApplicationDetailsView;
  termsAccepted: boolean;
  account: { name: string | null; email: string | null };
  // The screen saved to the account, so another device resumes there, and whether they finished.
  resumeStep: SignUpScreenKey | null;
  completed: boolean;
};

type Changed = { changed: boolean };

const sameList = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

function profileCreate(userId: string, data: Partial<Prisma.UserProfileUncheckedCreateInput>): Prisma.UserProfileUncheckedCreateInput {
  return {
    userId,
    preferredRoles: [],
    preferredLocations: [],
    industriesOfInterest: [],
    dealBreakers: [],
    skillsToEmphasize: [],
    skillsNotToExaggerate: [],
    ...data
  };
}

async function vaultRows(db: Db, userId: string): Promise<VaultRow[]> {
  return db.applicationAnswer.findMany({
    where: { userId, normalizedQuestion: { in: SIGN_UP_VAULT_QUESTIONS } },
    select: { id: true, category: true, question: true, normalizedQuestion: true, answer: true, sensitive: true, isActive: true },
    orderBy: { id: "asc" }
  });
}

function text(record: Record<string, unknown>, key: string) {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function records(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
}

function summarizeResume(resume: MasterResumeDetailDto): ResumeSummary {
  return {
    title: resume.title,
    jobs: records(resume.workHistory).map((job) => {
      const start = text(job, "startDate");
      const end = text(job, "endDate");
      return { title: text(job, "title"), company: text(job, "company"), dates: start && end ? `${start} – ${end}` : start || end };
    }),
    education: records(resume.education)
      .map((entry) => [text(entry, "credential"), text(entry, "institution")].filter(Boolean).join(", "))
      .filter(Boolean),
    skills: [...resume.skills]
  };
}

export async function loadSignUpState(userId: string, now: Date = new Date()): Promise<SignUpServerState> {
  const [user, profile, rows, details, resume, terms] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, email: true } }),
    prisma.userProfile.findUnique({ where: { userId } }),
    vaultRows(prisma, userId),
    loadApplicationDetails(userId),
    getMasterResumeDetail(userId),
    prisma.auditLog.findFirst({ where: { userId, action: TERMS_ACCEPTED_ACTION }, select: { id: true } })
  ]);

  const answers: SignUpAnswers = {};
  if (profile) {
    if (profile.preferredRoles?.length) answers.roles = [...profile.preferredRoles];
    answers.workStyle = profile.remotePreference as WorkStyle;
    if (profile.preferredLocations?.length) answers.places = [...profile.preferredLocations];
    if (profile.salaryTargetMin !== null) answers.salaryMin = profile.salaryTargetMin;
    if (profile.salaryTargetMax !== null) answers.salaryMax = profile.salaryTargetMax;
    if (profile.location) answers.location = profile.location;
    const workStatus = offeredValue(WORK_STATUS_OPTIONS, profile.employmentStatus);
    if (workStatus) answers.workStatus = workStatus;
    const searchStatus = offeredValue(SEARCH_STATUS_OPTIONS, profile.searchStatus);
    if (searchStatus) answers.searchStatus = searchStatus;
    const priorities = offeredValues(PRIORITY_OPTIONS, profile.nextMovePriorities);
    if (priorities.length) answers.priorities = priorities;
    const level = offeredValue(LEVEL_OPTIONS, profile.experienceLevel);
    if (level) answers.level = level;
    const painPoints = offeredValues(PAIN_POINT_OPTIONS, profile.applicationPainPoints);
    if (painPoints.length) answers.painPoints = painPoints;
  }
  const saved = new Map(
    rows.filter((row) => row.isActive).map((row) => [row.normalizedQuestion, row.answer] as const)
  );
  const savedAnswer = (vaultEntry: VaultEntry) => saved.get(normalizeText(vaultEntry.question));
  for (const [key, vaultEntry] of Object.entries(SIGN_UP_VAULT_ENTRIES) as Array<[SignUpVaultKey, VaultEntry]>) {
    const answer = savedAnswer(vaultEntry);
    if (!answer || key === "salary" || key === "location") continue;
    if (key === "yearsExperience") {
      if (/^\d{1,2}$/u.test(answer)) answers.yearsExperience = Number(answer);
    } else {
      answers[key] = answer;
    }
  }
  // The first country with a saved work-authorization answer, and its sponsorship answer.
  const authorizedIn = WORK_AUTH_COUNTRIES.find((country) => savedAnswer(workAuthorizationEntry(country)));
  if (authorizedIn) {
    answers.workAuthCountry = authorizedIn;
    answers.workAuthorized = savedAnswer(workAuthorizationEntry(authorizedIn));
  }
  const sponsorshipCountry = authorizedIn ?? WORK_AUTH_COUNTRIES.find((country) => savedAnswer(sponsorshipEntry(country)));
  const sponsorship = sponsorshipCountry ? savedAnswer(sponsorshipEntry(sponsorshipCountry)) : undefined;
  if (sponsorship) {
    answers.workAuthCountry = sponsorshipCountry;
    answers.sponsorship = sponsorship;
  }
  if (answers.yearsExperience === undefined && resume) {
    const years = yearsFromWorkHistory(resume.workHistory, now);
    if (years !== null) answers.yearsExperience = years;
  }

  return {
    answers,
    masterResume: resume ? summarizeResume(resume) : null,
    details,
    termsAccepted: Boolean(terms),
    account: { name: user.name, email: user.email },
    resumeStep: isSignUpScreenKey(profile?.signUpStep) ? profile.signUpStep : null,
    completed: Boolean(profile?.signUpCompletedAt)
  };
}

type ProfileAnswerFields = {
  employmentStatus?: string | null;
  searchStatus?: string | null;
  nextMovePriorities?: string[];
  experienceLevel?: string | null;
  applicationPainPoints?: string[];
  signUpStep?: string | null;
};

// Writes only the given fields that differ from the saved profile; nothing when all match.
async function saveProfileFields(
  db: Db,
  userId: string,
  fields: ProfileAnswerFields,
  audit: string | null
): Promise<boolean> {
  const keys = Object.keys(fields) as Array<keyof ProfileAnswerFields>;
  if (!keys.length) return false;
  const profile = await db.userProfile.findUnique({ where: { userId } });
  const update: ProfileAnswerFields = {};
  for (const key of keys) {
    const next = fields[key];
    const current = profile?.[key] ?? null;
    const same = Array.isArray(next) ? Array.isArray(current) && sameList(current, next) : current === next;
    if (!same) Object.assign(update, { [key]: next });
  }
  if (profile && !Object.keys(update).length) return false;
  await db.userProfile.upsert({ where: { userId }, create: profileCreate(userId, fields), update });
  if (audit) await auditSave(db, userId, audit, "UserProfile");
  return true;
}

async function saveTerms(userId: string): Promise<Changed> {
  const existing = await prisma.auditLog.findFirst({ where: { userId, action: TERMS_ACCEPTED_ACTION }, select: { id: true } });
  if (existing) return { changed: false };
  await prisma.auditLog.create({
    data: { userId, action: TERMS_ACCEPTED_ACTION, resource: "User", resourceId: userId, metadata: { source: "sign-up" } }
  });
  return { changed: true };
}

function auditSave(db: Db, userId: string, screen: string, resource: string, metadata: Record<string, number> = {}) {
  // Which screen changed and how many rows; never the answers themselves.
  return db.auditLog.create({ data: { userId, action: "sign-up.save", resource, metadata: { screen, ...metadata } } });
}

async function saveRoles(userId: string, roles: string[]): Promise<Changed> {
  return prisma.$transaction(async (tx) => {
    const profile = await tx.userProfile.findUnique({ where: { userId }, select: { preferredRoles: true } });
    const oldRoles = profile?.preferredRoles ?? [];
    if (profile && sameList(oldRoles, roles)) return { changed: false };
    await tx.userProfile.upsert({
      where: { userId },
      create: profileCreate(userId, { preferredRoles: roles }),
      update: { preferredRoles: roles }
    });
    const preference = await tx.jobDiscoveryPreference.findUnique({ where: { userId }, select: { targetSearches: true } });
    const targetSearches = mergeTargetSearches(preference?.targetSearches ?? [], oldRoles, roles);
    if (preference ? !sameList(preference.targetSearches, targetSearches) : targetSearches.length > 0) {
      await tx.jobDiscoveryPreference.upsert({
        where: { userId },
        create: { userId, targetSearches },
        update: { targetSearches }
      });
    }
    await auditSave(tx, userId, "roles", "UserProfile", { roles: roles.length });
    return { changed: true };
  });
}

async function saveWhere(userId: string, workStyle: WorkStyle, places: string[]): Promise<Changed> {
  return prisma.$transaction(async (tx) => {
    const profile = await tx.userProfile.findUnique({
      where: { userId },
      select: { remotePreference: true, preferredLocations: true }
    });
    const update: Prisma.UserProfileUncheckedUpdateInput = {};
    if (profile?.remotePreference !== workStyle) update.remotePreference = workStyle as RemotePreference;
    if (!sameList(profile?.preferredLocations ?? [], places)) update.preferredLocations = places;
    let changed = false;
    if (!profile || Object.keys(update).length) {
      await tx.userProfile.upsert({
        where: { userId },
        create: profileCreate(userId, { remotePreference: workStyle as RemotePreference, preferredLocations: places }),
        update
      });
      changed = true;
    }
    // Only an existing search row is changed; sign-up never starts daily searches without roles.
    const preference = await tx.jobDiscoveryPreference.findUnique({ where: { userId }, select: { remoteOnly: true } });
    const remoteOnly = workStyle === "REMOTE";
    if (preference && preference.remoteOnly !== remoteOnly) {
      await tx.jobDiscoveryPreference.update({ where: { userId }, data: { remoteOnly } });
      changed = true;
    }
    if (changed) await auditSave(tx, userId, "where", "UserProfile", { places: places.length });
    return { changed };
  });
}

async function saveSalary(userId: string, salaryMin: number | null, salaryMax: number | null): Promise<Changed> {
  if (salaryMin !== null && salaryMax !== null && salaryMin > salaryMax) {
    throw new PublicApiError("The lowest salary can't be more than the highest.", 422);
  }
  // Also kept as the person's own "Desired salary" answer, typed into a form only if it asks.
  return saveVault(userId, "salary", [{ entry: SIGN_UP_VAULT_ENTRIES.salary, answer: desiredSalaryAnswer(salaryMin, salaryMax) }], async (tx) => {
    const profile = await tx.userProfile.findUnique({ where: { userId }, select: { salaryTargetMin: true, salaryTargetMax: true } });
    if (profile && profile.salaryTargetMin === salaryMin && profile.salaryTargetMax === salaryMax) return false;
    await tx.userProfile.upsert({
      where: { userId },
      create: profileCreate(userId, { salaryTargetMin: salaryMin, salaryTargetMax: salaryMax }),
      update: { salaryTargetMin: salaryMin, salaryTargetMax: salaryMax }
    });
    return true;
  });
}

async function saveDetails(
  userId: string,
  details: Record<string, string>,
  place: { city: string; region: string; country: string }
): Promise<Changed> {
  const input = applicationDetailsInputSchema.parse(details);
  await saveApplicationDetails(userId, input);
  const location = locationLine(place.city, place.region, place.country);
  await saveVault(
    userId,
    "details",
    [
      { entry: SIGN_UP_VAULT_ENTRIES.city, answer: place.city },
      { entry: SIGN_UP_VAULT_ENTRIES.region, answer: place.region },
      { entry: SIGN_UP_VAULT_ENTRIES.country, answer: place.country },
      { entry: SIGN_UP_VAULT_ENTRIES.location, answer: location }
    ],
    async (tx) => {
      const profile = await tx.userProfile.findUnique({ where: { userId }, select: { location: true } });
      if (profile && profile.location === location) return false;
      await tx.userProfile.upsert({ where: { userId }, create: profileCreate(userId, { location }), update: { location } });
      return true;
    }
  );
  return { changed: true };
}

async function saveVault(
  userId: string,
  screen: string,
  entries: Array<{ entry: VaultEntry; answer: string | null }>,
  alsoSave?: (tx: Prisma.TransactionClient) => Promise<boolean>
): Promise<Changed> {
  return prisma.$transaction(async (tx) => {
    const plan = planVaultSave(await vaultRows(tx, userId), entries);
    for (const create of plan.creates) {
      await tx.applicationAnswer.create({ data: { userId, ...create } });
    }
    for (const { id, ...data } of plan.updates) {
      await tx.applicationAnswer.update({ where: { id, userId }, data });
    }
    if (plan.deactivateIds.length) {
      await tx.applicationAnswer.updateMany({ where: { userId, id: { in: plan.deactivateIds } }, data: { isActive: false } });
    }
    const profileChanged = alsoSave ? await alsoSave(tx) : false;
    const rowsChanged = plan.creates.length + plan.updates.length + plan.deactivateIds.length;
    if (!rowsChanged && !profileChanged) return { changed: false };
    await auditSave(tx, userId, screen, "ApplicationAnswer", {
      created: plan.creates.length,
      updated: plan.updates.length,
      turnedOff: plan.deactivateIds.length
    });
    return { changed: true };
  });
}

// "When can you start?" also fills the profile's availability note, but only when it is empty:
// the note may hold the person's own fuller wording.
function fillEmptyAvailability(userId: string, startDate: string | null) {
  return async (tx: Prisma.TransactionClient) => {
    if (!startDate) return false;
    const profile = await tx.userProfile.findUnique({ where: { userId }, select: { availabilityNotes: true } });
    if (profile?.availabilityNotes?.trim()) return false;
    await tx.userProfile.upsert({
      where: { userId },
      create: profileCreate(userId, { availabilityNotes: startDate }),
      update: { availabilityNotes: startDate }
    });
    return true;
  };
}

async function saveCompleted(userId: string): Promise<Changed> {
  return prisma.$transaction(async (tx) => {
    const profile = await tx.userProfile.findUnique({ where: { userId }, select: { signUpCompletedAt: true } });
    if (profile?.signUpCompletedAt) return { changed: false };
    const finished = { signUpCompletedAt: new Date(), signUpStep: "jobs" };
    await tx.userProfile.upsert({ where: { userId }, create: profileCreate(userId, finished), update: finished });
    await auditSave(tx, userId, "complete", "UserProfile");
    return { changed: true };
  });
}

export async function saveSignUpScreen(userId: string, input: SignUpSave): Promise<Changed> {
  switch (input.screen) {
    case "where-you-are": {
      const fields: ProfileAnswerFields = {};
      if (input.workStatus !== undefined) fields.employmentStatus = input.workStatus;
      if (input.searchStatus !== undefined) fields.searchStatus = input.searchStatus;
      if (input.priorities !== undefined) fields.nextMovePriorities = input.priorities;
      return { changed: await saveProfileFields(prisma, userId, fields, input.screen) };
    }
    case "pain-points":
      return { changed: await saveProfileFields(prisma, userId, { applicationPainPoints: input.painPoints }, input.screen) };
    case "step":
      // Saved on every move, so no audit row: it holds no answer.
      return { changed: await saveProfileFields(prisma, userId, { signUpStep: input.step }, null) };
    case "complete":
      return saveCompleted(userId);
    case "save":
      return saveTerms(userId);
    case "roles":
      return saveRoles(userId, input.roles);
    case "where":
      return saveWhere(userId, input.workStyle, input.places);
    case "salary":
      return saveSalary(userId, input.salaryMin, input.salaryMax);
    case "details":
      return saveDetails(userId, input.details, { city: input.city, region: input.region, country: input.country });
    case "experience":
      return saveVault(
        userId,
        input.screen,
        [
          {
            entry: SIGN_UP_VAULT_ENTRIES.yearsExperience,
            answer: input.yearsExperience === null ? null : String(input.yearsExperience)
          }
        ],
        input.experienceLevel
          ? (tx) => saveProfileFields(tx, userId, { experienceLevel: input.experienceLevel }, null)
          : undefined
      );
    case "proud":
      return saveVault(userId, input.screen, [{ entry: SIGN_UP_VAULT_ENTRIES.proud, answer: input.proud || null }]);
    case "work-auth":
      return saveVault(userId, input.screen, [{ entry: workAuthorizationEntry(input.country), answer: input.answer }]);
    case "sponsorship":
      return saveVault(userId, input.screen, [{ entry: sponsorshipEntry(input.country), answer: input.answer }]);
    case "start":
      return saveVault(
        userId,
        input.screen,
        [
          { entry: SIGN_UP_VAULT_ENTRIES.relocate, answer: input.relocate },
          { entry: SIGN_UP_VAULT_ENTRIES.startDate, answer: input.startDate }
        ],
        fillEmptyAvailability(userId, input.startDate)
      );
    case "gender":
    case "race":
    case "veteran":
    case "disability":
      return saveVault(userId, input.screen, [{ entry: SIGN_UP_VAULT_ENTRIES[input.screen], answer: input.answer }]);
  }
}
