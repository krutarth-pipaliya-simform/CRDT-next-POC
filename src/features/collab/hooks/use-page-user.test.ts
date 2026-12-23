/**
 * @jest-environment jsdom
 */
import { renderHook } from "@testing-library/react";

import { usePageUser } from "./use-page-user";

it("follows a new name, but never another user", () => {
    const { result, rerender } = renderHook((user) => usePageUser(user), {
        initialProps: { id: "ada", name: "Ada" },
    });
    rerender({ id: "ada", name: "Ada L." });
    expect(result.current.name).toBe("Ada L.");
    rerender({ id: "ben", name: "Ben" });
    expect(result.current.id).toBe("ada");
});
