import { readFileSync } from "node:fs";
import { join } from "node:path";

import { findUserByEmail, isEmailTaken } from "@/features/auth/lib/find-user";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

/** Answers queries from `emails` the way PostgreSQL does, ILIKE included. */
function accounts(...emails: string[]) {
    const users = emails.map((email) => ({ id: `id:${email}`, email }));
    db.user.findUnique.mockImplementation(
        async ({ where }: { where: { email?: string; id?: string } }) =>
            users.find((user) =>
                where.id ? user.id === where.id : user.email === where.email,
            ) ?? null,
    );
    db.user.findMany.mockImplementation(
        async ({ where }: { where: { email: { equals: string } } }) => {
            const pattern = where.email.equals
                .replace(/[.+*?^${}()|[\]\\]/g, "\\$&")
                .replaceAll("_", ".")
                .replaceAll("%", ".*");
            return users.filter((user) =>
                new RegExp(`^${pattern}$`, "i").test(user.email),
            );
        },
    );
    db.$queryRaw.mockImplementation(
        async (_sql: TemplateStringsArray, address: string) =>
            users
                .filter((user) => user.email.toLowerCase() === address)
                .slice(0, 2)
                .map(({ id }) => ({ id })),
    );
}

const found = async (typed: string) =>
    (await findUserByEmail(typed))?.email ?? null;

beforeEach(() => {
    resetDb();
});

describe("findUserByEmail", () => {
    it("finds a lower-case account however it is typed", async () => {
        accounts("ada@x.co");
        await expect(found(" Ada@X.co ")).resolves.toBe("ada@x.co");
    });

    it("finds a mixed-case account the migration has not reached", async () => {
        accounts("Ada@X.co");
        await expect(found("ada@x.co")).resolves.toBe("Ada@X.co");
    });

    it("keeps two colliding accounts apart by their exact spelling", async () => {
        accounts("Ada@x.co", "ada@x.co");
        await expect(found("Ada@x.co")).resolves.toBe("Ada@x.co");
        await expect(found("ada@x.co")).resolves.toBe("ada@x.co");
        await expect(found("ADA@x.co")).resolves.toBe("ada@x.co");
    });

    it("does not guess between two mixed-case accounts", async () => {
        accounts("Ada@x.co", "adA@x.co");
        await expect(found("ada@x.co")).resolves.toBeNull();
        await expect(found("adA@x.co")).resolves.toBe("adA@x.co");
    });

    it("never treats an underscore as a wildcard", async () => {
        accounts("acb@x.co");
        await expect(found("a_b@x.co")).resolves.toBeNull();
        await expect(isEmailTaken("a_b@x.co")).resolves.toBe(false);
    });

    it("never fetches the accounts a wildcard would match", async () => {
        accounts("acb@x.co", "adb@x.co", "a%@x.co");
        await found("a_b@x.co");
        await found("A%@x.co");
        await isEmailTaken("%@x.co");

        // Prisma's insensitive `equals` is an ILIKE.
        expect(db.user.findMany).not.toHaveBeenCalled();
        for (const [sql, address] of db.$queryRaw.mock.calls) {
            expect(sql.join("?")).not.toMatch(/like/i);
            // Sent as a parameter, never as part of the SQL.
            expect(sql.join("?")).not.toContain(address);
        }
    });

    it("never loads the password hash", async () => {
        accounts("Ada@x.co");
        await found("ada@x.co");

        expect(db.user.findUnique).toHaveBeenCalled();
        for (const [query] of db.user.findUnique.mock.calls) {
            expect(query.select).toMatchObject({ id: true, email: true });
            expect(query.select).not.toHaveProperty("password");
        }
    });
});

describe("isEmailTaken", () => {
    it("sees every spelling, even when the lookup would not choose", async () => {
        accounts("Ada@x.co", "adA@x.co");
        await expect(isEmailTaken("ada@x.co")).resolves.toBe(true);
        await expect(isEmailTaken("grace@x.co")).resolves.toBe(false);
    });
});

it("looks addresses up by exactly the expression that is indexed", () => {
    const source = (path: string) =>
        readFileSync(join(process.cwd(), path), "utf8");
    const expression = 'lower("email" COLLATE "C")';

    expect(source("src/features/auth/lib/find-user.ts")).toContain(
        `WHERE ${expression} = `,
    );
    expect(
        source(
            "prisma/migrations/20261223120000_user_email_lower_index/migration.sql",
        ),
    ).toContain(`ON "User" (${expression})`);
});
