/**
 * @jest-environment jsdom
 */
import type { ReactElement } from "react";
import { render, screen } from "@testing-library/react";

import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import VerifyEmailPage from "@/app/(auth)/verify-email/page";
import InvitePage from "@/app/invite/[token]/page";
import LandingPage from "@/app/page";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { getPasswordResetTokenStatus } from "@/features/auth/lib/password-reset-tokens";
import { getVerificationLink } from "@/features/auth/lib/tokens";
import { hasInvitedAccess } from "@/features/workspace/lib/invited-access";
import { getInvitationByToken } from "@/features/workspace/queries/get-invitation";
import { signInAs, signOutSession } from "@/test/mock-auth";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("next/navigation", () => ({
    redirect: (url: string) => {
        throw new Error(`REDIRECT:${url}`);
    },
}));
jest.mock("@/features/auth/lib/tokens", () => ({
    getVerificationLink: jest.fn(),
}));
jest.mock("@/features/auth/components/verify-email-form", () => ({
    VerifyEmailForm: (props: { token: string; loginHref: string }) => (
        <p>{`Form ${props.token} ${props.loginHref}`}</p>
    ),
}));
jest.mock("@/features/auth/lib/password-reset-tokens", () => ({
    getPasswordResetTokenStatus: jest.fn(),
}));
jest.mock("@/features/auth/components/reset-password-form", () => ({
    ResetPasswordForm: (props: { token: string; linkError?: string }) => (
        <p>{props.linkError ?? `Form ${props.token}`}</p>
    ),
}));
jest.mock("@/features/workspace/queries/get-invitation", () => ({
    getInvitationByToken: jest.fn(),
}));
jest.mock("@/features/workspace/lib/invited-access", () => ({
    hasInvitedAccess: jest.fn(),
}));
jest.mock("@/features/workspace/components/join-workspace-button", () => ({
    JoinWorkspaceButton: () => <button>Accept</button>,
}));
// An async component cannot render in jsdom.
jest.mock("@/features/cms/components/latest-announcement", () => ({
    LatestAnnouncement: () => null,
}));

beforeAll(() => {
    // jsdom has none.
    window.matchMedia = ((query: string) => ({
        matches: true,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
    })) as never;
});

const show = async (page: Promise<ReactElement>) => {
    render(<ThemeProvider>{await page}</ThemeProvider>);
};
const heading = () => screen.getByRole("heading").textContent;
const link = (name: string | RegExp) =>
    screen.getByRole("link", { name }).getAttribute("href");

