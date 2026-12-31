/**
 * @jest-environment jsdom
 */
import { renderHook } from "@testing-library/react";

import { useTabTitle } from "./use-tab-title";

it("follows renames and leaves the rest of the tab's title alone", () => {
    document.title = "Plan · Team · Converge";
    const { rerender } = renderHook(({ title }) => useTabTitle(title), {
        initialProps: { title: "Plan" },
    });
    expect(document.title).toBe("Plan · Team · Converge");
    rerender({ title: "Roadmap" });
    rerender({ title: "Roadmap 2027" });
    expect(document.title).toBe("Roadmap 2027 · Team · Converge");
});

it("does not touch the title of another page", () => {
    document.title = "Tasks · Team · Converge";
    const { rerender } = renderHook(({ title }) => useTabTitle(title), {
        initialProps: { title: "Plan" },
    });
    rerender({ title: "Roadmap" });
    expect(document.title).toBe("Tasks · Team · Converge");
});

it("keeps following a title with two spaces in a row", () => {
    document.title = "Road · Team · Converge";
    const { rerender } = renderHook(({ title }) => useTabTitle(title), {
        initialProps: { title: "Road" },
    });
    rerender({ title: "Road  m" });
    rerender({ title: "Road  map" });
    expect(document.title).toBe("Road map · Team · Converge");
});
