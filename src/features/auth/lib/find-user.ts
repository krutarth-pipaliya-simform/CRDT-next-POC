import type { Prisma } from "@prisma/client";

import { db } from "@/lib/db";
import { normalizeEmail } from "@/schemas/auth";

/** The app's client or a transaction's. */
type UserReader = Pick<Prisma.TransactionClient, "user" | "$queryRaw">;

/** What sign-in and email flows need. Never the password hash. */
const ACCOUNT_FIELDS = {
    id: true,
    name: true,
    email: true,
    emailVerified: true,
    image: true,
    sessionVersion: true,
} satisfies Prisma.UserSelect;

export type AccountByEmail = Prisma.UserGetPayload<{
    select: typeof ACCOUNT_FIELDS;
}>;

/**
 * The ids of accounts whose address differs from `email` only by letter case:
 * at most two, enough to tell "none", "one" and "several" apart.
 *
 * Raw SQL because Prisma's insensitive `equals` is an ILIKE: "_" and "%" in an
 * address match other people's accounts, and it cannot use an index. The
 * expression must stay exactly the one in `User_email_lower_idx`, which lives
 * only in its migration. COLLATE "C" lower-cases ASCII only, as in
 * `normalize_user_email`; the address rule allows nothing else.
 */
async function findCaseVariantIds(
    email: string,
    client: UserReader,
): Promise<string[]> {
    const rows = await client.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "User"
        WHERE lower("email" COLLATE "C") = ${normalizeEmail(email)}
        LIMIT 2`;
    return rows.map((row) => row.id);
}

/**
 * The account someone means by an email address. Every new address is stored
 * in lower case, but two accounts that differ only by case may be left from
 * before that rule (the `normalize_user_email` migration skips them, because
 * merging people is not a decision for code). So pass the address as it was
 * typed: the exact spelling wins, then the lower-case account, then a single
 * case variant. When several variants remain, none is guessed.
 *
 * Never use this to authorize anything by email alone, and send mail to the
 * returned user's own `email`, never to what was typed.
 */
export async function findUserByEmail(
    typedEmail: string,
    client: UserReader = db,
): Promise<AccountByEmail | null> {
    const find = (where: Prisma.UserWhereUniqueInput) =>
        client.user.findUnique({ where, select: ACCOUNT_FIELDS });

    const typed = typedEmail.trim();
    const exact = await find({ email: typed });
    if (exact) return exact;

    const normalized = normalizeEmail(typed);
    if (normalized !== typed) {
        const lowerCase = await find({ email: normalized });
        if (lowerCase) return lowerCase;
    }

    const variants = await findCaseVariantIds(typed, client);
    return variants.length === 1 ? find({ id: variants[0] }) : null;
}

/** Whether any account already uses this address, whatever its letter case. */
export async function isEmailTaken(email: string): Promise<boolean> {
    return (await findCaseVariantIds(email, db)).length > 0;
}
