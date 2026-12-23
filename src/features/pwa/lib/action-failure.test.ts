import { isNetworkError, settleAction } from "./action-failure";

describe("isNetworkError", () => {
    it.each([
        "Failed to fetch",
        "NetworkError when attempting to fetch resource.",
        "Load failed",
    ])("recognises %s", (message) => {
        expect(isNetworkError(new TypeError(message))).toBe(true);
    });

    it("does not mistake bugs or server errors for it", () => {
        expect(isNetworkError(new TypeError("x is not a function"))).toBe(
            false,
        );
        expect(isNetworkError(new Error("Failed to fetch"))).toBe(false);
    });
});

describe("settleAction", () => {
    it("passes the action's own result through", async () => {
        const result = { success: true, data: 1 };
        await expect(settleAction(Promise.resolve(result))).resolves.toBe(
            result,
        );
    });

    it("explains a lost connection", async () => {
        const call = Promise.reject(new TypeError("Failed to fetch"));
        await expect(settleAction(call)).resolves.toEqual({
            success: false,
            error: expect.stringContaining("offline"),
        });
    });

    it("logs and explains anything else", async () => {
        const log = jest.spyOn(console, "error").mockImplementation(() => {});
        await expect(
            settleAction(Promise.reject(new Error("500"))),
        ).resolves.toEqual({
            success: false,
            error: expect.stringContaining("server problem"),
        });
        expect(log).toHaveBeenCalled();
        log.mockRestore();
    });

    it("lets Next.js redirects through", async () => {
        const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
            digest: "NEXT_REDIRECT;push;/login;303;",
        });
        await expect(settleAction(Promise.reject(redirect))).rejects.toBe(
            redirect,
        );
    });
});
