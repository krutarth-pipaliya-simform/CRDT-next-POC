/**
 * The collaboration server's monitoring (`server/src/config/sentry.ts`): the
 * real SDK, sending to a local listener in place of Sentry.
 */
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { signCollabTicket } from "@/lib/collab-token";

jest.mock("../../../server/src/config/env", () => ({
    envConfig: { collabSecret: "test-secret", nodeEnv: "production" },
}));

type Monitoring = typeof import("../../../server/src/config/sentry");

const ROOM = "ws:doc";
const { token: ticket } = signCollabTicket(
    { room: ROOM, userId: "ada", access: "read-write" },
    { secret: "test-secret" },
);
// Up here, because Sentry gets the source lines around a throw.
const EMAIL = "jane@corp.io";
const CONTENT = "My private paragraph";

const received: string[] = [];
let sentry: Server;
let collab: Server;
let monitoring: Monitoring;

const listen = (server: Server) =>
    new Promise<number>((resolve) =>
        server.listen(0, "127.0.0.1", () =>
            resolve((server.address() as AddressInfo).port),
        ),
    );

beforeAll(async () => {
    // y-websocket keeps a room, and its presence timer, after everyone left.
    const { setInterval: start } = globalThis;
    globalThis.setInterval = ((...args: Parameters<typeof start>) =>
        start(...args).unref()) as typeof start;

    sentry = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
            const body = Buffer.concat(chunks);
            received.push(
                (req.headers["content-encoding"] === "gzip"
                    ? gunzipSync(body)
                    : body
                ).toString(),
            );
            res.end("{}");
        });
    });
    process.env.COLLAB_SENTRY_DSN = `http://key@127.0.0.1:${await listen(sentry)}/1`;
    monitoring = await import("../../../server/src/config/sentry");

    const { initWebSocketService } =
        await import("../../../server/src/services/ws-service");
    collab = createServer();
    initWebSocketService(collab);
    await listen(collab);
});
afterAll(async () => {
    const { closeWebSocketService } =
        await import("../../../server/src/services/ws-service");
    await closeWebSocketService();
    collab.close();
    sentry.closeAllConnections();
    sentry.close();
});
beforeEach(() => {
    received.length = 0;
    jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const events = () => received.filter((body) => body.includes('"exception"'));

it("sends a handled failure without tickets, emails or content", async () => {
    const parse = () => JSON.parse(CONTENT);
    let cause: unknown;
    try {
        parse();
    } catch (error) {
        cause = error;
    }
    monitoring.reportError(
        "setup",
        new Error(`GET /${ROOM}?token=${ticket} for ${EMAIL} (${ticket})`, {
            cause,
        }),
    );
    monitoring.reportError("setup", { text: CONTENT });
    await monitoring.flushReports();

    expect(events()).toHaveLength(2);
    const sent = received.join("\n");
    expect(sent).toContain('"source":"setup"');
    expect(sent).toContain("[email]");
    expect(sent).toContain("([ticket])");
    for (const part of [...ticket.split("."), EMAIL, CONTENT.slice(0, 6)]) {
        expect(sent).not.toContain(part);
    }
});

it("sends a repeating failure a few times, not every time", async () => {
    for (let i = 0; i < 50; i++) {
        monitoring.reportError("repeating", new Error(`failure ${i}`));
    }
    await monitoring.flushReports();
    expect(events()).toHaveLength(5);
    expect(console.error).toHaveBeenCalledTimes(50);
});

describe("what a client can cause", () => {
    /** Opens a raw connection and hands it to `act` once `until` has passed. */
    function visit(
        token: string,
        act: (socket: ReturnType<typeof connect>) => void,
    ): Promise<string> {
        const { port } = collab.address() as AddressInfo;
        return new Promise((resolve) => {
            let answer = "";
            const socket = connect(port, "127.0.0.1", () =>
                socket.write(
                    `GET /${ROOM}?token=${token} HTTP/1.1\r\nHost: x\r\n` +
                        "Connection: Upgrade\r\nUpgrade: websocket\r\n" +
                        "Sec-WebSocket-Version: 13\r\n" +
                        `Sec-WebSocket-Key: ${btoa("0123456789abcdef")}\r\n\r\n`,
                ),
            );
            socket.once("data", (data) => {
                answer = data.toString("latin1").split("\r\n")[0];
                act(socket);
            });
            socket.on("data", () => {});
            socket.on("error", () => {});
            socket.on("close", () => resolve(answer));
        });
    }

    it("is not reported and does not stop the server", async () => {
        const refused = await visit("bad.ticket", () => {});
        expect(refused).toContain("401");
        const malformed = await visit(ticket, (socket) =>
            socket.write(Buffer.from([0xff, 0xff, 1, 2, 3, 4])),
        );
        expect(malformed).toContain("101");
        await visit(ticket, (socket) => socket.resetAndDestroy());

        expect(console.warn).toHaveBeenCalledWith(
            "[Collab WS] Connection error:",
            expect.stringContaining("Invalid WebSocket frame"),
        );
        await monitoring.flushReports();
        expect(events()).toEqual([]);
    });

    it("cannot keep or break a socket the server refuses", () => {
        const socket = Object.assign(new EventEmitter(), {
            end: jest.fn(),
            destroy: jest.fn(),
        });
        collab.emit("upgrade", { url: `/${ROOM}` }, socket, Buffer.alloc(0));
        expect(socket.end).toHaveBeenCalledWith(expect.stringContaining("401"));

        expect(socket.destroy).not.toHaveBeenCalled();
        socket.emit("finish");
        expect(socket.destroy).toHaveBeenCalledTimes(1);
        // Without a listener this throws, which ends the process.
        socket.emit("error", new Error("ECONNRESET"));
    });

    it("answers a malformed body with its 4xx, and reports only our own errors", async () => {
        const { handleHttpError } =
            await import("../../../server/src/services/http-error");

        const malformed = Object.assign(new SyntaxError("x"), { status: 400 });
        expect(handleHttpError(malformed)).toBe(400);
        await monitoring.flushReports();
        expect(events()).toEqual([]);

        expect(handleHttpError(new Error("handler broke"))).toBe(500);
        await monitoring.flushReports();
        expect(events()).toHaveLength(1);
    });
});

it("keeps the copied scrubber identical to the app's", () => {
    const read = (path: string) =>
        readFileSync(join(process.cwd(), path), "utf8");
    const copy = read("server/src/config/sentry-scrub.ts");
    expect(copy.slice(copy.indexOf("import type"))).toBe(
        read("src/lib/sentry-scrub.ts").replace(
            '"@sentry/nextjs"',
            '"@sentry/node"',
        ),
    );
});
