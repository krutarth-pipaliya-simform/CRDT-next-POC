import { captureException } from "@sentry/nextjs";

import {
    REPEAT_INTERVAL_MS,
    reportBoundaryError,
    reportCallFailure,
    reportError,
} from "@/lib/report-error";

jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));

const capture = jest.mocked(captureException);

beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
    jest.restoreAllMocks();
});

describe("reportError", () => {
    it("logs and captures with the label as a tag", () => {
        const error = new Error("boom");
        reportError("[Thing] failed", error);

        expect(console.error).toHaveBeenCalledWith("[Thing] failed", error);
        expect(capture).toHaveBeenCalledWith(error, {
            tags: { source: "[Thing] failed" },
            extra: undefined,
        });
    });

    it("adds the workspace tag and extra details when given", () => {
        reportError("x", "e", { workspaceId: "w1", extra: { id: 1 } });

        expect(capture).toHaveBeenCalledWith("e", {
            tags: { source: "x", workspace_id: "w1" },
            extra: { id: 1 },
        });
    });

    it("never throws when Sentry itself throws", () => {
        capture.mockImplementationOnce(() => {
            throw new Error("sentry down");
        });
        expect(() => reportError("x", new Error("e"))).not.toThrow();
    });
});

describe("reportError with a throttle key", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it("sends one event per key and interval, but logs every failure", () => {
        const fail = (throttleKey: string) =>
            reportError("x", new Error("e"), { throttleKey });

        fail("a");
        fail("a");
        fail("b");
        expect(capture).toHaveBeenCalledTimes(2);
        expect(console.error).toHaveBeenCalledTimes(3);

        jest.advanceTimersByTime(REPEAT_INTERVAL_MS);
        fail("a");
        expect(capture).toHaveBeenCalledTimes(3);
    });

    it("does not let one kind of failure hide another", () => {
        const fail = (code: string) =>
            reportError("x", Object.assign(new Error("e"), { code }), {
                throttleKey: "kinds",
            });
        fail("EACCES");
        fail("EIO");
        fail("EIO");
        expect(capture).toHaveBeenCalledTimes(2);
    });

    it("forgets the oldest key rather than growing forever", () => {
        const fail = (throttleKey: string) =>
            reportError("x", "e", { throttleKey });
        fail("oldest");
        for (let i = 0; i < 1000; i += 1) fail(`k${i}`);
        capture.mockClear();

        fail("k999");
        expect(capture).not.toHaveBeenCalled();
        fail("oldest");
        expect(capture).toHaveBeenCalledTimes(1);
    });
});

describe("reportCallFailure", () => {
    const online = jest.fn();

    beforeEach(() => {
        online.mockReturnValue(true);
        Object.defineProperty(navigator, "onLine", {
            configurable: true,
            get: online,
        });
        jest.spyOn(console, "warn").mockImplementation(() => {});
    });
    afterEach(() => Reflect.deleteProperty(navigator, "onLine"));

    it("sends a retried failure once", () => {
        reportCallFailure("retried", new Error("bad answer"));
        reportCallFailure("retried", new Error("bad answer"));
        expect(capture).toHaveBeenCalledTimes(1);
    });

    it.each([
        ["a lost connection", new TypeError("Failed to fetch")],
        ["a cut-off answer", new Error("Connection closed.")],
        [
            "an error the server already captured",
            Object.assign(new Error("s"), { digest: "123" }),
        ],
        [
            "an action of an earlier deployment",
            Object.assign(new Error("s"), { name: "UnrecognizedActionError" }),
        ],
    ])("sends nothing for %s", (name, error) => {
        reportCallFailure(name, error);
        expect(capture).not.toHaveBeenCalled();
    });

    it("sends nothing while offline", () => {
        online.mockReturnValue(false);
        reportCallFailure("offline", new Error("bad answer"));
        expect(capture).not.toHaveBeenCalled();
    });
});

describe("reportBoundaryError", () => {
    it("skips a lost connection", () => {
        reportBoundaryError(new TypeError("Failed to fetch"), "b");
        expect(capture).not.toHaveBeenCalled();
    });

    it("skips server errors that carry a digest", () => {
        reportBoundaryError(
            Object.assign(new Error("s"), { digest: "d" }),
            "b",
        );
        expect(capture).not.toHaveBeenCalled();
    });

    it("captures browser errors once", () => {
        const error = new Error("client");
        reportBoundaryError(error, "global-error");
        expect(capture).toHaveBeenCalledWith(error, {
            tags: { source: "global-error" },
        });
    });

    it("swallows a Sentry failure", () => {
        capture.mockImplementationOnce(() => {
            throw new Error("sentry down");
        });
        expect(() => reportBoundaryError(new Error("e"), "b")).not.toThrow();
    });
});
