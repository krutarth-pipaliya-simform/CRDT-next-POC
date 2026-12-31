import { createRetrier } from "@/lib/retrier";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

const wait = (ms: number) => jest.advanceTimersByTimeAsync(ms);

describe("createRetrier", () => {
    it("retries with a growing, capped wait until the attempt succeeds", async () => {
        const attempt = jest.fn().mockResolvedValue(false);
        const { run } = createRetrier(attempt, {
            initialDelayMs: 100,
            maxDelayMs: 300,
        });
        run();
        await wait(0);
        expect(attempt).toHaveBeenCalledTimes(1);
        await wait(100);
        expect(attempt).toHaveBeenCalledTimes(2);
        await wait(199);
        expect(attempt).toHaveBeenCalledTimes(2);
        await wait(1);
        expect(attempt).toHaveBeenCalledTimes(3);
        attempt.mockResolvedValue(true);
        await wait(300);
        expect(attempt).toHaveBeenCalledTimes(4);
        await wait(10_000);
        expect(attempt).toHaveBeenCalledTimes(4);
    });

    it("treats a rejection as a failure", async () => {
        const attempt = jest
            .fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValue(true);
        createRetrier(attempt, { initialDelayMs: 100 }).run();
        await wait(100);
        expect(attempt).toHaveBeenCalledTimes(2);
    });

    it("never runs two attempts at once; asking again repeats it after", async () => {
        const finish: Array<(done: boolean) => void> = [];
        const attempt = jest.fn(
            () => new Promise<boolean>((resolve) => finish.push(resolve)),
        );
        const { run } = createRetrier(attempt);
        run();
        run();
        run();
        expect(attempt).toHaveBeenCalledTimes(1);
        finish[0]?.(true);
        await wait(0);
        expect(attempt).toHaveBeenCalledTimes(2);
        finish[1]?.(true);
        await wait(120_000);
        expect(attempt).toHaveBeenCalledTimes(2);
    });

    it("nudges only owed work, ahead of its timer", async () => {
        const attempt = jest.fn().mockResolvedValue(true);
        const { arm, nudge } = createRetrier(attempt, { initialDelayMs: 100 });
        nudge();
        expect(attempt).not.toHaveBeenCalled();
        arm();
        nudge();
        await wait(1_000);
        expect(attempt).toHaveBeenCalledTimes(1);
    });

    it("stops when disposed", async () => {
        const attempt = jest.fn().mockResolvedValue(false);
        const { arm, run, dispose } = createRetrier(attempt);
        arm();
        dispose();
        run();
        await wait(120_000);
        expect(attempt).not.toHaveBeenCalled();
    });
});
