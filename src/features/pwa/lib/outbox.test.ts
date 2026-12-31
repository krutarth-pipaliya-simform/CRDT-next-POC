/**
 * @jest-environment jsdom
 */
import {
    createFakeIndexedDb,
    type FakeIndexedDb,
} from "@/test/fake-indexed-db";

import { OUTBOX_STORE, PWA_DB_NAME } from "./constants";
import {
    discardOutboxTask,
    listOutboxTasks,
    queueTask,
    subscribeToOutbox,
    retryRefusedTask,
    takeUnreportedRefusals,
} from "./outbox";

const KEY = "3f0c2a52-6a0b-4e3e-9d0a-0f6f1c1f7a11";
const OTHER_KEY = "7b1d9c1e-2f44-4b4b-8a57-55a4b5b2d0c2";
let fake: FakeIndexedDb;

beforeAll(() => {
    // jsdom has no structured clone; the entries are plain JSON.
    globalThis.structuredClone ??= (value) =>
        value === undefined ? value : JSON.parse(JSON.stringify(value));
});

beforeEach(() => {
    fake = createFakeIndexedDb();
    Object.defineProperty(globalThis, "indexedDB", {
        value: fake,
        configurable: true,
    });
});

function queue(userId = "a", clientKey = KEY, workspaceId = "w1") {
    return queueTask(userId, { workspaceId, title: " Plan ", clientKey });
}

describe("queueTask", () => {
    it("keeps the task as the server would read it, tagged with its author", async () => {
        const result = await queue();
        expect(result).toEqual({
            success: true,
            data: expect.objectContaining({
                key: KEY,
                userId: "a",
                workspaceId: "w1",
                status: "pending",
                task: expect.objectContaining({
                    title: "Plan",
                    status: "TODO",
                    priority: "MEDIUM",
                }),
            }),
        });
        expect(await listOutboxTasks("a", "w1")).toHaveLength(1);
    });

    it("refuses what the server would refuse, without keeping it", async () => {
        const result = await queueTask("a", {
            workspaceId: "w1",
            title: "  ",
            clientKey: KEY,
        });
        expect(result).toEqual({ success: false, error: "Title is required" });
        expect(await listOutboxTasks("a", "w1")).toEqual([]);
    });

    it("says so when the browser cannot store it", async () => {
        fake.failOpen();
        expect(await queue()).toEqual({
            success: false,
            error: expect.stringContaining("could not keep"),
        });
    });
});

describe("listOutboxTasks", () => {
    it("shows only this person's tasks in this workspace, oldest first", async () => {
        await queue("a", KEY);
        await queue("b", OTHER_KEY);
        fake.seed(PWA_DB_NAME, OUTBOX_STORE, {
            key: "older",
            userId: "a",
            workspaceId: "w1",
            createdAt: 1,
            status: "pending",
        });
        fake.seed(PWA_DB_NAME, OUTBOX_STORE, {
            key: "elsewhere",
            userId: "a",
            workspaceId: "w2",
            createdAt: 1,
            status: "pending",
        });
        const keys = (await listOutboxTasks("a", "w1")).map((e) => e.key);
        expect(keys).toEqual(["older", KEY]);
    });
});

it("lists every workspace when none is named", async () => {
    await queue("a", KEY, "w1");
    await queue("a", OTHER_KEY, "w2");
    expect(await listOutboxTasks("a")).toHaveLength(2);
});

describe("refused tasks", () => {
    function refuse(userId: string) {
        fake.seed(PWA_DB_NAME, OUTBOX_STORE, {
            key: `refused-${userId}`,
            userId,
            workspaceId: "w1",
            task: { title: "Plan", description: "A long text" },
            createdAt: 1,
            status: "rejected",
            error: "Not allowed",
            attempts: 10,
        });
    }

    it("are reported once, to their author, and kept with their text", async () => {
        await queue();
        refuse("a");
        refuse("b");
        const taken = await takeUnreportedRefusals("a");
        expect(taken.map((e) => e.key)).toEqual(["refused-a"]);
        expect(await takeUnreportedRefusals("a")).toEqual([]);

        const listed = await listOutboxTasks("a", "w1");
        expect(listed[0]).toMatchObject({
            key: "refused-a",
            status: "rejected",
            error: "Not allowed",
            task: { description: "A long text" },
        });
        expect(await takeUnreportedRefusals("b")).toHaveLength(1);
    });

    it("start over when retried", async () => {
        await queue();
        refuse("a");
        await takeUnreportedRefusals("a");
        await retryRefusedTask("refused-a");
        const [entry] = await listOutboxTasks("a", "w1");
        expect(entry).toMatchObject({
            key: "refused-a",
            status: "pending",
            attempts: 0,
            reported: false,
        });
        expect(entry).not.toHaveProperty("error");
    });

    it("cannot be brought back once discarded", async () => {
        await queue();
        await discardOutboxTask(KEY);
        await retryRefusedTask(KEY);
        expect(await listOutboxTasks("a")).toEqual([]);
    });
});

describe("subscribeToOutbox", () => {
    it("hears local changes and the worker's, until unsubscribed", async () => {
        const workers = new EventTarget();
        Object.defineProperty(navigator, "serviceWorker", {
            value: workers,
            configurable: true,
        });
        const listener = jest.fn();
        const unsubscribe = subscribeToOutbox(listener);

        await queue();
        await discardOutboxTask(KEY);
        expect(listener).toHaveBeenCalledTimes(2);
        expect(await listOutboxTasks("a", "w1")).toEqual([]);

        const say = (type: string) =>
            workers.dispatchEvent(
                new MessageEvent("message", { data: { type } }),
            );
        say("OUTBOX_CHANGED");
        say("SOMETHING_ELSE");
        expect(listener).toHaveBeenCalledTimes(3);

        unsubscribe();
        say("OUTBOX_CHANGED");
        await queue();
        expect(listener).toHaveBeenCalledTimes(3);
    });
});
