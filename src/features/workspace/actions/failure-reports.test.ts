import { Prisma } from "@prisma/client";

import { createDocumentAction } from "@/features/document/actions/create-document";
import { deleteDocumentAction } from "@/features/document/actions/delete-document";
import { updateDocumentAction } from "@/features/document/actions/update-document";
import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { reportError } from "@/lib/report-error";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { createInvitationAction } from "./create-invitation";
import { deleteWorkspaceAction } from "./delete-workspace";
import { getTransferCandidatesAction } from "./get-transfer-candidates";
import { joinWorkspaceAction } from "./join-workspace";
import { leaveWorkspaceAction } from "./leave-workspace";
import { removeMemberAction } from "./remove-member";
import { updateWorkspaceAction } from "./update-workspace";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const W = "cm000000000000000000000w1";
const D = "cm000000000000000000000d1";

function settings() {
    const form = new FormData();
    form.set("name", "Team");
    form.set("visibility", "PRIVATE");
    return form;
}

const ACTIONS: [string, () => Promise<unknown>][] = [
    [
        "create document",
        () => createDocumentAction({ workspaceId: W, title: "Plan" }),
    ],
    [
        "rename document",
        () => updateDocumentAction({ id: D, workspaceId: W, title: "Plan" }),
    ],
    ["delete document", () => deleteDocumentAction({ id: D, workspaceId: W })],
    ["create invitation", () => createInvitationAction(W)],
    ["delete workspace", () => deleteWorkspaceAction(W)],
    ["transfer candidates", () => getTransferCandidatesAction(W)],
    ["join workspace", () => joinWorkspaceAction("a-token")],
    ["leave workspace", () => leaveWorkspaceAction(W)],
    ["remove member", () => removeMemberAction(W, "m2")],
    ["update workspace", () => updateWorkspaceAction(W, null, settings())],
];

function databaseFailsWith(error: Error) {
    db.$transaction.mockRejectedValue(error);
    db.document.create.mockRejectedValue(error);
    db.workspaceInvitation.create.mockRejectedValue(error);
    db.workspaceInvitation.findUnique.mockRejectedValue(error);
    db.workspaceMember.findMany.mockRejectedValue(error);
    db.workspace.delete.mockRejectedValue(error);
    db.workspace.update.mockRejectedValue(error);
}

const knownError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError("known", {
        code,
        clientVersion: "test",
    });

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("ADMIN");
});

describe.each(ACTIONS)("%s", (_name, run) => {
    it("reports a database failure once, and still answers", async () => {
        const error = new Error("db down");
        databaseFailsWith(error);
        await expect(run()).resolves.toHaveProperty("error");
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(jest.mocked(reportError).mock.calls[0]?.[1]).toBe(error);
    });
});

it.each(
    ACTIONS.filter(([name]) =>
        ["delete document", "delete workspace", "update workspace"].includes(
            name,
        ),
    ),
)("%s does not report a row someone else deleted", async (_name, run) => {
    databaseFailsWith(knownError("P2025"));
    await expect(run()).resolves.toHaveProperty("error");
    expect(reportError).not.toHaveBeenCalled();
});

it.each(
    ACTIONS.filter(([name]) =>
        ["leave workspace", "remove member"].includes(name),
    ),
)("%s does not report losing a race", async (_name, run) => {
    databaseFailsWith(knownError("P2034"));
    await expect(run()).resolves.toHaveProperty("error");
    expect(reportError).not.toHaveBeenCalled();
});

it.each(
    ACTIONS.filter(
        ([name]) => name !== "join workspace" && name !== "leave workspace",
    ),
)("%s does not report a refusal", async (_name, run) => {
    jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
    await expect(run()).resolves.toHaveProperty("error");
    expect(reportError).not.toHaveBeenCalled();
});
