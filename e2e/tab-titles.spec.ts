import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

/** What the browser tab says on pages behind the login. */
test.describe("Tab titles", () => {
    const password = "password123";
    const run = Date.now();
    const email = `titles_${run}@example.com`;
    let userId: string;
    let workspaceId: string;

    test.beforeAll(async () => {
        const user = await db.user.create({
            data: {
                name: "Tab Reader",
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

    test("name the page, the workspace and a renamed document", async ({
        page,
    }) => {
        await expect(page).toHaveTitle("Your workspaces · Converge");
        await page.goto(`/${workspaceId}`);
        await expect(page).toHaveTitle("Halden · Converge");
        await page.goto(`/${workspaceId}/tasks`);
        await expect(page).toHaveTitle("Tasks · Halden · Converge");
        await page.goto(`/${workspaceId}/settings/members`);
        await expect(page).toHaveTitle("Members · Halden · Converge");

        const document = await db.document.create({
            data: { title: "Plan", workspaceId },
        });
        await page.goto(`/${workspaceId}/documents/${document.id}`);
        await expect(page).toHaveTitle("Plan · Halden · Converge");
        const title = page.getByRole("textbox", { name: /title/i });
        await title.fill("Roadmap");
        await title.press("Enter");
        await expect(page).toHaveTitle("Roadmap · Halden · Converge");
    });

    test("say nothing about a private workspace of someone else", async ({
        page,
    }) => {
        const secret = await db.workspace.create({
            data: { name: "Secret merger" },
        });
        await page.goto(`/${secret.id}/tasks`);
        await expect(page).toHaveTitle("Access denied · Converge");
        await db.workspace.delete({ where: { id: secret.id } });
    });
});
