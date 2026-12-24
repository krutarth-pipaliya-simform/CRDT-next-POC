import { createHash, randomBytes } from "node:crypto";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";
import { decode, encode, type JWT } from "next-auth/jwt";

import { db } from "@/lib/db";

const OLD_PASSWORD = "password123";
const NEW_PASSWORD = "brand-new-pass-456";
const SESSION_COOKIE = "authjs.session-token";

test.describe("A new password ends the sessions before it", () => {
    let email: string;
    let userId: string;

    test.beforeEach(async () => {
        email = `revoke_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;
        const user = await db.user.create({
            data: {
                name: "Two Browsers",
                email,
                password: await bcrypt.hash(OLD_PASSWORD, 10),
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

    async function signIn(page: Page) {
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(OLD_PASSWORD);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
    }

    async function createResetToken(): Promise<string> {
        const token = randomBytes(32).toString("hex");
        await db.verificationToken.create({
            data: {
                identifier: `password-reset:${email}`,
                token: createHash("sha256").update(token).digest("hex"),
                expires: new Date(Date.now() + 60 * 60 * 1000),
            },
        });
        return token;
    }

    /**
     * Makes the session due for its next check, as a minute of waiting would.
     * `legacy` also makes it one from before sessions had a version.
     */
    async function passAMinute(context: BrowserContext, legacy = false) {
        const cookie = (await context.cookies()).find(
            ({ name }) => name === SESSION_COOKIE,
        );
        const secret = process.env.AUTH_SECRET ?? "";
        const token = await decode({
            token: cookie?.value,
            secret,
            salt: SESSION_COOKIE,
        });
        if (!cookie || !token) throw new Error("No session to age");

        const aged: JWT = { ...token, userCheckedAt: 0 };
        if (legacy) delete aged.sessionVersion;
        const value = await encode({
            token: aged,
            secret,
            salt: SESSION_COOKIE,
        });
        await context.addCookies([{ ...cookie, value }]);
    }

    test("a change on the profile page keeps only that browser", async ({
        page,
        context,
        browser,
        baseURL,
    }) => {
        const otherContext = await browser.newContext({ baseURL });
        const other = await otherContext.newPage();
        await signIn(page);
        await signIn(other);

        // One signed in before the version existed is not signed out by it.
        await passAMinute(otherContext, true);
        await other.reload();
        await expect(other).toHaveURL(/\/dashboard/);

        // A reset link nobody used must not outlive the change.
        await createResetToken();
        await page.goto("/profile");
        // The page rendered after the change is due for a check too.
        await passAMinute(context);
        await page.getByLabel("Current Password").fill(OLD_PASSWORD);
        await page
            .getByLabel("New Password", { exact: false })
            .first()
            .fill(NEW_PASSWORD);
        await page.getByLabel("Confirm New Password").fill(NEW_PASSWORD);
        await page.getByRole("button", { name: "Update Password" }).click();
        await expect(page.getByText("Password updated.")).toBeVisible({
            timeout: 15000,
        });
        await expect(page).toHaveURL(/\/profile/);
        expect(
            await db.verificationToken.count({
                where: { identifier: `password-reset:${email}` },
            }),
        ).toBe(0);

        await passAMinute(otherContext);
        await other.goto("/dashboard");
        await expect(other).toHaveURL(/\/login/);

        await passAMinute(context);
        await page.goto("/dashboard");
        await expect(page).toHaveURL(/\/dashboard/);
        await otherContext.close();
    });

    test("a reset ends them all, also in the browser that made it", async ({
        page,
        browser,
        baseURL,
    }) => {
        const otherContext = await browser.newContext({ baseURL });
        const other = await otherContext.newPage();
        await signIn(page);
        await signIn(other);

        const token = await createResetToken();
        await page.goto(`/reset-password?token=${token}`);
        await page
            .getByLabel("New password", { exact: true })
            .fill(NEW_PASSWORD);
        await page
            .getByLabel("Confirm new password", { exact: true })
            .fill(NEW_PASSWORD);
        await page.getByRole("button", { name: "Set new password" }).click();
        await expect(
            page.getByText("Your password has been changed"),
        ).toBeVisible({ timeout: 15000 });
        // Not back to the dashboard on the old session.
        await page.getByRole("link", { name: "Log in", exact: true }).click();
        await expect(page).toHaveURL(/\/login/);

        await passAMinute(otherContext);
        await other.goto("/dashboard");
        await expect(other).toHaveURL(/\/login/);
        await otherContext.close();
    });
});
