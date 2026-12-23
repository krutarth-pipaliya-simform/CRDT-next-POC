-- Store every email address trimmed and in lower case, so "Ada@x.co" and
-- "ada@x.co" are one account.
--
-- Accounts whose addresses would then collide are left exactly as they are:
-- nothing is merged or deleted, and each still signs in with its own exact
-- spelling. List them afterwards with the query in docs/ci-cd.md
-- ("Accounts that differ only by letter case").
--
-- COLLATE "C" lower-cases ASCII only, as the app's address rule allows only
-- ASCII; the database's own locale could map "I" to something else.
UPDATE "User" AS u
SET "email" = lower(btrim(u."email") COLLATE "C")
WHERE u."email" IS DISTINCT FROM lower(btrim(u."email") COLLATE "C")
  AND NOT EXISTS (
      SELECT 1
      FROM "User" AS other
      WHERE other."id" <> u."id"
        AND lower(btrim(other."email") COLLATE "C") = lower(btrim(u."email") COLLATE "C")
  );
