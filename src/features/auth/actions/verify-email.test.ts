import { verifyEmailAction } from "@/features/auth/actions/verify-email";
import { verifyToken } from "@/features/auth/lib/tokens";
import { reportError } from "@/lib/report-error";

jest.mock("@/features/auth/lib/tokens", () => ({ verifyToken: jest.fn() }));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

const token = "a".repeat(64);

function verify(fields: Record<string, string> = {}) {
    const data = new FormData();
    for (const [key, value] of Object.entries({
        token,
        password: "password-1",
        ...fields,
    })) {
        data.set(key, value);
    }
    return verifyEmailAction(null, data);
}

it("verifies with the link and the password", async () => {
    jest.mocked(verifyToken).mockResolvedValue({ success: true });
    await expect(verify()).resolves.toEqual({ success: true });
    expect(verifyToken).toHaveBeenCalledWith(token, "password-1");
});

it.each([
    [{ password: "" }, "Password is required"],
    [{ token: "../nope" }, "Invalid verification link"],
])("looks nothing up for %j", async (fields, error) => {
    await expect(verify(fields)).resolves.toEqual({ success: false, error });
    expect(verifyToken).not.toHaveBeenCalled();
});

it("says that the password is wrong", async () => {
    jest.mocked(verifyToken).mockResolvedValue({
        success: false,
        reason: "wrong-password",
    });
    await expect(verify()).resolves.toEqual({
        success: false,
        error: "That is not the password of this account.",
        field: "password",
    });
});

it("reports a failure without its details", async () => {
    jest.mocked(verifyToken).mockRejectedValue(new Error("secret host"));
    await expect(verify()).resolves.toEqual({
        success: false,
        error: "We could not verify your email address. Try again.",
    });
    expect(reportError).toHaveBeenCalled();
});
