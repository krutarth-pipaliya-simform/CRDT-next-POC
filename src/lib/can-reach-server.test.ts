/**
 * @jest-environment jsdom
 */
import { canReachServer, PING_URL } from "@/lib/can-reach-server";

const mockFetch = jest.fn();
let onLine: jest.SpyInstance;

beforeEach(() => {
    Object.defineProperty(window, "fetch", {
        configurable: true,
        value: mockFetch,
    });
    mockFetch.mockReset();
    onLine = jest.spyOn(navigator, "onLine", "get").mockReturnValue(true);
});
afterEach(() => {
    onLine.mockRestore();
    jest.useRealTimers();
});

describe("canReachServer", () => {
    it("asks the server, never a cache, and does not follow a login redirect", async () => {
        mockFetch.mockResolvedValue({ ok: true });
        await expect(canReachServer()).resolves.toBe(true);
        expect(mockFetch).toHaveBeenCalledWith(
            PING_URL,
            expect.objectContaining({ cache: "no-store", redirect: "manual" }),
        );
    });

    it("says no to an error or an unfollowed redirect", async () => {
        mockFetch.mockResolvedValue({ ok: false });
        await expect(canReachServer()).resolves.toBe(false);
    });

    it("says no when the request fails", async () => {
        mockFetch.mockRejectedValue(new TypeError("Failed to fetch"));
        await expect(canReachServer()).resolves.toBe(false);
    });

    it("does not ask at all while the browser is offline", async () => {
        onLine.mockReturnValue(false);
        await expect(canReachServer()).resolves.toBe(false);
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it("gives up on a server that does not answer", async () => {
        jest.useFakeTimers();
        mockFetch.mockImplementation(
            (_url: string, { signal }: { signal: AbortSignal }) =>
                new Promise((_resolve, reject) => {
                    signal.addEventListener("abort", () =>
                        reject(new Error("aborted")),
                    );
                }),
        );
        const answer = canReachServer();
        await jest.advanceTimersByTimeAsync(5_000);
        await expect(answer).resolves.toBe(false);
    });
});
