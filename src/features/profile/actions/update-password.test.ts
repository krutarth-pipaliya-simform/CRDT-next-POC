import bcrypt from "bcryptjs";

import { withRenewedSession } from "@/features/auth/lib/session-check";
import { updatePassword } from "@/features/profile/actions/update-password";
import { signInAs, updateSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/session-check", () => ({
    withRenewedSession: jest.fn((_renewal, renew) => renew()),
}));

const OLD_HASH = bcrypt.hashSync("old-password", 4);

function change(currentPassword = "old-password") {
    const data = new FormData();
    data.set("currentPassword", currentPassword);
    data.set("newPassword", "new-password-1");
    data.set("confirmPassword", "new-password-1");
    return updatePassword(null, data);
}

beforeEach(() => {
    resetDb();
    signInAs("u1");
    updateSession.mockReset();
    db.user.findUnique.mockResolvedValue({
        email: "Ada@b.co",
        password: OLD_HASH,
    });
    db.user.updateManyAndReturn.mockResolvedValue([{ sessionVersion: 5 }]);
});

it("raises the session version with the password and renews this browser", async () => {
    await expect(change()).resolves.toMatchObject({ success: true });

    expect(db.user.updateManyAndReturn).toHaveBeenCalledWith(
        expect.objectContaining({
            // Only over the password that was checked.
            where: { id: "u1", password: OLD_HASH },
            data: {
                password: expect.any(String),
                sessionVersion: { increment: 1 },
            },
        }),
    );
    expect(withRenewedSession).toHaveBeenCalledWith(
        { userId: "u1", sessionVersion: 5 },
        expect.any(Function),
    );
    expect(updateSession).toHaveBeenCalledTimes(1);
    // Under the address as stored, which is what tokens are issued for.
    expect(db.verificationToken.deleteMany).toHaveBeenCalledWith({
        where: { identifier: "password-reset:Ada@b.co" },
    });
});

it("does not overwrite a password that was replaced meanwhile", async () => {
    // Only an error makes the database undo the deleted reset links.
    let isRolledBack = false;
    db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) =>
        Promise.resolve(run(db)).catch((error: unknown) => {
            isRolledBack = true;
            throw error;
        }),
    );
    db.user.updateManyAndReturn.mockResolvedValue([]);
    await expect(change()).resolves.toMatchObject({ code: "CONFLICT" });
    expect(isRolledBack).toBe(true);
    expect(updateSession).not.toHaveBeenCalled();
});

it("ends no session when the current password is wrong", async () => {
    await expect(change("wrong")).resolves.toMatchObject({
        code: "INVALID_PASSWORD",
    });
    expect(db.user.updateManyAndReturn).not.toHaveBeenCalled();
    expect(db.verificationToken.deleteMany).not.toHaveBeenCalled();
});

it("still reports success when only this browser's renewal fails", async () => {
    updateSession.mockRejectedValue(new Error("no cookies"));
    jest.spyOn(console, "error").mockImplementation(() => {});
    await expect(change()).resolves.toMatchObject({ success: true });
});
