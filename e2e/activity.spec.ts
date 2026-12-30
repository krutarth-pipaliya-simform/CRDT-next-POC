import { expect, test, type Browser, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

import { openingFrames } from "./fixtures/live-frames";

/**
 * FR-13: the workspace activity stream. One member watches the activity
 * page while another creates a document, and the event arrives over SSE
 * without a reload. Someone who cannot open the workspace is refused.
 */
test.describe("Workspace activity stream (FR-13)", () => {
    const stamp = Date.now();
    const password = "password123";
    let adminId: string;
    let memberId: string;
    let workspaceId: string;

    test.beforeAll(async () => {
        const hashed = await bcrypt.hash(password, 10);
        const [admin, member] = await Promise.all([
            db.user.create({
                data: {
                    name: "Activity Admin",
                    email: `activity_admin_${stamp}@example.com`,
                    password: hashed,
                    emailVerified: new Date(),
                },
            }),
            db.user.create({
                data: {
                    name: "Activity Watcher",
                    email: `activity_watcher_${stamp}@example.com`,
                    password: hashed,
                    emailVerified: new Date(),
                },
            }),
        ]);
        adminId = admin.id;
        memberId = member.id;
        const workspace = await db.workspace.create({
            data: {
                name: `Activity Workspace ${stamp}`,
                members: {
                    create: [
                        { userId: adminId, role: "ADMIN" },
                        { userId: memberId, role: "MEMBER" },
                    ],
                },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterAll(async () => {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.user.deleteMany({
            where: { id: { in: [adminId, memberId] } },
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

    test("a new document appears live in a teammate's team activity", async ({
        browser,
    }) => {
        const watcher = await signIn(
            browser,
            `activity_watcher_${stamp}@example.com`,
        );
        await watcher.goto(`/${workspaceId}/activity`);
        const feed = watcher.getByTestId("team-activity");
        await expect(feed).toBeVisible();
        await expect(feed).toContainText("live", { timeout: 15000 });

        const actor = await signIn(
            browser,
            `activity_admin_${stamp}@example.com`,
        );
        await actor.goto(`/${workspaceId}/documents`);
        await actor
            .getByRole("button", { name: "New document" })
            .or(actor.getByRole("button", { name: "Create First Document" }))
            .first()
            .click();
        const title = `Live Activity Doc ${stamp}`;
        await actor.getByLabel("Document Title").fill(title);
        await actor.getByRole("button", { name: "Create Document" }).click();
        await expect(actor).toHaveURL(new RegExp(`/${workspaceId}/documents/`));

        // No reload on the watcher's page: the row arrives over SSE.
        await expect(feed).toContainText(
            `Activity Admin started the document “${title}”`,
            { timeout: 15000 },
        );

        // A reload renders it from the database too.
        await watcher.reload();
        await expect(watcher.getByTestId("team-activity")).toContainText(title);

        await watcher.context().close();
        await actor.context().close();
    });

    test("an open feed drops a deleted task's title when it reconnects", async ({
        browser,
    }) => {
        const task = await db.task.create({
            data: { title: `Deleted Task ${stamp}`, workspaceId },
        });
        const about = { workspaceId, targetId: task.id };
        await db.activityEvent.create({
            data: {
                ...about,
                kind: "TASK_CREATED",
                actorId: adminId,
                subject: task.title,
            },
        });
        const page = await signIn(
            browser,
            `activity_watcher_${stamp}@example.com`,
        );
        await page.goto(`/${workspaceId}/activity`);
        const feed = page.getByTestId("team-activity");
        await expect(feed).toContainText("live", { timeout: 15000 });
        await expect(feed).toContainText(task.title);

        await db.$transaction([
            db.task.delete({ where: { id: task.id } }),
            db.activityEvent.deleteMany({ where: about }),
        ]);

        // A page in the background lets go of its stream after a while.
        const setHidden = (hidden: boolean) =>
            page.evaluate((value) => {
                Object.defineProperty(document, "hidden", {
                    configurable: true,
                    value,
                });
                document.dispatchEvent(new Event("visibilitychange"));
            }, hidden);
        await setHidden(true);
        await expect(feed).toContainText("connecting", { timeout: 15000 });
        await setHidden(false);
        await expect(feed).not.toContainText(task.title, { timeout: 15000 });
        await page.context().close();
    });

    test("the stream refuses someone who cannot open the workspace", async ({
        browser,
    }) => {
        const outsiderEmail = `activity_outsider_${stamp}@example.com`;
        const outsider = await db.user.create({
            data: {
                name: "Outsider",
                email: outsiderEmail,
                password: await bcrypt.hash(password, 10),
                emailVerified: new Date(),
            },
        });
        const page = await signIn(browser, outsiderEmail);

        expect(await openingFrames(page, `activity=${workspaceId}`)).toEqual([
            "inbox",
            "revoked",
        ]);

        await page.context().close();
        await db.user.deleteMany({ where: { id: outsider.id } });
    });
});
