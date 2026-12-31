import { PrismaClient } from "@prisma/client";
import { Pool } from "pg";

import { env } from "@/lib/env";

jest.mock("@/lib/env", () => ({ env: {} }));
jest.mock("pg", () => ({ Pool: jest.fn() }));
jest.mock("@prisma/adapter-pg", () => ({
    PrismaPg: jest.fn((pool: unknown) => ({ pool })),
}));
jest.mock("@prisma/extension-accelerate", () => ({
    withAccelerate: () => "accelerate",
}));
jest.mock("@prisma/client", () => ({ PrismaClient: jest.fn() }));

const extended = { name: "extended client" };
const $extends = jest.fn();

/** Loads the module as a fresh process would, or as a hot reload does. */
function load(url: string): unknown {
    Object.assign(env, { DATABASE_URL: url });
    let db: unknown;
    jest.isolateModules(() => {
        // Its own registry would make new mocks; hand it these.
        jest.doMock("pg", () => ({ Pool }));
        jest.doMock("@prisma/client", () => ({ PrismaClient }));
        jest.doMock("@/lib/env", () => ({ env }));
        db = jest.requireActual("./db").db;
    });
    return db;
}
const connectedTo = () => jest.mocked(Pool).mock.calls[0]?.[0];

beforeEach(() => {
    globalThis.prisma = undefined;
    $extends.mockReturnValue(extended);
    jest.mocked(PrismaClient).mockImplementation((() => ({
        $extends,
    })) as never);
});
afterEach(() => {
    globalThis.prisma = undefined;
});

it("checks the server's certificate when the address only asks for TLS", () => {
    expect(load("postgresql://db.test/app?sslmode=require&x=1")).toBe(extended);
    expect(connectedTo()).toEqual({
        connectionString: "postgresql://db.test/app?sslmode=verify-full&x=1",
    });
    expect(PrismaClient).toHaveBeenCalledWith({
        adapter: { pool: jest.mocked(Pool).mock.instances[0] },
    });
});

it.each(["postgresql://localhost/app", "postgresql://l/app?sslmode=disable"])(
    "uses %s as it is",
    (url) => {
        load(url);
        expect(connectedTo()).toEqual({ connectionString: url });
    },
);

it("opens no connection of its own for a Prisma Accelerate address", () => {
    const url = "prisma://accelerate.test/?api_key=k";
    expect(load(url)).toBe(extended);
    expect(PrismaClient).toHaveBeenCalledWith({ accelerateUrl: url });
    expect(Pool).not.toHaveBeenCalled();
});

it("keeps one client, and one pool, across hot reloads", () => {
    const first = load("postgresql://localhost/app");
    expect(load("postgresql://localhost/app")).toBe(first);
    expect(Pool).toHaveBeenCalledTimes(1);
});
