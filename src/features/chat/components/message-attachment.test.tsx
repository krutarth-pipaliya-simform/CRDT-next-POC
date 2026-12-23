/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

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
