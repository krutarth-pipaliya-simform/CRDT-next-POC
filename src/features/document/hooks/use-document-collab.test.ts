/**
 * @jest-environment jsdom
 */
import { captureException } from "@sentry/nextjs";
import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import {
    Awareness,
    applyAwarenessUpdate,
    encodeAwarenessUpdate,
} from "y-protocols/awareness";
import { toast } from "sonner";
import * as Y from "yjs";

import { useCollabTicketRenewal } from "@/features/collab/hooks/use-collab-ticket-renewal";

import { getMissingUpdateAction } from "../actions/get-missing-update";
import { saveDocumentAction } from "../actions/save-document";
import { readDocumentTitle, writeDocumentTitle } from "../lib/document-title";
import { useDocumentCollab } from "./use-document-collab";

jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));
jest.mock("sonner", () => ({ toast: { success: jest.fn() } }));
jest.mock("../actions/get-missing-update", () => ({
    getMissingUpdateAction: jest.fn(),
}));
jest.mock("../actions/save-document", () => ({
    saveDocumentAction: jest.fn(),
}));
jest.mock("@/features/collab/hooks/use-collab-ticket-renewal", () => ({
    useCollabTicketRenewal: jest.fn(),
}));

/** The provider's surface the hook uses: a real awareness, no socket. */
class FakeProvider {
    static last: FakeProvider;
    awareness: Awareness;
    wsconnected = false;
    synced = false;
    private listeners = new Map<string, Set<(arg: unknown) => void>>();

    constructor(
        _url: string,
        _room: string,
        readonly doc: Y.Doc,
    ) {
        this.awareness = new Awareness(doc);
        FakeProvider.last = this;
    }
    on(name: string, listener: (arg: unknown) => void) {
        const set = this.listeners.get(name) ?? new Set();
        this.listeners.set(name, set.add(listener));
    }
    off(name: string, listener: (arg: unknown) => void) {
        this.listeners.get(name)?.delete(listener);
    }
    emit(name: string, arg: unknown) {
        this.listeners.get(name)?.forEach((listener) => listener(arg));
    }
    connect = jest.fn();
    disconnect = jest.fn(() => this.drop());
    destroy = jest.fn();
    open() {
        this.wsconnected = true;
        this.emit("status", { status: "connected" });
    }
    sync() {
        this.synced = true;
        this.emit("sync", true);
    }
    drop() {
        this.wsconnected = false;
        this.synced = false;
        this.emit("status", { status: "disconnected" });
    }
}
class FakeIndexeddb {
    static last: FakeIndexeddb;
    constructor(
        readonly name: string,
        readonly doc: Y.Doc,
    ) {
        FakeIndexeddb.last = this;
    }
    /** Loads what the browser had stored, as y-indexeddb does. */
    load(update: Uint8Array) {
        Y.transact(
            this.doc,
            () => Y.applyUpdate(this.doc, update),
            this,
            false,
        );
    }
    destroy() {}
}
jest.mock("y-websocket", () => ({
    get WebsocketProvider() {
        return FakeProvider;
    },
}));
jest.mock("y-indexeddb", () => ({
    get IndexeddbPersistence() {
        return FakeIndexeddb;
    },
}));

const mockSave = jest.mocked(saveDocumentAction);
const mockMissing = jest.mocked(getMissingUpdateAction);
const SAVED = {
    success: true as const,
    data: { id: "d1", updatedAt: new Date(0) },
};

/** The page is left. */
let leave: () => void;
/** The page refreshed after this person changed their name. */
let refreshAs: (name: string) => void;

