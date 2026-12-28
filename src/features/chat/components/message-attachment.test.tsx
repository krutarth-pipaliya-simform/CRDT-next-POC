/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { MessageAttachment } from "@/features/chat/components/message-attachment";

const attachment = {
    url: "",
    name: "notes.txt",
    type: "text/plain",
    size: 2048,
};

it("says a failed file was not uploaded, never that it still is uploading", () => {
    const { rerender } = render(
        <MessageAttachment attachment={attachment} deliveryState="sending" />,
    );
    expect(screen.getByText(/· uploading$/)).toBeInTheDocument();

    rerender(
        <MessageAttachment attachment={attachment} deliveryState="failed" />,
    );
    expect(screen.getByText(/· not uploaded$/)).toBeInTheDocument();
    expect(screen.queryByText(/· uploading$/)).not.toBeInTheDocument();
});

it("keeps room for a picture until it has loaded", async () => {
    render(
        <MessageAttachment
            attachment={{
                ...attachment,
                url: "/api/uploads/chat/w1/a.png",
                name: "a.png",
                type: "image/png",
            }}
            deliveryState="sent"
        />,
    );
    const picture = screen.getByRole("img", { name: "a.png" });
    expect(picture).toHaveClass("min-h-64");
    fireEvent.load(picture);
    await waitFor(() => expect(picture).not.toHaveClass("min-h-64"));
});
