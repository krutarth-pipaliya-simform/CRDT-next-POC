import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

test.describe("Notifications of a deleted task", () => {
    const password = "password123";
    const run = Date.now();
    const email = `gone_${run}@example.com`;
    let userId: string;
    let workspaceId: string;

    test.beforeAll(async () => {
        const user = await db.user.create({
            data: {
                name: "Task Reader",
                email,
                password: await bcrypt.hash(password, 10),
                emailVerified: new Date(),
            },
        });
        userId = user.id;
        const workspace = await db.workspace.create({
            data: {
                name: "Halden",
                members: { create: { userId, role: "ADMIN" } },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterAll(async () => {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.user.deleteMany({ where: { id: userId } });
    });

    test.beforeEach(async ({ page }) => {
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await page.waitForURL(/\/dashboard/);
    });

    test("go with it, and others stay", async ({ page }) => {
        const task = await db.task.create({
            data: { title: "Doomed", position: 1024, workspaceId },
        });
        const row = {
            type: "TASK_ASSIGNED" as const,
            workspaceId,
            recipientId: userId,
        };
        await db.notification.createMany({
            data: [
                { ...row, title: "Doomed", targetId: task.id },
                { ...row, title: "Other", targetId: "other" },
            ],
        });
        await page.goto(`/${workspaceId}/tasks`);
        await page.getByText("Doomed").click();
        const dialog = page.locator("dialog[open]");
        await dialog
            .getByRole("button", { name: "Delete", exact: true })
            .click();
        await dialog.getByRole("button", { name: "Delete task" }).click();
        await expect
            .poll(() =>
                db.notification.findMany({
                    where: { recipientId: userId },
                    select: { title: true },
                }),
            )
            .toEqual([{ title: "Other" }]);
    });
});
