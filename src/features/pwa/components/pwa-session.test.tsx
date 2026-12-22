/**
 * @jest-environment jsdom
 */
import { act, render } from "@testing-library/react";

import { probeConnection } from "../lib/probe-connection";
import { tellWorker } from "../lib/worker-client";
import { savedCopyStore } from "../stores/saved-copy-store";
import { PwaSession } from "./pwa-session";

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
    takeUnreportedRefusals: async () => [],
}));

const probe = jest.mocked(probeConnection);

async function comeOnline() {
    render(<PwaSession userId="u1" sessionId="s1" />);
    await act(async () => {
        window.dispatchEvent(new Event("online"));
    });
}

beforeEach(() => {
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
