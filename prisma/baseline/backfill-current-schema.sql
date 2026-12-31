-- Row changes for a database that `prisma db push` already gave the current
-- schema, where marking the migrations as applied skips them. Follow
-- "Baseline a database created with `prisma db push`" in docs/ci-cd.md. It is
-- outside prisma/migrations so that Prisma never runs it by itself.
--
-- Copied from the migrations named below, which also add columns and so cannot
-- run again. Safe to repeat.
BEGIN;

-- 20261222110000_task_completed_at. Only where nothing newer set the date.
UPDATE "Task" SET "completedAt" = "updatedAt"
WHERE "status" = 'DONE' AND "completedAt" IS NULL;

-- 20261230120000_notification_target
UPDATE "Notification" SET "targetId" = split_part("href", '/', 4)
WHERE "type" = 'DOCUMENT_CREATED' AND "href" LIKE '/%/documents/_%'
  AND "targetId" IS NULL;

DELETE FROM "Notification" n
WHERE n."type" = 'DOCUMENT_CREATED' AND n."targetId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Document" d WHERE d."id" = n."targetId");

COMMIT;
