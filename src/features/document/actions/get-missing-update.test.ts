import * as Y from "yjs";

import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { getMissingUpdateAction } from "./get-missing-update";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));

const page = new Y.Doc();
page.getText("default").insert(0, "old");
const stored = new Y.Doc();
Y.applyUpdate(stored, Y.encodeStateAsUpdate(page));
stored.getText("default").insert(3, " and new");

const ask = (over: object = {}) =>
    getMissingUpdateAction({
        id: "d1",
        workspaceId: "w1",
        userId: "u1",
        stateVectorBase64: Buffer.from(Y.encodeStateVector(page)).toString(
            "base64",
        ),
        ...over,
    });

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
    db.document.findFirst.mockResolvedValue({
        id: "d1",
        title: "Plan",
        workspaceId: "w1",
        content: Y.encodeStateAsUpdate(stored),
    });
});

it("answers with what the page lacks, also to a guest", async () => {
    const missing = await ask();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(page));
    Y.applyUpdate(doc, Buffer.from(missing ?? "", "base64"));
    expect(doc.getText("default").toString()).toBe("old and new");
});

it("tells nothing to those who may not read the document", async () => {
    expect(await ask({ userId: "u2" })).toBeNull();
    jest.mocked(getWorkspaceRole).mockResolvedValue(null);
    expect(await ask()).toBeNull();
    signOutSession();
    expect(await ask()).toBeNull();
    expect(db.document.findFirst).not.toHaveBeenCalled();
});

it("copes with nothing stored and with bytes that do not decode", async () => {
    expect(await ask({ stateVectorBase64: "/////w==" })).toBeNull();
    db.document.findFirst.mockResolvedValue({ id: "d1", content: null });
    expect(await ask()).toBeNull();
});
