/**
 * @jest-environment jsdom
 */
import type { Editor } from "@tiptap/react";
import { render, screen } from "@testing-library/react";

import { TableControls } from "./table-controls";

it("is one scrolling row on a phone, where it sticks over the page", () => {
    const editor = { isActive: () => true } as unknown as Editor;
    render(<TableControls editor={editor} />);
    expect(screen.getByRole("toolbar")).toHaveClass(
        "max-md:flex-nowrap",
        "max-md:overflow-x-auto",
    );
});
