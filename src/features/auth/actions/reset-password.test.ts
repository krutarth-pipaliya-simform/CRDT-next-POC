import { resetPasswordAction } from "@/features/auth/actions/reset-password";
import { consumePasswordResetToken } from "@/features/auth/lib/password-reset-tokens";
import { signInAs, signOut, signOutSession } from "@/test/mock-auth";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/password-reset-tokens", () => ({
    consumePasswordResetToken: jest.fn(),
}));

function reset() {
    const data = new FormData();
    data.set("token", "a".repeat(64));
    data.set("password", "new-password-1");
    data.set("confirmPassword", "new-password-1");
    return resetPasswordAction(null, data);
}

beforeEach(() => {
    signOut.mockReset();
    jest.mocked(consumePasswordResetToken).mockResolvedValue({
        success: true,
        userId: "u1",
    });
});

it("signs this browser out when it was signed in to that account", async () => {
    signInAs("u1");
    await expect(reset()).resolves.toMatchObject({ success: true });
    expect(signOut).toHaveBeenCalledWith({ redirect: false });
});

it.each([
    ["nobody", signOutSession],
    ["someone else", () => signInAs("u2")],
])("leaves a browser with %s signed in alone", async (_who, arrange) => {
    arrange();
    await expect(reset()).resolves.toMatchObject({ success: true });
    expect(signOut).not.toHaveBeenCalled();
});