function render(initial?: Y.Doc, canEdit = true, strict = false) {
    const props = {
        documentId: "d1",
        workspaceId: "w1",
        initialTitle: "Plan",
        initialContentBase64: initial
            ? Buffer.from(Y.encodeStateAsUpdate(initial)).toString("base64")
            : null,
        collabTicket: {
            token: "t",
            userId: "u1",
            lifetimeMs: 1000,
            readOnly: false,
        },
        canEdit,
    };
    const { result, rerender, unmount } = renderHook(
        (name: string) =>
            useDocumentCollab({ ...props, currentUser: { id: "u1", name } }),
        {
            initialProps: "Ada",
            wrapper: strict ? StrictMode : undefined,
        },
    );
    refreshAs = rerender;
    leave = unmount;
    return result;
}
type Hook = ReturnType<typeof render>;

const type = (hook: Hook, text: string) =>
    act(() => hook.current.ydoc.getText("default").insert(0, text));
const wait = (ms: number) =>
    act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
    });
const connect = () =>
    act(async () => {
        FakeProvider.last.open();
        FakeProvider.last.sync();
    });
function lastSavedDoc(): Y.Doc {
    const { contentBase64 } = mockSave.mock.lastCall?.[0] as {
        contentBase64: string;
    };
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(contentBase64, "base64"));
    return doc;
}

beforeEach(() => {
    jest.useFakeTimers();
    mockSave.mockReset().mockResolvedValue(SAVED);
    mockMissing.mockReset().mockResolvedValue(null);
});
afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
});

describe("useDocumentCollab title", () => {
    it("shows a teammate's rename and does not send the old title back", async () => {
        const hook = render();
        await connect();
        const peer = new Y.Doc();
        writeDocumentTitle(peer, "Roadmap");
        act(() =>
            Y.applyUpdate(
                hook.current.ydoc,
                Y.encodeStateAsUpdate(peer),
                FakeProvider.last,
            ),
        );
        expect(hook.current.title).toBe("Roadmap");

        type(hook, "x");
        await wait(5000);
        expect(mockSave.mock.lastCall?.[0]).not.toHaveProperty("title");
        expect(readDocumentTitle(lastSavedDoc())).toBe("Roadmap");
    });

    it("saves no title until somebody renames, then the new one", async () => {
        const hook = render();
        await connect();
        type(hook, "x");
        await wait(5000);
        expect(readDocumentTitle(lastSavedDoc())).toBeNull();

        act(() => hook.current.setTitle("Roadmap "));
        expect(hook.current.title).toBe("Roadmap");
        await wait(5000);
        expect(readDocumentTitle(lastSavedDoc())).toBe("Roadmap");
    });
});

