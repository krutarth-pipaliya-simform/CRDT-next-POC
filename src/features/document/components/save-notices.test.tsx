/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

import { PresenceBar } from "./presence-bar";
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
    ["saved", "Read only"],
    ["pending", "Saving…"],
    ["failed", /Save failed.*Retry/],
] as const)("in a read-only tab, shows %s as %s", (saveState, text) => {
    render(
        <SaveStatusIndicator
            saveState={saveState}
            lastSavedAt={null}
            onSaveNow={() => {}}
            isReadOnly
        />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(text);
});

it.each([
    ["deleted", /was deleted/, false],
    ["no_edit_access", /no longer edit/, false],
    ["no_access", /no longer have access/, false],
    ["signed_out", /signed out/, false],
    ["other_user", /someone else is logged in.*reload/i, false],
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

it("promises to keep edits while offline only to someone who can edit", () => {
    const bar = (isReadOnly: boolean) => (
        <PresenceBar
            users={[]}
            currentUserId="u1"
            connectionStatus="disconnected"
            isReadOnly={isReadOnly}
        />
    );
    const { rerender } = render(bar(false));
    expect(screen.getByText(/edits are saved here/)).toBeInTheDocument();
    rerender(bar(true));
    expect(screen.getByText("Offline")).toBeInTheDocument();
});