describe("the invitation page", () => {
    const HOUR = 3_600_000;
    const open = () =>
        InvitePage({ params: Promise.resolve({ token: "tok" }) });
    const invitation = (inMs: number, usedAt: Date | null = null) =>
        jest.mocked(getInvitationByToken).mockResolvedValue({
            workspaceId: "w1",
            role: "MEMBER",
            expiresAt: new Date(Date.now() + inMs),
            usedAt,
            workspace: { name: "Pit wall" },
        } as never);

    beforeEach(() => {
        signInAs("u1");
        jest.mocked(hasInvitedAccess).mockResolvedValue(false);
    });

    it("asks for a login first, and comes back afterwards", async () => {
        signOutSession();
        await expect(open()).rejects.toThrow(
            `REDIRECT:/login?callbackUrl=${encodeURIComponent("/invite/tok")}`,
        );
        expect(getInvitationByToken).not.toHaveBeenCalled();
    });

    it("offers to join, with the role and the time left", async () => {
        invitation(23 * HOUR);
        await show(open());
        expect(heading()).toMatch(/Join.*Pit wall/);
        expect(screen.getByText("Member")).toBeInTheDocument();
        expect(screen.getByText("expires in 23 h")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Accept" })).toBeVisible();
    });

    it.each([
        ["an unknown link", () => null, /Not Found/, "unknown link"],
        [
            "an expired link",
            () => invitation(-3 * 24 * HOUR),
            /Has Expired/,
            "expired 3 d ago",
        ],
        [
            "a link expired just now",
            () => invitation(-40 * 60_000),
            /Has Expired/,
            "expired 40 min ago",
        ],
        [
            "a link someone else used",
            () => invitation(HOUR, new Date()),
            /Already Been Used/,
            "single-use link",
        ],
    ])("does not offer to join with %s", async (_, arrange, title, meta) => {
        jest.mocked(getInvitationByToken).mockResolvedValue(null);
        arrange();
        await show(open());
        expect(heading()).toMatch(title);
        expect(screen.getByText(meta)).toBeInTheDocument();
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("lets the person who used the link straight in", async () => {
        invitation(-HOUR, new Date());
        jest.mocked(hasInvitedAccess).mockResolvedValue(true);
        await expect(open()).rejects.toThrow("REDIRECT:/w1");
        expect(hasInvitedAccess).toHaveBeenCalledWith("u1", "w1", "MEMBER");
    });
});

describe("the email verification page", () => {
    const token = "a".repeat(64);
    const open = (params: Record<string, string | string[]>) =>
        show(VerifyEmailPage({ searchParams: Promise.resolve(params) }));
    const loginHref = `/login?callbackUrl=${encodeURIComponent("/invite/abc")}`;

    it("asks for the password, and keeps where the person was going", async () => {
        jest.mocked(getVerificationLink).mockResolvedValue({
            status: "valid",
            email: "a@b.co",
        });
        await open({ token, callbackUrl: "/invite/abc" });
        expect(
            screen.getByText(`Form ${token} ${loginHref}`),
        ).toBeInTheDocument();
    });

    it("says that the address is verified already", async () => {
        jest.mocked(getVerificationLink).mockResolvedValue({
            status: "verified",
        });
        await open({ token, callbackUrl: "/invite/abc" });
        expect(heading()).toMatch(/verified/);
        expect(link("Proceed to log in")).toBe(loginHref);
    });

    it.each([
        ["expired", /expired/, "Back to log in", "/login"],
        ["invalid", /invalid/, "Back to log in", "/login"],
        [
            "passwordless",
            /no password/,
            "Choose a password",
            "/forgot-password",
        ],
    ] as const)("explains a link that is %s", async (status, why, cta, to) => {
        jest.mocked(getVerificationLink).mockResolvedValue({ status });
        await open({ token });
        expect(heading()).toMatch(/failed/);
        expect(screen.getByText(why)).toBeInTheDocument();
        expect(link(cta)).toBe(to);
    });

    it("offers a password reset too when the link expired", async () => {
        jest.mocked(getVerificationLink).mockResolvedValue({
            status: "expired",
        });
        await open({ token });
        expect(link("Choose a new password")).toBe("/forgot-password");
    });

    it("looks nothing up for a malformed link", async () => {
        await open({ token: "../nope" });
        expect(getVerificationLink).not.toHaveBeenCalled();
        expect(heading()).toMatch(/failed/);
    });

    it.each([{}, { token: ["a", "b"] }])(
        "looks nothing up without one token (%j)",
        async (params) => {
            await open(params as Record<string, string[]>);
            expect(getVerificationLink).not.toHaveBeenCalled();
            expect(heading()).toMatch(/No link/);
        },
    );
});

describe("the reset password page", () => {
    const token = "a".repeat(64);
    const open = (params: Record<string, string>) =>
        show(ResetPasswordPage({ searchParams: Promise.resolve(params) }));

    it("shows the form for a working link", async () => {
        jest.mocked(getPasswordResetTokenStatus).mockResolvedValue("valid");
        await open({ token });
        expect(screen.getByText(`Form ${token}`)).toBeInTheDocument();
    });

    it("says when a link is too old", async () => {
        jest.mocked(getPasswordResetTokenStatus).mockResolvedValue("expired");
        await open({ token });
        expect(screen.getByText(/has expired/)).toBeInTheDocument();
    });

    it("looks nothing up for a malformed link", async () => {
        await open({ token: "../nope" });
        expect(getPasswordResetTokenStatus).not.toHaveBeenCalled();
        expect(screen.getByText(/is invalid/)).toBeInTheDocument();
    });
});

describe("the landing page", () => {
    it("sends a visitor to sign up", async () => {
        signOutSession();
        await show(LandingPage());
        expect(link("Create a workspace")).toBe("/register");
        expect(screen.queryByText("Open your workspace")).toBeNull();
    });

    it("sends someone signed in to their workspaces", async () => {
        signInAs("u1");
        await show(LandingPage());
        for (const cta of screen.getAllByRole("link", {
            name: "Open your workspace",
        })) {
            expect(cta).toHaveAttribute("href", "/dashboard");
        }
        expect(screen.queryByRole("link", { name: "Log in" })).toBeNull();
        expect(screen.queryByText("Create a workspace")).toBeNull();
    });
});
