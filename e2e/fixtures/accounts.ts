import { expect, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

export const TEST_PASSWORD = "password123";

/** An address no other run, worker or repeat uses. */
export function uniqueEmail(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;
}

export async function createVerifiedUser(name: string) {
    const email = uniqueEmail(name.toLowerCase().replaceAll(" ", "_"));
    const { id } = await db.user.create({
        data: {
            name,
            email,
            password: await bcrypt.hash(TEST_PASSWORD, 10),
            emailVerified: new Date(),
        },
    });
    return { id, name, email };
}

/** Fills in and sends the login form; what happens next is up to the test. */
export async function submitLogin(page: Page, email: string) {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function signIn(page: Page, email: string) {
    await submitLogin(page, email);
    await expect(
        page.getByRole("heading", { name: "Your workspaces" }),
    ).toBeVisible({ timeout: 15000 });
}

/**
 * Opens the account menu. After a full page load the button is there before
 * React listens to it, and a click in between does nothing; so click until
 * the button says the menu is open.
 */
export async function openAccountMenu(page: Page) {
    const button = page.getByRole("button", { name: /^Account menu/ });
    await expect(async () => {
        if ((await button.getAttribute("aria-expanded")) !== "true") {
            await button.click();
        }
        await expect(button).toHaveAttribute("aria-expanded", "true", {
            timeout: 1000,
        });
    }).toPass();
}
