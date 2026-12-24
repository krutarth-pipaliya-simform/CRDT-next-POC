import { expect, test, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

import { openAccountMenu } from "./fixtures/accounts";

// Needs a server with the service worker on: a production build, or `next dev`
// with NEXT_PUBLIC_PWA_DEV="true" (playwright.config.ts sets it).
test.use({ serviceWorkers: "allow" });

const PASSWORD = "password123";

test.describe("Installable app", () => {
    test("serves the PWA files to signed-out visitors", async ({ request }) => {
        for (const [path, type] of [
            ["/manifest.webmanifest", "manifest+json"],
            ["/sw.js", "javascript"],
            ["/sw-push.js", "javascript"],
            ["/offline", "text/html"],
            ["/icons/icon-192.png", "image/png"],
            ["/icons/icon-512.png", "image/png"],
        ]) {
            const response = await request.get(path, { maxRedirects: 0 });
            expect(response.status(), path).toBe(200);
            expect(response.headers()["content-type"], path).toContain(type);
        }
    });

    test("refuses to sync tasks signed out or from another site", async ({
        request,
        baseURL,
    }) => {
        const signedOut = await request.post("/api/sync/tasks", {
            headers: { origin: baseURL ?? "" },
            data: {},
            maxRedirects: 0,
        });
        expect(signedOut.status()).toBe(401);

        const crossSite = await request.post("/api/sync/tasks", {
            headers: { origin: "https://evil.example" },
            data: {},
        });
        expect(crossSite.status()).toBe(403);
    });
});

test.describe("Offline use", () => {
    test.describe.configure({ mode: "serial" });

    const stamp = Date.now();
    const users = ["a", "b"].map((name) => ({
        name: `PWA ${name}`,
        email: `pwa_${name}_${stamp}@example.com`,
    }));
    let userIds: string[] = [];
    let workspaceId = "";

    test.beforeAll(async () => {
        const password = await bcrypt.hash(PASSWORD, 10);
        userIds = [];
        for (const user of users) {
            const created = await db.user.create({
                data: { ...user, password, emailVerified: new Date() },
            });
            userIds.push(created.id);
        }
        const workspace = await db.workspace.create({
            data: {
                name: `PWA Workspace ${stamp}`,
                members: { create: { userId: userIds[0], role: "ADMIN" } },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterAll(async () => {
        if (workspaceId) {
            await db.workspace.deleteMany({ where: { id: workspaceId } });
        }
        await db.user.deleteMany({ where: { id: { in: userIds } } });
    });

    async function loginAs(page: Page, email: string) {
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(PASSWORD);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15_000 });
    }

    async function waitForWorker(page: Page) {
        const running = await page.evaluate(async () => {
            const timeout = new Promise<false>((resolve) =>
                setTimeout(() => resolve(false), 15_000),
            );
            const ready = navigator.serviceWorker.ready.then(() => true);
            return Promise.race([ready, timeout]);
        });
        expect(
            running,
            "no service worker: start the server as a production build or with NEXT_PUBLIC_PWA_DEV=true",
        ).toBe(true);
    }

    /** Paths of the pages saved for offline use. */
    function savedPages(page: Page): Promise<string[]> {
        return page.evaluate(async () => {
            const paths: string[] = [];
            for (const name of await caches.keys()) {
                if (!name.startsWith("converge-pages-")) continue;
                const cache = await caches.open(name);
                for (const { url } of await cache.keys()) {
                    paths.push(new URL(url).pathname);
                }
            }
            return paths;
        });
    }

    async function openBoard(page: Page) {
        await page.goto(`/${workspaceId}/tasks`);
        await waitForWorker(page);
        await expect
            .poll(() => savedPages(page), { timeout: 20_000 })
            .toContain(`/${workspaceId}/tasks`);
    }

    test("shows a visited page offline and forgets it on sign-out", async ({
        page,
        context,
    }) => {
        await loginAs(page, users[0].email);
        await openBoard(page);

        await context.setOffline(true);
        await page.goto(`/${workspaceId}/tasks`);
        await expect(
            page.getByRole("heading", { name: "The Board", exact: true }),
        ).toBeVisible();

        // Each in its own tab: the offline page reloads itself on `online`,
        // which would interrupt the next `goto` in the same tab.
        // Never opened, so there is nothing to show but the offline page.
        const unopened = await context.newPage();
        await unopened.goto(`/${workspaceId}/activity`);
        await expect(
            unopened.getByRole("button", { name: "Try again" }),
        ).toBeVisible();
        await unopened.close();

        // A document is never opened from an old copy.
        const document = await context.newPage();
        await document.goto(`/${workspaceId}/documents/some-document`);
        await expect(
            document.getByText("Documents always need a connection to open"),
        ).toBeVisible();
        await document.close();

        await context.setOffline(false);
        await page.goto("/dashboard");
        await openAccountMenu(page);
        await page.getByRole("button", { name: "Log out" }).click();
        await page.waitForURL(/\/login/);
        expect(await savedPages(page)).toEqual([]);

        await context.setOffline(true);
        await page.goto(`/${workspaceId}/tasks`);
        await expect(
            page.getByRole("button", { name: "Try again" }),
        ).toBeVisible();
        await context.setOffline(false);
    });

    test("forgets saved pages when the session is gone and another user signs in", async ({
        page,
        context,
    }) => {
        await loginAs(page, users[0].email);
        await openBoard(page);

        // The session ends without our sign-out button.
        // Leaving first ends the board's prefetches: an answer arriving after
        // the cookies are gone would set the session cookie again.
        await page.goto("about:blank");
        await context.clearCookies();
        await loginAs(page, users[1].email);
        await expect
            .poll(() => savedPages(page))
            .not.toContain(`/${workspaceId}/tasks`);
    });

    test("creates a task written offline, once, when back online", async ({
        page,
        context,
    }) => {
        const title = `Written offline ${stamp}`;
        await loginAs(page, users[0].email);
        await openBoard(page);

        await context.setOffline(true);
        await page.getByRole("button", { name: "New task" }).click();
        const dialog = page.locator("dialog[open]");
        await dialog.getByLabel("Task title").fill(title);
        await dialog
            .getByRole("button", { name: "Create task", exact: true })
            .click();
        await expect(dialog).not.toBeVisible();
        const pending = page.getByTestId("unsent-task-card");
        await expect(pending).toContainText(title);
        expect(await db.task.count({ where: { workspaceId } })).toBe(0);

        await context.setOffline(false);
        await expect(
            page.getByTestId("task-card").filter({ hasText: title }),
        ).toBeVisible({ timeout: 30_000 });
        await expect(pending).toHaveCount(0);
        expect(await db.task.count({ where: { workspaceId, title } })).toBe(1);
    });
});
