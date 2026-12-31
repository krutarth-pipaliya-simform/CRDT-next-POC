-- Raised with every new password, which ends the sessions signed in before it.
-- A session from before this column counts as version 0, so deploying signs
-- nobody out.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "sessionVersion" INTEGER NOT NULL DEFAULT 0;
