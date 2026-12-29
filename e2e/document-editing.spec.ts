import { rm } from "node:fs/promises";
import path from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";
import * as Y from "yjs";

import { db } from "@/lib/db";

import { createVerifiedUser, signIn } from "./fixtures/accounts";

/** A valid 1×1 PNG. */
const PNG_BYTES = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
);

test.describe("Writing in the document editor (FR-8, FR-9)", () => {
    // Several full page loads each, which a cold `next dev` compiles first.
    test.describe.configure({ timeout: 120_000 });

    let ada: { id: string; name: string; email: string };
    let bob: { id: string; name: string; email: string };
    let workspaceId: string;
    let documentId: string;
    let url: string;

    test.beforeEach(async () => {
        ada = await createVerifiedUser("Ada Writer");
        bob = await createVerifiedUser("Bob Writer");
        const workspace = await db.workspace.create({
            data: {
                name: "Writing Workspace",
                members: {
                    create: [
                        { userId: ada.id, role: "ADMIN" },
                        { userId: bob.id, role: "MEMBER" },
                    ],
                },
                documents: { create: { title: "Launch notes" } },
            },
            include: { documents: true },
        });
        workspaceId = workspace.id;
        documentId = workspace.documents[0].id;
        url = `/${workspaceId}/documents/${documentId}`;
    });

    test.afterEach(async () => {
        await db.workspace.deleteMany({ where: { id: workspaceId } });
        // Deleted behind the app's back, so its images would pile up.
        await rm(path.join("storage/uploads/documents", workspaceId), {
            recursive: true,
            force: true,
        });
        await db.user.deleteMany({ where: { id: { in: [ada.id, bob.id] } } });
    });

    /** Opens the document and waits until it is live and can be typed in. */
    async function openEditor(page: Page): Promise<Locator> {
        await page.goto(url);
        const editor = page.locator(".ProseMirror");
        await expect(editor).toHaveAttribute("contenteditable", "true", {
            timeout: 15000,
        });
        await expect(page.getByText(/^(Just you|\d+ here)$/)).toBeVisible({
            timeout: 15000,
        });
        return editor;
    }

    /**
     * The document as stored in the database. A reload alone could be answered
     * from the browser's own copy or the live room.
     */
    async function storedContent(): Promise<string> {
        const row = await db.document.findUniqueOrThrow({
            where: { id: documentId },
        });
        if (!row.content) return "";
        const doc = new Y.Doc();
        Y.applyUpdate(doc, new Uint8Array(row.content));
        return doc.getXmlFragment("default").toString();
    }

    test("keeps headings, lists, code, images and tables after a reload", async ({
        page,
    }) => {
        await signIn(page, ada.email);
        const editor = await openEditor(page);
        const toolbar = page.getByRole("toolbar", {
            name: "Editor formatting toolbar",
        });
        const tool = (name: string) =>
            toolbar.getByRole("button", { name, exact: true });
        const write = (...lines: string[]) =>
            page.keyboard.type(lines.join("\n"));

        await editor.click();
        await tool("Heading 2").click();
        await write("Launch plan", "");

        await tool("Bullet list").click();
        await write("Pick a date", "Tell the team", "", "");

        await tool("Checklist").click();
        await write("Book the venue", "Send the invites", "", "");
        await editor
            .getByRole("listitem")
            .filter({ hasText: "Book the venue" })
            .getByRole("checkbox")
            .check();

        // Ticking the box moved the caret, so go back to the last line.
        await editor.locator("> p").last().click();
        await tool("Code block").click();
        await write("const seats = 42;", "", "", "");

        await tool("Insert image").click();
        const dialog = page.getByRole("dialog", { name: "Insert image" });
        await dialog.locator('input[type="file"]').setInputFiles({
            name: "map.png",
            mimeType: "image/png",
            buffer: PNG_BYTES,
        });
        await dialog.getByLabel("Alt text").fill("Venue map");
        await dialog.getByRole("button", { name: "Insert image" }).click();
        await expect(dialog).toBeHidden({ timeout: 15000 });
        const image = editor.getByRole("img", { name: "Venue map" });
        await expect(image).toBeVisible();

        await editor.press("ArrowRight");
        await page.keyboard.press("Enter");
        await tool("Insert table").click();
        await page.keyboard.type("Task");
        await page.keyboard.press("Tab");
        await page.keyboard.type("Owner");
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await page.keyboard.type("Catering");

        const expectEverything = async () => {
            await expect(
                editor.getByRole("heading", { name: "Launch plan", level: 2 }),
            ).toBeVisible();
            await expect(editor.locator("ul:not([data-type]) > li")).toHaveText(
                ["Pick a date", "Tell the team"],
            );
            const checklist = editor.locator('ul[data-type="taskList"] > li');
            await expect(checklist).toHaveText([
                "Book the venue",
                "Send the invites",
            ]);
            await expect(checklist.nth(0).getByRole("checkbox")).toBeChecked();
            await expect(
                checklist.nth(1).getByRole("checkbox"),
            ).not.toBeChecked();
            await expect(editor.locator("pre code")).toHaveText(
                "const seats = 42;",
            );
            // Decoded, so the file itself is served, not only its address.
            await expect
                .poll(
                    () =>
                        image.evaluate(
                            (node: HTMLImageElement) => node.naturalWidth,
                        ),
                    { timeout: 15000 },
                )
                .toBe(1);
            const table = editor.getByRole("table");
            await expect(table.getByRole("row")).toHaveCount(3);
            await expect(table.getByRole("columnheader")).toHaveText([
                "Task",
                "Owner",
                "",
            ]);
            await expect(table.getByRole("cell").first()).toHaveText(
                "Catering",
            );
        };

        const src = await image.getAttribute("src");
        await expectEverything();
        await page.getByRole("button", { name: "Save", exact: true }).click();
        // The last thing typed is stored, and every block with it.
        await expect
            .poll(storedContent, { timeout: 15000 })
            .toContain("Catering");
        const stored = await storedContent();
        for (const block of [
            "heading",
            "bulletlist",
            "tasklist",
            "codeblock",
            "image",
            "table",
        ]) {
            expect(stored).toContain(`<${block}`);
        }

        await page.reload();
        await expectEverything();
        expect(src).toContain(`/api/uploads/documents/${workspaceId}/`);
    });

    test("keeps an image after its document, and deletes it with the workspace", async ({
        page,
    }) => {
        await signIn(page, ada.email);
        await openEditor(page);
        await page
            .getByRole("button", { name: "Insert image", exact: true })
            .click();
        const dialog = page.getByRole("dialog", { name: "Insert image" });
        await dialog.locator('input[type="file"]').setInputFiles({
            name: "map.png",
            mimeType: "image/png",
            buffer: PNG_BYTES,
        });
        await dialog.getByLabel("Alt text").fill("Venue map");
        await dialog.getByRole("button", { name: "Insert image" }).click();
        const src = await page
            .locator(".ProseMirror")
            .getByRole("img", { name: "Venue map" })
            .getAttribute("src");
        if (!src) throw new Error("The image has no address.");
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await expect.poll(storedContent, { timeout: 15000 }).toContain(src);

        const status = async () => (await page.request.get(src)).status();

        // Someone may have copied it elsewhere, so it outlives its document.
        await page.goto(`/${workspaceId}/documents`);
        await page.getByRole("button", { name: "Delete Launch notes" }).click();
        await page
            .getByRole("dialog")
            .getByRole("button", { name: "Delete document" })
            .click();
        await expect
            .poll(() => db.document.count({ where: { workspaceId } }))
            .toBe(0);
        expect(await status()).toBe(200);

        await page.goto(`/${workspaceId}/settings`);
        await page.getByRole("button", { name: "Delete Workspace" }).click();
        await page
            .getByRole("button", { name: "Yes, Delete Permanently" })
            .click();
        await expect(page).toHaveURL("/dashboard");
        expect(await status()).toBe(404);
    });

    test("merges two people typing at once and shows each the other's cursor", async ({
        browser,
    }) => {
        const adaContext = await browser.newContext();
        const bobContext = await browser.newContext();
        try {
            const adaPage = await adaContext.newPage();
            const bobPage = await bobContext.newPage();
            await signIn(adaPage, ada.email);
            await signIn(bobPage, bob.email);
            const adaEditor = await openEditor(adaPage);
            const bobEditor = await openEditor(bobPage);
            await expect(adaPage.getByText("2 here")).toBeVisible();

            // A cursor's name is part of a line's text, so read around it.
            const lines = (editor: Locator) =>
                editor.locator("> p").evaluateAll((paragraphs) =>
                    paragraphs.map((paragraph) => {
                        const copy = paragraph.cloneNode(true) as HTMLElement;
                        copy.querySelectorAll(
                            ".collaboration-cursor__caret",
                        ).forEach((caret) => caret.remove());
                        return copy.textContent?.replaceAll("\u2060", "");
                    }),
                );
            // One line each, so both know where they are writing.
            await adaEditor.click();
            await adaPage.keyboard.type("Ada:\nBob:");
            await expect.poll(() => lines(bobEditor)).toEqual(["Ada:", "Bob:"]);
            await adaEditor.locator("> p").first().click();
            await adaPage.keyboard.press("End");
            await bobEditor.locator("> p").last().click();
            await bobPage.keyboard.press("End");

            // Each sees the other's named cursor, in the other's line.
            const cursorIn = (editor: Locator, line: number) =>
                editor
                    .locator("> p")
                    .nth(line)
                    .locator(".collaboration-cursor__caret");
            await expect(cursorIn(adaEditor, 1)).toBeVisible();
            await expect(cursorIn(adaEditor, 1)).toHaveText(bob.name);
            await expect(cursorIn(bobEditor, 0)).toBeVisible();
            await expect(cursorIn(bobEditor, 0)).toHaveText(ada.name);

            const adaText = " the doors open at nine and the talk is at ten";
            const bobText = " lunch is at noon and the demos run until five";
            await Promise.all([
                adaPage.keyboard.type(adaText, { delay: 20 }),
                bobPage.keyboard.type(bobText, { delay: 20 }),
            ]);

            const merged = [`Ada:${adaText}`, `Bob:${bobText}`];
            await expect.poll(() => lines(adaEditor)).toEqual(merged);
            await expect.poll(() => lines(bobEditor)).toEqual(merged);

            // Each saves their own part.
            await expect
                .poll(storedContent, { timeout: 15000 })
                .toContain(merged[0]);
            await expect
                .poll(storedContent, { timeout: 15000 })
                .toContain(merged[1]);

            await adaPage.reload();
            await bobPage.reload();
            await expect
                .poll(() => lines(adaEditor), { timeout: 15000 })
                .toEqual(merged);
            await expect
                .poll(() => lines(bobEditor), { timeout: 15000 })
                .toEqual(merged);
        } finally {
            await adaContext.close();
            await bobContext.close();
        }
    });
});
