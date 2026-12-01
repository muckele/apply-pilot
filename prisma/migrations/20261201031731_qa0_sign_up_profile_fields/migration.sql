-- AlterTable
ALTER TABLE "UserProfile" ADD COLUMN     "applicationPainPoints" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "employmentStatus" TEXT,
ADD COLUMN     "experienceLevel" TEXT,
ADD COLUMN     "nextMovePriorities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "searchStatus" TEXT,
ADD COLUMN     "signUpCompletedAt" TIMESTAMP(3),
ADD COLUMN     "signUpStep" TEXT;
