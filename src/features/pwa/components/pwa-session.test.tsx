/**
 * @jest-environment jsdom
 */
import { act, render } from "@testing-library/react";
import { toast } from "sonner";

import { takeUnreportedRefusals } from "../lib/outbox";
import { probeConnection } from "../lib/probe-connection";
import { tellWorker } from "../lib/worker-client";
import { savedCopyStore } from "../stores/saved-copy-store";
import { PwaSession } from "./pwa-session";

jest.mock("sonner", () => ({ toast: { error: jest.fn() } }));
const router = { refresh: jest.fn() };

jest.mock("next/navigation", () => ({
    usePathname: () => "/",
    useRouter: () => router,
}));
jest.mock("../lib/probe-connection", () => ({ probeConnection: jest.fn() }));
jest.mock("../lib/worker-client", () => ({
    tellWorker: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../lib/outbox", () => ({
    subscribeToOutbox: () => () => undefined,
    takeUnreportedRefusals: jest.fn(),
}));

const probe = jest.mocked(probeConnection);

async function comeOnline() {
    render(<PwaSession userId="u1" sessionId="s1" />);
    await act(async () => {
        window.dispatchEvent(new Event("online"));
    });
}

beforeEach(() => {
    jest.mocked(takeUnreportedRefusals).mockResolvedValue([]);
    jest.mocked(tellWorker).mockResolvedValue(undefined);
    savedCopyStore.setState({ copy: { pathname: "/", savedAt: 1 } });
});

it("replaces a saved copy once the server answers", async () => {
    probe.mockResolvedValue(true);
    await comeOnline();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(savedCopyStore.getState().copy).toBeNull();
    expect(tellWorker).toHaveBeenCalledWith({ type: "REPLAY", userId: "u1" });
});

it("leaves the page alone when the server does not answer", async () => {
    probe.mockResolvedValue(false);
    await comeOnline();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(savedCopyStore.getState().copy).not.toBeNull();
});

it("leaves a live page alone", async () => {
    probe.mockResolvedValue(true);
    savedCopyStore.setState({ copy: null });
    await comeOnline();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
});

it.each(["No access", "No access."])(
    "says why a task was refused, as a sentence: %s",
    async (error) => {
        jest.mocked(takeUnreportedRefusals).mockResolvedValue([
            {
                key: "k1",
                userId: "u1",
                workspaceId: "w1",
                task: { workspaceId: "w1", title: "Plan" },
                createdAt: 1,
                status: "rejected",
                error,
            },
        ]);
        await act(async () => {
            render(<PwaSession userId="u1" sessionId="s1" />);
        });
        expect(toast.error).toHaveBeenCalledWith(
            '"Plan" was not created',
            expect.objectContaining({
                description: expect.stringMatching(/^No access\. Its text/),
            }),
        );
    },
);