describe("useDocumentCollab saving", () => {
    it("is offline, not failed, while offline, and saves after the sync", async () => {
        const hook = render();
        await connect();
        act(() => FakeProvider.last.drop());
        mockSave.mockRejectedValue(new TypeError("Failed to fetch"));
        type(hook, "offline text");
        await wait(11_000);
        expect(mockSave).toHaveBeenCalled();
        expect(hook.current.saveState).toBe("offline");
        expect(captureException).not.toHaveBeenCalled();

        mockSave.mockReset().mockResolvedValue(SAVED);
        act(() => FakeProvider.last.open());
        // One autosave tick passes before the sync completes.
        await wait(5000);
        expect(mockSave).not.toHaveBeenCalled();
        expect(hook.current.saveState).toBe("offline");

        await act(async () => FakeProvider.last.sync());
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(hook.current.saveState).toBe("saved");
    });

    it("still saves if a reconnect never syncs", async () => {
        const hook = render();
        act(() => FakeProvider.last.open());
        type(hook, "x");
        await wait(10_000);
        expect(mockSave).toHaveBeenCalledTimes(1);
    });

    it("reports a request that fails while connected, with the reason", async () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        const hook = render();
        await connect();
        mockSave
            .mockRejectedValueOnce(new Error("boom"))
            .mockRejectedValueOnce(new Error("boom"));
        type(hook, "x");
        await wait(5000);
        await wait(5000);
        expect(mockSave).toHaveBeenCalledTimes(2);
        expect(captureException).toHaveBeenCalledTimes(1);
        expect(hook.current.saveState).toBe("failed");
        expect(hook.current.saveError).toMatch(/could not reach/i);
        await wait(5000);
        expect(hook.current.saveState).toBe("saved");
    });

    it("asks for a reload when a new release no longer knows the save", async () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        const hook = render();
        await connect();
        mockSave.mockRejectedValue(
            Object.assign(new Error("not found on the server"), {
                name: "UnrecognizedActionError",
            }),
        );
        type(hook, "x");
        await wait(5000);
        expect(hook.current.saveState).toBe("failed");
        expect(hook.current.saveError).toMatch(/reload the page/i);

        // Its ticket cannot be renewed either, so the live room closes.
        act(() => FakeProvider.last.drop());
        expect(hook.current.saveState).toBe("failed");
        type(hook, "y");
        await wait(5000);
        expect(hook.current.saveState).toBe("failed");
        expect(hook.current.saveError).toMatch(/reload the page/i);
    });

    it("does not repeat a refused save until something changes", async () => {
        const hook = render();
        await connect();
        mockSave.mockResolvedValue({
            success: false,
            code: "rejected",
            error: "too big",
        });
        type(hook, "x");
        await wait(20_000);
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(hook.current.saveError).toBe("too big");
        type(hook, "y");
        await wait(5000);
        expect(mockSave).toHaveBeenCalledTimes(2);
    });

    it("saves edits only this browser had, and nothing when it had none", async () => {
        const stored = new Y.Doc();
        stored.getText("default").insert(0, "stored");
        const local = new Y.Doc();
        Y.applyUpdate(local, Y.encodeStateAsUpdate(stored));

        render(stored);
        act(() => FakeIndexeddb.last.load(Y.encodeStateAsUpdate(local)));
        await connect();
        await wait(5000);
        expect(mockSave).not.toHaveBeenCalled();

        local.getText("default").insert(6, " offline");
        act(() => FakeIndexeddb.last.load(Y.encodeStateAsUpdate(local)));
        await wait(5000);
        expect(lastSavedDoc().getText("default").toString()).toBe(
            "stored offline",
        );
    });
});

describe("useDocumentCollab opening a room ahead of the stored copy", () => {
    /** The room's content arrives, then the sync completes. */
    const joinRoom = (hook: Hook, meanwhile = () => {}) =>
        act(async () => {
            const peer = new Y.Doc();
            peer.getText("default").insert(0, "typed, then reloaded");
            FakeProvider.last.open();
            meanwhile();
            Y.applyUpdate(
                hook.current.ydoc,
                Y.encodeStateAsUpdate(peer),
                FakeProvider.last,
            );
            FakeProvider.last.sync();
        });

    it("saves what only the room had, and later leaves peers' edits to them", async () => {
        const hook = render();
        await joinRoom(hook);
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(lastSavedDoc().getText("default").toString()).toBe(
            "typed, then reloaded",
        );

        const peer = new Y.Doc();
        peer.getText("default").insert(0, "live");
        act(() =>
            Y.applyUpdate(
                hook.current.ydoc,
                Y.encodeStateAsUpdate(peer),
                FakeProvider.last,
            ),
        );
        await wait(10_000);
        expect(mockSave).toHaveBeenCalledTimes(1);
    });

    it("saves nothing from a second tab", async () => {
        const hook = render();
        await joinRoom(hook, () => {
            const { awareness } = FakeProvider.last;
            const other = new Awareness(new Y.Doc());
            other.setLocalState({
                user: { id: "u1", name: "Ada" },
                session: { sessionId: "first", joinedAt: 1 },
            });
            applyAwarenessUpdate(
                awareness,
                encodeAwarenessUpdate(other, [other.clientID]),
                null,
            );
            other.destroy();
        });
        await wait(10_000);
        expect(hook.current.isReadOnly).toBe(true);
        expect(mockSave).not.toHaveBeenCalled();
    });
});

