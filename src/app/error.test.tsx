/**
 * @jest-environment jsdom
 */
import { captureException } from "@sentry/nextjs";
import { fireEvent, render, screen } from "@testing-library/react";

import RootError from "./error";

jest.mock("@sentry/nextjs", () => ({ captureException: jest.fn() }));

beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

it("offers a retry and the way home, and reports a browser error once", () => {
    const retry = jest.fn();
    render(<RootError error={new Error("secret detail")} retry={retry} />);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute(
        "href",
        "/",
    );
    expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
    expect(captureException).toHaveBeenCalledTimes(1);
});

it("shows the reference of a server error without reporting it again", () => {
    const error = Object.assign(new Error("x"), { digest: "123" });
    render(<RootError error={error} retry={jest.fn()} />);
    expect(screen.getByText(/Reference 123/)).toBeInTheDocument();
    expect(captureException).not.toHaveBeenCalled();
});
