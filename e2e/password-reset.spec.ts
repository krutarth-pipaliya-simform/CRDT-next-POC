import { expect, test, type Page, type Request } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

import { emailedLink } from "./fixtures/mail";
import { expectStandIns } from "./fixtures/stripe-webhook";

test.describe("Password reset (FR-3)", () => {
    let email: string;
    let userId: string;
    const oldPassword = "password123";
    const newPassword = "brand-new-pass-456";

    test.beforeEach(async ({ request }) => {
        await expectStandIns(request);
        email = `reset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;
        const user = await db.user.create({
            data: {
                name: "Reset User",
                email,
                password: await bcrypt.hash(oldPassword, 10),
                emailVerified: new Date(),
            },
        });
        userId = user.id;
    });

    test.afterEach(async () => {
        await db.verificationToken.deleteMany({
            where: { identifier: `password-reset:${email}` },
        });
        await db.user.deleteMany({ where: { id: userId } });
    });

    async function requestResetLink(page: Page, address: string) {
        await page.goto("/login");
        await page.getByRole("link", { name: "Forgot password?" }).click();
        await expect(
            page.getByRole("heading", { name: "Forgot your password" }),
        ).toBeVisible();
        await page.getByLabel("Email").fill(address);
        await page.getByRole("button", { name: "Send reset link" }).click();
        await expect(
            page.getByText("If an account exists for that email"),
        ).toBeVisible({ timeout: 15000 });
    }

    async function logIn(page: Page, password: string) {
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(password);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
    }

    test("resets the password through the emailed link, once", async ({
        page,
    }) => {
        await requestResetLink(page, email);

        const resetUrl = await emailedLink(
            page.request,
            email,
            "Reset your password",
        );
        // Outside production the page offers the same link.
        await expect(
            page.getByRole("link", { name: "Reset password now" }),
        ).toHaveAttribute("href", resetUrl);
        expect(resetUrl).toMatch(/\/reset-password\?token=[a-f0-9]{64}$/);

        // Only the hash is stored, never the emailed token.
        const rawToken = resetUrl.split("token=")[1];
        const stored = await db.verificationToken.findFirst({
            where: { identifier: `password-reset:${email}` },
        });
        expect(stored?.token).toHaveLength(64);
        expect(stored?.token).not.toBe(rawToken);

        await page.goto(resetUrl);
        await expect(
            page.getByRole("heading", { name: "Choose a new password" }),
        ).toBeVisible();

        await page
            .getByLabel("New password", { exact: true })
            .fill(newPassword);
        await page
            .getByLabel("Confirm new password", { exact: true })
            .fill("does-not-match");
        await page.getByRole("button", { name: "Set new password" }).click();
        await expect(page.getByText("Passwords do not match")).toBeVisible();

        // React resets a form after its action runs, so both fields are empty.
        await page
            .getByLabel("New password", { exact: true })
            .fill(newPassword);
        await page
            .getByLabel("Confirm new password", { exact: true })
            .fill(newPassword);
        await page.getByRole("button", { name: "Set new password" }).click();
        await expect(
            page.getByText("Your password has been changed"),
        ).toBeVisible({ timeout: 15000 });

        // The link is spent.
        await page.goto(resetUrl);
        await expect(
            page.getByText(
                "This reset link is invalid or has already been used.",
            ),
        ).toBeVisible();

        await logIn(page, oldPassword);
        await expect(page.getByText("Invalid email or password")).toBeVisible();

        await logIn(page, newPassword);
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
    });

    test("answers the same way for an unknown address", async ({ page }) => {
        await requestResetLink(page, `nobody_${Date.now()}@example.com`);
        await expect(
            page.getByRole("link", { name: "Reset password now" }),
        ).toHaveCount(0);
    });

    test("refuses an expired link", async ({ page }) => {
        await requestResetLink(page, email);
        const resetUrl = await page
            .getByRole("link", { name: "Reset password now" })
            .getAttribute("href");

        await db.verificationToken.updateMany({
            where: { identifier: `password-reset:${email}` },
            data: { expires: new Date(Date.now() - 1000) },
        });

        await page.goto(resetUrl ?? "/reset-password");
        await expect(
            page.getByText("This reset link has expired."),
        ).toBeVisible();
        await expect(
            page.getByRole("link", { name: "Request a new link" }),
        ).toBeVisible();
    });

    /** Keeps the scripts of the page's next load waiting until released. */
    async function holdScripts(page: Page) {
        const pattern = "**/_next/static/**/*.js*";
        let release = () => {};
        const released = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route(pattern, async (route) => {
            await released;
            await route.continue();
        });
        return release;
    }

    test("sends forms submitted before the page has loaded, and no Referer shows the token", async ({
        page,
        baseURL,
    }) => {
        const requests: Request[] = [];
        page.on("request", (request) => requests.push(request));
        const posts = () => requests.filter((r) => r.method() === "POST");

        let releaseScripts = await holdScripts(page);
        await page.goto("/forgot-password", { waitUntil: "commit" });
        await page.getByLabel("Email").fill(email);
        await page.getByRole("button", { name: "Send reset link" }).click();
        expect(posts()).toHaveLength(0);
        releaseScripts();
        await expect(
            page.getByText("If an account exists for that email"),
        ).toBeVisible({ timeout: 15000 });

        const resetUrl = await emailedLink(
            page.request,
            email,
            "Reset your password",
        );
        const token = resetUrl.split("token=")[1];

        await page.unrouteAll();
        requests.length = 0;
        releaseScripts = await holdScripts(page);
        await page.goto(resetUrl, { waitUntil: "commit" });
        await page
            .getByLabel("New password", { exact: true })
            .fill(newPassword);
        await page
            .getByLabel("Confirm new password", { exact: true })
            .fill(newPassword);
        await page.getByRole("button", { name: "Set new password" }).click();
        expect(posts()).toHaveLength(0);
        releaseScripts();
        await expect(
            page.getByText("Your password has been changed"),
        ).toBeVisible({ timeout: 15000 });

        // Next.js refuses an action whose Origin is "null".
        expect(await posts()[0].headerValue("origin")).toBe(baseURL);
        for (const request of requests) {
            // The font of Next's development overlay, which production does not
            // have. In CI, Playwright's Chromium 151 sent the full address for
            // it, though the page's other requests kept to the policy; Chrome
            // 158 does not.
            if (new URL(request.url()).pathname.startsWith("/__nextjs_font/")) {
                continue;
            }
            const referer = await request.headerValue("referer");
            expect(referer ?? "", request.url()).not.toContain(token);
        }

        await logIn(page, newPassword);
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
    });
});
