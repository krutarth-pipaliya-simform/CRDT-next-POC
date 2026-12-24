import { reportCallFailure } from "@/lib/report-error";

import { settleAction } from "./action-failure";

jest.mock("@/lib/report-error", () => ({ reportCallFailure: jest.fn() }));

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
        expect(reportCallFailure).not.toHaveBeenCalled();
    });

    it("reports and explains anything else", async () => {
        await expect(
            settleAction(Promise.reject(new Error("500"))),
        ).resolves.toEqual({
            success: false,
            error: expect.stringContaining("server problem"),
        });
        expect(reportCallFailure).toHaveBeenCalledTimes(1);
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
