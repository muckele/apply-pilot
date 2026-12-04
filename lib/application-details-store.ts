import type { Prisma } from "@prisma/client";

import {
  APPLICATION_DETAIL_FIELDS,
  buildApplicationDetailsView,
  planApplicationDetailsSave,
  type ApplicationDetailRow,
  type ApplicationDetailsInput,
  type ApplicationDetailsView
} from "@/lib/application-details";
import {
  APPLICATION_DETAILS_ANSWER_QUESTIONS,
  buildPlaceView,
  buildWorkEligibilityView,
  planApplicationDetailsAnswersSave,
  type ApplicationDetailsPageInput,
  type PlaceView,
  type WorkEligibilityView
} from "@/lib/application-details-answers";
import { normalizeText } from "@/lib/normalize";
import { prisma } from "@/lib/prisma";
import type { VaultRow } from "@/lib/sign-up/vault";

type Db = Prisma.TransactionClient | typeof prisma;

const CANONICAL_QUESTIONS = APPLICATION_DETAIL_FIELDS.map((field) => normalizeText(field.question));

async function detailRows(db: Db, userId: string): Promise<ApplicationDetailRow[]> {
  return db.applicationAnswer.findMany({
    where: {
      userId,
      OR: [{ category: { in: ["CONTACT", "LINKS"] } }, { normalizedQuestion: { in: CANONICAL_QUESTIONS } }]
    },
    select: {
      id: true,
      category: true,
      question: true,
      normalizedQuestion: true,
      answer: true,
      sensitive: true,
      isActive: true,
      updatedAt: true
    },
    orderBy: { id: "asc" }
  });
}

// The sign-up's location and work-eligibility rows (lib/application-details-answers.ts).
async function answerRows(db: Db, userId: string): Promise<VaultRow[]> {
  return db.applicationAnswer.findMany({
    where: { userId, normalizedQuestion: { in: [...APPLICATION_DETAILS_ANSWER_QUESTIONS] } },
    select: { id: true, category: true, question: true, normalizedQuestion: true, answer: true, sensitive: true, isActive: true },
    orderBy: { id: "asc" }
  });
}

// The master résumé's parsed contact block, else the most recently parsed one.
async function resumeContactInfo(db: Db, userId: string): Promise<unknown> {
  const resumes = await db.resume.findMany({
    where: { userId },
    select: { contactInfo: true },
    orderBy: [{ isMaster: "desc" }, { updatedAt: "desc" }],
    take: 5
  });
  return resumes.find((resume) => resume.contactInfo && typeof resume.contactInfo === "object")?.contactInfo ?? null;
}

export async function loadApplicationDetails(userId: string): Promise<ApplicationDetailsView> {
  const [rows, contactInfo] = await Promise.all([detailRows(prisma, userId), resumeContactInfo(prisma, userId)]);
  return buildApplicationDetailsView({ contactInfo, rows });
}

// Writes the contact details and links in the caller's transaction; returns the row counts.
async function writeApplicationDetails(tx: Prisma.TransactionClient, userId: string, input: ApplicationDetailsInput) {
  const plan = planApplicationDetailsSave(input, await detailRows(tx, userId));
  for (const create of plan.creates) {
    await tx.applicationAnswer.create({ data: { userId, ...create } });
  }
  for (const { id, ...data } of plan.updates) {
    await tx.applicationAnswer.update({ where: { id, userId }, data });
  }
  if (plan.deactivateIds.length > 0) {
    await tx.applicationAnswer.updateMany({
      where: { userId, id: { in: plan.deactivateIds } },
      data: { isActive: false }
    });
  }
  return { created: plan.creates.length, updated: plan.updates.length, turnedOff: plan.deactivateIds.length };
}

function confirmedDetailKeys(input: ApplicationDetailsInput): string[] {
  return APPLICATION_DETAIL_FIELDS.filter((field) => input[field.key]).map((field) => field.key);
}

export async function saveApplicationDetails(
  userId: string,
  input: ApplicationDetailsInput
): Promise<ApplicationDetailsView> {
  await prisma.$transaction(async (tx) => {
    const counts = await writeApplicationDetails(tx, userId, input);
    // Which details were confirmed and how many rows changed; never the values themselves.
    await tx.auditLog.create({
      data: {
        userId,
        action: "application-details.confirm",
        resource: "ApplicationAnswer",
        metadata: { confirmed: confirmedDetailKeys(input), ...counts }
      }
    });
  });
  return loadApplicationDetails(userId);
}

/** Everything "Your application details" shows: the contact details, where you live, work eligibility. */
export type ApplicationDetailsPage = Readonly<{
  details: ApplicationDetailsView;
  place: PlaceView;
  workEligibility: WorkEligibilityView;
}>;

export async function loadApplicationDetailsPage(userId: string): Promise<ApplicationDetailsPage> {
  const [rows, contactInfo, answers, profile] = await Promise.all([
    detailRows(prisma, userId),
    resumeContactInfo(prisma, userId),
    answerRows(prisma, userId),
    prisma.userProfile.findUnique({ where: { userId }, select: { location: true } })
  ]);
  const place = buildPlaceView({ rows: answers, profileLocation: profile?.location ?? null, contactInfo });
  const country = place.fields.find((field) => field.key === "country")?.value ?? "";
  return {
    details: buildApplicationDetailsView({ contactInfo, rows }),
    place,
    workEligibility: buildWorkEligibilityView({ rows: answers, country })
  };
}

// One save, one transaction. Saving is the applicant's confirmation that Fill may use these values
// (D034); where they live and their work eligibility are saved as the sign-up's own rows (D039,
// 2026-12-04). The profile is never changed here.
export async function saveApplicationDetailsPage(
  userId: string,
  input: ApplicationDetailsPageInput
): Promise<ApplicationDetailsPage> {
  const { place, workEligibility, ...details } = input;
  await prisma.$transaction(async (tx) => {
    const counts = await writeApplicationDetails(tx, userId, details);
    const plan = planApplicationDetailsAnswersSave({ place, workEligibility }, await answerRows(tx, userId));
    for (const create of plan.creates) {
      await tx.applicationAnswer.create({ data: { userId, ...create } });
    }
    for (const { id, ...data } of plan.updates) {
      await tx.applicationAnswer.update({ where: { id, userId }, data });
    }
    if (plan.deactivateIds.length > 0) {
      await tx.applicationAnswer.updateMany({ where: { userId, id: { in: plan.deactivateIds } }, data: { isActive: false } });
    }
    // Which parts were confirmed and how many rows changed; never the values, nor which countries.
    await tx.auditLog.create({
      data: {
        userId,
        action: "application-details.confirm",
        resource: "ApplicationAnswer",
        metadata: {
          confirmed: [
            ...confirmedDetailKeys(details),
            ...(place ? (["city", "region", "country"] as const).filter((key) => place[key]) : [])
          ],
          workEligibilityAnswers: (workEligibility ?? []).reduce(
            (sum, entry) => sum + Number(Boolean(entry.authorized)) + Number(Boolean(entry.sponsorship)),
            0
          ),
          created: counts.created + plan.creates.length,
          updated: counts.updated + plan.updates.length,
          turnedOff: counts.turnedOff + plan.deactivateIds.length
        }
      }
    });
  });
  return loadApplicationDetailsPage(userId);
}
