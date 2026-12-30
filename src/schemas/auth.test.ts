import {
    forgotPasswordSchema,
    loginSchema,
    registerSchema,
    resetPasswordSchema,
} from "@/schemas/auth";

const TOKEN = "a".repeat(64);

describe("loginSchema", () => {
    it("accepts a valid login", () => {
        expect(
            loginSchema.safeParse({ email: "a@b.co", password: "x" }).success,
        ).toBe(true);
    });

    it("rejects a malformed email and an empty password", () => {
        const result = loginSchema.safeParse({ email: "nope", password: "" });
        expect(result.success).toBe(false);
        if (!result.success) {
            const fields = result.error.issues.map((i) => i.path[0]);
            expect(fields).toEqual(
                expect.arrayContaining(["email", "password"]),
            );
        }
    });
});

describe("email addresses", () => {
    it.each([
        ["login", loginSchema, { password: "x" }],
        ["register", registerSchema, { name: "Ada", password: "12345678" }],
        ["forgot password", forgotPasswordSchema, {}],
    ])("are trimmed and lower-cased by the %s form", (_, schema, rest) => {
        const result = schema.safeParse({ email: " Ada@X.co ", ...rest });
        expect(result.data?.email).toBe("ada@x.co");
    });
});

describe("registerSchema", () => {
    it("trims the name and refuses one made of spaces", () => {
        const input = { email: "a@b.co", password: "12345678" };
        expect(registerSchema.parse({ ...input, name: " Ada " }).name).toBe(
            "Ada",
        );
        const blank = registerSchema.safeParse({ ...input, name: "    " });
        expect(blank.error?.issues[0]?.message).toBe(
            "Name must be at least 2 characters",
        );
    });

    it("refuses a name longer than the profile page allows", () => {
        const input = { email: "a@b.co", password: "12345678" };
        expect(
            registerSchema.safeParse({ ...input, name: "x".repeat(50) })
                .success,
        ).toBe(true);
        const long = registerSchema.safeParse({
            ...input,
            name: "x".repeat(51),
        });
        expect(long.error?.issues[0]?.message).toBe(
            "Name must be at most 50 characters",
        );
    });

    it("enforces name and password minimums", () => {
        expect(
            registerSchema.safeParse({
                name: "A",
                email: "a@b.co",
                password: "12345678",
            }).success,
        ).toBe(false);
        expect(
            registerSchema.safeParse({
                name: "Ada",
                email: "a@b.co",
                password: "1234567",
            }).success,
        ).toBe(false);
        expect(
            registerSchema.safeParse({
                name: "Ada",
                email: "a@b.co",
                password: "12345678",
            }).success,
        ).toBe(true);
    });
});

describe("the 72 bytes of a password that bcrypt reads", () => {
    const message = expect.stringContaining("Password is too long");
    const set = (password: string) => [
        registerSchema.safeParse({ name: "Ada", email: "a@b.co", password }),
        resetPasswordSchema.safeParse({
            token: "a".repeat(64),
            password,
            confirmPassword: password,
        }),
    ];

    it.each(["x".repeat(72), "🔐".repeat(18)])("accepts %s", (password) => {
        expect(set(password).every((result) => result.success)).toBe(true);
    });

    it.each(["x".repeat(73), "🔐".repeat(18) + "a"])(
        "refuses %s for a new password",
        (password) => {
            for (const result of set(password)) {
                expect(result.error?.issues[0]?.message).toEqual(message);
            }
        },
    );

    it("still signs in with a longer one from before the limit", () => {
        expect(
            loginSchema.safeParse({
                email: "a@b.co",
                password: "x".repeat(100),
            }).success,
        ).toBe(true);
    });
});

describe("forgotPasswordSchema", () => {
    it("requires a valid email", () => {
        expect(forgotPasswordSchema.safeParse({ email: "x" }).success).toBe(
            false,
        );
        expect(
            forgotPasswordSchema.safeParse({ email: "x@y.zz" }).success,
        ).toBe(true);
    });
});

describe("resetPasswordSchema", () => {
    const valid = {
        token: TOKEN,
        password: "longenough",
        confirmPassword: "longenough",
    };

    it("accepts matching passwords with a 64-char hex token", () => {
        expect(resetPasswordSchema.safeParse(valid).success).toBe(true);
    });

    it.each(["short", "A".repeat(64), "g".repeat(64), `${TOKEN}0`])(
        "rejects the token %j",
        (token) => {
            expect(
                resetPasswordSchema.safeParse({ ...valid, token }).success,
            ).toBe(false);
        },
    );

    it("reports a mismatch on confirmPassword", () => {
        const result = resetPasswordSchema.safeParse({
            ...valid,
            confirmPassword: "different1",
        });
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues[0]?.path).toEqual(["confirmPassword"]);
            expect(result.error.issues[0]?.message).toBe(
                "Passwords do not match",
            );
        }
    });
});
