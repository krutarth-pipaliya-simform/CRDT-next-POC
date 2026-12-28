import { expect, test, type Locator, type Page } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

/** A valid 1×1 PNG. */
const PNG_BYTES = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
);

test.describe("Chat file sharing and read receipts (FR-11)", () => {
    test.describe.configure({ mode: "serial" });

    const testPassword = "password123";
    let adminEmail: string;
    let memberEmail: string;
    let outsiderEmail: string;
    let userIds: string[] = [];
    let workspaceId: string;

    test.beforeAll(async () => {
        const timestamp = Date.now();
        adminEmail = `chatfile_admin_${timestamp}@example.com`;
        memberEmail = `chatfile_member_${timestamp}@example.com`;
        outsiderEmail = `chatfile_outsider_${timestamp}@example.com`;
        const password = await bcrypt.hash(testPassword, 10);

        const [admin, member, outsider] = await Promise.all(
            [
                ["Files Admin", adminEmail],
                ["Files Member", memberEmail],
                ["Files Outsider", outsiderEmail],
            ].map(([name, email]) =>
                db.user.create({
                    data: { name, email, password, emailVerified: new Date() },
                }),
            ),
        );
        userIds = [admin.id, member.id, outsider.id];

        const workspace = await db.workspace.create({
            data: {
                name: "Chat Files Workspace",
                members: {
                    create: [
                        { userId: admin.id, role: "ADMIN" },
                        { userId: member.id, role: "MEMBER" },
                    ],
                },
            },
        });
        workspaceId = workspace.id;
    });

    test.afterAll(async () => {
        if (workspaceId) {
            await db.workspace.deleteMany({ where: { id: workspaceId } });
        }
        if (userIds.length > 0) {
            await db.user.deleteMany({ where: { id: { in: userIds } } });
        }
    });

    async function loginAs(page: Page, email: string) {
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

    async function openChat(page: Page, id = workspaceId) {
        await page.goto(`/${id}/chat`);
        await expect(page.getByTestId("chat-presence")).toHaveAttribute(
            "data-connection",
            /connected|synced/,
            { timeout: 20000 },
        );
    }

    /** Pictures wait until `release` is called. */
    async function holdPictures(page: Page) {
        let release = () => {};
        const released = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route("**/api/uploads/chat/**", async (route) => {
            await released;
            await route.continue();
        });
        return release;
    }

    const list = (page: Page) => page.getByTestId("chat-message-list");
    const pictureIn = (page: Page, caption: string) =>
        page
            .getByTestId("chat-message")
            .filter({ hasText: caption })
            .getByTestId("chat-attachment-preview");

    async function expectLoaded(picture: Locator) {
        await expect
            .poll(() =>
                picture.evaluate(
                    (image) =>
                        image instanceof HTMLImageElement &&
                        image.complete &&
                        image.naturalWidth > 0,
                ),
            )
            .toBe(true);
    }

    async function expectAtLatest(page: Page) {
        await expect
            .poll(() =>
                list(page).evaluate((element) =>
                    Math.round(
                        element.scrollHeight -
                            element.scrollTop -
                            element.clientHeight,
                    ),
                ),
            )
            .toBeLessThanOrEqual(1);
    }

    /**
     * Runs `change` and expects the list to follow it at once. Looking only at
     * the end is not enough: the chat's next refresh, up to a second later,
     * scrolls to the newest message too and would hide a list that lags.
     */
    async function expectFollows(page: Page, change: () => Promise<void>) {
        const watcher = await list(page).evaluateHandle((element) => {
            const state = { framesAway: 0, longest: 0, growth: 0, stop: false };
            const { scrollHeight, clientHeight } = element;
            const look = () => {
                const hidden = element.scrollHeight - element.clientHeight;
                const isAway = hidden - element.scrollTop > 1;
                state.framesAway = isAway ? state.framesAway + 1 : 0;
                state.longest = Math.max(state.longest, state.framesAway);
                state.growth = hidden - (scrollHeight - clientHeight);
                if (!state.stop) requestAnimationFrame(look);
            };
            look();
            return state;
        });
        await change();
        // The change must be big enough to be missed.
        await expect
            .poll(() => watcher.evaluate((state) => state.growth))
            .toBeGreaterThan(100);
        // Long enough for several frames after the change.
        await page.waitForTimeout(250);
        const longest = await watcher.evaluate((state) => {
            state.stop = true;
            return state.longest;
        });
        expect(longest, "frames in a row away from the end").toBeLessThan(4);
        await expectAtLatest(page);
    }

    async function send(page: Page, text: string, picture?: Buffer) {
        if (picture) {
            await page.getByTestId("chat-attach-input").setInputFiles({
                name: "photo.png",
                mimeType: "image/png",
                buffer: picture,
            });
        }
        await page.getByTestId("chat-composer-input").fill(text);
        await page.getByTestId("chat-send-button").click();
        await expect(
            page.getByTestId("chat-message").filter({ hasText: text }),
        ).toHaveAttribute("data-delivery-state", "sent", { timeout: 15000 });
    }

    test("shares a file and an image that survive a reload", async ({
        page,
    }) => {
        await loginAs(page, adminEmail);
        await openChat(page);

        // A document with a caption
        await page.getByTestId("chat-attach-input").setInputFiles({
            name: "release-notes.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("Shipping read receipts and file sharing.\n"),
        });
        await expect(page.getByTestId("chat-pending-attachment")).toContainText(
            "release-notes.txt",
        );
        await page.getByTestId("chat-composer-input").fill("Notes attached");
        await page.getByTestId("chat-send-button").click();

        const fileMessage = page
            .getByTestId("chat-message")
            .filter({ hasText: "Notes attached" });
        await expect(fileMessage).toHaveAttribute(
            "data-delivery-state",
            "sent",
            { timeout: 15000 },
        );
        await expect(
            fileMessage.getByTestId("chat-attachment"),
        ).toHaveAttribute("data-kind", "file");

        // An image with no text at all
        await page.getByTestId("chat-attach-input").setInputFiles({
            name: "pixel.png",
            mimeType: "image/png",
            buffer: PNG_BYTES,
        });
        await page.getByTestId("chat-send-button").click();
        await expect(page.getByTestId("chat-attachment-preview")).toBeVisible({
            timeout: 15000,
        });

        await page.reload();

        const chip = page
            .getByTestId("chat-message")
            .filter({ hasText: "Notes attached" })
            .getByTestId("chat-attachment");
        await expect(chip).toContainText("release-notes.txt");
        await expect(chip).toContainText("41 B");

        const preview = page.getByTestId("chat-attachment-preview");
        await expect(preview).toHaveAttribute("alt", "pixel.png");
        // The preview actually loaded through the authorised route
        await expect
            .poll(() =>
                preview.evaluate((image) =>
                    image instanceof HTMLImageElement ? image.naturalWidth : 0,
                ),
            )
            .toBe(1);

        const href = await chip.getAttribute("href");
        expect(href).toMatch(/^\/api\/uploads\/chat\//);
        const download = await page.request.get(href ?? "");
        expect(download.status()).toBe(200);
        expect(download.headers()["content-disposition"]).toContain(
            "attachment",
        );
        expect(await download.text()).toBe(
            "Shipping read receipts and file sharing.\n",
        );

        const rows = await db.message.findMany({
            where: { workspaceId, attachmentUrl: { not: null } },
            select: { body: true, attachmentName: true, attachmentType: true },
            orderBy: { createdAt: "asc" },
        });
        expect(rows).toEqual([
            {
                body: "Notes attached",
                attachmentName: "release-notes.txt",
                attachmentType: "text/plain",
            },
            {
                body: "",
                attachmentName: "pixel.png",
                attachmentType: "image/png",
            },
        ]);
    });

    test("refuses a disallowed type, an oversized file and a disguised one", async ({
        page,
    }) => {
        await loginAs(page, adminEmail);
        await openChat(page);

        const attachInput = page.getByTestId("chat-attach-input");
        const error = page.getByTestId("chat-attachment-error");

        await attachInput.setInputFiles({
            name: "drawing.svg",
            mimeType: "image/svg+xml",
            buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
        });
        await expect(error).toContainText("can't be shared");
        await expect(page.getByTestId("chat-pending-attachment")).toHaveCount(
            0,
        );

        await attachInput.setInputFiles({
            name: "huge.pdf",
            mimeType: "application/pdf",
            buffer: Buffer.alloc(8 * 1024 * 1024 + 1, 0x25),
        });
        await expect(error).toContainText("up to 8 MB");
        await expect(page.getByTestId("chat-pending-attachment")).toHaveCount(
            0,
        );

        // Allowed by name, but the bytes are not a PNG: only the server can tell
        await attachInput.setInputFiles({
            name: "disguised.png",
            mimeType: "image/png",
            buffer: Buffer.from("#!/bin/sh\necho not an image\n"),
        });
        await expect(error).toHaveCount(0);
        await page.getByTestId("chat-send-button").click();

        await expect(
            page.getByText(/"disguised\.png" is not a valid \.png file/),
        ).toBeVisible({ timeout: 15000 });
        await expect(
            page
                .getByTestId("chat-message")
                .filter({ hasText: "disguised.png" }),
        ).toHaveAttribute("data-delivery-state", "failed");

        const stored = await db.message.count({
            where: { workspaceId, attachmentName: "disguised.png" },
        });
        expect(stored).toBe(0);
    });

    test("serves a chat file only to people who can read the channel", async ({
        browser,
        playwright,
    }) => {
        const row = await db.message.findFirstOrThrow({
            where: { workspaceId, attachmentName: "release-notes.txt" },
            select: { attachmentUrl: true },
        });
        const url = row.attachmentUrl ?? "";

        const outsiderContext = await browser.newContext();
        const memberContext = await browser.newContext();
        try {
            const outsiderPage = await outsiderContext.newPage();
            await loginAs(outsiderPage, outsiderEmail);
            const refused = await outsiderPage.request.get(url);
            expect(refused.status()).toBe(404);
            expect(await refused.text()).not.toContain("Shipping");

            const memberPage = await memberContext.newPage();
            await loginAs(memberPage, memberEmail);
            const allowed = await memberPage.request.get(url);
            expect(allowed.status()).toBe(200);
        } finally {
            await outsiderContext.close();
            await memberContext.close();
        }

        const anonymous = await playwright.request.newContext({
            baseURL: test.info().project.use.baseURL,
        });
        try {
            const response = await anonymous.get(url, { maxRedirects: 0 });
            expect(response.status()).toBe(401);
        } finally {
            await anonymous.dispose();
        }
    });

    test("shows a read receipt to the sender in real time", async ({
        browser,
    }) => {
        const adminContext = await browser.newContext();
        const memberContext = await browser.newContext();
        const adminPage = await adminContext.newPage();
        const memberPage = await memberContext.newPage();

        try {
            await loginAs(adminPage, adminEmail);
            await loginAs(memberPage, memberEmail);
            await openChat(adminPage);
            await openChat(memberPage);

            const body = `Did you see this? ${Date.now()}`;
            await adminPage.getByTestId("chat-composer-input").fill(body);
            await adminPage.getByTestId("chat-send-button").click();

            // The member's open, scrolled-to-latest tab counts as reading it
            await expect(memberPage.getByText(body)).toBeVisible({
                timeout: 20000,
            });

            const adminMessage = adminPage
                .getByTestId("chat-message")
                .filter({ hasText: body });
            await expect(
                adminMessage.getByTestId("chat-read-receipt"),
            ).toContainText("Seen by Files Member", { timeout: 20000 });

            // Nobody is shown their own receipt
            await expect(
                memberPage
                    .getByTestId("chat-read-receipt")
                    .filter({ hasText: "Files Member" }),
            ).toHaveCount(0);

            // The cursor is persisted, so the receipt survives a reload
            await adminPage.reload();
            await expect(
                adminPage
                    .getByTestId("chat-message")
                    .filter({ hasText: body })
                    .getByTestId("chat-read-receipt"),
            ).toContainText("Seen by Files Member");
        } finally {
            await adminContext.close();
            await memberContext.close();
        }
    });

    test("stays at the newest message while a picture loads, unless the reader scrolled up", async ({
        browser,
    }) => {
        test.setTimeout(90_000);
        const [adminId, memberId] = userIds;
        const room = await db.workspace.create({
            data: {
                name: "Chat Pictures Workspace",
                members: {
                    create: [
                        { userId: adminId, role: "ADMIN" },
                        { userId: memberId, role: "MEMBER" },
                    ],
                },
                messages: {
                    create: Array.from({ length: 30 }, (_, index) => ({
                        body: `Earlier message ${index}`,
                        authorId: index % 2 ? adminId : memberId,
                        createdAt: new Date(Date.now() - (60 - index) * 60_000),
                    })),
                },
            },
        });
        const adminContext = await browser.newContext();
        const memberContext = await browser.newContext();

        try {
            const adminPage = await adminContext.newPage();
            const memberPage = await memberContext.newPage();
            await loginAs(adminPage, adminEmail);
            await loginAs(memberPage, memberEmail);
            // Any picture higher than the preview's limit of 16rem will do.
            const picture = await adminPage.screenshot();
            await openChat(adminPage, room.id);
            await openChat(memberPage, room.id);
            await expectAtLatest(adminPage);

            // Room is kept while the picture loads.
            let release = await holdPictures(adminPage);
            await send(adminPage, "First picture", picture);
            const first = pictureIn(adminPage, "First picture");
            expect((await first.boundingBox())?.height).toBe(256);
            release();
            await expectLoaded(first);
            await expectAtLatest(adminPage);

            // That room would hide a list that does not follow what grows, so
            // take it away for the next one.
            await adminPage.addStyleTag({
                content:
                    "[data-testid=chat-attachment-preview] { min-height: 0 !important }",
            });
            await adminPage.unrouteAll();
            release = await holdPictures(adminPage);
            await send(adminPage, "Second picture", picture);
            const second = pictureIn(adminPage, "Second picture");
            await expectFollows(adminPage, async () => {
                release();
                await expectLoaded(second);
            });

            await send(memberPage, "Reply after the picture");
            await expect(
                adminPage.getByText("Reply after the picture"),
            ).toBeInViewport({ timeout: 20000 });
            await expectAtLatest(adminPage);

            // The list itself gets lower, its content stays as high.
            await expectFollows(adminPage, () =>
                adminPage.setViewportSize({ width: 1280, height: 560 }),
            );

            // Someone who reads older messages is left where they are.
            const top = await list(memberPage).evaluate((element) => {
                element.scrollTop -= 500;
                return element.scrollTop;
            });
            await expect(memberPage.getByText("Jump to latest")).toBeVisible();
            release = await holdPictures(memberPage);
            await send(adminPage, "Third picture", picture);
            const third = pictureIn(memberPage, "Third picture");
            await expect(third).toBeAttached({ timeout: 20000 });
            release();
            await expectLoaded(third);
            expect(
                await list(memberPage).evaluate((element) => element.scrollTop),
            ).toBe(top);
            await expect(memberPage.getByText("Jump to latest")).toBeVisible();
        } finally {
            await adminContext.close();
            await memberContext.close();
            await db.workspace.deleteMany({ where: { id: room.id } });
        }
    });
});
