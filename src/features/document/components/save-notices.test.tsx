/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { ReadOnlyBanner } from "./read-only-banner";
import { SaveStatusIndicator } from "./save-status-indicator";

it("shows why a save failed, next to Retry", () => {
    render(
        <SaveStatusIndicator
            saveState="failed"
            saveError="This document is too large to save."
            lastSavedAt={null}
            onSaveNow={() => {}}
        />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/too large to save/);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

it.each([
    ["deleted", /was deleted/, false],
    ["no_edit_access", /no longer edit/, false],
    ["no_access", /no longer have access/, false],
    ["signed_out", /signed out/, false],
    ["guest", /View only/, false],
    ["another_session", /another tab/, true],
    ["taken_over", /taken over/, true],
] as const)(
    "explains %s and offers takeover only for a tab lock",
    (reason, text, takeover) => {
        render(<ReadOnlyBanner reason={reason} onTakeOverEditing={() => {}} />);
        expect(screen.getByRole("alert")).toHaveTextContent(text);
        expect(screen.queryAllByRole("button")).toHaveLength(takeover ? 1 : 0);
    },
);
