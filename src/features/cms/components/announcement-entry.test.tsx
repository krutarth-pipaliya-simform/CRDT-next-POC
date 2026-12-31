/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { AnnouncementEntry } from "@/features/cms/components/announcement-entry";

describe("AnnouncementEntry", () => {
    it("keeps its content clear of the 28px bottom notch at every width", () => {
        render(
            <AnnouncementEntry
                announcement={{
                    id: 1,
                    documentId: "a1",
                    title: "Boards got faster",
                    slug: "boards",
                    body: [],
                    ctaLabel: "See the changelog",
                    ctaUrl: "/changelog",
                }}
            />,
        );

        // jsdom has no layout, so the padding utilities stand in for it. A
        // shorthand (`p-6`, `sm:p-8`) would replace the reserved space.
        const body = screen.getByRole("article").firstElementChild;
        expect(body).toHaveClass("pb-14");
        expect(body?.className).not.toMatch(/(^|\s)(\w+:)?p-/);
    });
});
