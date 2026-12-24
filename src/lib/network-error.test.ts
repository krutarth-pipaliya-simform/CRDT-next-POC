import { isCutOffResponse, isNetworkError } from "@/lib/network-error";

describe("isNetworkError", () => {
    it.each([
        "Failed to fetch",
        "NetworkError when attempting to fetch resource.",
        "Load failed",
        "Failed to register a ServiceWorker for scope ('https://app.test/') with script ('https://app.test/sw.js'): An unknown error occurred when fetching the script.",
    ])("recognises %s", (message) => {
        expect(isNetworkError(new TypeError(message))).toBe(true);
    });

    it("does not mistake bugs or server errors for it", () => {
        expect(isNetworkError(new TypeError("x is not a function"))).toBe(
            false,
        );
        expect(isNetworkError(new Error("Failed to fetch"))).toBe(false);
        expect(
            isNetworkError(
                new TypeError(
                    "Failed to register a ServiceWorker: A bad HTTP response code (404) was received when fetching the script.",
                ),
            ),
        ).toBe(false);
    });
});

it("recognises an answer that was cut off", () => {
    expect(isCutOffResponse(new Error("Connection closed."))).toBe(true);
    expect(isCutOffResponse(new TypeError("network error"))).toBe(true);
    expect(isCutOffResponse(new Error("boom"))).toBe(false);
});
