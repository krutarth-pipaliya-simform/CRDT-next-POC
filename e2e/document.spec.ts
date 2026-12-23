import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

test.describe("Collaborative Document Editor (FR-8, FR-9, FR-10)", () => {
    let testUserEmail: string;
    let testUserId: string;
    let testWorkspaceId: string;
    const testPassword = "password123";

    test.beforeAll(async () => {
        testUserEmail = `doc_tester_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash(testPassword, 10);

        const user = await db.user.create({
            data: {
                name: "Document Tester",
                email: testUserEmail,
                password: hashedPassword,
                emailVerified: new Date(),
            },
        });
        testUserId = user.id;

        const workspace = await db.workspace.create({
            data: {
                name: "Document Test Workspace",
                members: {
                    create: {
                        userId: user.id,
                        role: "ADMIN",
                    },
                },
            },
        });
        testWorkspaceId = workspace.id;
    });

    test.afterAll(async () => {
        if (testWorkspaceId) {
            await db.workspace.deleteMany({
                where: { id: testWorkspaceId },
            });
        }
        if (testUserId) {
            await db.user.deleteMany({
                where: { id: testUserId },
            });
        }
    });

    async function loginAsTestUser(
        page: import("@playwright/test").Page,
        email = testUserEmail,
    ) {
        await page.goto("/login");
        await page.getByLabel("Email").fill(email);
        await page.getByLabel("Password").fill(testPassword);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
    }

    test("should display document list and create a new collaborative document", async ({
        page,
    }) => {
        await loginAsTestUser(page);

        // Navigate to Workspace Documents
        await page.goto(`/${testWorkspaceId}/documents`);
        await expect(
            page.getByRole("heading", { name: "The Documents", exact: true }),
        ).toBeVisible({ timeout: 15000 });

        // Click create new document
        await page
            .getByRole("button", { name: "New document" })
            .or(page.getByRole("button", { name: "Create First Document" }))
            .first()
            .click();
        await expect(
            page.getByRole("heading", { name: "New document" }),
        ).toBeVisible();

        const docTitle = `Sprint Architecture Spec ${Date.now()}`;
        await page.getByLabel("Document Title").fill(docTitle);
        await page.getByRole("button", { name: "Create Document" }).click();

        // Should redirect to document editor page
        await expect(page).toHaveURL(
            new RegExp(`/${testWorkspaceId}/documents/`),
        );
        await expect(
            page.getByRole("textbox", { name: "Document Title" }),
        ).toHaveValue(docTitle);

        // Verify editor toolbar is present
        await expect(
            page.getByRole("toolbar", { name: "Editor formatting toolbar" }),
        ).toBeVisible();

        // Verify save status indicator
        await expect(
            page.getByRole("status").filter({ hasText: /Sav(ed|ing)/ }),
        ).toBeVisible();

        // Type inside editor ProseMirror content
        const editorContent = page.locator(".ProseMirror");
        await expect(editorContent).toBeVisible();
        await editorContent.click();
        await page.keyboard.type(
            "This is real-time collaborative rich-text content.",
        );

        // Check that character/word count updates
        await expect(page.getByText(/words/)).toBeVisible();

        // Edit title
        const updatedTitle = `${docTitle} (Updated)`;
        await page
            .getByRole("textbox", { name: "Document Title" })
            .fill(updatedTitle);

        // Click Save button
        const saveButton = page.getByRole("button", {
            name: "Save",
            exact: true,
        });
        if (await saveButton.isVisible()) {
            await saveButton.click();
        }

        // Navigate back to documents list
        await page.goto(`/${testWorkspaceId}/documents`);
        await expect(
            page.getByRole("link", { name: updatedTitle }),
        ).toBeVisible({
            timeout: 15000,
        });
    });

    test("should prevent simultaneous editing from multiple sessions and enforce read-only mode with takeover capability", async ({
        browser,
    }) => {
        // Session 1 opens document
        const context1 = await browser.newContext();
        const page1 = await context1.newPage();
        await loginAsTestUser(page1);

        await page1.goto(`/${testWorkspaceId}/documents`);
        await page1
            .getByRole("button", { name: "New document" })
            .or(page1.getByRole("button", { name: "Create First Document" }))
            .first()
            .click();
        const docTitle = `Multi-Session Lock Test ${Date.now()}`;
        await page1.getByLabel("Document Title").fill(docTitle);
        await page1.getByRole("button", { name: "Create Document" }).click();
        await expect(page1).toHaveURL(
            new RegExp(`/${testWorkspaceId}/documents/`),
        );
        const docUrl = page1.url();

        // Verify Session 1 is editable
        await expect(page1.locator(".ProseMirror")).toHaveAttribute(
            "contenteditable",
            "true",
        );
        await expect(
            page1.getByRole("textbox", { name: "Document Title" }),
        ).toBeEnabled();
        await expect(page1.getByTestId("read-only-banner")).not.toBeVisible();

        // Session 2 for the SAME user opens the same document
        const context2 = await browser.newContext();
        const page2 = await context2.newPage();
        await loginAsTestUser(page2);
        await page2.goto(docUrl);

        // Session 2 must be switched to read-only mode
        await expect(page2.getByTestId("read-only-banner")).toBeVisible({
            timeout: 15000,
        });
        await expect(page2.getByText("Read-Only Mode Active")).toBeVisible();
        await expect(page2.locator(".ProseMirror")).toHaveAttribute(
            "contenteditable",
            "false",
        );
        await expect(
            page2.getByRole("textbox", { name: "Document Title" }),
        ).toBeDisabled();
        await expect(page2.getByText("Read only")).toBeVisible();

        // Session 2 takes over editing
        await page2.getByRole("button", { name: "Take Over Editing" }).click();

        // Session 2 is now editable
        await expect(page2.locator(".ProseMirror")).toHaveAttribute(
            "contenteditable",
            "true",
        );
        await expect(
            page2.getByRole("textbox", { name: "Document Title" }),
        ).toBeEnabled();
        await expect(page2.getByTestId("read-only-banner")).not.toBeVisible();

        // Session 1 is now switched to read-only mode
        await expect(page1.getByTestId("read-only-banner")).toBeVisible({
            timeout: 15000,
        });
        await expect(
            page1.getByText("Editing Session Taken Over"),
        ).toBeVisible();
        await expect(page1.locator(".ProseMirror")).toHaveAttribute(
            "contenteditable",
            "false",
        );

        // Session 2 closes: Session 1 automatically regains edit access
        await page2.close();
        await context2.close();

        await expect(page1.locator(".ProseMirror")).toHaveAttribute(
            "contenteditable",
            "true",
            { timeout: 15000 },
        );
        await expect(
            page1.getByRole("textbox", { name: "Document Title" }),
        ).toBeEnabled();
        await expect(page1.getByTestId("read-only-banner")).not.toBeVisible();

        await page1.close();
        await context1.close();
    });

    test("shares a rename live and ends editing when the document is deleted", async ({
        browser,
    }) => {
        const email = `doc_mate_${Date.now()}@example.com`;
        const mate = await db.user.create({
            data: {
                name: "Document Mate",
                email,
                password: await bcrypt.hash(testPassword, 10),
                emailVerified: new Date(),
                workspaces: {
                    create: { workspaceId: testWorkspaceId, role: "MEMBER" },
                },
            },
        });
        const doc = await db.document.create({
            data: { workspaceId: testWorkspaceId, title: "Shared plan" },
        });
        const url = `/${testWorkspaceId}/documents/${doc.id}`;
        const context1 = await browser.newContext();
        const context2 = await browser.newContext();

        try {
            const page1 = await context1.newPage();
            const page2 = await context2.newPage();
            await loginAsTestUser(page1);
            await loginAsTestUser(page2, email);
            await page1.goto(url);
            await page2.goto(url);
            const title1 = page1.getByRole("textbox", {
                name: "Document Title",
            });
            const title2 = page2.getByRole("textbox", {
                name: "Document Title",
            });
            const storedTitle = async () =>
                (await db.document.findUnique({ where: { id: doc.id } }))
                    ?.title;

            // A rename shows up for the other person, whose own save keeps it
            await title1.fill("Shared roadmap");
            await expect(title2).toHaveValue("Shared roadmap");
            await page2.locator(".ProseMirror").click();
            await page2.keyboard.type("written by the mate");
            await expect(page2.getByText(/^Saved at/)).toBeVisible({
                timeout: 15000,
            });
            await expect.poll(storedTitle).toBe("Shared roadmap");

            // An emptied title goes back to the one it had when the field
            // was entered, so leave it first.
            await title1.blur();
            await title1.fill("");
            await title1.blur();
            await expect(title1).toHaveValue("Shared roadmap");

            // Deleted while open: the next save says so and locks the editor
            await db.document.delete({ where: { id: doc.id } });
            await page2.keyboard.type(" more");
            await expect(
                page2.getByText("This document was deleted"),
            ).toBeVisible({ timeout: 15000 });
            await expect(page2.locator(".ProseMirror")).toHaveAttribute(
                "contenteditable",
                "false",
            );
            await expect(page2.locator(".ProseMirror")).toContainText(
                "written by the mate more",
            );
        } finally {
            await context1.close();
            await context2.close();
            await db.document.deleteMany({ where: { id: doc.id } });
            await db.user.delete({ where: { id: mate.id } });
        }
    });
});
