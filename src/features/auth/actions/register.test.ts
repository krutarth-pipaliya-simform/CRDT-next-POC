import { registerAction } from "@/features/auth/actions/register";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
// ESM-only; the action only needs the class for an `instanceof`.
jest.mock("next-auth", () => ({ AuthError: class AuthError extends Error {} }));
jest.mock("@/features/auth/lib/email", () => ({
    sendVerificationEmail: jest.fn(),
}));
jest.mock("@/lib/url", () => ({
    getAppUrl: jest.fn().mockResolvedValue("https://app.test"),
}));

function form(values: Record<string, string>): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
}

beforeEach(() => {
    resetDb();
});

describe("registerAction", () => {
    it("names the field at fault and returns what was typed, not the password", async () => {
        const result = await registerAction(
            null,
            form({ name: "A", email: "Ada@x.co", password: "12345678" }),
        );
        expect(result).toEqual({
            success: false,
            error: "Name must be at least 2 characters",
            field: "name",
            values: { name: "A", email: "Ada@x.co" },
        });
    });

    it("refuses an address that differs from an account only by case", async () => {
        db.user.findUnique.mockResolvedValue(null);
        db.user.findMany.mockResolvedValue([{ id: "u1", email: "Ada@x.co" }]);

        const result = await registerAction(
            null,
            form({ name: "Ada", email: "ada@x.co", password: "12345678" }),
        );
        expect(result).toMatchObject({
            success: false,
            error: "Email already in use",
            field: "email",
        });
        expect(db.user.create).not.toHaveBeenCalled();
    });

    it("stores the address in lower case", async () => {
        db.user.findMany.mockResolvedValue([]);
        db.verificationToken.create.mockImplementation(
            async ({ data }: { data: object }) => data,
        );

        const result = await registerAction(
            null,
            form({ name: "Ada", email: " Ada@X.co", password: "12345678" }),
        );
        expect(result.success).toBe(true);
        expect(db.user.create.mock.calls[0]?.[0].data.email).toBe("ada@x.co");
        expect(
            db.verificationToken.create.mock.calls[0]?.[0].data.identifier,
        ).toBe("ada@x.co");
    });
});
