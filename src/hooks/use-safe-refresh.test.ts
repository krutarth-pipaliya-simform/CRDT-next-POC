/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";

import { useSafeRefresh } from "@/hooks/use-safe-refresh";
import { canReachServer } from "@/lib/can-reach-server";

const mockRefresh = jest.fn();
jest.mock("next/navigation", () => ({
    useRouter: () => ({ refresh: mockRefresh }),
}));
jest.mock("@/lib/can-reach-server", () => ({ canReachServer: jest.fn() }));

it("waits for the server to answer, then refreshes once", async () => {
    jest.mocked(canReachServer).mockResolvedValueOnce(false);
    const { result } = renderHook(() => useSafeRefresh());
    await act(async () => result.current.run());
    expect(mockRefresh).not.toHaveBeenCalled();

    jest.mocked(canReachServer).mockResolvedValue(true);
    await act(async () => result.current.nudge());
    await act(async () => result.current.nudge());
    expect(mockRefresh).toHaveBeenCalledTimes(1);
});
