import { findUserByEmail, isEmailTaken } from "@/features/auth/lib/find-user";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

/** Answers queries from `emails` the way PostgreSQL does, ILIKE included. */
function accounts(...emails: string[]) {
    const users = emails.map((email) => ({ id: `id:${email}`, email }));
    db.user.findUnique.mockImplementation(
        async ({ where }: { where: { email: string } }) =>
            users.find((user) => user.email === where.email) ?? null,
    );
    db.user.findMany.mockImplementation(
        async ({ where }: { where: { email: { equals: string } } }) => {
            const pattern = where.email.equals
                .replace(/[.+*?^${}()|[\]\\]/g, "\\$&")
                .replaceAll("_", ".");
            return users.filter((user) =>
                new RegExp(`^${pattern}$`, "i").test(user.email),
            );
        },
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
});

describe("isEmailTaken", () => {
    it("sees every spelling, even when the lookup would not choose", async () => {
        accounts("Ada@x.co", "adA@x.co");
        await expect(isEmailTaken("ada@x.co")).resolves.toBe(true);
        await expect(isEmailTaken("grace@x.co")).resolves.toBe(false);
    });
});
