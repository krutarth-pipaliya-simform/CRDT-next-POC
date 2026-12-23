/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { signIn } from "next-auth/react";

import { LoginForm } from "@/features/auth/components/login-form";
import { RegisterForm } from "@/features/auth/components/register-form";

const mockParams = jest.fn();

jest.mock("next/navigation", () => ({ useSearchParams: () => mockParams() }));
jest.mock("next-auth/react", () => ({ signIn: jest.fn() }));
jest.mock("@/features/auth/actions/login", () => ({ loginAction: jest.fn() }));
jest.mock("@/features/auth/actions/register", () => ({
    registerAction: jest.fn(),
}));
jest.mock("@/features/auth/actions/resend-verification", () => ({
    resendVerificationAction: jest.fn(),
}));

const forms = [
    ["login", LoginForm, "Create an account", "/register", "/dashboard"],
    ["register", RegisterForm, "Log in", "/login", "/"],
] as const;

describe.each(forms)("the %s form", (_name, Form, link, href, fallback) => {
    it("hands the return path to the other form and to OAuth", async () => {
        mockParams.mockReturnValue(
            new URLSearchParams({ callbackUrl: "/invite/abc" }),
        );
        render(<Form />);
        expect(screen.getByRole("link", { name: link })).toHaveAttribute(
            "href",
            `${href}?callbackUrl=%2Finvite%2Fabc`,
        );
        await userEvent.click(screen.getByRole("button", { name: "Google" }));
        expect(signIn).toHaveBeenCalledWith("google", {
            redirectTo: "/invite/abc",
        });
    });

    it("drops one that leads to another site", async () => {
        mockParams.mockReturnValue(
            new URLSearchParams({ callbackUrl: "//evil.example" }),
        );
        render(<Form />);
        expect(screen.getByRole("link", { name: link })).toHaveAttribute(
            "href",
            href,
        );
        await userEvent.click(screen.getByRole("button", { name: "GitHub" }));
        expect(signIn).toHaveBeenCalledWith("github", {
            redirectTo: fallback,
        });
    });
});
