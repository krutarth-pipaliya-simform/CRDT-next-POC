/**
 * @jest-environment jsdom
 */
import { renderHook } from "@testing-library/react";

import { startTicketRenewal } from "../lib/ticket-renewal";
import { useCollabTicketRenewal } from "./use-collab-ticket-renewal";

jest.mock("../lib/ticket-renewal", () => ({ startTicketRenewal: jest.fn() }));

const mockStart = jest.mocked(startTicketRenewal);
const target = { kind: "chat" as const, workspaceId: "ws1" };
const ticket = (token: string, userId = "ada") => ({
    token,
    userId,
    lifetimeMs: 1000,
    readOnly: false,
});

function setup() {
    const provider = {
        params: { token: "t0" },
        ws: null,
        wsconnected: false,
        connect: jest.fn(),
        disconnect: jest.fn(),
        on: jest.fn(),
        off: jest.fn(),
    };
    const stop = jest.fn();
    mockStart.mockReturnValue(stop);
    return { provider, stop };
}

it("starts once per ticket, not per render, and stops on unmount", () => {
    const { provider, stop } = setup();
    const first = ticket("t0");
    const { rerender, unmount } = renderHook(() =>
        useCollabTicketRenewal(provider, first, { ...target }),
    );
    rerender();
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(provider.connect).not.toHaveBeenCalled();
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
});

it("restarts from a newer ticket and reconnects a refused provider", () => {
    const { provider, stop } = setup();
    const onTicket = jest.fn();
    const { rerender } = renderHook(
        (props) =>
            useCollabTicketRenewal(provider, props.ticket, target, {
                onTicket,
            }),
        { initialProps: { ticket: ticket("t0") } },
    );
    const newer = ticket("t9");
    rerender({ ticket: newer });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(provider.connect).toHaveBeenCalledTimes(1);
    expect(onTicket).toHaveBeenCalledWith(newer);
    expect(mockStart.mock.lastCall?.[1]).toBe(newer);
});

it("stops instead of using a ticket the page was refreshed with for someone else", () => {
    const { provider, stop } = setup();
    const handlers = { onTicket: jest.fn(), onRefused: jest.fn() };
    const { rerender } = renderHook(
        (props) =>
            useCollabTicketRenewal(provider, props.ticket, target, handlers),
        { initialProps: { ticket: ticket("t0") } },
    );
    rerender({ ticket: ticket("bens", "ben") });
    expect(stop).toHaveBeenCalledTimes(1);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(provider.connect).not.toHaveBeenCalled();
    expect(provider.disconnect).toHaveBeenCalledTimes(1);
    expect(handlers.onTicket).not.toHaveBeenCalled();
    expect(handlers.onRefused).toHaveBeenCalledWith("other_user");
});

it("stays disconnected once ended, even with the first person's new ticket", () => {
    const { provider, stop } = setup();
    const onTicket = jest.fn();
    const { rerender } = renderHook(
        (props) =>
            useCollabTicketRenewal(
                provider,
                props.ticket,
                target,
                { onTicket },
                props.hasEnded,
            ),
        { initialProps: { ticket: ticket("t0"), hasEnded: false } },
    );
    rerender({ ticket: ticket("t0"), hasEnded: true });
    expect(stop).toHaveBeenCalled();
    expect(provider.disconnect).toHaveBeenCalled();
    provider.connect.mockClear();
    mockStart.mockClear();
    onTicket.mockClear();

    rerender({ ticket: ticket("t9"), hasEnded: true });
    expect(mockStart).not.toHaveBeenCalled();
    expect(provider.connect).not.toHaveBeenCalled();
    expect(onTicket).not.toHaveBeenCalled();
});

it("does nothing without a provider or a ticket", () => {
    const { provider } = setup();
    renderHook(() => useCollabTicketRenewal(null, ticket("t0"), target));
    renderHook(() => useCollabTicketRenewal(provider, null, target));
    expect(mockStart).not.toHaveBeenCalled();
});
