import * as Y from "yjs";

import { getWorkspaceRole } from "@/features/workspace/lib/rbac";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

import { writeDocumentTitle } from "../lib/document-title";
import { saveDocumentAction } from "./save-document";
import { updateDocumentAction } from "./update-document";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/workspace/lib/rbac", () => ({
    getWorkspaceRole: jest.fn(),
}));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

interface Row {
    title: string;
    content: Uint8Array | null;
}

const ids = { id: "d1", workspaceId: "w1", userId: "u1" };
/** Every query must name the document and its workspace. */
const isRow = (where: { id?: string; workspaceId?: string }) =>
    where.id === ids.id && where.workspaceId === ids.workspaceId;
const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * One document row with PostgreSQL's row lock: `SELECT … FOR UPDATE` waits
 * for the transaction that holds it. Without that query two transactions
 * interleave, as they would for real.
 */
function installRow(row: Row | null) {
    let locked: Promise<void> = Promise.resolve();
    const table = {
        findFirst: async ({ where }: { where: Partial<typeof ids> }) => {
            await tick();
            return row && isRow(where) ? { ...row } : null;
        },
        update: async ({
            where,
            data,
        }: {
            where: Partial<typeof ids>;
            data: Partial<Row>;
        }) => {
            await tick();
            if (!isRow(where)) throw new Error("no such row");
            Object.assign(row!, data);
            return { ...ids, title: row!.title, updatedAt: new Date(0) };
        },
    };
    db.document.findFirst.mockImplementation(table.findFirst);
    db.document.update.mockImplementation(table.update);
    db.$transaction.mockImplementation(async (run) => {
        let release = () => {};
        const tx = {
            document: table,
            $queryRaw: async (
                sql: TemplateStringsArray,
                id?: string,
                workspaceId?: string,
            ) => {
                if (!sql.join("?").includes("FOR UPDATE")) return [];
                if (!isRow({ id, workspaceId })) return [];
                const previous = locked;
                locked = new Promise((resolve) => (release = resolve));
                await previous;
                return [];
            },
        };
        try {
            return await run(tx);
        } finally {
            release();
        }
    });
}

function docFrom(state?: Uint8Array | null): Y.Doc {
    const doc = new Y.Doc();
    if (state) Y.applyUpdate(doc, state);
    return doc;
}
const save = (doc: Y.Doc) =>
    saveDocumentAction({
        ...ids,
        contentBase64: Buffer.from(Y.encodeStateAsUpdate(doc)).toString(
            "base64",
        ),
    });
const textOf = (row: Row) => docFrom(row.content).getText("default").toString();

function startRow(): Row {
    const doc = docFrom();
    doc.getText("default").insert(0, "Base");
    return { title: "Plan", content: Y.encodeStateAsUpdate(doc) };
}

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(getWorkspaceRole).mockResolvedValue("MEMBER");
});

describe("saveDocumentAction", () => {
    it("does not wipe text the saving client never received", async () => {
        const row = startRow();
        installRow(row);
        const ben = docFrom(row.content);
        const stale = docFrom(row.content);
        ben.getText("default").insert(4, " BEN");
        stale.getText("default").insert(0, "ADA ");

        expect(await save(ben)).toMatchObject({ success: true });
        expect(await save(stale)).toMatchObject({ success: true });
        expect(textOf(row)).toBe("ADA Base BEN");
    });

    it("cannot write to another workspace's document", async () => {
        const row = startRow();
        installRow(row);
        const doc = docFrom(row.content);
        doc.getText("default").insert(0, "X");
        const result = await saveDocumentAction({
            ...ids,
            workspaceId: "w2",
            contentBase64: Buffer.from(Y.encodeStateAsUpdate(doc)).toString(
                "base64",
            ),
        });
        expect(result.success).toBe(false);
        expect(textOf(row)).toBe("Base");
    });

    it("keeps both of two simultaneous saves", async () => {
        const row = startRow();
        installRow(row);
        const ben = docFrom(row.content);
        const ada = docFrom(row.content);
        ben.getText("default").insert(4, " BEN");
        ada.getText("default").insert(0, "ADA ");

        await Promise.all([save(ben), save(ada)]);
        expect(textOf(row)).toBe("ADA Base BEN");
    });

    it("writes a rename, and a later save by someone else keeps it", async () => {
        const row = startRow();
        installRow(row);
        const renamer = docFrom(row.content);
        const other = docFrom(row.content);
        await save(other);
        expect(row.title).toBe("Plan");

        writeDocumentTitle(renamer, "Roadmap");
        await save(renamer);
        other.getText("default").insert(0, "x");
        await save(other);
        expect(row.title).toBe("Roadmap");
    });

    it("saves the body even when the title is too long", async () => {
        const row = startRow();
        installRow(row);
        const doc = docFrom(row.content);
        doc.getText("default").insert(4, "!");
        writeDocumentTitle(doc, "t".repeat(300));
        expect(await save(doc)).toMatchObject({ success: true });
        expect(textOf(row)).toBe("Base!");
        expect(row.title).toBe("t".repeat(100));
    });

    it("stores nothing for bytes that are not a Yjs update", async () => {
        const row = startRow();
        const before = row.content;
        installRow(row);
        const result = await saveDocumentAction({
            ...ids,
            contentBase64: Buffer.from("<p>not yjs</p>").toString("base64"),
        });
        expect(result).toMatchObject({ success: false, code: "rejected" });
        expect(row.content).toBe(before);
    });

    it("leaves unreadable stored content untouched and says so", async () => {
        const damaged = Buffer.from("<p>legacy</p>");
        const row: Row = { title: "Old", content: damaged };
        installRow(row);
        expect(await save(docFrom())).toMatchObject({
            success: false,
            code: "rejected",
            error: expect.stringContaining("damaged"),
        });
        expect(row.content).toBe(damaged);
    });

    it("tells a deleted document from lost permission and signed out", async () => {
        installRow(null);
        expect(await save(docFrom())).toMatchObject({ code: "deleted" });

        jest.mocked(getWorkspaceRole).mockResolvedValue("GUEST");
        expect(await save(docFrom())).toMatchObject({ code: "forbidden" });
        jest.mocked(getWorkspaceRole).mockResolvedValue(null);
        expect(await save(docFrom())).toMatchObject({ code: "forbidden" });

        signOutSession();
        expect(await save(docFrom())).toMatchObject({ code: "signed_out" });
    });
});

it("saves nothing for a page someone else opened", async () => {
    const row = startRow();
    const before = row.content;
    installRow(row);
    signInAs("ben");
    const doc = docFrom(row.content);
    doc.getText("default").insert(0, "Ada's ");
    expect(await save(doc)).toMatchObject({
        success: false,
        code: "other_user",
    });
    expect(row.content).toBe(before);
});

describe("updateDocumentAction", () => {
    it("renames so that an open editor's next save does not undo it", async () => {
        const row = startRow();
        const editor = docFrom(row.content);
        writeDocumentTitle(editor, "From editor");
        installRow(row);
        await save(editor);

        expect(
            await updateDocumentAction({ ...ids, title: "From list" }),
        ).toMatchObject({ success: true });
        await save(editor);
        expect(row.title).toBe("From list");
        expect(textOf(row)).toBe("Base");
    });
});
