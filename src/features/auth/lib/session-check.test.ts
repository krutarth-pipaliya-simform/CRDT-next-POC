import { reportError } from "@/lib/report-error";
import { db, resetDb } from "@/test/mock-db";

import {
    USER_RECHECK_MS,
    checkSession,
    noteVersion,
    notedVersion,
    withForcedCheck,
    withRenewedSession,
} from "./session-check";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

const NOW = Date.UTC(2026, 0, 1);
const DUE = NOW - USER_RECHECK_MS - 1;

beforeEach(() => {
    resetDb();
    jest.spyOn(Date, "now").mockReturnValue(NOW);
});
afterEach(() => jest.restoreAllMocks());

const userAt = (sessionVersion: number) =>
    db.user.findUnique.mockResolvedValue({ sessionVersion });

it("does not read the database within a minute of the last check", async () => {
    const token = { id: "u1", userCheckedAt: NOW - USER_RECHECK_MS };
    await expect(checkSession(token)).resolves.toBe(token);
    expect(db.user.findUnique).not.toHaveBeenCalled();
});

it("keeps a session signed in under the current password", async () => {
    userAt(2);
    await expect(
        checkSession({ id: "u1", sessionVersion: 2, userCheckedAt: DUE }),
    ).resolves.toEqual({ id: "u1", sessionVersion: 2, userCheckedAt: NOW });
});

it("ends a session signed in under an older password", async () => {
    userAt(3);
    await expect(
        checkSession({ id: "u1", sessionVersion: 2, userCheckedAt: DUE }),
    ).resolves.toBeNull();
});

it("ends the session of a deleted user", async () => {
    db.user.findUnique.mockResolvedValue(null);
    await expect(
        checkSession({ id: "u1", userCheckedAt: DUE }),
    ).resolves.toBeNull();
});

describe("a session from before versions existed", () => {
    it("survives the deploy, without being given a version", async () => {
        userAt(0);
        await expect(checkSession({ sub: "u1" })).resolves.toEqual({
            sub: "u1",
            userCheckedAt: NOW,
        });
    });

    it("ends with the next new password", async () => {
        userAt(1);
        await expect(checkSession({ sub: "u1" })).resolves.toBeNull();
    });
});

it("keeps the session, and asks again, when the lookup fails", async () => {
    db.user.findUnique.mockRejectedValue(new Error("database down"));
    const token = { id: "u1", userCheckedAt: DUE };
    await expect(checkSession(token)).resolves.toBe(token);
    expect(reportError).toHaveBeenCalled();
});

it("treats a token that names nobody as no session", async () => {
    await expect(checkSession({})).resolves.toBeNull();
});

it("checks at once when forced", async () => {
    userAt(1);
    const token = { id: "u1", sessionVersion: 0, userCheckedAt: NOW };
    await expect(
        withForcedCheck(() => checkSession(token)),
    ).resolves.toBeNull();
});

it("notes the version a forced check found, for that request only", async () => {
    userAt(2);
    const check = (sessionVersion: number) =>
        withForcedCheck(async () => {
            await checkSession({ id: "u1", sessionVersion });
            return notedVersion("u1");
        });
    await expect(check(2)).resolves.toBe(2);
    // An ended session proves nothing.
    await expect(check(1)).resolves.toBeUndefined();

    noteVersion("u1", 2);
    expect(notedVersion("u1")).toBeUndefined();
});

it("renews only the session of the user who changed the password", async () => {
    userAt(1);
    const renew = (id: string) =>
        withRenewedSession({ userId: "u1", sessionVersion: 1 }, () =>
            checkSession({ id, sessionVersion: 0, userCheckedAt: DUE }),
        );
    await expect(renew("u1")).resolves.toEqual({
        id: "u1",
        sessionVersion: 1,
        userCheckedAt: NOW,
    });
    await expect(renew("u2")).resolves.toBeNull();
});
