import type { NextRequest } from "next/server";

import { checkSession } from "@/features/auth/lib/session-check";
import { db, resetDb } from "@/test/mock-db";

import { GET, POST } from "./route";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

// Auth.js decodes the session cookie while it handles a request.
const mockRead = jest.fn();
jest.mock("@/features/auth/lib/auth", () => {
    const handle = async (request: unknown) =>
        Response.json({ request, session: await mockRead() });
    return { handlers: { GET: handle, POST: handle } };
});

// An OAuth sign-in links the new account to whoever the cookie names.
it.each([
    ["GET", GET],
    ["POST", POST],
])("%s sees at once that a new password ended a session", async (_, handle) => {
    resetDb();
    db.user.findUnique.mockResolvedValue({ sessionVersion: 1 });
    const token = { id: "u1", sessionVersion: 0, userCheckedAt: Date.now() };
    mockRead.mockImplementation(() => checkSession(token));

    // Elsewhere a check this recent is trusted.
    expect(await checkSession(token)).toBe(token);
    const response = await handle("request" as unknown as NextRequest);
    expect(await response?.json()).toEqual({
        request: "request",
        session: null,
    });
});
