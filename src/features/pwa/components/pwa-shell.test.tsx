/**
 * @jest-environment jsdom
 */
import { act, render } from "@testing-library/react";
import { toast } from "sonner";

import { registerWorker } from "../lib/worker-client";
import { PwaShell } from "./pwa-shell";

jest.mock("sonner", () => ({ toast: jest.fn() }));
jest.mock("./offline-indicator", () => ({ OfflineIndicator: () => null }));
jest.mock("../stores/install-store", () => ({}));
jest.mock("../lib/worker-client", () => ({
    isWorkerEnabled: () => true,
    registerWorker: jest.fn(),
}));

const waiting = { state: "installed", postMessage: jest.fn() };
const container = { controller: {}, addEventListener: jest.fn() };

/** Shows the toast for a waiting version and returns its Reload button. */
async function offeredReload(): Promise<() => void> {
    jest.mocked(registerWorker).mockResolvedValue({
        waiting,
        addEventListener: jest.fn(),
        update: jest.fn(),
    } as unknown as ServiceWorkerRegistration);
    await act(async () => {
        render(<PwaShell />);
    });
    const action = jest.mocked(toast).mock.calls[0]?.[1]?.action;
    if (!action || typeof action !== "object" || !("onClick" in action)) {
        throw new Error("no Reload button");
    }
    return () => action.onClick({} as never);
}

beforeEach(() => {
    jest.clearAllMocks();
    waiting.state = "installed";
    Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: container,
    });
});
afterEach(() => {
    Reflect.deleteProperty(navigator, "serviceWorker");
});

it("lets the waiting version take over, then reloads", async () => {
    (await offeredReload())();
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(container.addEventListener).toHaveBeenCalledWith(
        "controllerchange",
        expect.any(Function),
        { once: true },
    );
});

// After another tab's Reload there is no `controllerchange` left to wait for.
it("reloads at once when another tab already updated", async () => {
    const reload = await offeredReload();
    waiting.state = "activated";
    // jsdom cannot navigate; it reports the attempt instead.
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    reload();
    expect(String(log.mock.calls[0]?.[0])).toContain("navigation");
    log.mockRestore();
    expect(waiting.postMessage).not.toHaveBeenCalled();
});