it("lists only collaborators whose awareness is well-formed", () => {
    const hook = render();
    act(() => {
        const { awareness } = FakeProvider.last;
        const states = awareness.getStates();
        states.set(1, { user: { id: "ben", name: "Ben" } });
        states.set(2, { user: { id: "gus", name: { a: 1 } } });
        states.set(3, { user: { id: "cy", name: "Cy" }, cursor: {} });
        awareness.emit("change", [
            { added: [1, 2, 3], updated: [], removed: [] },
            null,
        ]);
    });
    expect(hook.current.collaborators.map(({ name }) => name)).toEqual([
        "Ada",
        "Ben",
    ]);
});

describe("useDocumentCollab with two tabs of one person", () => {
    /** What this tab hears from the other one; null once it closed. */
    let other: Awareness;
    const hearOtherTab = (session: { takeoverTimestamp?: number } | null) =>
        act(async () => {
            other.setLocalState(
                session && {
                    user: { id: "u1", name: "Ada" },
                    session: { sessionId: "other", joinedAt: 1, ...session },
                },
            );
            applyAwarenessUpdate(
                FakeProvider.last.awareness,
                encodeAwarenessUpdate(other, [other.clientID]),
                null,
            );
        });
    const hearPeerText = (hook: Hook, text: string) =>
        act(() => {
            const peer = new Y.Doc();
            peer.getText("default").insert(0, text);
            Y.applyUpdate(
                hook.current.ydoc,
                Y.encodeStateAsUpdate(peer),
                FakeProvider.last,
            );
        });
    const savedText = () => lastSavedDoc().getText("default").toString();

    beforeEach(() => {
        other = new Awareness(new Y.Doc());
    });
    afterEach(() => other.destroy());

    it("saves what was just typed when another tab takes over, once", async () => {
        const hook = render();
        await connect();
        type(hook, "just typed");
        await hearOtherTab({ takeoverTimestamp: Date.now() + 1 });
        expect(hook.current.readOnlyReason).toBe("taken_over");
        expect(savedText()).toBe("just typed");

        hearPeerText(hook, "from the other tab");
        await wait(20_000);
        expect(mockSave).toHaveBeenCalledTimes(1);
    });

    it("saves what was typed during a save that the takeover interrupts", async () => {
        const hook = render();
        await connect();
        let answer: (result: typeof SAVED) => void = () => {};
        mockSave.mockReturnValueOnce(
            new Promise((resolve) => {
                answer = resolve;
            }),
        );
        type(hook, "one");
        await wait(5000);
        type(hook, "two ");
        await hearOtherTab({ takeoverTimestamp: Date.now() + 1 });
        await act(async () => answer(SAVED));
        expect(mockSave).toHaveBeenCalledTimes(2);
        expect(savedText()).toBe("two one");
    });

    it("retries the last save of a tab that was taken over", async () => {
        jest.spyOn(console, "error").mockImplementation(() => {});
        const hook = render();
        await connect();
        mockSave.mockRejectedValue(new Error("boom"));
        type(hook, "just typed");
        await hearOtherTab({ takeoverTimestamp: Date.now() + 1 });
        await hearOtherTab({ takeoverTimestamp: Date.now() + 1 });
        expect(hook.current).toMatchObject({
            isReadOnly: true,
            saveState: "failed",
        });

        mockSave.mockReset().mockResolvedValue(SAVED);
        await wait(20_000);
        expect(hook.current.saveState).toBe("saved");
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(savedText()).toBe("just typed");
    });

    it.each([
        ["closes", () => hearOtherTab(null)],
        ["is taken over from here", null],
    ])("saves the first tab's text once that tab %s", async (_, closeOther) => {
        const hook = render();
        await hearOtherTab({});
        await connect();
        hearPeerText(hook, "typed in the first tab");
        await wait(10_000);
        expect(mockSave).not.toHaveBeenCalled();

        if (closeOther) await closeOther();
        else act(() => hook.current.takeOverEditing());
        expect(hook.current.isReadOnly).toBe(false);
        expect(toast.success).toHaveBeenCalledTimes(1);
        expect(toast.success).toHaveBeenCalledWith(
            "Edit access active",
            expect.anything(),
        );
        await wait(20_000);
        expect(mockSave).toHaveBeenCalledTimes(1);
        expect(savedText()).toBe("typed in the first tab");
    });

    it("saves nothing when the first tab closes without having changed anything", async () => {
        const hook = render();
        await hearOtherTab({});
        await connect();
        await hearOtherTab(null);
        await wait(10_000);
        expect(hook.current.isReadOnly).toBe(false);
        expect(mockSave).not.toHaveBeenCalled();
    });

    it.each([
        ["whose clock is fast", 300_000],
        ["with an impossible takeover time", Number.MAX_SAFE_INTEGER],
    ])("takes over from a device %s", async (_, ahead) => {
        const hook = render();
        await hearOtherTab({
            takeoverTimestamp: Math.min(
                Date.now() + ahead,
                Number.MAX_SAFE_INTEGER,
            ),
        });
        await connect();
        act(() => hook.current.takeOverEditing());
        expect(hook.current.isReadOnly).toBe(false);
    });

    it("never saves for a guest", async () => {
        const hook = render(undefined, false);
        await hearOtherTab({});
        await connect();
        hearPeerText(hook, "from a member");
        act(() => hook.current.takeOverEditing());
        await hearOtherTab(null);
        await wait(10_000);
        expect(mockSave).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("gives each tab its own session id", () => {
        const openTab = () => {
            render();
            return FakeProvider.last.awareness.getLocalState()?.session
                .sessionId;
        };
        const first = openTab();
        expect(first).toMatch(/^[\da-f-]{36}$/);
        expect(openTab()).not.toBe(first);
    });
});

describe("useDocumentCollab leaving the page", () => {
    it.each([false, true])(
        "saves the last edit and leaves no timer (Strict Mode: %s)",
        async (strict) => {
            const before = jest.getTimerCount();
            const hook = render(undefined, true, strict);
            await connect();
            const provider = FakeProvider.last;
            expect(hook.current.provider).toBe(provider);
            expect(provider.destroy).not.toHaveBeenCalled();

            type(hook, "last edit");
            leave();
            expect(mockSave).toHaveBeenCalledTimes(1);
            expect(savedTextOnLeave()).toBe("last edit");
            expect(provider.destroy).toHaveBeenCalledTimes(1);
            await wait(0);
            expect(jest.getTimerCount()).toBe(before);
        },
    );
    const savedTextOnLeave = () => lastSavedDoc().getText("default").toString();
});

describe("useDocumentCollab losing the document", () => {
    it.each([
        ["deleted", "deleted"],
        ["forbidden", "no_edit_access"],
        ["other_user", "other_user"],
    ] as const)(
        "stops editing when a save answers %s",
        async (code, readOnlyReason) => {
            const hook = render();
            await connect();
            mockSave.mockResolvedValue({ success: false, code, error: "x" });
            type(hook, "x");
            await wait(5000);
            expect(hook.current).toMatchObject({
                isReadOnly: true,
                readOnlyReason,
            });
            expect(hook.current.saveState).not.toBe("failed");
            expect(FakeProvider.last.disconnect).toHaveBeenCalledTimes(
                code === "forbidden" ? 0 : 1,
            );
            await wait(20_000);
            expect(mockSave).toHaveBeenCalledTimes(1);
            expect(hook.current.ydoc.getText("default").toString()).toBe("x");
        },
    );
});

describe("useDocumentCollab when the ticket renews", () => {
    const renewal = () =>
        jest.mocked(useCollabTicketRenewal).mock.lastCall![3]!;
    const ticket = (readOnly: boolean) => ({
        token: "t2",
        userId: "u1",
        lifetimeMs: 1000,
        readOnly,
    });

    it("locks the editor and keeps the text after a demotion to Guest", async () => {
        const hook = render();
        await connect();
        type(hook, "mine");
        act(() => renewal().onTicket?.(ticket(true)));
        expect(hook.current).toMatchObject({
            isReadOnly: true,
            readOnlyReason: "no_edit_access",
        });
        expect(hook.current.ydoc.getText("default").toString()).toBe("mine");
    });

    it("changes nothing for a guest who stays one", async () => {
        const hook = render(undefined, false);
        await connect();
        act(() => renewal().onTicket?.(ticket(true)));
        expect(hook.current.readOnlyReason).toBe("guest");
    });

    it.each([true, false])(
        "says so when access is gone (could edit: %s)",
        async (canEdit) => {
            const hook = render(undefined, canEdit);
            await connect();
            act(() => renewal().onRefused?.("forbidden"));
            expect(hook.current).toMatchObject({
                isReadOnly: true,
                readOnlyReason: "no_access",
            });
        },
    );

    it("ends for good when someone else logs in after the sign-out", async () => {
        const hook = render();
        await connect();
        act(() => {
            FakeProvider.last.drop();
            renewal().onRefused?.("signed_out");
        });
        type(hook, "mine");
        act(() => renewal().onRefused?.("other_user"));
        expect(hook.current).toMatchObject({
            isSignedOut: false,
            isReadOnly: true,
            readOnlyReason: "other_user",
        });
        await wait(20_000);
        expect(mockSave).not.toHaveBeenCalled();
        expect(hook.current.ydoc.getText("default").toString()).toBe("mine");
    });

    it("does not reconnect after that, whatever a refresh brings", async () => {
        render();
        await connect();
        act(() => renewal().onRefused?.("other_user"));
        expect(jest.mocked(useCollabTicketRenewal).mock.lastCall?.[4]).toBe(
            true,
        );
        FakeProvider.last.connect.mockClear();
        refreshAs("Ada L.");
        expect(FakeProvider.last.connect).not.toHaveBeenCalled();
    });

    it("saves as, and keeps offline text for, the person who opened the page", async () => {
        const hook = render();
        await connect();
        type(hook, "x");
        await wait(5000);
        expect(mockSave.mock.lastCall?.[0]).toMatchObject({ userId: "u1" });
        expect(FakeIndexeddb.last.name).toContain("u1");
    });

    it("keeps unsaved text through a sign-out and saves it after the login", async () => {
        const hook = render();
        await connect();
        mockSave.mockResolvedValue({
            success: false,
            code: "signed_out",
            error: "x",
        });
        act(() => {
            FakeProvider.last.drop();
            renewal().onRefused?.("signed_out");
        });
        expect(hook.current.isSignedOut).toBe(true);
        type(hook, "typed while signed out");
        await wait(10_000);

        mockSave.mockReset().mockResolvedValue(SAVED);
        act(() => renewal().onTicket?.(ticket(false)));
        await connect();
        expect(hook.current).toMatchObject({
            isSignedOut: false,
            isReadOnly: false,
            saveState: "saved",
        });
        expect(lastSavedDoc().getText("default").toString()).toBe(
            "typed while signed out",
        );
    });
});

describe("useDocumentCollab coming back to a freed room", () => {
    it("shows what was stored meanwhile, once, without saving it again", async () => {
        const stored = new Y.Doc();
        stored.getText("default").insert(0, "old");
        const hook = render(stored);
        await connect();
        act(() => FakeProvider.last.drop());

        stored.getText("default").insert(3, " and new");
        mockMissing
            .mockRejectedValueOnce(new TypeError("Failed to fetch"))
            .mockImplementation(async (input) => {
                const { stateVectorBase64 } = input as {
                    stateVectorBase64: string;
                };
                return Buffer.from(
                    Y.encodeStateAsUpdate(
                        stored,
                        Buffer.from(stateVectorBase64, "base64"),
                    ),
                ).toString("base64");
            });
        await connect();
        await wait(5000);
        await connect();
        expect(hook.current.ydoc.getText("default").toString()).toBe(
            "old and new",
        );
        await wait(10_000);
        expect(mockSave).not.toHaveBeenCalled();
    });
});
