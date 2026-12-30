/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import {
    sendMessageAction,
    type SendMessageResult,
} from "@/features/chat/actions/send-message";
import { useWorkspaceChat } from "@/features/chat/hooks/use-workspace-chat";

jest.mock("@/features/chat/actions/send-message", () => ({
    sendMessageAction: jest.fn(),
}));
jest.mock("@/features/chat/actions/refresh-messages", () => ({
    refreshMessagesAction: jest.fn(),
}));
jest.mock("@/features/chat/actions/mark-chat-read", () => ({
    markChatReadAction: jest.fn().mockResolvedValue({ success: false }),
}));
jest.mock("@/features/collab/actions/get-collab-ticket", () => ({
    getCollabTicketAction: jest.fn(),
}));
jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));

const send = jest.mocked(sendMessageAction);
const currentUser = { id: "u1", name: "Ada" };

/** What each request carried, in order. */
const requests = () =>
    send.mock.calls.map(([input]) => {
        if (!(input instanceof FormData)) throw new Error("Expected FormData");
        return { id: input.get("messageId"), body: input.get("body") };
    });

/** The server's answer: the row, under the id the client chose. */
async function accept(input: unknown): Promise<SendMessageResult> {
    if (!(input instanceof FormData)) throw new Error("Expected FormData");
    return {
        success: true,
        data: {
            id: String(input.get("messageId")),
            body: String(input.get("body")),
            // Later for each request: messages of one instant sort by id
            createdAt: new Date(
                Date.now() + send.mock.calls.length,
            ).toISOString(),
            author: { id: "u1", name: "Ada", image: null },
            attachment: null,
        },
    };
}

const initialMessages: [] = [];
const initialReadReceipts: [] = [];

function open() {
    return renderHook(() =>
        useWorkspaceChat({
            workspaceId: "w1",
            initialMessages,
            initialReadReceipts,
            currentUser,
            canPost: true,
            isViewingLatest: false,
            collabTicket: null,
        }),
    );
}

const online = () =>
    act(async () => {
        window.dispatchEvent(new Event("online"));
        await jest.advanceTimersByTimeAsync(0);
    });

beforeEach(() => {
    jest.useFakeTimers();
    send.mockReset();
    jest.spyOn(console, "error").mockImplementation();
});
afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
});

describe("useWorkspaceChat unsent messages", () => {
    it("sends waiting text once after reconnecting, in order, with the same ids", async () => {
        send.mockRejectedValue(new TypeError("Failed to fetch"));
        const { result } = open();
        await act(() => result.current.sendMessage("one"));
        await act(() => result.current.sendMessage("two"));
        expect(result.current.messages.map((m) => m.deliveryState)).toEqual([
            "failed",
            "failed",
        ]);
        const firstTry = requests();

        send.mockReset();
        send.mockImplementation(accept);
        await online();
        expect(requests()).toEqual(firstTry);
        expect(
            result.current.messages.map((m) => [m.body, m.deliveryState]),
        ).toEqual([
            ["one", "sent"],
            ["two", "sent"],
        ]);

        await online();
        await act(() => jest.advanceTimersByTimeAsync(120_000));
        expect(send).toHaveBeenCalledTimes(2);
    });

    it("keeps the typed order after retries that failed", async () => {
        send.mockRejectedValue(new TypeError("Failed to fetch"));
        const { result } = open();
        for (const body of ["one", "two", "three"]) {
            await act(() => result.current.sendMessage(body));
        }
        await online();

        send.mockReset();
        send.mockImplementation(accept);
        await online();
        expect(requests().map(({ body }) => body)).toEqual([
            "one",
            "two",
            "three",
        ]);
    });

    it("keeps trying when the first attempt after reconnecting fails too", async () => {
        send.mockRejectedValue(new TypeError("Failed to fetch"));
        const { result } = open();
        await act(() => result.current.sendMessage("one"));
        await online();
        expect(send).toHaveBeenCalledTimes(2);
        expect(result.current.messages[0]?.deliveryState).toBe("failed");

        send.mockImplementation(accept);
        await act(() => jest.advanceTimersByTimeAsync(60_000));
        expect(send).toHaveBeenCalledTimes(3);
        expect(result.current.messages[0]?.deliveryState).toBe("sent");
    });

    it("leaves a refused message and a file for the person to retry", async () => {
        const { result } = open();
        send.mockResolvedValueOnce({ success: false, error: "No permission" });
        await act(() => result.current.sendMessage("refused"));
        send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        await act(() =>
            result.current.sendMessage("", new File(["x"], "notes.txt")),
        );

        await online();
        await act(() => jest.advanceTimersByTimeAsync(120_000));
        expect(send).toHaveBeenCalledTimes(2);

        send.mockImplementation(accept);
        const refused = result.current.messages.find(
            (m) => m.body === "refused",
        );
        await act(() => result.current.retryMessage(refused?.id ?? ""));
        expect(send).toHaveBeenCalledTimes(3);
        expect(requests()[2]).toEqual(requests()[0]);
    });

    it("stops when the server says someone else is logged in", async () => {
        send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        const { result } = open();
        await act(() => result.current.sendMessage("one"));
        send.mockResolvedValue({
            success: false,
            code: "other_user",
            error: "Someone else",
        });
        await online();
        expect(send.mock.lastCall?.[0]).toBeInstanceOf(FormData);
        expect((send.mock.lastCall?.[0] as FormData).get("userId")).toBe("u1");
        expect(result.current.access).toBe("other_user");

        await act(() => result.current.sendMessage("two"));
        await online();
        await act(() => jest.advanceTimersByTimeAsync(120_000));
        expect(send).toHaveBeenCalledTimes(2);
        expect(result.current.messages.map((m) => m.body)).toEqual(["one"]);
    });
});

it("leaves no timer behind when the page is left", () => {
    const before = jest.getTimerCount();
    const { unmount } = renderHook(() =>
        useWorkspaceChat({
            workspaceId: "w1",
            initialMessages,
            initialReadReceipts,
            currentUser,
            canPost: true,
            isViewingLatest: false,
            collabTicket: {
                token: "t",
                userId: "u1",
                lifetimeMs: 100_000,
                readOnly: false,
            },
        }),
    );
    expect(jest.getTimerCount()).toBeGreaterThan(before);
    unmount();
    // A closed socket's reconnect timer runs once and finds nothing to do
    jest.advanceTimersByTime(60_000);
    expect(jest.getTimerCount()).toBe(before);
});
