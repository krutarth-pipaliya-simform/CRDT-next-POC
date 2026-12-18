import {
    createInvitationSchema,
    updateMemberRoleSchema,
    createWorkspaceSchema,
    grantsMoreAccess,
    leaveWorkspaceSchema,
    toWorkspaceRole,
    transferOwnershipSchema,
    updateWorkspaceSchema,
    WORKSPACE_ROLE_LABELS,
    WorkspaceVisibility,
} from "@/schemas/workspace";

describe("workspace schemas", () => {
    it("trims and bounds the workspace name", () => {
        expect(createWorkspaceSchema.parse({ name: "  Team " }).name).toBe(
            "Team",
        );
        expect(createWorkspaceSchema.safeParse({ name: " a " }).success).toBe(
            false,
        );
        expect(
            createWorkspaceSchema.safeParse({ name: "x".repeat(51) }).success,
        ).toBe(false);
    });

    it("defaults visibility to PRIVATE and rejects unknown values", () => {
        expect(updateWorkspaceSchema.parse({ name: "Team" }).visibility).toBe(
            "PRIVATE",
        );
        expect(
            updateWorkspaceSchema.safeParse({
                name: "Team",
                visibility: "OPEN",
            }).success,
        ).toBe(false);
        expect(WorkspaceVisibility.PUBLIC).toBe("PUBLIC");
    });

    it("validates leave and transfer payloads", () => {
        expect(
            leaveWorkspaceSchema.safeParse({ workspaceId: "w" }).success,
        ).toBe(true);
        expect(
            transferOwnershipSchema.safeParse({
                workspaceId: "w",
                targetMemberId: "",
            }).success,
        ).toBe(false);
    });
});

describe("toWorkspaceRole", () => {
    it("narrows known roles and rejects the rest", () => {
        expect(toWorkspaceRole("ADMIN")).toBe("ADMIN");
        expect(toWorkspaceRole("MEMBER")).toBe("MEMBER");
        expect(toWorkspaceRole("GUEST")).toBe("GUEST");
        expect(toWorkspaceRole("OWNER")).toBeNull();
        expect(toWorkspaceRole("admin")).toBeNull();
    });

    it("has a label for every role", () => {
        expect(WORKSPACE_ROLE_LABELS).toEqual({
            ADMIN: "Admin",
            MEMBER: "Member",
            GUEST: "Guest",
        });
    });
});

describe("updateMemberRoleSchema", () => {
    it("accepts every workspace role", () => {
        for (const role of ["ADMIN", "MEMBER", "GUEST"]) {
            expect(
                updateMemberRoleSchema.safeParse({
                    workspaceId: "ws1",
                    memberId: "m1",
                    role,
                }).success,
            ).toBe(true);
        }
    });

    it("rejects an unknown role or a missing member", () => {
        expect(
            updateMemberRoleSchema.safeParse({
                workspaceId: "ws1",
                memberId: "m1",
                role: "OWNER",
            }).success,
        ).toBe(false);
        expect(
            updateMemberRoleSchema.safeParse({
                workspaceId: "ws1",
                memberId: "",
                role: "GUEST",
            }).success,
        ).toBe(false);
    });
});

describe("createInvitationSchema", () => {
    it("defaults to Member and allows Guest", () => {
        expect(createInvitationSchema.parse({ workspaceId: "ws1" }).role).toBe(
            "MEMBER",
        );
        expect(
            createInvitationSchema.parse({ workspaceId: "ws1", role: "GUEST" })
                .role,
        ).toBe("GUEST");
    });

    it("never grants Admin through a link", () => {
        expect(
            createInvitationSchema.safeParse({
                workspaceId: "ws1",
                role: "ADMIN",
            }).success,
        ).toBe(false);
    });
});

describe("grantsMoreAccess", () => {
    it.each([
        ["MEMBER", "GUEST", true],
        ["ADMIN", "MEMBER", true],
        ["ADMIN", "GUEST", true],
        ["MEMBER", "MEMBER", false],
        ["GUEST", "MEMBER", false],
        ["MEMBER", "ADMIN", false],
    ] as const)("%s over %s -> %s", (next, current, expected) => {
        expect(grantsMoreAccess(next, current)).toBe(expected);
    });
});
