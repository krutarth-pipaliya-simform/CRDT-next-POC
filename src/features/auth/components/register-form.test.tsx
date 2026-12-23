/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { registerAction } from "@/features/auth/actions/register";
import { RegisterForm } from "@/features/auth/components/register-form";

jest.mock("@/features/auth/actions/register", () => ({
    registerAction: jest.fn(),
}));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("next/navigation", () => ({
    useSearchParams: () => new URLSearchParams({ callbackUrl: "/invite/abc" }),
}));

it("keeps the name, email and return path, but not the password, after an error", async () => {
    jest.mocked(registerAction).mockResolvedValue({
        success: false,
        error: "Name must be at least 2 characters",
        field: "name",
        values: { name: "A", email: "ada@x.co" },
    });
    render(<RegisterForm />);

    await userEvent.type(screen.getByLabelText("Name"), "A");
    await userEvent.type(screen.getByLabelText("Email"), "ada@x.co");
    await userEvent.type(screen.getByLabelText("Password"), "12345678");
    await userEvent.click(
        screen.getByRole("button", { name: "Create account" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
        "Name must be at least 2 characters",
    );
    expect(screen.getByLabelText("Name")).toHaveValue("A");
    expect(screen.getByLabelText("Name")).toBeInvalid();
    expect(screen.getByLabelText("Email")).toHaveValue("ada@x.co");
    expect(screen.getByLabelText("Password")).toHaveValue("");

    await userEvent.type(screen.getByLabelText("Password"), "12345678");
    await userEvent.click(
        screen.getByRole("button", { name: "Create account" }),
    );
    const retry = jest.mocked(registerAction).mock.lastCall?.[1];
    expect(retry?.get("callbackUrl")).toBe("/invite/abc");
    expect(retry?.get("email")).toBe("ada@x.co");
});
