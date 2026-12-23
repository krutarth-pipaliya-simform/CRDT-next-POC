-- Lets `findUserByEmail` find an address whatever its letter case without
-- reading the whole table. The expression must match the one in
-- src/features/auth/lib/find-user.ts.
--
-- Not unique: accounts that differ only by letter case may exist (see
-- `normalize_user_email`). Prisma cannot describe an expression index, so it is
-- not in schema.prisma; `prisma migrate diff` ignores it, and `prisma db push`
-- never creates it. IF NOT EXISTS makes this safe to repeat by hand.
CREATE INDEX IF NOT EXISTS "User_email_lower_idx" ON "User" (lower("email" COLLATE "C"));
