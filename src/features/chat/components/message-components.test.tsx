/**
 * @jest-environment jsdom
 */
import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { MessageComposer } from "@/features/chat/components/message-composer";
import {
    MessageList,
    type MessageListProps,
} from "@/features/chat/components/message-list";
import { PresenceList } from "@/features/chat/components/presence-list";
import { TypingIndicator } from "@/features/chat/components/typing-indicator";
import type { ChatMessage, ChatPresenceUser } from "@/features/chat/types";
import { MESSAGE_MAX_LENGTH } from "@/schemas/chat";

describe("MessageComposer", () => {
    const onSend = jest.fn();
    const onTyping = jest.fn();
    const show = (disabled = false) =>
        render(
            <MessageComposer
                onSend={onSend}
                onTyping={onTyping}
                disabled={disabled}
            />,
        );
    const input = () => screen.getByRole("textbox", { name: "Message" });
    const image = new File(["x"], "me.png", { type: "image/png" });
    const program = new File(["x"], "run.exe");
    const pending = () => screen.queryByTestId("chat-pending-attachment");
    const clipboard = (data: Record<string, string>, files = [image]) => ({
        files,
        getData: (type: string) => data[type] ?? "",
    });

    it("sends on Enter, but not on Shift+Enter", async () => {
        show();
        await userEvent.type(input(), " one{Shift>}{Enter}{/Shift}two ");
        expect(onSend).not.toHaveBeenCalled();
        expect(onTyping).toHaveBeenCalled();
        await userEvent.keyboard("{Enter}");
        expect(onSend).toHaveBeenCalledWith("one\ntwo", null);
        expect(input()).toHaveValue("");
        expect(input()).toHaveFocus();
    });

    it("sends nothing when there is nothing to send", async () => {
        show();
        await userEvent.type(input(), "   {Enter}");
        await userEvent.click(screen.getByRole("button", { name: /Send/ }));
        expect(onSend).not.toHaveBeenCalled();
    });

    it("keeps a message that is too long, and says by how much", async () => {
        show();
        const text = "x".repeat(MESSAGE_MAX_LENGTH + 1);
        fireEvent.change(input(), { target: { value: text } });
        await userEvent.type(input(), "{Enter}");
        expect(onSend).not.toHaveBeenCalled();
        expect(input()).toBeInvalid();
        expect(
            screen.getByText(`${text.length} / ${MESSAGE_MAX_LENGTH}`),
        ).toBeInTheDocument();
    });

    it("sends a picked file on its own, and can drop it again", async () => {
        show();
        const picker = screen.getByTestId("chat-attach-input");
        await userEvent.upload(picker, image);
        expect(pending()).toHaveTextContent("me.png");
        await userEvent.click(
            screen.getByRole("button", { name: "Remove me.png" }),
        );
        expect(pending()).toBeNull();

        await userEvent.upload(picker, image);
        await userEvent.click(screen.getByRole("button", { name: /Send/ }));
        expect(onSend).toHaveBeenCalledWith("", image);
        expect(pending()).toBeNull();
    });

    it("takes a pasted file, but leaves pasted text to the browser", () => {
        show();
        const text = createEvent.paste(input(), {
            clipboardData: clipboard({ "text/plain": "hello" }, []),
        });
        fireEvent(input(), text);
        expect(text.defaultPrevented).toBe(false);

        fireEvent.paste(input(), { clipboardData: clipboard({}) });
        expect(pending()).toHaveTextContent("me.png");
    });

    const picture =
        '<meta charset="utf-8"><img src="https://a.test/1" alt="Cat">';
    const cells = "<style>td{}</style><table><td>Q1</td><td>9</td></table>";
    it.each([
        ["cells", { "text/plain": "Q1\t9\n", "text/html": cells }, false],
        ["plain text", { "text/plain": "Q1" }, false],
        ["a web picture", { "text/html": picture }, true],
        [
            "a web picture with its description",
            { "text/plain": "Cat", "text/html": picture },
            true,
        ],
        ["blank text", { "text/plain": " \r\n" }, true],
        ["a file's path", { "text/plain": "/home/ada/me.png" }, true],
    ])("pasting %s with a picture", (_, data, attaches) => {
        show();
        const paste = createEvent.paste(input(), {
            clipboardData: clipboard(data),
        });
        fireEvent(input(), paste);
        expect(paste.defaultPrevented).toBe(attaches);
        expect(pending() !== null).toBe(attaches);
    });

    it.each([
        ["composing", { isComposing: true }],
        ["Safari, composition just ended", { keyCode: 229 }],
    ])("leaves Enter to an input method: %s", (_, key) => {
        show();
        fireEvent.change(input(), { target: { value: "にほん" } });
        const enter = createEvent.keyDown(input(), { key: "Enter", ...key });
        fireEvent(input(), enter);
        expect(enter.defaultPrevented).toBe(false);
        expect(onSend).not.toHaveBeenCalled();

        fireEvent.keyDown(input(), { key: "Enter", keyCode: 13 });
        expect(onSend).toHaveBeenCalledWith("にほん", null);
    });

    it("takes a dropped file, and says why one is refused", () => {
        show();
        const box = screen.getByTestId("chat-composer");
        // jsdom drops `relatedTarget` from drag events.
        const leaveFor = (relatedTarget: Element) => {
            const event = createEvent.dragLeave(box);
            Object.defineProperty(event, "relatedTarget", {
                value: relatedTarget,
            });
            fireEvent(box, event);
        };
        const drag = { dataTransfer: { types: ["Files"], files: [image] } };
        fireEvent.dragOver(box, drag);
        expect(box).toHaveAttribute("data-dragging", "true");
        leaveFor(input());
        expect(box).toHaveAttribute("data-dragging", "true");
        leaveFor(document.body);
        expect(box).not.toHaveAttribute("data-dragging");

        fireEvent.drop(box, drag);
        expect(pending()).toHaveTextContent("me.png");

        fireEvent.drop(box, { dataTransfer: { files: [program] } });
        expect(screen.getByRole("alert")).toBeInTheDocument();
        expect(pending()).toBeNull();
    });

    it("does nothing while it is disabled", async () => {
        show(true);
        const box = screen.getByTestId("chat-composer");
        fireEvent.dragOver(box, { dataTransfer: { types: ["Files"] } });
        expect(box).not.toHaveAttribute("data-dragging");
        fireEvent.drop(box, { dataTransfer: { files: [image] } });
        await userEvent.type(input(), "hello{Enter}");
        expect(pending()).toBeNull();
        expect(onSend).not.toHaveBeenCalled();
    });
});

