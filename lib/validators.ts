import { z } from "zod";

import {
  LEVEL_OPTIONS,
  MAX_PRIORITIES,
  PAIN_POINT_OPTIONS,
  PRIORITY_OPTIONS,
  SEARCH_STATUS_OPTIONS,
  WORK_STATUS_OPTIONS
} from "@/lib/sign-up/answers";

const signUpOptionValues = <T extends readonly { value: string }[]>(options: T) =>
  options.map((option) => option.value) as [T[number]["value"], ...T[number]["value"][]];

const emptyStringToNull = (value: unknown) => (value === "" ? null : value);
const optionalNullableText = (max = 4000) =>
  z.preprocess(emptyStringToNull, z.string().trim().max(max).nullable().optional());
const optionalList = z.array(z.string().trim().min(1).max(120)).max(50).optional();
const optionalNullablePositiveInt = z
  .union([z.number().int().positive(), z.null()])
  .optional();
const optionalNonnegativeInt = z.preprocess(
  (value) =>
    value === null || (typeof value === "string" && value.trim() === "")
      ? undefined
      : value,
  z.coerce.number().int().nonnegative().optional()
);

export const jobSourceTypes = [
  "MANUAL",
  "GREENHOUSE",
  "LEVER",
  "ASHBY",
  "WORKABLE",
  "USAJOBS",
  "REMOTIVE",
  "ADZUNA",
  "THEIRSTACK",
  "SERPAPI",
  "RSS",
  "COMPANY_CAREERS"
] as const;

export const manualJobImportSchema = z.object({
  title: z.string().min(2),
  company: z.string().min(2),
  location: z.string().optional().default(""),
  remoteStatus: z.string().optional(),
  salaryMin: optionalNonnegativeInt,
  salaryMax: optionalNonnegativeInt,
  datePosted: z.coerce.date().optional(),
  sourceUrl: z.string().url(),
  applyUrl: z.string().url().optional(),
  description: z.string().min(25),
  requirements: z.array(z.string()).optional(),
  preferredQualifications: z.array(z.string()).optional(),
  benefits: z.array(z.string()).optional(),
  detectedTechStack: z.array(z.string()).optional(),
  seniorityLevel: z.string().optional(),
  companySize: z.string().optional(),
  runMatch: z.boolean().optional().default(true)
}).superRefine((input, context) => {
  if (input.salaryMin !== undefined && input.salaryMax !== undefined && input.salaryMin > input.salaryMax) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["salaryMin"],
      message: "Minimum salary cannot exceed maximum salary."
    });
  }
});

export const resumeParseSchema = z.object({
  submissionId: z.string().uuid(),
  title: z.string().min(1).default("Master Resume"),
  pastedText: z.string().optional(),
  isMaster: z.boolean().optional().default(true)
});

export const profileUpdateSchema = z.object({
  name: optionalNullableText(120),
  location: z.string().trim().max(160).optional(),
  careerGoals: optionalNullableText(4000),
  preferredRoles: optionalList,
  preferredLocations: optionalList,
  remotePreference: z.enum(["REMOTE", "HYBRID", "ONSITE", "FLEXIBLE"]).optional(),
  salaryTargetMin: optionalNullablePositiveInt,
  salaryTargetMax: optionalNullablePositiveInt,
  industriesOfInterest: optionalList,
  dealBreakers: optionalList,
  skillsToEmphasize: optionalList,
  skillsNotToExaggerate: optionalList,
  workAuthorizationNotes: optionalNullableText(2000),
  availabilityNotes: optionalNullableText(2000),
  preferredResumeTone: z.string().trim().min(2).max(240).optional(),
  // The sign-up's own answers (QA-0), checked against its options.
  employmentStatus: z.enum(signUpOptionValues(WORK_STATUS_OPTIONS)).nullable().optional(),
  searchStatus: z.enum(signUpOptionValues(SEARCH_STATUS_OPTIONS)).nullable().optional(),
  nextMovePriorities: z.array(z.enum(signUpOptionValues(PRIORITY_OPTIONS))).max(MAX_PRIORITIES).optional(),
  experienceLevel: z.enum(signUpOptionValues(LEVEL_OPTIONS)).nullable().optional(),
  applicationPainPoints: z.array(z.enum(signUpOptionValues(PAIN_POINT_OPTIONS))).max(PAIN_POINT_OPTIONS.length).optional()
});

