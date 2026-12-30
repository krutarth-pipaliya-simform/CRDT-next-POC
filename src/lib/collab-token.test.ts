import { createHmac } from "node:crypto";

import {
    DEV_COLLAB_SECRET,
    collabSecret,
    signCollabTicket,
} from "./collab-token";

function decode(token: string) {
    const [payload, signature] = token.split(".");
    return {
        payload,
        signature,
        body: JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    };
}

describe("collabSecret", () => {
    it("uses COLLAB_SECRET when set", () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "production",
            COLLAB_SECRET: "s3cret",
        });
        expect(collabSecret()).toBe("s3cret");
    });

    it("falls back to the dev secret outside production", () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "development",
            COLLAB_SECRET: undefined,
        });
        expect(collabSecret()).toBe(DEV_COLLAB_SECRET);
    });

    it("refuses to run in production without a secret", () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "production",
            COLLAB_SECRET: undefined,
        });
        expect(() => collabSecret()).toThrow("COLLAB_SECRET must be set");
    });
});

describe("signCollabTicket", () => {
    const now = Date.UTC(2026, 0, 1);

    it("signs the room, user, access and expiry with the secret", () => {
        const ticket = signCollabTicket(
            { room: "ws1:doc1", userId: "u1", access: "read-write" },
            { now, secret: "k" },
        );
        const { payload, signature, body } = decode(ticket.token);

        expect(body).toEqual({
            r: "ws1:doc1",
            u: "u1",
            a: "rw",
            e: now / 1000 + 300,
        });
        expect(signature).toBe(
            createHmac("sha256", "k").update(payload).digest("base64url"),
        );
        expect(ticket).toMatchObject({ lifetimeMs: 300_000, readOnly: false });
    });

    it("carries the name and picture, cut to what fits a URL", () => {
        const signed = (person: { name: string; image: string | null }) =>
            decode(
                signCollabTicket(
                    {
                        room: "chat:ws1",
                        userId: "u1",
                        access: "read-only",
                        person,
                    },
                    { now, secret: "k" },
                ).token,
            ).body;

        expect(signed({ name: "Zoë 李", image: "/api/uploads/a.png" })).toEqual(
            expect.objectContaining({ n: "Zoë 李", i: "/api/uploads/a.png" }),
        );
        expect(
            signed({ name: "x".repeat(200), image: "y".repeat(600) }),
        ).toEqual(expect.objectContaining({ n: "x".repeat(100), i: null }));
    });

    it("marks read-only grants", () => {
        const ticket = signCollabTicket(
            { room: "ws1:doc1", userId: "u1", access: "read-only" },
            { now, secret: "k" },
        );
        expect(decode(ticket.token).body.a).toBe("ro");
        expect(ticket.readOnly).toBe(true);
    });

    it("gives a different signature for a different secret", () => {
        const grant = {
            room: "chat:ws1",
            userId: "u1",
            access: "read-write" as const,
        };
        expect(
            decode(signCollabTicket(grant, { now, secret: "a" }).token)
                .signature,
        ).not.toBe(
            decode(signCollabTicket(grant, { now, secret: "b" }).token)
                .signature,
        );
    });
});
