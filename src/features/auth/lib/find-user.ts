import type { Prisma, User } from "@prisma/client";

import { db } from "@/lib/db";
import { normalizeEmail } from "@/schemas/auth";

/** The app's client or a transaction's. */
type UserReader = Pick<Prisma.TransactionClient, "user">;

/** Every account whose address differs from `email` only by letter case. */
async function findCaseVariants(
    email: string,
    client: UserReader,
): Promise<User[]> {
    const normalized = normalizeEmail(email);
    const candidates = await client.user.findMany({
        where: { email: { equals: normalized, mode: "insensitive" } },
    });
    // Insensitive `equals` is an ILIKE, where "_" matches any character:
    // "a_b@x.co" would also return "acb@x.co". Compare the addresses here.
    return candidates.filter(
        (user) => user.email && normalizeEmail(user.email) === normalized,
    );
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
): Promise<User | null> {
    const typed = typedEmail.trim();
    const exact = await client.user.findUnique({ where: { email: typed } });
    if (exact) return exact;

    const normalized = normalizeEmail(typed);
    if (normalized !== typed) {
        const lowerCase = await client.user.findUnique({
            where: { email: normalized },
        });
        if (lowerCase) return lowerCase;
    }

    const variants = await findCaseVariants(typed, client);
    return variants.length === 1 ? variants[0] : null;
}

/** Whether any account already uses this address, whatever its letter case. */
export async function isEmailTaken(email: string): Promise<boolean> {
    return (await findCaseVariants(email, db)).length > 0;
}
