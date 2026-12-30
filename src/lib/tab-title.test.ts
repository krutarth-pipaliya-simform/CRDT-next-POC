import { resolveTitle } from "next/dist/lib/metadata/resolvers/resolve-title";

import { asTemplateValue, inTitleTemplate } from "./tab-title";

it.each(["Plan", "Price $$100", "a $& b", "100%s"])(
    "shows the document title %j as typed",
    (title) => {
        const { absolute } = resolveTitle(
            asTemplateValue(title),
            `%s · ${inTitleTemplate("Team")}`,
        );
        expect(absolute).toBe(`${title} · Team`);
    },
);

it("does not fill in a placeholder in the workspace's name", () => {
    const { absolute } = resolveTitle(
        "Tasks",
        `%s · ${inTitleTemplate("100%serious")}`,
    );
    expect(absolute.replace("\u200b", "")).toBe("Tasks · 100%serious");
});
