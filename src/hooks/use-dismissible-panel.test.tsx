/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";

import { useDismissiblePanel } from "@/hooks/use-dismissible-panel";

function Harness() {
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    useDismissiblePanel(containerRef, triggerRef, () => setOpen(false), open);
    return (
        <>
            <div ref={containerRef}>
                <button ref={triggerRef} onClick={() => setOpen(!open)}>
                    trigger
                </button>
                {open ? <button>item</button> : null}
            </div>
            <input aria-label="elsewhere" />
        </>
    );
}

const trigger = () => screen.getByText("trigger");
const item = () => screen.queryByText("item");

describe("useDismissiblePanel", () => {
    beforeEach(async () => {
        render(<Harness />);
        await userEvent.click(trigger());
        expect(item()).toBeInTheDocument();
    });

    it("closes on Escape and gives focus back to the trigger", async () => {
        await userEvent.tab();
        expect(item()).toHaveFocus();
        await userEvent.keyboard("{Escape}");
        expect(item()).toBeNull();
        expect(trigger()).toHaveFocus();
    });

    it("closes on Escape when nothing is focused", async () => {
        trigger().blur();
        expect(document.body).toHaveFocus();
        await userEvent.keyboard("{Escape}");
        expect(item()).toBeNull();
        expect(trigger()).toHaveFocus();
    });

    it("leaves Escape to another control that has focus", async () => {
        screen.getByLabelText("elsewhere").focus();
        await userEvent.keyboard("{Escape}");
        expect(item()).toBeInTheDocument();
        expect(screen.getByLabelText("elsewhere")).toHaveFocus();
    });

    it("ignores an Escape that something inside already handled", async () => {
        await userEvent.tab();
        item()?.addEventListener("keydown", (event) => event.preventDefault());
        await userEvent.keyboard("{Escape}");
        expect(item()).toBeInTheDocument();
        expect(item()).toHaveFocus();
    });

    it("closes on a press outside without taking focus from it", async () => {
        await userEvent.click(screen.getByLabelText("elsewhere"));
        expect(item()).toBeNull();
        expect(screen.getByLabelText("elsewhere")).toHaveFocus();
    });

    it("does not take focus on Escape once closed", async () => {
        await userEvent.click(trigger());
        trigger().blur();
        await userEvent.keyboard("{Escape}");
        expect(document.body).toHaveFocus();
    });
});
