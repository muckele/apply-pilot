-- Saved answers (D041): the skills an EXPERIENCE answer shows. Additive, with a default, so the
-- running app is unaffected; run it before the code that reads the column is deployed.
ALTER TABLE "ApplicationAnswer" ADD COLUMN     "skills" TEXT[] DEFAULT ARRAY[]::TEXT[];