export const applicationUpdateSchema = z.object({
  status: z
    .enum([
      "SAVED",
      "INTERESTED",
      "APPLIED",
      "RECRUITER_SCREEN",
      "HIRING_MANAGER_SCREEN",
      "TECHNICAL_INTERVIEW",
      "FINAL_INTERVIEW",
      "OFFER",
      "REJECTED",
      "GHOSTED",
      "ARCHIVED"
    ])
    .optional(),
  dateApplied: z.coerce.date().optional(),
  resumeVersionId: z.string().optional(),
  coverLetterVersionId: z.string().nullable().optional(),
  followUpDueAt: z.coerce.date().optional(),
  nextAction: z.string().optional(),
  notes: z.string().optional(),
  outcome: z.string().optional(),
  lessonsLearned: z.string().optional()
});

export const interviewUpdateSchema = z.object({
  type: z
    .enum(["RECRUITER", "HIRING_MANAGER", "TECHNICAL", "PANEL", "FINAL", "OTHER"])
    .optional(),
  scheduledAt: z.coerce.date().optional(),
  durationMinutes: z.coerce.number().int().positive().optional(),
  locationOrLink: z.string().optional(),
  interviewerNames: z.array(z.string()).optional(),
  interviewerUrls: z.array(z.string().url()).optional(),
  notes: z.string().optional()
});

export const gmailSearchSchema = z.object({
  query: z.string().min(2).default(
    "from:(greenhouse.io OR lever.co OR ashbyhq.com OR workable.com) subject:(interview OR application OR recruiter OR hiring OR next steps) newer_than:90d"
  ),
  maxResults: z.coerce.number().int().min(1).max(25).default(10)
});

export const gmailTriageSchema = z.object({
  queries: z.array(z.string().min(2)).max(5).optional(),
  maxResultsPerQuery: z.coerce.number().int().min(1).max(20).default(10),
  saveFlagged: z.boolean().optional().default(false)
});

export const automatedJobDiscoverySchema = z.object({
  queries: z
    .array(z.string().trim().min(2).max(120))
    .min(1, "Enter at least one target search.")
    .max(16),
  location: z.string().trim().max(160).default(""),
  remoteOnly: z.boolean().optional().default(false),
  limitPerQuery: z.coerce.number().int().min(1).max(25).default(8),
  scoreImported: z.boolean().optional().default(false),
  maxJobsToScore: z.coerce.number().int().min(1).max(12).default(6)
});

const jobSourceBaseSchema = z.object({
  name: z.string().min(2).max(120),
  type: z.enum(jobSourceTypes),
  baseUrl: z.preprocess(emptyStringToNull, z.string().url().nullable().optional()),
  boardToken: z.preprocess(emptyStringToNull, z.string().trim().min(1).max(120).nullable().optional()),
  notes: z.preprocess(emptyStringToNull, z.string().trim().max(1000).nullable().optional())
});

export const jobSourceWriteSchema = jobSourceBaseSchema.extend({
  syncEnabled: z.boolean().optional().default(true),
  allowlisted: z.boolean().optional().default(false)
});

export const jobSourcePatchSchema = jobSourceBaseSchema
  .extend({
    syncEnabled: z.boolean().optional(),
    allowlisted: z.boolean().optional()
  })
  .partial();

export const jobSourceSyncSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  location: z.preprocess(emptyStringToNull, z.string().trim().max(120).nullable().optional()),
  remoteOnly: z.boolean().optional().default(false),
  query: z.preprocess(emptyStringToNull, z.string().trim().max(120).nullable().optional())
});

export const cronJobDiscoverySchema = z.object({
  limitPerSource: z.coerce.number().int().min(1).max(50).default(15),
  maxSources: z.coerce.number().int().min(1).max(100).optional(),
  location: z.preprocess(emptyStringToNull, z.string().trim().max(120).nullable().optional()),
  remoteOnly: z.boolean().optional().default(false)
});

export const emailDraftSchema = z.object({
  emailMessageId: z.string().optional(),
  emailText: z.string().min(10),
  tone: z.enum(["concise", "warm", "confident", "professional"]).default("professional"),
  jobPostingId: z.string().optional()
});

export const interviewAudioSchema = z.object({
  consentConfirmed: z.boolean(),
  consentStatement: z
    .string()
    .default("I confirm that all participants have been informed and have consented to recording/transcription.")
});
