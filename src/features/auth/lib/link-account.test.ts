import type { AdapterAccount } from "next-auth/adapters";

import { linkProviderAccount } from "@/features/auth/lib/link-account";
import {
    noteVersion,
    withForcedCheck,
} from "@/features/auth/lib/session-check";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));

const account: AdapterAccount = {
    userId: "u1",
    type: "oidc",
    provider: "google",
    providerAccountId: "g1",
};

/** Links in a request that noted `noted`, while the row holds `current`. */
function link(noted: number | null, current: number | null) {
    db.$queryRaw.mockResolvedValue(
        current === null ? [] : [{ sessionVersion: current }],
    );
    return withForcedCheck(async () => {
        if (noted !== null) noteVersion("u1", noted);
        await linkProviderAccount(account);
    });
}

beforeEach(() => resetDb());

it("links an account that is still at the noted version", async () => {
    await link(3, 3);
    expect(db.account.create).toHaveBeenCalledWith({ data: account });
    // The row is locked first, and in the same transaction.
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.$queryRaw.mock.calls[0][0].join("?")).toContain(
        "FOR NO KEY UPDATE",
    );
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        db.account.create.mock.invocationCallOrder[0],
    );
});

it.each([
    ["was cleaned up meanwhile", 3, 4],
    ["is gone", 3, null],
    ["was never established in this request", null, 0],
])("links nothing when the account %s", async (_when, noted, current) => {
    await expect(link(noted, current)).rejects.toThrow("changed during");
    expect(db.account.create).not.toHaveBeenCalled();
});
