-- One membership per person and workspace. Two joins at the same moment could
-- create two rows, so merge any duplicates first: keep the row with the most
-- access (then the oldest) and move the others' assigned tasks to it.
-- The lock keeps a join from adding a new duplicate before the index exists.
BEGIN;

LOCK TABLE "WorkspaceMember", "Task" IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMPORARY TABLE "_member_merge" AS
SELECT "id",
       FIRST_VALUE("id") OVER (
           PARTITION BY "workspaceId", "userId"
           ORDER BY CASE "role" WHEN 'ADMIN' THEN 0 WHEN 'MEMBER' THEN 1 ELSE 2 END,
                    "joinedAt", "id"
       ) AS "keepId"
FROM "WorkspaceMember";

UPDATE "Task" SET "assigneeId" = m."keepId"
FROM "_member_merge" m
WHERE "Task"."assigneeId" = m."id" AND m."id" <> m."keepId";

DELETE FROM "WorkspaceMember" USING "_member_merge" m
WHERE "WorkspaceMember"."id" = m."id" AND m."id" <> m."keepId";

DROP TABLE "_member_merge";

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_userId_key" ON "WorkspaceMember"("workspaceId", "userId");

COMMIT;
