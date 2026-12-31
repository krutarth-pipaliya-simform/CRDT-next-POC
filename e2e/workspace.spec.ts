import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";

import { db } from "@/lib/db";

test.describe("Workspace Management", () => {
    let testUserEmail: string;
    let testUserId: string;
    const testPassword = "password123";

    test.beforeAll(async () => {
        testUserEmail = `ws_admin_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash(testPassword, 10);

        const user = await db.user.create({
            data: {
                name: "Workspace Admin",
                email: testUserEmail,
                password: hashedPassword,
                emailVerified: new Date(),
            },
        });
        testUserId = user.id;
    });

    test.afterAll(async () => {
        // Clean up created test user and associated records (cascade)
        if (testUserId) {
            await db.user.deleteMany({
                where: { id: testUserId },
            });
        }
    });

    async function loginAsTestUser(page: import("@playwright/test").Page) {
        await page.goto("/login");
        await page.getByLabel("Email").fill(testUserEmail);
        await page.getByLabel("Password").fill(testPassword);
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
    }

    test("FR-5 & FR-6: should create a new workspace, assign Admin role, and display on dashboard", async ({
        page,
    }) => {
        await loginAsTestUser(page);

        // Open Create Workspace modal
        await page
            .getByRole("button", { name: "New Workspace" })
            .first()
            .click();
        await expect(
            page.getByRole("heading", { name: "Create Workspace" }),
        ).toBeVisible();

        const wsName = `Design System Org ${Date.now()}`;
        await page.getByLabel("Workspace Name").fill(wsName);
        await page.getByRole("button", { name: "Create", exact: true }).click();

        // Should redirect away from dashboard to workspace overview
        await expect(page.getByRole("heading", { name: wsName })).toBeVisible({
            timeout: 10000,
        });

        // Return to dashboard and verify the card and ADMIN badge are present
        await page.goto("/dashboard");
        await expect(page.getByText(wsName)).toBeVisible();
        await expect(page.getByText("Admin", { exact: true })).toBeVisible();
    });

    test("FR-5: should update workspace name from settings", async ({
        page,
    }) => {
        // Create workspace in DB for isolation
        const ws = await db.workspace.create({
            data: {
                name: `Initial Name ${Date.now()}`,
                members: {
                    create: {
                        userId: testUserId,
                        role: "ADMIN",
                    },
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings`);

        await expect(
            page.getByRole("heading", { name: "The basics" }),
        ).toBeVisible();

        const updatedName = `Updated Name ${Date.now()}`;
        const nameInput = page.getByLabel("Workspace Name");
        await nameInput.fill("");
        await nameInput.fill(updatedName);
        await page.getByRole("button", { name: "Save Changes" }).click();

        await expect(
            page.getByText("Workspace settings saved successfully."),
        ).toBeVisible();

        // Verify on dashboard
        await page.goto("/dashboard");
        await expect(page.getByText(updatedName)).toBeVisible();
    });

    test("FR-5: should delete workspace from danger zone with confirmation", async ({
        page,
    }) => {
        const wsToDelete = await db.workspace.create({
            data: {
                name: `Workspace To Delete ${Date.now()}`,
                members: {
                    create: {
                        userId: testUserId,
                        role: "ADMIN",
                    },
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${wsToDelete.id}/settings`);

        // Click delete button
        await page.getByRole("button", { name: "Delete Workspace" }).click();

        // Confirmation warning should appear
        await expect(
            page.getByText("Are you sure? This action is permanent"),
        ).toBeVisible();

        // Confirm deletion
        await page
            .getByRole("button", { name: "Yes, Delete Permanently" })
            .click();

        // Should redirect back to dashboard
        await expect(page).toHaveURL("/dashboard");
        await expect(page.getByText(wsToDelete.name)).not.toBeVisible();
    });

    test("FR-7 & FR-8: should generate 24h invite link, join as Member, and invalidate single-use", async ({
        page,
    }) => {
        // 1. Create workspace with admin
        const ws = await db.workspace.create({
            data: {
                name: `Collab Space ${Date.now()}`,
                members: {
                    create: {
                        userId: testUserId,
                        role: "ADMIN",
                    },
                },
            },
        });

        // 2. Generate invite link as Admin in settings
        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings/members`);

        await expect(
            page.getByRole("heading", { name: /Workspace members/i }),
        ).toBeVisible();

        await page
            .getByRole("button", { name: "Generate Invite Link" })
            .click();

        const shareableInput = page.getByRole("textbox", {
            name: "Shareable Link",
        });
        await expect(shareableInput).toBeVisible();
        const inviteUrl = await shareableInput.inputValue();
        expect(inviteUrl).toContain("/invite/");

        // 3. Create a second user (invitee)
        const inviteeEmail = `invitee_${Date.now()}@example.com`;
        const inviteePassword = "password123";
        const hashedInviteePassword = await bcrypt.hash(inviteePassword, 10);

        const inviteeUser = await db.user.create({
            data: {
                name: "Invited Collab",
                email: inviteeEmail,
                password: hashedInviteePassword,
                emailVerified: new Date(),
            },
        });

        // 4. Log in as invitee in a fresh isolated context and visit invite link
        const inviteeContext = await page.context().browser()!.newContext();
        const inviteePage = await inviteeContext.newPage();

        await inviteePage.goto("/login");
        await inviteePage.getByLabel("Email").fill(inviteeEmail);
        await inviteePage.getByLabel("Password").fill(inviteePassword);
        await inviteePage
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            inviteePage.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible();

        await inviteePage.goto(inviteUrl);

        await expect(
            inviteePage.getByRole("heading", { name: `Join ${ws.name}` }),
        ).toBeVisible();

        // Accept invitation
        await inviteePage
            .getByRole("button", { name: "Accept Invitation" })
            .click();

        // Should redirect to workspace overview
        await expect(inviteePage).toHaveURL(`/${ws.id}`, { timeout: 15000 });

        // Invitee visiting dashboard sees workspace with MEMBER badge
        await inviteePage.goto("/dashboard");
        await expect(inviteePage.getByText(ws.name)).toBeVisible();
        await expect(
            inviteePage.getByText("Member", { exact: true }),
        ).toBeVisible();

        // 5. FR-8: Single-use check - the invitee's own link still leads to the
        // workspace, but nobody else can join with it
        await inviteePage.goto(inviteUrl);
        await expect(inviteePage).toHaveURL(`/${ws.id}`);
        await inviteeContext.close();

        const otherEmail = `other_${Date.now()}@example.com`;
        const otherUser = await db.user.create({
            data: {
                email: otherEmail,
                password: hashedInviteePassword,
                name: "Other User",
                emailVerified: new Date(),
            },
        });
        const otherContext = await page.context().browser()!.newContext();
        const otherPage = await otherContext.newPage();
        await otherPage.goto("/login");
        await otherPage.getByLabel("Email").fill(otherEmail);
        await otherPage.getByLabel("Password").fill(inviteePassword);
        await otherPage
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            otherPage.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible();
        await otherPage.goto(inviteUrl);
        await expect(
            otherPage.getByRole("heading", {
                name: "This Invitation Has Already Been Used",
            }),
        ).toBeVisible();
        await otherContext.close();
        await db.user.deleteMany({ where: { id: otherUser.id } });

        // Clean up invitee user
        await db.user.deleteMany({
            where: { id: inviteeUser.id },
        });
    });

    test("FR-8: should show expired error for invitations older than 24 hours", async ({
        page,
    }) => {
        const ws = await db.workspace.create({
            data: {
                name: `Expired Invite Workspace ${Date.now()}`,
                members: {
                    create: {
                        userId: testUserId,
                        role: "ADMIN",
                    },
                },
            },
        });

        // Create an expired invitation (expired 2 hours ago)
        const expiredInvitation = await db.workspaceInvitation.create({
            data: {
                workspaceId: ws.id,
                createdById: testUserId,
                expiresAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/invite/${expiredInvitation.token}`);

        await expect(
            page.getByRole("heading", { name: "This Invitation Has Expired" }),
        ).toBeVisible();
    });

    test("FR-6: Admin should be able to remove a member from workspace", async ({
        page,
    }) => {
        // Create an invitee user in DB
        const hashedPassword = await bcrypt.hash("password123", 10);
        const inviteeUser = await db.user.create({
            data: {
                name: "Invitee To Remove",
                email: `toremove_${Date.now()}@example.com`,
                password: hashedPassword,
                emailVerified: new Date(),
                role: "MEMBER",
            },
        });

        const ws = await db.workspace.create({
            data: {
                name: `Removal Test Workspace ${Date.now()}`,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: inviteeUser.id, role: "MEMBER" },
                    ],
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings/members`);

        // Member should be in the list
        await expect(
            page.getByText("Invitee To Remove", { exact: true }),
        ).toBeVisible();

        // Click Remove button next to the member
        await page
            .getByRole("button", { name: "Remove Invitee To Remove" })
            .click();

        // Dialog should be open with its Remove member button
        await expect(
            page.getByRole("heading", { name: "Remove Member" }),
        ).toBeVisible();
        await page
            .locator("dialog[open]")
            .getByRole("button", { name: "Remove member" })
            .click();

        // Member should be removed from the list
        await expect(
            page.locator("li").filter({ hasText: "Invitee To Remove" }),
        ).not.toBeVisible();

        // Clean up user
        await db.user.deleteMany({
            where: { id: inviteeUser.id },
        });
    });

    test("FR-4: Admin changes a member's role, and it holds after reload", async ({
        page,
    }) => {
        const member = await db.user.create({
            data: {
                name: "Role Change Member",
                email: `rolechange_${Date.now()}@example.com`,
                password: await bcrypt.hash("password123", 10),
                emailVerified: new Date(),
            },
        });
        const ws = await db.workspace.create({
            data: {
                name: `Role Change Workspace ${Date.now()}`,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: member.id, role: "MEMBER" },
                    ],
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings/members`);

        const roleSelect = page.getByRole("combobox", {
            name: "Role for Role Change Member",
        });
        await expect(roleSelect).toHaveValue("MEMBER");
        // An admin cannot change their own role.
        const adminRow = page
            .locator("li")
            .filter({ hasText: "Workspace Admin" });
        await expect(adminRow).toBeVisible();
        await expect(adminRow.getByRole("combobox")).toHaveCount(0);

        await roleSelect.selectOption("GUEST");
        await expect
            .poll(async () => {
                const row = await db.workspaceMember.findFirst({
                    where: { workspaceId: ws.id, userId: member.id },
                    select: { role: true },
                });
                return row?.role;
            })
            .toBe("GUEST");

        await page.reload();
        await expect(roleSelect).toHaveValue("GUEST");

        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: member.id } });
    });

    test("FR-4: An invite link made for a Guest joins as a Guest", async ({
        page,
    }) => {
        const ws = await db.workspace.create({
            data: {
                name: `Guest Invite Workspace ${Date.now()}`,
                members: { create: { userId: testUserId, role: "ADMIN" } },
            },
        });
        const inviteeEmail = `guestinvite_${Date.now()}@example.com`;
        const invitee = await db.user.create({
            data: {
                name: "Guest Invitee",
                email: inviteeEmail,
                password: await bcrypt.hash("password123", 10),
                emailVerified: new Date(),
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings/members`);
        await page.getByRole("button", { name: "Guest", exact: true }).click();
        await expect(
            page.getByRole("button", { name: "Guest", exact: true }),
        ).toHaveAttribute("aria-pressed", "true");
        await page
            .getByRole("button", { name: "Generate Invite Link" })
            .click();
        const shareableInput = page.getByRole("textbox", {
            name: "Shareable Link",
        });
        await expect(shareableInput).toBeVisible();
        await expect(page.getByText(/Guest · valid for 24 h/)).toBeVisible();
        const inviteUrl = await shareableInput.inputValue();

        const inviteeContext = await page.context().browser()!.newContext();
        const inviteePage = await inviteeContext.newPage();
        await inviteePage.goto("/login");
        await inviteePage.getByLabel("Email").fill(inviteeEmail);
        await inviteePage.getByLabel("Password").fill("password123");
        await inviteePage
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            inviteePage.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });

        await inviteePage.goto(inviteUrl);
        await expect(inviteePage.getByText(/as a\s+Guest/)).toBeVisible();
        await inviteePage
            .getByRole("button", { name: "Accept Invitation" })
            .click();
        await expect(inviteePage).toHaveURL(`/${ws.id}`, { timeout: 15000 });

        const membership = await db.workspaceMember.findFirst({
            where: { workspaceId: ws.id, userId: invitee.id },
            select: { role: true },
        });
        expect(membership?.role).toBe("GUEST");

        await inviteeContext.close();
        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: invitee.id } });
    });

    test("FR-6: Member row maintains stable layout without shift when toggling remove confirmation", async ({
        page,
    }) => {
        const hashedPassword = await bcrypt.hash("password123", 10);
        const inviteeUser = await db.user.create({
            data: {
                name: "Layout Stability Member",
                email: `stable_${Date.now()}@example.com`,
                password: hashedPassword,
                emailVerified: new Date(),
                role: "MEMBER",
            },
        });

        const ws = await db.workspace.create({
            data: {
                name: `Stability Test Workspace ${Date.now()}`,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: inviteeUser.id, role: "MEMBER" },
                    ],
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings/members`);

        const memberItem = page
            .locator("li")
            .filter({ hasText: "Layout Stability Member" });
        const adminItem = page
            .locator("li")
            .filter({ hasText: "Workspace Admin" });
        await expect(memberItem).toBeVisible();
        await expect(adminItem).toBeVisible();

        // An admin sees another member's role as a select, their own as a pill.
        const badge = memberItem.getByRole("combobox", {
            name: "Role for Layout Stability Member",
        });
        const adminBadge = adminItem.getByText("Admin", { exact: true });
        // The row's own name, not the copy inside the open remove dialog.
        const nameSpan = memberItem
            .locator("span")
            .filter({ hasText: /^Layout Stability Member$/ });

        const initialBadgeBox = await badge.boundingBox();
        const adminBadgeBox = await adminBadge.boundingBox();
        const initialNameBox = await nameSpan.boundingBox();
        const initialRowBox = await memberItem.boundingBox();

        expect(initialBadgeBox).not.toBeNull();
        expect(adminBadgeBox).not.toBeNull();
        expect(initialNameBox).not.toBeNull();
        expect(initialRowBox).not.toBeNull();

        // The admin's pill and the member's role select end on the same edge
        expect(Math.round(initialBadgeBox!.x + initialBadgeBox!.width)).toBe(
            Math.round(adminBadgeBox!.x + adminBadgeBox!.width),
        );

        // Click Remove to open confirmation dialog
        await memberItem
            .getByRole("button", {
                name: "Remove Layout Stability Member",
            })
            .click();

        await expect(
            page.getByRole("heading", { name: "Remove Member" }),
        ).toBeVisible();
        await expect(
            page
                .locator("dialog[open]")
                .getByRole("button", { name: "Remove member" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Cancel" }),
        ).toBeVisible();

        const confirmingBadgeBox = await badge.boundingBox();
        const confirmingNameBox = await nameSpan.boundingBox();
        const confirmingRowBox = await memberItem.boundingBox();

        // Row coordinates and dimensions are strictly identical while dialog is open
        expect(confirmingBadgeBox?.x).toBe(initialBadgeBox?.x);
        expect(confirmingBadgeBox?.y).toBe(initialBadgeBox?.y);
        expect(confirmingNameBox?.x).toBe(initialNameBox?.x);
        expect(confirmingNameBox?.y).toBe(initialNameBox?.y);
        expect(confirmingRowBox?.width).toBe(initialRowBox?.width);
        expect(confirmingRowBox?.height).toBe(initialRowBox?.height);

        // Click Cancel to dismiss dialog
        await page.getByRole("button", { name: "Cancel" }).click();

        await expect(
            page.getByRole("heading", { name: "Remove Member" }),
        ).not.toBeVisible();

        const revertedBadgeBox = await badge.boundingBox();
        const revertedNameBox = await nameSpan.boundingBox();

        expect(revertedBadgeBox?.x).toBe(initialBadgeBox?.x);
        expect(revertedBadgeBox?.y).toBe(initialBadgeBox?.y);
        expect(revertedNameBox?.x).toBe(initialNameBox?.x);
        expect(revertedNameBox?.y).toBe(initialNameBox?.y);

        // Clean up
        await db.workspace.deleteMany({
            where: { id: ws.id },
        });
        await db.user.deleteMany({
            where: { id: inviteeUser.id },
        });
    });

    test("FR-5: should toggle workspace visibility between private and public", async ({
        page,
    }) => {
        const ws = await db.workspace.create({
            data: {
                name: `Visibility Workspace ${Date.now()}`,
                visibility: "PRIVATE",
                members: {
                    create: {
                        userId: testUserId,
                        role: "ADMIN",
                    },
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings`);

        // Select Public visibility option
        // The radio is visually hidden inside its card; choose it by clicking
        // the card, as a person would.
        await page.locator("label").filter({ hasText: "Public" }).click();
        await expect(page.getByRole("radio", { name: /Public/ })).toBeChecked();
        await page.getByRole("button", { name: "Save Changes" }).click();

        await expect(
            page.getByText("Workspace settings saved successfully."),
        ).toBeVisible({ timeout: 15000 });

        // Verify DB update
        const updated = await db.workspace.findUnique({
            where: { id: ws.id },
        });
        expect(updated?.visibility).toBe("PUBLIC");
    });

    test("should discover public workspaces with search and pagination", async ({
        page,
    }) => {
        // Create 7 public workspaces
        const uniquePrefix = `PubWS_${Date.now()}`;
        const createdWorkspaces = [];

        for (let i = 1; i <= 7; i++) {
            const ws = await db.workspace.create({
                data: {
                    name: `${uniquePrefix} Workspace ${i}`,
                    visibility: "PUBLIC",
                    members: {
                        create: {
                            userId: testUserId,
                            role: "ADMIN",
                        },
                    },
                },
            });
            createdWorkspaces.push(ws);
        }

        await loginAsTestUser(page);
        await page.goto("/dashboard?tab=public");

        // Should display the first page of public workspaces
        await expect(
            page.getByText(`${uniquePrefix} Workspace 7`),
        ).toBeVisible();

        // Search for Workspace 3 specifically
        await page
            .getByRole("searchbox", { name: "Search workspaces" })
            .fill(`${uniquePrefix} Workspace 3`);
        await page.getByRole("button", { name: "Search" }).click();

        await expect(
            page.getByText(`${uniquePrefix} Workspace 3`),
        ).toBeVisible();
        await expect(
            page.getByText(`${uniquePrefix} Workspace 1`),
        ).not.toBeVisible();

        // Navigate back to unfiltered public tab
        await page.goto("/dashboard?tab=public");
        await expect(
            page.getByText(`${uniquePrefix} Workspace 7`),
        ).toBeVisible();

        // Pagination: Should show Next button since there are 7 workspaces (pageSize=6)
        await page.getByRole("link", { name: "Next" }).click();
        await expect(page).toHaveURL(/page=2/);

        // Clean up created public workspaces
        await db.workspace.deleteMany({
            where: { id: { in: createdWorkspaces.map((w) => w.id) } },
        });
    });

    test("should allow any user to join a public workspace and see it in My Workspaces", async ({
        page,
    }) => {
        const creatorEmail = `public_creator_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash("password123", 10);
        const creator = await db.user.create({
            data: {
                name: "Public Workspace Creator",
                email: creatorEmail,
                password: hashedPassword,
                emailVerified: new Date(),
            },
        });

        const publicWsName = `Open Source Community ${Date.now()}`;
        const publicWs = await db.workspace.create({
            data: {
                name: publicWsName,
                visibility: "PUBLIC",
                members: {
                    create: {
                        userId: creator.id,
                        role: "ADMIN",
                    },
                },
            },
        });

        // Test user logs in
        await loginAsTestUser(page);

        // Verify test user does NOT have this workspace in My Workspaces yet
        await page.goto("/dashboard?tab=my");
        await expect(page.getByText(publicWsName)).not.toBeVisible();

        // Navigate to Discover Public tab filtered by the specific workspace name
        await page.goto(
            `/dashboard?tab=public&query=${encodeURIComponent(publicWsName)}`,
        );
        await expect(page.getByText(publicWsName)).toBeVisible();

        // Click "Join Workspace" button
        await page.getByRole("button", { name: "Join Workspace" }).click();

        // Button should transition to "Open workspace" link
        await expect(
            page.getByRole("link", { name: /Open workspace/i }),
        ).toBeVisible({ timeout: 10000 });

        // Navigate to My Workspaces tab -> public workspace must now be listed!
        await page.goto("/dashboard?tab=my");
        await expect(page.getByText(publicWsName)).toBeVisible();

        // Clean up
        await db.workspace.deleteMany({
            where: { id: publicWs.id },
        });
        await db.user.deleteMany({
            where: { id: creator.id },
        });
    });

    test("should allow guest viewing of public workspaces directly from list and handle consistent access", async ({
        page,
    }) => {
        const creatorEmail = `guest_test_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash("password123", 10);
        const creator = await db.user.create({
            data: {
                name: "Public Space Creator",
                email: creatorEmail,
                password: hashedPassword,
                emailVerified: new Date(),
            },
        });

        const publicWsName = `Guest View Space ${Date.now()}`;
        const publicWs = await db.workspace.create({
            data: {
                name: publicWsName,
                visibility: "PUBLIC",
                members: {
                    create: {
                        userId: creator.id,
                        role: "ADMIN",
                    },
                },
            },
        });

        // Test user logs in
        await loginAsTestUser(page);

        // 1. Visit Discover Public tab
        await page.goto(
            `/dashboard?tab=public&query=${encodeURIComponent(publicWsName)}`,
        );
        await expect(page.getByText(publicWsName)).toBeVisible();

        // 2. Click "View as Guest →" link directly from the list without joining
        await page.getByRole("link", { name: /View as guest/i }).click();

        // 3. Should open the public workspace as a guest with the guest banner
        await expect(page).toHaveURL(`/${publicWs.id}`);
        await expect(
            page.getByText("You are viewing this public workspace as a guest."),
        ).toBeVisible();
        await expect(page.getByTestId("workspace-role")).toHaveText("Guest");

        // 4. Click "Join Workspace" from the banner inside the workspace
        await page.getByRole("button", { name: "Join Workspace" }).click();
        // Its "Open workspace" link goes with the banner a moment later.
        await expect(page.getByTestId("workspace-role")).toHaveText("Member", {
            timeout: 10000,
        });

        // 5. Navigate to dashboard - user is now a MEMBER
        await page.goto("/dashboard?tab=my");
        await expect(page.getByText(publicWsName)).toBeVisible({
            timeout: 10000,
        });

        // Clean up
        await db.workspace.deleteMany({
            where: { id: publicWs.id },
        });
        await db.user.deleteMany({
            where: { id: creator.id },
        });
    });

    test("should immediately revoke access when member is removed from a workspace that was made private", async ({
        page,
    }) => {
        const adminEmail = `admin_strict_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash("password123", 10);
        const adminUser = await db.user.create({
            data: {
                name: "Strict Admin",
                email: adminEmail,
                password: hashedPassword,
                emailVerified: new Date(),
            },
        });

        // 1. Create workspace initially PUBLIC with Admin
        const wsName = `Strict Access Space ${Date.now()}`;
        const ws = await db.workspace.create({
            data: {
                name: wsName,
                visibility: "PUBLIC",
                members: {
                    create: {
                        userId: adminUser.id,
                        role: "ADMIN",
                    },
                },
            },
        });

        // 2. Test user logs in and joins the workspace
        await loginAsTestUser(page);
        await page.goto(`/${ws.id}`);
        await page.getByRole("button", { name: "Join Workspace" }).click();
        // Its "Open workspace" link goes with the banner a moment later.
        await expect(page.getByTestId("workspace-role")).toHaveText("Member", {
            timeout: 10000,
        });

        // Verify test user can view workspace overview as full MEMBER
        await page.goto(`/${ws.id}`);
        await expect(page.getByRole("heading", { name: wsName })).toBeVisible();

        // 3. Admin makes the workspace PRIVATE and REMOVES the test user
        await db.workspace.update({
            where: { id: ws.id },
            data: { visibility: "PRIVATE" },
        });
        await db.workspaceMember.deleteMany({
            where: {
                workspaceId: ws.id,
                userId: testUserId,
            },
        });

        // 4. Test user refreshes or visits direct URL /:workspaceId
        await page.goto(`/${ws.id}`);

        // Must be redirected to /unauthorized (403 Access Denied)
        await expect(page).toHaveURL("/unauthorized");
        await expect(
            page.getByRole("heading", { name: "Unauthorized Access" }),
        ).toBeVisible();
        await expect(page.getByText("403 · Access Denied")).toBeVisible();

        // 5. Hard refresh must NOT restore access
        await page.reload();
        await expect(page).toHaveURL("/unauthorized");
        await expect(
            page.getByRole("heading", { name: "Unauthorized Access" }),
        ).toBeVisible();

        // 6. Direct navigation to sub-routes (e.g. /documents) must also redirect to /unauthorized
        await page.goto(`/${ws.id}/documents`);
        await expect(page).toHaveURL("/unauthorized");

        // 7. Verify dashboard does not list private workspace in My Workspaces or Discover Public
        await page.goto("/dashboard?tab=my");
        await expect(page.getByText(wsName)).not.toBeVisible();
        await page.goto("/dashboard?tab=public");
        await expect(page.getByText(wsName)).not.toBeVisible();

        // Clean up
        await db.workspace.deleteMany({
            where: { id: ws.id },
        });
        await db.user.deleteMany({
            where: { id: adminUser.id },
        });
    });

    test("Leave Workspace: Non-admin member should be able to leave workspace at any time", async ({
        page,
    }) => {
        const memberEmail = `member_leave_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash("password123", 10);
        const memberUser = await db.user.create({
            data: {
                name: "Departing Member",
                email: memberEmail,
                password: hashedPassword,
                emailVerified: new Date(),
                role: "MEMBER",
            },
        });

        const wsName = `Member Leave Workspace ${Date.now()}`;
        const ws = await db.workspace.create({
            data: {
                name: wsName,
                visibility: "PRIVATE",
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: memberUser.id, role: "MEMBER" },
                    ],
                },
            },
        });

        // 1. Member logs in
        await page.goto("/login");
        await page.getByLabel("Email").fill(memberEmail);
        await page.getByLabel("Password").fill("password123");
        await page
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            page.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({
            timeout: 15000,
        });

        // 2. Member visits workspace
        await page.goto(`/${ws.id}`);
        await expect(page.getByRole("heading", { name: wsName })).toBeVisible();

        // 3. Member clicks Leave button in header
        await page
            .getByRole("button", { name: `Leave ${wsName}` })
            .first()
            .click();

        // 4. Confirmation dialog appears
        await expect(
            page.getByRole("heading", { name: "Leave Workspace", exact: true }),
        ).toBeVisible();
        await expect(
            page.getByText(`Are you sure you want to leave ${wsName}?`),
        ).toBeVisible();

        // 5. Confirm leaving
        await page
            .locator("dialog[open]")
            .getByRole("button", { name: "Leave Workspace" })
            .click();

        // 6. Redirected back to dashboard
        await expect(page).toHaveURL("/dashboard");
        await expect(page.getByText(wsName)).not.toBeVisible();

        // 7. Direct navigation to private workspace redirects to /unauthorized
        await page.goto(`/${ws.id}`);
        await expect(page).toHaveURL("/unauthorized");

        // 8. Verify DB membership removed
        const memberRecord = await db.workspaceMember.findFirst({
            where: { workspaceId: ws.id, userId: memberUser.id },
        });
        expect(memberRecord).toBeNull();

        // Clean up
        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: memberUser.id } });
    });

    test("Leave Workspace: Admin should be prevented from leaving when they are the only member", async ({
        page,
    }) => {
        const wsName = `Sole Admin Workspace ${Date.now()}`;
        const soleWs = await db.workspace.create({
            data: {
                name: wsName,
                members: {
                    create: {
                        userId: testUserId,
                        role: "ADMIN",
                    },
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${soleWs.id}/settings`);

        // Click Leave Workspace button in Danger Zone
        await page
            .locator("section")
            .filter({ hasText: "Danger Zone" })
            .getByRole("button", { name: `Leave ${wsName}` })
            .click();

        // Dialog should show sole member warning
        await expect(
            page
                .locator("dialog[open]")
                .getByRole("heading", { name: "Leave Workspace", exact: true }),
        ).toBeVisible();
        await expect(page.getByText("Cannot Leave Workspace")).toBeVisible();
        await expect(
            page.getByText(
                "You are currently the only member in this workspace.",
            ),
        ).toBeVisible();

        // Action button to confirm leave should not be enabled/present for sole admin
        await expect(
            page.getByRole("button", { name: "Transfer & Leave" }),
        ).not.toBeVisible();

        // Close dialog
        await page
            .locator("dialog[open]")
            .getByRole("button", { name: "Close", exact: true })
            .click();
        await expect(page.locator("dialog[open]")).not.toBeVisible();

        // Verify admin is still in workspace
        const adminMember = await db.workspaceMember.findFirst({
            where: { workspaceId: soleWs.id, userId: testUserId },
        });
        expect(adminMember).not.toBeNull();

        // Clean up
        await db.workspace.deleteMany({ where: { id: soleWs.id } });
    });

    test("Leave Workspace: Admin must transfer ownership before leaving; new admin appointed and original admin removed", async ({
        page,
    }) => {
        const successorEmail = `successor_${Date.now()}@example.com`;
        const hashedPassword = await bcrypt.hash("password123", 10);
        const successorUser = await db.user.create({
            data: {
                name: "Successor Member",
                email: successorEmail,
                password: hashedPassword,
                emailVerified: new Date(),
                role: "MEMBER",
            },
        });

        const wsName = `Transfer Org ${Date.now()}`;
        const ws = await db.workspace.create({
            data: {
                name: wsName,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: successorUser.id, role: "MEMBER" },
                    ],
                },
            },
        });

        // 1. Admin logs in and visits settings
        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings`);

        // 2. Admin clicks Leave Workspace in Danger Zone
        await page
            .locator("section")
            .filter({ hasText: "Danger Zone" })
            .getByRole("button", { name: `Leave ${wsName}` })
            .click();

        // 3. Dialog displays "Transfer Ownership & Leave"
        await expect(
            page.getByRole("heading", { name: "Transfer Ownership & Leave" }),
        ).toBeVisible();
        await expect(
            page.getByText(
                "As the workspace admin, you must transfer ownership",
            ),
        ).toBeVisible();

        // 4. Select successor member
        await expect(page.getByText("Successor Member")).toBeVisible();
        await page
            .locator("dialog[open]")
            .getByRole("button", { name: /Successor Member/ })
            .click();

        // 5. Submit Transfer & Leave
        await page
            .locator("dialog[open]")
            .getByRole("button", { name: "Transfer & Leave" })
            .click();

        // 6. Admin is redirected to dashboard and workspace is no longer in their dashboard
        await expect(page).toHaveURL("/dashboard");
        await expect(page.getByText(wsName)).not.toBeVisible();

        // 7. Verify in database: testUserId is removed, successorUser is promoted to ADMIN
        const originalAdminMember = await db.workspaceMember.findFirst({
            where: { workspaceId: ws.id, userId: testUserId },
        });
        expect(originalAdminMember).toBeNull();

        const promotedMember = await db.workspaceMember.findFirst({
            where: { workspaceId: ws.id, userId: successorUser.id },
        });
        expect(promotedMember?.role).toBe("ADMIN");

        // 8. Successor logs in and verifies they have Admin privileges
        const successorContext = await page.context().browser()!.newContext();
        const successorPage = await successorContext.newPage();

        await successorPage.goto("/login");
        await successorPage.getByLabel("Email").fill(successorEmail);
        await successorPage.getByLabel("Password").fill("password123");
        await successorPage
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            successorPage.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({
            timeout: 15000,
        });

        // Successor sees workspace on dashboard with ADMIN badge
        await expect(successorPage.getByText(wsName)).toBeVisible();
        await expect(
            successorPage.getByText("Admin", { exact: true }),
        ).toBeVisible();

        // Successor can access workspace settings
        await successorPage.goto(`/${ws.id}/settings`);
        await expect(
            successorPage.getByRole("heading", { name: "The basics" }),
        ).toBeVisible();

        await successorContext.close();

        // Clean up
        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: successorUser.id } });
    });

    // A second person with their own signed-in page.
    async function openAsNewUser(
        page: import("@playwright/test").Page,
        name: string,
    ) {
        const email = `${name.replaceAll(" ", "_").toLowerCase()}_${Date.now()}@example.com`;
        const user = await db.user.create({
            data: {
                name,
                email,
                password: await bcrypt.hash("password123", 10),
                emailVerified: new Date(),
            },
        });
        const context = await page.context().browser()!.newContext();
        const userPage = await context.newPage();
        await userPage.goto("/login");
        await userPage.getByLabel("Email").fill(email);
        await userPage.getByLabel("Password").fill("password123");
        await userPage
            .getByRole("button", { name: "Sign in", exact: true })
            .click();
        await expect(
            userPage.getByRole("heading", { name: "Your workspaces" }),
        ).toBeVisible({ timeout: 15000 });
        return { user, context, userPage };
    }

    test("FR-7: A Member link promotes a Guest and is used up", async ({
        page,
    }) => {
        const { user, context, userPage } = await openAsNewUser(
            page,
            "Promoted Guest",
        );
        const ws = await db.workspace.create({
            data: {
                name: `Promotion Workspace ${Date.now()}`,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: user.id, role: "GUEST" },
                    ],
                },
            },
        });
        const invitation = await db.workspaceInvitation.create({
            data: {
                workspaceId: ws.id,
                createdById: testUserId,
                role: "MEMBER",
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            },
        });

        await userPage.goto(`/invite/${invitation.token}`);
        await userPage
            .getByRole("button", { name: "Accept Invitation" })
            .click();
        await expect(userPage).toHaveURL(`/${ws.id}`, { timeout: 15000 });
        await expect(userPage.getByTestId("workspace-role")).toHaveText(
            "Member",
        );

        const memberships = await db.workspaceMember.findMany({
            where: { workspaceId: ws.id, userId: user.id },
            select: { role: true },
        });
        expect(memberships).toEqual([{ role: "MEMBER" }]);
        const link = await db.workspaceInvitation.findUnique({
            where: { id: invitation.id },
        });
        expect(link?.usedAt).not.toBeNull();

        await context.close();
        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: user.id } });
    });

    test("FR-7: A link for a lower role changes nothing and stays unused", async ({
        page,
    }) => {
        const { user, context, userPage } = await openAsNewUser(
            page,
            "Settled Member",
        );
        const ws = await db.workspace.create({
            data: {
                name: `Lower Link Workspace ${Date.now()}`,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: user.id, role: "MEMBER" },
                    ],
                },
            },
        });
        const invitation = await db.workspaceInvitation.create({
            data: {
                workspaceId: ws.id,
                createdById: testUserId,
                role: "GUEST",
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
            },
        });

        await userPage.goto(`/invite/${invitation.token}`);
        await userPage
            .getByRole("button", { name: "Accept Invitation" })
            .click();
        await expect(
            userPage.getByText(
                "You are already a Member of this workspace. This link gives Guest access, so nothing changed and the link is still unused.",
            ),
        ).toBeVisible();

        const membership = await db.workspaceMember.findFirst({
            where: { workspaceId: ws.id, userId: user.id },
            select: { role: true },
        });
        expect(membership?.role).toBe("MEMBER");
        const link = await db.workspaceInvitation.findUnique({
            where: { id: invitation.id },
        });
        expect(link).not.toBeNull();
        expect(link?.usedAt).toBeNull();

        await context.close();
        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: user.id } });
    });

    test("Leave Workspace: One of two admins leaves directly, without a transfer", async ({
        page,
    }) => {
        const otherAdmin = await db.user.create({
            data: {
                name: "Remaining Admin",
                email: `remaining_admin_${Date.now()}@example.com`,
                emailVerified: new Date(),
            },
        });
        const wsName = `Two Admins Workspace ${Date.now()}`;
        const ws = await db.workspace.create({
            data: {
                name: wsName,
                members: {
                    create: [
                        { userId: testUserId, role: "ADMIN" },
                        { userId: otherAdmin.id, role: "ADMIN" },
                    ],
                },
            },
        });

        await loginAsTestUser(page);
        await page.goto(`/${ws.id}/settings`);
        await page
            .locator("section")
            .filter({ hasText: "Danger Zone" })
            .getByRole("button", { name: `Leave ${wsName}` })
            .click();

        const dialog = page.locator("dialog[open]");
        await expect(
            dialog.getByText(/Remaining Admin\s+is also an admin/),
        ).toBeVisible();
        await expect(
            dialog.getByRole("button", { name: "Transfer & Leave" }),
        ).toHaveCount(0);
        await dialog.getByRole("button", { name: "Leave Workspace" }).click();
        await expect(page).toHaveURL("/dashboard");

        const remaining = await db.workspaceMember.findMany({
            where: { workspaceId: ws.id },
            select: { userId: true, role: true },
        });
        expect(remaining).toEqual([{ userId: otherAdmin.id, role: "ADMIN" }]);

        await db.workspace.deleteMany({ where: { id: ws.id } });
        await db.user.deleteMany({ where: { id: otherAdmin.id } });
    });

    test("shows the workspace's name in the header on a phone, and the wordmark from 480 px", async ({
        page,
    }) => {
        const workspace = await db.workspace.create({
            data: {
                name: "Northwind Studio",
                members: { create: { userId: testUserId, role: "ADMIN" } },
            },
        });
        const header = page.getByRole("banner");
        const switcher = header.getByRole("button", { name: workspace.name });
        const wordmark = header.getByRole("link", {
            name: "Converge — your workspaces",
        });

        try {
            await loginAsTestUser(page);
            await page.setViewportSize({ width: 375, height: 760 });
            await page.goto(`/${workspace.id}`);

            await expect(switcher).toBeVisible();
            await expect(wordmark).toBeHidden();
            const name = await switcher.getByText(workspace.name).boundingBox();
            // Cut off, but enough of it to tell workspaces apart.
            expect(name?.width).toBeGreaterThan(50);

            const button = await switcher.boundingBox();
            const arrow = await switcher.locator("svg").boundingBox();
            if (!button || !arrow) throw new Error("The switcher has no box");
            expect(arrow.x).toBeGreaterThan(button.x);
            expect(arrow.x + arrow.width).toBeLessThan(button.x + button.width);

            expect(
                await page.evaluate(
                    () =>
                        document.documentElement.scrollWidth -
                        document.documentElement.clientWidth,
                ),
            ).toBeLessThanOrEqual(0);

            await page.setViewportSize({ width: 480, height: 760 });
            await expect(wordmark).toBeVisible();
            await expect(switcher.getByText(workspace.name)).toBeVisible();
        } finally {
            await db.workspace.deleteMany({ where: { id: workspace.id } });
        }
    });
});
