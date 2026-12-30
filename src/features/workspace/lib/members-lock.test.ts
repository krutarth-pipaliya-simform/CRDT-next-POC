import { withMembersLock } from "@/features/workspace/lib/members-lock";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

it("takes the workspace's lock before the write, and sees what it waited for", async () => {
    resetDb();
    const order: string[] = [];
    db.$executeRaw.mockImplementation(async () => order.push("lock"));
    await expect(
        withMembersLock("w1", async (tx) => {
            expect(tx).toBe(db);
            order.push("write");
            return "done";
        }),
    ).resolves.toBe("done");
    expect(order).toEqual(["lock", "write"]);
    expect(db.$executeRaw.mock.calls[0]).toContain("members:w1");
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "ReadCommitted",
    });
});
