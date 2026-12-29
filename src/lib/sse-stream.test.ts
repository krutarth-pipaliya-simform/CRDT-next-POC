import {
    createSseResponse,
    formatSseEvent,
    type SseChannel,
} from "@/lib/sse-stream";

const decoder = new TextDecoder();

async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>) {
    const { value, done } = await reader.read();
    return done ? null : decoder.decode(value);
}

describe("formatSseEvent", () => {
    it("writes one named event with a JSON data line", () => {
        expect(formatSseEvent("ready", { a: 1 })).toBe(
            'event: ready\ndata: {"a":1}\n\n',
        );
    });
});

describe("createSseResponse", () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    function open(
        overrides: Partial<Parameters<typeof createSseResponse>[0]> = {},
    ) {
        const controller = new AbortController();
        const unsubscribe = jest.fn();
        let channel: SseChannel | null = null;
        const response = createSseResponse({
            signal: controller.signal,
            ready: { ok: true },
            subscribe: (c) => {
                channel = c;
                return unsubscribe;
            },
            heartbeatMs: 1000,
            ...overrides,
        });
        return {
            response,
            controller,
            unsubscribe,
            channel: () => channel!,
            reader: response.body!.getReader(),
        };
    }

    it("sends SSE headers and an opening ready frame", async () => {
        const { response, reader } = open();
        expect(response.headers.get("Content-Type")).toContain(
            "text/event-stream",
        );
        // A kept connection would hold up a stopping server.
        expect(response.headers.get("Connection")).toBe("close");
        expect(await readChunk(reader)).toBe(
            formatSseEvent("ready", { ok: true }),
        );
    });

    it("forwards what the source sends", async () => {
        const { reader, channel } = open();
        await readChunk(reader);
        channel().send("notification", { id: "n1" });
        expect(await readChunk(reader)).toBe(
            formatSseEvent("notification", { id: "n1" }),
        );
    });

    it("writes heartbeats and runs onHeartbeat", async () => {
        const onHeartbeat = jest.fn();
        const { reader } = open({ onHeartbeat });
        await readChunk(reader);
        jest.advanceTimersByTime(1000);
        expect(await readChunk(reader)).toMatch(/^: heartbeat \d+\n\n$/);
        expect(onHeartbeat).toHaveBeenCalledTimes(1);
    });

    it("ends with a renew frame at its maximum age", async () => {
        const { reader, unsubscribe } = open({
            heartbeatMs: 10_000_000,
            maxAgeMs: 5000,
        });
        await readChunk(reader);
        jest.advanceTimersByTime(4999);
        expect(unsubscribe).not.toHaveBeenCalled();
        jest.advanceTimersByTime(1);
        expect(await readChunk(reader)).toBe(formatSseEvent("renew", {}));
        expect(await readChunk(reader)).toBeNull();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("tears down once when the request aborts", async () => {
        const onHeartbeat = jest.fn();
        const { reader, controller, unsubscribe } = open({ onHeartbeat });
        await readChunk(reader);
        controller.abort();
        controller.abort();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
        expect(await readChunk(reader)).toBeNull();
        jest.advanceTimersByTime(5000);
        expect(onHeartbeat).not.toHaveBeenCalled();
    });

    describe("when the server is asked to stop", () => {
        const before = globalThis.sseOpenStreams;
        let once: jest.SpyInstance;
        beforeEach(() => {
            globalThis.sseOpenStreams = undefined;
            once = jest.spyOn(process, "once").mockReturnThis();
        });
        afterEach(() => {
            globalThis.sseOpenStreams = before;
            once.mockRestore();
        });
        /** What the process would run on SIGTERM. */
        const stop = () => {
            expect(once).toHaveBeenCalledTimes(1);
            expect(once.mock.calls[0][0]).toBe("SIGTERM");
            once.mock.calls[0][1]();
        };

        it("ends every open stream", async () => {
            const streams = [open(), open()];
            for (const { reader } of streams) await readChunk(reader);

            stop();

            for (const { reader, unsubscribe } of streams) {
                expect(await readChunk(reader)).toBeNull();
                expect(unsubscribe).toHaveBeenCalledTimes(1);
            }
        });

        it("opens no more, also when none was open at that moment", async () => {
            const { reader, controller } = open();
            await readChunk(reader);
            controller.abort();

            stop();

            const late = open();
            expect(await readChunk(late.reader)).toBeNull();
            expect(late.channel()).toBeNull();
        });
    });

    it("tears down when the reader cancels without an abort", async () => {
        const onHeartbeat = jest.fn();
        const { reader, unsubscribe } = open({ onHeartbeat });
        await readChunk(reader);
        await reader.cancel();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(5000);
        expect(onHeartbeat).not.toHaveBeenCalled();
    });

    it("delivers a frame sent from onHeartbeat before closing (revocation)", async () => {
        const { reader, unsubscribe } = open({
            onHeartbeat: (channel) => {
                channel.send("revoked", { id: "w1" });
                channel.close();
            },
        });
        await readChunk(reader);
        jest.advanceTimersByTime(1000);
        expect(await readChunk(reader)).toMatch(/^: heartbeat/);
        expect(await readChunk(reader)).toBe(
            formatSseEvent("revoked", { id: "w1" }),
        );
        expect(await readChunk(reader)).toBeNull();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it("ignores sends that arrive after the stream closed", async () => {
        const { reader, channel, controller } = open();
        await readChunk(reader);
        controller.abort();
        expect(() => channel().send("late", {})).not.toThrow();
        expect(await readChunk(reader)).toBeNull();
    });

    it("tears down when the source closes the channel", async () => {
        const { reader, unsubscribe, channel } = open();
        await readChunk(reader);
        channel().send("revoked", {});
        channel().close();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
        expect(await readChunk(reader)).toBe(formatSseEvent("revoked", {}));
        expect(await readChunk(reader)).toBeNull();
    });

    it("never subscribes when the request is already aborted", () => {
        const controller = new AbortController();
        controller.abort();
        const subscribe = jest.fn(() => jest.fn());
        createSseResponse({
            signal: controller.signal,
            ready: {},
            subscribe,
        });
        expect(subscribe).not.toHaveBeenCalled();
    });

    it("unsubscribes at once when subscribe closes the channel itself", () => {
        const unsubscribe = jest.fn();
        createSseResponse({
            signal: new AbortController().signal,
            ready: {},
            subscribe: (channel) => {
                channel.close();
                return unsubscribe;
            },
        });
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    describe("catchUp", () => {
        beforeEach(() => jest.spyOn(console, "error").mockImplementation());
        afterEach(() => jest.restoreAllMocks());

        it("sends the snapshot first and holds live frames until it is sent", async () => {
            let finishRead = () => {};
            const read = new Promise<void>((resolve) => {
                finishRead = resolve;
            });
            const { reader, channel } = open({
                catchUp: async (direct) => {
                    await read;
                    direct.send("snapshot", { ids: ["n1"] });
                },
            });
            expect(await readChunk(reader)).toMatch(/^event: ready/);

            channel().send("notification", { id: "n2" });
            finishRead();

            expect(await readChunk(reader)).toBe(
                formatSseEvent("snapshot", { ids: ["n1"] }),
            );
            expect(await readChunk(reader)).toBe(
                formatSseEvent("notification", { id: "n2" }),
            );
            channel().send("notification", { id: "n3" });
            expect(await readChunk(reader)).toBe(
                formatSseEvent("notification", { id: "n3" }),
            );
        });

        it("closes the stream when the read fails, so the client asks again", async () => {
            const { reader, unsubscribe } = open({
                catchUp: () => Promise.reject(new Error("db down")),
            });
            expect(await readChunk(reader)).toMatch(/^event: ready/);
            expect(await readChunk(reader)).toBeNull();
            expect(unsubscribe).toHaveBeenCalledTimes(1);
        });

        it("writes nothing when the client left during the read", async () => {
            let finishRead = () => {};
            const read = new Promise<void>((resolve) => {
                finishRead = resolve;
            });
            const { reader, controller, channel } = open({
                catchUp: async (direct) => {
                    await read;
                    direct.send("snapshot", {});
                },
            });
            await readChunk(reader);
            channel().send("notification", {});
            controller.abort();
            finishRead();
            expect(await readChunk(reader)).toBeNull();
        });
    });
});
