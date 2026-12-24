/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { RouteError } from "@/components/layout/route-error";

const failure = Object.assign(new Error("secret detail"), { digest: "abc123" });

beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it("gives the reference but not the error's own text, and tries again", async () => {
    const retry = jest.fn();
    const { container } = render(<RouteError error={failure} retry={retry} />);
    expect(screen.getByText(/Reference abc123/)).toBeInTheDocument();
    expect(container).not.toHaveTextContent("secret detail");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
});

it("offers the workspace as a way out only inside one", () => {
    const overview = () =>
        screen.queryByRole("link", { name: "Back to the overview" });
    const { rerender } = render(
        <RouteError error={failure} retry={() => {}} workspaceId="w1" />,
    );
    expect(overview()).toHaveAttribute("href", "/w1");
    rerender(<RouteError error={failure} retry={() => {}} />);
    expect(overview()).toBeNull();
});
