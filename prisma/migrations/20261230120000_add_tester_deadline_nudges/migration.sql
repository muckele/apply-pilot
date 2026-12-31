-- Tester deadline and nudges (lib/tester-limit): when a tester was invited and last visited, and the
-- nudges the daily cron found due. Additive: two nullable columns and a new table, so the running
-- app is unaffected.
-- AlterTable
ALTER TABLE "TesterProgress" ADD COLUMN     "invitedAt" TIMESTAMP(3),
ADD COLUMN     "lastSeenAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "TesterNudge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dueOn" TEXT NOT NULL,
    "awayFrom" TIMESTAMP(3),
    "dedupeKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "TesterNudge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TesterNudge_sentAt_createdAt_idx" ON "TesterNudge"("sentAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TesterNudge_userId_dedupeKey_key" ON "TesterNudge"("userId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "TesterNudge_userId_dueOn_key" ON "TesterNudge"("userId", "dueOn");

-- AddForeignKey
ALTER TABLE "TesterNudge" ADD CONSTRAINT "TesterNudge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

