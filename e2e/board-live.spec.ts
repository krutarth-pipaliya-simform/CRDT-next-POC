import { expect, test, type Browser, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

import { openingFrames } from "./fixtures/live-frames";

/**
 * FR-15: two people on one board. Every change reaches the other board
 * without a reload, and nobody's edit is overwritten without them knowing.
 */
test.describe("Live board", () => {
    test.describe.configure({ mode: "serial" });

    const stamp = Date.now();
    const password = "password123";
    const people = ["ada", "bob", "gus"] as const;
    type Person = (typeof people)[number];
    const emailOf = (person: Person) => `board_${person}_${stamp}@example.com`;
    let workspaceId: string;
    let userIds: string[] = [];

    test.beforeAll(async () => {
        const hashed = await bcrypt.hash(password, 10);
        const users = await Promise.all(
            people.map((person) =>
                db.user.create({
                    data: {
                        name: `Board ${person}`,
                        email: emailOf(person),
                        password: hashed,
                        emailVerified: new Date(),
                    },
                }),
            ),
        );
        userIds = users.map((user) => user.id);
        const [ada, bob, gus] = userIds;
        const workspace = await db.workspace.create({
            data: {
                name: `Live Board ${stamp}`,
                members: {
                    create: [
                        { userId: ada, role: "ADMIN" },
                        { userId: bob, role: "MEMBER" },
                        { userId: gus, role: "GUEST" },
                    ],
                },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterAll(async () => {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        await db.user.deleteMany({ where: { id: { in: userIds } } });
    });

    async function openBoard(browser: Browser, person: Person): Promise<Page> {
        const context = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
        });
        const page = await context.newPage();
        await page.goto("/login");
        await page.getByLabel("Email").fill(emailOf(person));
        await page.getByLabel("Password").fill(password);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
        const stream = page.waitForResponse((response) =>
            response.url().includes("/api/live?board="),
        );
        await page.goto(`/${workspaceId}/tasks`);
        await stream;
        return page;
    }

    const card = (page: Page, title: string) =>
        page.getByRole("article", { name: `Task: ${title}`, exact: true });
    const dialog = (page: Page) => page.locator("dialog[open]");

    async function openTask(page: Page, title: string) {
        await card(page, title).getByRole("heading").click();
        await expect(dialog(page)).toBeVisible();
    }

    test("creates, edits, moves and deletes reach the other boards", async ({
        browser,
    }) => {
        const ada = await openBoard(browser, "ada");
        const bob = await openBoard(browser, "bob");
        const gus = await openBoard(browser, "gus");

        await ada.getByRole("button", { name: "New task" }).first().click();
        await dialog(ada).getByLabel("Task title").fill("Shared card");
        await dialog(ada)
            .getByRole("button", { name: "Create task", exact: true })
            .click();
        for (const page of [bob, gus]) {
            await expect(card(page, "Shared card")).toBeVisible();
        }

        await openTask(bob, "Shared card");
        await dialog(bob).getByLabel("Task title").fill("Renamed card");
        await dialog(bob).getByRole("button", { name: "Save changes" }).click();
        await expect(card(ada, "Renamed card")).toBeVisible();

        await card(ada, "Renamed card").focus();
        await ada.keyboard.press("Space");
        await expect(ada.getByTestId("kanban-column-TODO")).toHaveClass(
            /ring-inset/,
        );
        await ada.keyboard.press("ArrowRight");
        await expect(ada.getByTestId("kanban-column-IN_PROGRESS")).toHaveClass(
            /ring-inset/,
        );
        await ada.keyboard.press("Space");
        for (const page of [bob, gus]) {
            await expect(
                card(page, "Renamed card").and(
                    page
                        .getByTestId("kanban-column-IN_PROGRESS")
                        .getByRole("article"),
                ),
            ).toBeVisible();
        }

        // The dragged copy stays for the length of the drop animation.
        await expect(card(ada, "Renamed card")).toHaveCount(1);

        // Bob deletes it while Ada has it open.
        await openTask(ada, "Renamed card");
        await openTask(bob, "Renamed card");
        await dialog(bob)
            .getByRole("button", { name: "Delete", exact: true })
            .click();
        await dialog(bob).getByRole("button", { name: "Delete task" }).click();
        await expect(dialog(ada).getByRole("alert")).toContainText(
            "This task was deleted",
        );
        await expect(card(gus, "Renamed card")).toHaveCount(0);

        for (const page of [ada, bob, gus]) await page.context().close();
    });

    test("an edit of the same field is not overwritten unseen", async ({
        browser,
    }) => {
        const { id } = await db.task.create({
            data: { title: "Plan", description: "First", workspaceId },
        });
        const stored = () =>
            db.task.findUniqueOrThrow({
                where: { id },
                select: { title: true, description: true },
            });
        const ada = await openBoard(browser, "ada");
        const bob = await openBoard(browser, "bob");

        await openTask(bob, "Plan");
        await dialog(bob).getByLabel("Description").fill("Bob's text");

        await openTask(ada, "Plan");
        await dialog(ada).getByLabel("Task title").fill("Plan B");
        await dialog(ada).getByLabel("Description").fill("Ada's text");
        await dialog(ada).getByRole("button", { name: "Save changes" }).click();
        await expect(dialog(ada)).toHaveCount(0);

        // Bob sees her title, a warning about her text, and his own text.
        await expect(dialog(bob).getByLabel("Task title")).toHaveValue(
            "Plan B",
        );
        await expect(dialog(bob).getByRole("alert")).toContainText(
            "Ada's text",
        );
        await expect(dialog(bob).getByLabel("Description")).toHaveValue(
            "Bob's text",
        );

        await dialog(bob).getByRole("button", { name: "Save changes" }).click();
        await expect(dialog(bob).getByRole("alert")).toContainText(
            "Not saved yet",
        );
        expect((await stored()).description).toBe("Ada's text");

        await dialog(bob).getByRole("button", { name: "Save changes" }).click();
        await expect(dialog(bob)).toHaveCount(0);
        expect(await stored()).toEqual({
            title: "Plan B",
            description: "Bob's text",
        });

        for (const page of [ada, bob]) await page.context().close();
    });

    test("a changed role shows on the member's open board", async ({
        browser,
    }) => {
        const bob = await openBoard(browser, "bob");
        const ada = await openBoard(browser, "ada");
        await ada.goto(`/${workspaceId}/settings/members`);
        const role = ada.getByRole("combobox", { name: "Role for Board bob" });
        const newTask = bob.getByRole("button", { name: "New task" });

        await expect(newTask).toBeVisible();
        await role.selectOption("GUEST");
        await expect(newTask).toHaveCount(0);
        await expect(
            bob.getByText("You can read this board but no longer edit it."),
        ).toBeVisible();
        await expect(role).toBeEnabled();
        await role.selectOption("MEMBER");
        await expect(newTask).toBeVisible();

        for (const page of [ada, bob]) await page.context().close();
    });

    test("someone removed from the workspace gets no more updates", async ({
        browser,
    }) => {
        const bob = await openBoard(browser, "bob");
        const ada = await openBoard(browser, "ada");
        await db.workspaceMember.deleteMany({
            where: { workspaceId, user: { email: emailOf("bob") } },
        });

        await ada.getByRole("button", { name: "New task" }).first().click();
        await dialog(ada).getByLabel("Task title").fill("Private now");
        await dialog(ada)
            .getByRole("button", { name: "Create task", exact: true })
            .click();

        await expect(bob).toHaveURL(/\/unauthorized/, { timeout: 15000 });
        expect(await openingFrames(bob, `board=${workspaceId}`)).toEqual([
            "inbox",
            "revoked",
        ]);

        for (const page of [ada, bob]) await page.context().close();
    });

    // Over HTTP/1.1 a browser opens six connections per site for all its tabs
    // together. Playwright's pages all count as visible, like windows side by
    // side, so without a limit seven boards would leave none for a request.
    test("seven open boards leave room for requests", async ({ browser }) => {
        const ada = await openBoard(browser, "ada");
        const boards = [ada];
        while (boards.length < 7) {
            const page = await ada.context().newPage();
            await page.goto(`/${workspaceId}/tasks`);
            await expect(
                page.getByRole("button", { name: "New task" }).first(),
            ).toBeVisible();
            boards.push(page);
        }

        const last = boards[6];
        await last.getByRole("button", { name: "New task" }).first().click();
        await dialog(last).getByLabel("Task title").fill("Seen by seven");
        await dialog(last)
            .getByRole("button", { name: "Create task", exact: true })
            .click();
        for (const page of boards) {
            await expect(card(page, "Seen by seven")).toBeVisible({
                timeout: 15000,
            });
        }

        await ada.context().close();
    });
});