describe("MessageList", () => {
    /** Runs what the browser does after a layout change; jsdom has none. */
    let resized: () => void = () => {};
    beforeAll(() => {
        global.ResizeObserver = class {
            constructor(callback: ResizeObserverCallback) {
                resized = () => callback([], this);
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        };
    });

    const ada = { id: "u1", name: "Ada", image: null };
    const ben = { id: "u2", name: "Ben", image: null };
    const message = (
        id: string,
        time: string,
        overrides: Partial<ChatMessage> = {},
    ): ChatMessage => ({
        id,
        body: `Text ${id}`,
        createdAt: `2026-01-0${time}:00.000Z`,
        author: ben,
        attachment: null,
        deliveryState: "sent",
        ...overrides,
    });
    const list = (props: Partial<MessageListProps> = {}) => (
        <MessageList
            messages={[message("a", "1T10:00")]}
            currentUserId="u1"
            seenBy={new Map()}
            onRetry={jest.fn()}
            canPost
            {...props}
        />
    );

    it("names an author once per run, and again on a pause, a reply or a new day", () => {
        render(
            list({
                messages: [
                    message("a", "1T10:00"),
                    message("b", "1T10:04"),
                    message("c", "1T10:09"),
                    message("d", "1T10:10", { author: ada }),
                    message("e", "2T10:10", { author: ada }),
                ],
            }),
        );
        const named = screen
            .getAllByTestId("chat-message")
            .map((row) => row.querySelector("time") !== null);
        expect(named).toEqual([true, false, true, true, true]);
        expect(screen.getAllByText("You")).toHaveLength(2);
    });

    it("offers a failed message again", async () => {
        const onRetry = jest.fn();
        render(
            list({
                messages: [
                    message("a", "1T10:00", { deliveryState: "failed" }),
                ],
                onRetry,
            }),
        );
        await userEvent.click(
            screen.getByRole("button", { name: "Try again" }),
        );
        expect(onRetry).toHaveBeenCalledWith("a");
    });

    it("shows who has read up to a message", () => {
        render(list({ seenBy: new Map([["a", [ada, ben]]]) }));
        expect(screen.getByTestId("chat-read-receipt")).toHaveTextContent(
            "Seen by Ada and Ben",
        );
    });

    it("asks only people who can write to say hello", () => {
        const { rerender } = render(list({ messages: [] }));
        expect(screen.getByText(/Say hello/)).toBeInTheDocument();
        rerender(list({ messages: [], canPost: false }));
        expect(screen.queryByText(/Say hello/)).toBeNull();
    });

    it("follows new messages, except while the reader looks back", async () => {
        const onViewingLatestChange = jest.fn();
        const { rerender } = render(list({ onViewingLatestChange }));
        const log = screen.getByRole("log");
        // jsdom has no layout.
        Object.defineProperties(log, {
            scrollHeight: { value: 1000 },
            clientHeight: { value: 200 },
        });
        const more = (id: string) =>
            rerender(
                list({
                    messages: [message(id, "1T10:00")],
                    onViewingLatestChange,
                }),
            );

        more("b");
        expect(log.scrollTop).toBe(1000);

        fireEvent.scroll(log, { target: { scrollTop: 100 } });
        expect(onViewingLatestChange).toHaveBeenLastCalledWith(false);
        more("c");
        expect(log.scrollTop).toBe(100);

        await userEvent.click(
            screen.getByRole("button", { name: "Jump to latest" }),
        );
        expect(log.scrollTop).toBe(1000);
        expect(onViewingLatestChange).toHaveBeenLastCalledWith(true);
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("stays at the latest when a picture grows, unless the reader looks back", () => {
        const onViewingLatestChange = jest.fn();
        render(list({ onViewingLatestChange }));
        const log = screen.getByRole("log");
        let height = 1000;
        Object.defineProperties(log, {
            scrollHeight: { get: () => height },
            clientHeight: { value: 200 },
        });
        const grow = () => {
            height += 300;
        };
        fireEvent.scroll(log, { target: { scrollTop: 800 } });

        // The scroll event of the last move may come after the growth.
        grow();
        fireEvent.scroll(log);
        expect(onViewingLatestChange).not.toHaveBeenCalled();
        resized();
        expect(log.scrollTop).toBe(height);

        // Back at the bottom by hand, then up again: that is the reader.
        fireEvent.scroll(log, { target: { scrollTop: 100 } });
        expect(onViewingLatestChange).toHaveBeenLastCalledWith(false);
        grow();
        resized();
        expect(log.scrollTop).toBe(100);
        fireEvent.scroll(log, { target: { scrollTop: height - 200 } });
        expect(onViewingLatestChange).toHaveBeenLastCalledWith(true);
        fireEvent.scroll(log, { target: { scrollTop: 100 } });
        expect(onViewingLatestChange).toHaveBeenLastCalledWith(false);
    });
});

describe("who is here", () => {
    const people = (count: number): ChatPresenceUser[] =>
        ["Ada", "Ben", "Cy"].slice(0, count).map((name, index) => ({
            id: `u${index}`,
            name,
            color: "#000",
            avatarUrl: null,
            isTyping: true,
            isSelf: index === 0,
        }));

    it.each([
        [0, ""],
        [1, "Ada is typing"],
        [2, "Ada and Ben are typing"],
        [3, "3 people are typing"],
    ])("describes %i people typing", (count, text) => {
        render(<TypingIndicator typingUsers={people(count)} />);
        expect(screen.getByTestId("typing-indicator").textContent).toBe(text);
    });

    it("counts the faces it leaves out, and says when it is offline", () => {
        const { rerender } = render(
            <PresenceList
                participants={people(3)}
                connectionStatus="synced"
                maxVisible={2}
            />,
        );
        expect(screen.getByText("+1")).toBeInTheDocument();
        expect(screen.getByText("3 here")).toBeInTheDocument();

        rerender(
            <PresenceList
                participants={people(1)}
                connectionStatus="disconnected"
            />,
        );
        expect(screen.getByText("Just you · Offline")).toBeInTheDocument();
    });
});
