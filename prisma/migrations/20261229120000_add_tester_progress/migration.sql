-- Tester limit (lib/tester-limit): one row per tester for their feedback form and when they
-- finished their test applications. Additive: a new table only, so the running app is unaffected.
-- CreateTable
CREATE TABLE "TesterProgress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "feedbackAnswers" JSONB,
    "feedbackSubmittedAt" TIMESTAMP(3),
    "finalNote" TEXT,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TesterProgress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TesterProgress_userId_key" ON "TesterProgress"("userId");

-- AddForeignKey
ALTER TABLE "TesterProgress" ADD CONSTRAINT "TesterProgress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
