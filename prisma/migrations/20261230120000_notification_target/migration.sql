-- The task or document a notification is about, so deleting that deletes the
-- notification too.
-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "targetId" TEXT;

-- Backfill: a document's id is the end of its link. Task notifications link to
-- the board, so nothing says which task the existing ones are about.
UPDATE "Notification" SET "targetId" = split_part("href", '/', 4)
WHERE "type" = 'DOCUMENT_CREATED' AND "href" LIKE '/%/documents/_%';

-- CreateIndex
CREATE INDEX "Notification_workspaceId_targetId_idx" ON "Notification"("workspaceId", "targetId");
