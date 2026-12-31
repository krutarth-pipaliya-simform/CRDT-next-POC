import { createTaskForUser } from "@/features/task/lib/create-task";
import { makeTask } from "@/test/factories";
import { signInAs, signOutSession } from "@/test/mock-auth";

import { POST } from "./route";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/task/lib/create-task", () => ({
    createTaskForUser: jest.fn(),
}));

const create = jest.mocked(createTaskForUser);
const TASK = {
    workspaceId: "w1",
    title: "Plan",
    clientKey: "3f0c2a52-6a0b-4e3e-9d0a-0f6f1c1f7a11",
    userId: "u1",
};

async function post(body: unknown, origin = "http://app.test") {
    const request = new Request("http://app.test/api/sync/tasks", {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
    // `Request` drops forbidden header names such as Origin.
    Object.defineProperty(request, "headers", {
        value: new Headers({ origin, host: "app.test" }),
    });
    const response = await POST(request);
    return { status: response.status, body: await response.json() };
}

beforeEach(() => signInAs("u1"));

it("creates the task as the signed-in user, without trusting the body", async () => {
    create.mockResolvedValue({
        success: true,
        data: makeTask({ id: "t9" }),
        created: true,
    });
    expect(await post(TASK)).toEqual({
        status: 201,
        body: { success: true, taskId: "t9", created: true },
    });
    const [userId, input] = create.mock.calls[0];
    expect(userId).toBe("u1");
    expect(input).not.toHaveProperty("userId");
});

it("answers 200 for a repeat", async () => {
    create.mockResolvedValue({
        success: true,
        data: makeTask(),
        created: false,
    });
    expect((await post(TASK)).status).toBe(200);
});

it.each([
    ["FORBIDDEN", 403],
    ["INVALID", 400],
    ["FAILED", 500],
] as const)("passes %s on as %i", async (code, status) => {
    create.mockResolvedValue({ success: false, code, error: "why" });
    expect(await post(TASK)).toEqual({
        status,
        body: { success: false, code, error: "why" },
    });
});

describe("creates nothing", () => {
    afterEach(() => expect(create).not.toHaveBeenCalled());

    it("for another site", async () => {
        expect(await post(TASK, "http://evil.test")).toMatchObject({
            status: 403,
            body: { code: "BAD_ORIGIN" },
        });
    });

    it("when signed out", async () => {
        signOutSession();
        expect(await post(TASK)).toMatchObject({
            status: 401,
            body: { code: "SIGNED_OUT" },
        });
    });

    it("for an entry another account wrote", async () => {
        expect(await post({ ...TASK, userId: "u2" })).toMatchObject({
            status: 409,
            body: { code: "WRONG_ACCOUNT" },
        });
    });

    it.each([
        ["no JSON", "nope"],
        ["no title", { ...TASK, title: " " }],
        ["a day that does not exist", { ...TASK, dueDate: "2026-02-30" }],
        ["no key", { ...TASK, clientKey: undefined }],
        ["a key that is not a UUID", { ...TASK, clientKey: "1" }],
    ])("for %s", async (_name, body) => {
        expect(await post(body)).toMatchObject({
            status: 400,
            body: { code: "INVALID" },
        });
    });
});
