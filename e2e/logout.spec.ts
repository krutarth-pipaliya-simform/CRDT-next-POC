import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

import { openAccountMenu } from "./fixtures/accounts";

import type { Page } from "@playwright/test";

const PASSWORD = "password123";
const SESSION_COOKIE = "authjs.session-token";

test.describe("Signing out", () => {
    let email: string;
    let userId: string;

    test.beforeAll(async () => {
        email = `logout_${Date.now()}@example.com`;
        const user = await db.user.create({
            data: {
                name: "Sign Out Tester",
                email,
                password: await bcrypt.hash(PASSWORD, 10),
                emailVerified: new Date(),
            },
        });
        userId = user.id;
    });

    test.afterAll(async () => {
        await db.user.deleteMany({ where: { id: userId } });
    });

    async function signIn(page: Page) {
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(PASSWORD);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
    }

    async function signOut(page: Page) {
        await openAccountMenu(page);
        await page.getByRole("button", { name: "Log out" }).click();
        await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
    }

    test("sticks when a response with a renewed session arrives late", async ({
        page,
        context,
        baseURL,
        playwright,
    }) => {
        await signIn(page);

        // A page request answered before sign-out, whose response (with its
        // renewed session cookie) reaches the browser only after it.
        const inFlight = await playwright.request.newContext({
            baseURL,
            storageState: await context.storageState(),
        });
        await inFlight.get("/dashboard");
        const late = (await inFlight.storageState()).cookies.filter(
            ({ name }) => name === SESSION_COOKIE,
        );
        await inFlight.dispose();
        expect(late).toHaveLength(1);

        await signOut(page);
        await context.addCookies(late);

        await page.goto("/dashboard");
        await expect(page).toHaveURL(/\/login/);

        // Route handlers read the session without the proxy's help.
        await context.addCookies(late);
        const session = await context.request.get("/api/auth/session");
        expect(await session.json()).toBeNull();

        // Signing in again works at once, with the old cookie still around.
        await context.addCookies(late);
        await signIn(page);
        await page.reload();
        await expect(page).toHaveURL(/\/dashboard/);
    });

    test("the next person does not land on the previous one's page", async ({
        page,
    }) => {
        const workspace = await db.workspace.create({
            data: {
                name: "Private To One",
                members: { create: { userId, role: "ADMIN" } },
            },
        });
        const nextEmail = `next_${Date.now()}@example.com`;
        const next = await db.user.create({
            data: {
                name: "Next Person",
                email: nextEmail,
                password: await bcrypt.hash(PASSWORD, 10),
                emailVerified: new Date(),
            },
        });

        await signIn(page);
        await page.goto(`/${workspace.id}/tasks`);
        await signOut(page);
        await page.goBack();
        await expect(page).toHaveURL(/\/login\?callbackUrl=.+tasks/);

        await page.getByLabel("Email").fill(nextEmail);
        await page.getByLabel("Password").fill(PASSWORD);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(page).toHaveURL(/\/dashboard$/, { timeout: 15000 });

        // The owner still gets back to it.
        await signOut(page);
        await page.goto(`/${workspace.id}/tasks`);
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(PASSWORD);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(page).toHaveURL(new RegExp(`/${workspace.id}/tasks$`), {
            timeout: 15000,
        });

        await db.workspace.deleteMany({ where: { id: workspace.id } });
        await db.user.deleteMany({ where: { id: next.id } });
    });

    test("signs out the other tabs too", async ({ page, context }) => {
        await signIn(page);
        const otherTab = await context.newPage();
        await otherTab.goto("/dashboard");
        await expect(otherTab).toHaveURL(/\/dashboard/);

        await signOut(page);
        await otherTab.reload();
        await expect(otherTab).toHaveURL(/\/login/);
    });
});
