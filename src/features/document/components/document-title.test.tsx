/**
 * @jest-environment jsdom
 */
import { useState } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { DocumentTitle } from "./document-title";

const teammate: { rename: (title: string) => void } = { rename: () => {} };

function Harness({ onTitleChange }: { onTitleChange: (t: string) => void }) {
    const [title, setTitle] = useState("Sprint");
    return (
        <>
            <button
                type="button"
                ref={() => {
                    teammate.rename = setTitle;
                }}
            />
            <DocumentTitle
                title={title}
                onTitleChange={(next) => {
                    setTitle(next);
                    onTitleChange(next);
                }}
            />
        </>
    );
}

function setup() {
    const onTitleChange = jest.fn();
    render(<Harness onTitleChange={onTitleChange} />);
    return { onTitleChange, field: screen.getByRole("textbox") };
}

describe("DocumentTitle", () => {
    it("keeps the original title when the field is emptied, and says so", async () => {
        const { field, onTitleChange } = setup();
        await userEvent.click(field);
        await userEvent.keyboard("{Backspace>6/}");
        expect(field).toHaveValue("");
        expect(onTitleChange).toHaveBeenLastCalledWith("Sprint");
        expect(screen.getByText(/keep “Sprint”/)).toBeInTheDocument();

        await userEvent.tab();
        expect(field).toHaveValue("Sprint");
    });

    it("lets a cleared field be retyped, spaces included", async () => {
        const { field, onTitleChange } = setup();
        await userEvent.clear(field);
        await userEvent.type(field, "Road map");
        expect(field).toHaveValue("Road map");
        expect(onTitleChange).toHaveBeenLastCalledWith("Road map");
    });

    it("stops at 100 characters and explains why", async () => {
        const { field } = setup();
        await userEvent.clear(field);
        await userEvent.click(field);
        await userEvent.paste("x".repeat(250));
        expect(field).toHaveValue("x".repeat(100));
        expect(screen.getByText(/up to 100 characters/)).toBeInTheDocument();
    });

    it("follows a teammate's renames, back and forth", async () => {
        const { field } = setup();
        await userEvent.type(field, "s");
        act(() => teammate.rename("Theirs"));
        expect(field).toHaveValue("Theirs");
        act(() => teammate.rename("Sprints"));
        expect(field).toHaveValue("Sprints");
    });
});
