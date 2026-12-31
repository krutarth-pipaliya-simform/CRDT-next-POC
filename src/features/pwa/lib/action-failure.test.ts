/**
 * @jest-environment jsdom
 */
import { reportCallFailure } from "@/lib/report-error";

import { describeCallFailure, settleAction } from "./action-failure";

jest.mock("@/lib/report-error", () => ({ reportCallFailure: jest.fn() }));

const text = {
    outcome: "the document was not created",
    check: "Look for it first.",
};
const options = { name: "[document] create", ...text };
const lost = () => new TypeError("Failed to fetch");
const outdated = () =>
    Object.assign(new Error("gone"), { name: "UnrecognizedActionError" });

const onLine = jest.spyOn(navigator, "onLine", "get");
beforeEach(() => {
    onLine.mockReturnValue(true);
    jest.mocked(reportCallFailure).mockClear();
});

describe("settleAction", () => {
    it("passes the action's own result through", async () => {
        const result = { success: true, data: 1 };
        await expect(
            settleAction(Promise.resolve(result), options),
        ).resolves.toBe(result);
    });

    it("says it did not happen when the browser was offline throughout", async () => {
        onLine.mockReturnValue(false);
        await expect(
            settleAction(Promise.reject(lost()), options),
        ).resolves.toEqual({
            success: false,
            error: "You are offline, so the document was not created. Try again when you are connected.",
        });
    });

    it("does not claim that when the connection dropped after sending", async () => {
        let fail: (error: Error) => void = () => {};
        const settled = settleAction(
            new Promise((_resolve, reject) => {
                fail = reject;
            }),
            options,
        );
        onLine.mockReturnValue(false);
        fail(lost());
        await expect(settled).resolves.toEqual({
            success: false,
            error: "The connection was lost, so we cannot tell whether this went through. Look for it first.",
        });
    });

    it.each([
        ["no answer while online", lost(), /^The connection was lost, so we/],
        [
            "an answer cut off midway",
            new Error("Connection closed."),
            /^The connection was lost, so we/,
        ],
        [
            "a server error",
            new Error("500"),
            /^There was a server problem, so we/,
        ],
    ])("says it cannot tell after %s", (_name, error, start) => {
        const message = describeCallFailure(error, false, text);
        expect(message).toMatch(start);
        expect(message).toContain("cannot tell");
        expect(message).toContain("Look for it first.");
        expect(message).not.toContain("not created");
    });

    it("asks to reload a page from before a deployment", () => {
        expect(describeCallFailure(outdated(), false, text)).toBe(
            "The app was updated, so the document was not created. Reload the page and try again.",
        );
        expect(
            describeCallFailure(outdated(), false, { ...text, hasText: true }),
        ).toMatch(/Copy your text, then reload the page and try again\.$/);
    });

    it("reports each action under its own name", async () => {
        const error = new Error("500");
        await settleAction(Promise.reject(error), options);
        await settleAction(Promise.reject(error), {
            ...options,
            name: "[document] delete",
        });
        expect(jest.mocked(reportCallFailure).mock.calls).toEqual([
            ["[document] create call failed", error],
            ["[document] delete call failed", error],
        ]);
    });

    it("adds what the action's own failure carries", async () => {
        await expect(
            settleAction(Promise.reject(lost()), {
                ...options,
                extra: { typed: "Ada" },
            }),
        ).resolves.toMatchObject({ success: false, typed: "Ada" });
    });

    it("lets Next.js redirects through", async () => {
        const redirect = Object.assign(new Error("NEXT_REDIRECT"), {
            digest: "NEXT_REDIRECT;push;/login;303;",
        });
        await expect(
            settleAction(Promise.reject(redirect), options),
        ).rejects.toBe(redirect);
    });
});
