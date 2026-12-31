import { expect, test, type Browser, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

import { openAccountMenu } from "./fixtures/accounts";

/**
 * FR-12: presence and user status over the workspace presence room. One
 * member watches the workspace nav while another comes online and changes
 * their status; the watcher sees both without reloading.
 */
test.describe("Workspace presence and user status (FR-12)", () => {
    const stamp = Date.now();
    const password = "password123";
    const adminEmail = `presence_admin_${stamp}@example.com`;
    const watcherEmail = `presence_watcher_${stamp}@example.com`;
    let adminId: string;
    let watcherId: string;
    let workspaceId: string;

    test.beforeAll(async () => {
        const hashed = await bcrypt.hash(password, 10);
        const [admin, watcher] = await Promise.all([
            db.user.create({
                data: {
                    name: "Presence Admin",
                    email: adminEmail,
                    password: hashed,
                    emailVerified: new Date(),
                },
            }),
            db.user.create({
                data: {
                    name: "Presence Watcher",
                    email: watcherEmail,
                    password: hashed,
                    emailVerified: new Date(),
                },
            }),
        ]);
        adminId = admin.id;
        watcherId = watcher.id;
        const workspace = await db.workspace.create({
            data: {
                name: `Presence Workspace ${stamp}`,
                members: {
                    create: [
                        { userId: adminId, role: "ADMIN" },
                        { userId: watcherId, role: "MEMBER" },
                    ],
                },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterAll(async () => {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.user.deleteMany({
            where: { id: { in: [adminId, watcherId] } },
        });
    });

    async function signIn(browser: Browser, email: string): Promise<Page> {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(password);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
        return page;
    }

    test("a teammate coming online and changing status shows up live", async ({
        browser,
    }) => {
        const watcher = await signIn(browser, watcherEmail);
        await watcher.goto(`/${workspaceId}`);
        const roster = watcher.getByTestId("workspace-presence");
        const adminFace = roster.locator(`[data-presence-user="${adminId}"]`);

        await expect(
            roster.locator(`[data-presence-user="${watcherId}"]`),
        ).toHaveAttribute("data-presence-status", "AVAILABLE");
        await expect(adminFace).toHaveAttribute(
            "data-presence-status",
            "OFFLINE",
        );

        const admin = await signIn(browser, adminEmail);
        await admin.goto(`/${workspaceId}`);
        await expect(adminFace).toHaveAttribute(
            "data-presence-status",
            "AVAILABLE",
            { timeout: 15000 },
        );
        await expect(roster).toContainText("2 online");

        // Busy, from the account menu
        await openAccountMenu(admin);
        await admin.getByRole("radio", { name: "Busy" }).click();
        await expect(
            admin.getByRole("button", { name: /^Account menu.*Busy$/ }),
        ).toBeVisible();

        // The watcher's page was not reloaded
        await expect(adminFace).toHaveAttribute(
            "data-presence-status",
            "BUSY",
            {
                timeout: 15000,
            },
        );

        // Saved: it survives a reload, and is the account's, not the tab's
        await admin.reload();
        await expect(
            admin.getByRole("button", { name: /^Account menu.*Busy$/ }),
        ).toBeVisible();
        const saved = await db.user.findUnique({
            where: { id: adminId },
            select: { status: true },
        });
        expect(saved?.status).toBe("BUSY");

        // Leaving takes them offline
        await admin.context().close();
        await expect(adminFace).toHaveAttribute(
            "data-presence-status",
            "OFFLINE",
            { timeout: 45000 },
        );

        await watcher.context().close();
    });
});
