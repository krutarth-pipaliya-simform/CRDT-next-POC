-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "completedAt" TIMESTAMP(3);

-- Backfill: the last edit is the best completion date existing rows carry.
UPDATE "Task" SET "completedAt" = "updatedAt" WHERE "status" = 'DONE';
