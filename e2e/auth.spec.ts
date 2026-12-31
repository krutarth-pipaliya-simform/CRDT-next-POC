import { expect, test, type Page } from "@playwright/test";

import { db } from "@/lib/db";

import {
    signIn,
    submitLogin,
    TEST_PASSWORD,
    uniqueEmail,
} from "./fixtures/accounts";
import { emailedLink } from "./fixtures/mail";
import { expectStandIns } from "./fixtures/stripe-webhook";

test.describe("Authentication", () => {
    // Several full page loads each, which a cold `next dev` compiles first.
    test.describe.configure({ timeout: 120_000 });

    let email: string;

    test.beforeEach(async ({ request }) => {
        await expectStandIns(request);
        email = uniqueEmail("signup");
    });

    test.afterEach(async () => {
        await db.verificationToken.deleteMany({
            where: { identifier: { endsWith: email } },
        });
        await db.user.deleteMany({ where: { email } });
    });

    /** Registers through the form and returns the link in the email sent. */
    async function register(page: Page): Promise<string> {
        await page.goto("/register");
        await expect(
            page.getByRole("heading", { name: "Create your account" }),
        ).toBeVisible();
        await page.getByLabel("Name").fill("Test User");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(TEST_PASSWORD);
        await page
            .getByRole("button", { name: "Create account", exact: true })
            .click();
        await expect(
            page.getByText("Confirmation email sent! Please check your inbox."),
        ).toBeVisible({ timeout: 15000 });

        const link = await emailedLink(
            page.request,
            email,
            "Verify your email address",
        );
        expect(link).toMatch(/\/verify-email\?token=[a-f0-9]{64}$/);
        // Outside production the page offers the same link.
        await expect(
            page.getByRole("link", { name: "Verify email now" }),
        ).toHaveAttribute("href", link);
        return link;
    }

    async function submitPassword(page: Page, password: string) {
        await page.getByLabel("Password").fill(password);
        await page
            .getByRole("button", { name: "Verify email", exact: true })
            .click();
    }

    async function verify(page: Page, link: string) {
        await page.goto(link);
        await submitPassword(page, TEST_PASSWORD);
        await expect(
            page.getByRole("heading", { name: "Email verified" }),
        ).toBeVisible({ timeout: 15000 });
    }

    test("registers, verifies through the emailed link, and signs in", async ({
        page,
    }) => {
        const verifyUrl = await register(page);

        await verify(page, verifyUrl);

        await page.getByRole("link", { name: "Proceed to log in" }).click();
        await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
        await signIn(page, email);

        // Opening it again is no failure.
        await page.goto(verifyUrl);
        await expect(
            page.getByRole("heading", { name: "Email verified" }),
        ).toBeVisible();
        await expect(page.getByText("already verified")).toBeVisible();
    });

    test("keeps an unverified user out until the link and password are used", async ({
        page,
    }) => {
        const verifyUrl = await register(page);

        await submitLogin(page, email);
        await expect(
            page.getByText("Your email is not verified."),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Resend verification email" }),
        ).toBeVisible();

        // Refused for real: there is no session behind the message.
        await page.goto("/dashboard");
        await expect(page).toHaveURL(/\/login/);

        // A made-up token changes nothing.
        await page.goto(`/verify-email?token=${"0".repeat(64)}`);
        await expect(
            page.getByRole("heading", { name: "Verification failed" }),
        ).toBeVisible();
        await submitLogin(page, email);
        await expect(
            page.getByText("Your email is not verified."),
        ).toBeVisible();

        // Nor does opening the real link, as a mail scanner does, or using it
        // without the password, as the owner of a stranger's address would.
        await page.goto(verifyUrl);
        await submitPassword(page, "not-the-password");
        await expect(
            page.getByText("That is not the password of this account."),
        ).toBeVisible();
        await submitLogin(page, email);
        await expect(
            page.getByText("Your email is not verified."),
        ).toBeVisible();

        await verify(page, verifyUrl);
        await signIn(page, email);
    });

    test("should show error for invalid login", async ({ page }) => {
        await page.goto("/login");

        await page.getByLabel("Email").fill("wrong@example.com");
        await page.getByLabel("Password").fill("wrongpassword");

        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();

        // Should display the invalid credentials error
        await expect(page.getByText("Invalid email or password")).toBeVisible();
    });
});
