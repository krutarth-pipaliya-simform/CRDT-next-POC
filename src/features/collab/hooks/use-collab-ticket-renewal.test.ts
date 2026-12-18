/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { getCollabTicketAction } from "../actions/get-collab-ticket";
import {
    COLLAB_TICKET_RENEW_MARGIN_MS,
    COLLAB_TICKET_RETRY_MS,
    useCollabTicketRenewal,
} from "./use-collab-ticket-renewal";

jest.mock("../actions/get-collab-ticket", () => ({
    getCollabTicketAction: jest.fn(),
}));

const mockAction = jest.mocked(getCollabTicketAction);
const NOW = Date.UTC(2026, 0, 1);
const HOUR = 60 * 60 * 1000;
const target = { kind: "chat" as const, workspaceId: "ws1" };

beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
});

afterEach(() => {
    jest.useRealTimers();
});

/** Runs due timers and lets the awaited action settle. */
async function advance(ms: number) {
    await act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
    });
}

describe("useCollabTicketRenewal", () => {
    it("renews before expiry and keeps renewing", async () => {
        const provider = { params: { token: "t0", other: "x" } };
        mockAction
            .mockResolvedValueOnce({
                success: true,
                data: { token: "t1", expiresAt: NOW + 2 * HOUR },
            })
            .mockResolvedValueOnce({
                success: true,
                data: { token: "t2", expiresAt: NOW + 3 * HOUR },
            });

        renderHook(() =>
            useCollabTicketRenewal(
                provider,
                { token: "t0", expiresAt: NOW + HOUR },
                target,
            ),
        );

        await advance(HOUR - COLLAB_TICKET_RENEW_MARGIN_MS - 1);
        expect(mockAction).not.toHaveBeenCalled();

        await advance(1);
        expect(mockAction).toHaveBeenCalledWith(target);
        expect(provider.params).toEqual({ token: "t1", other: "x" });

        await advance(HOUR);
        expect(provider.params.token).toBe("t2");
    });

    it("puts a newer ticket from a re-render into the provider", async () => {
        const provider = { params: { token: "t0" } };
        const { rerender } = renderHook(
            ({ ticket }) => useCollabTicketRenewal(provider, ticket, target),
            {
                initialProps: {
                    ticket: { token: "t0", expiresAt: NOW + HOUR },
                },
            },
        );
        rerender({ ticket: { token: "t9", expiresAt: NOW + 2 * HOUR } });
        expect(provider.params.token).toBe("t9");

        await advance(HOUR);
        expect(mockAction).not.toHaveBeenCalled();
    });

    it("stops when the app refuses a ticket", async () => {
        const provider = { params: { token: "t0" } };
        mockAction.mockResolvedValue({ success: false, error: "no" });

        renderHook(() =>
            useCollabTicketRenewal(
                provider,
                { token: "t0", expiresAt: NOW },
                target,
            ),
        );

        await advance(0);
        await advance(10 * HOUR);
        expect(mockAction).toHaveBeenCalledTimes(1);
        expect(provider.params.token).toBe("t0");
    });

    it("retries when the request fails", async () => {
        const provider = { params: { token: "t0" } };
        mockAction
            .mockRejectedValueOnce(new Error("offline"))
            .mockResolvedValueOnce({
                success: true,
                data: { token: "t1", expiresAt: NOW + 10 * HOUR },
            });

        renderHook(() =>
            useCollabTicketRenewal(
                provider,
                { token: "t0", expiresAt: NOW },
                target,
            ),
        );

        await advance(0);
        expect(mockAction).toHaveBeenCalledTimes(1);
        await advance(COLLAB_TICKET_RETRY_MS);
        expect(mockAction).toHaveBeenCalledTimes(2);
        expect(provider.params.token).toBe("t1");
    });

    it("does nothing without a provider or a ticket, and stops on unmount", async () => {
        renderHook(() =>
            useCollabTicketRenewal(
                null,
                { token: "t0", expiresAt: NOW },
                target,
            ),
        );
        renderHook(() => useCollabTicketRenewal({ params: {} }, null, target));
        const { unmount } = renderHook(() =>
            useCollabTicketRenewal(
                { params: {} },
                { token: "t0", expiresAt: NOW + HOUR },
                target,
            ),
        );
        unmount();

        await advance(2 * HOUR);
        expect(mockAction).not.toHaveBeenCalled();
    });
});
