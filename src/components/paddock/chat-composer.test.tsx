/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen } from "@testing-library/react";

import { ChatComposer } from "@/components/paddock/chat-composer";

it("sends on Enter, except one that belongs to an input method", () => {
    const onSend = jest.fn();
    render(<ChatComposer label="Message" onSend={onSend} />);
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "にほん" } });

    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    // Safari has already ended the composition by then
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(onSend).toHaveBeenCalledWith("にほん");
});
