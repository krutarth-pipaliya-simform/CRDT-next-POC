import { existsSync, readFileSync } from "node:fs";
import { parseEnv as parseDotEnv } from "node:util";

import { z } from "zod";

import type { AppEnvConfig } from "../types/index.js";

const envSchema = z.object({
    PORT: z
        .string()
        .optional()
        .transform((val) => (val ? Number(val) : 1234))
        .pipe(z.number().int().min(1).max(65535)),
    HOST: z.string().default("0.0.0.0"),
    NODE_ENV: z
        .enum(["development", "production", "test"])
        .default("development"),
    CORS_ORIGIN: z.string().default("*"),
    COLLAB_SECRET: z.string().optional(),
    // Long enough for someone to come back to text that a closed tab did not
    // manage to save: until then only the room (and that browser) has it.
    COLLAB_ROOM_IDLE_SECONDS: z.coerce
        .number()
        .int()
        .min(1)
        .max(86_400)
        .default(600),
});

/**
 * Used when COLLAB_SECRET is unset outside production, so local runs and the
 * e2e run need no setup. The app (`src/lib/collab-token.ts`) falls back to the
 * same value under the same condition.
 */
const DEV_COLLAB_SECRET = "dev-only-collab-secret";

/**
 * `npm run dev` starts this server next to `next dev`, which reads `.env`;
 * this server reads nothing by itself. Outside production, take
 * COLLAB_SECRET (only that: `.env` also holds the app's PORT and the like)
 * from `.env` in the working directory, so both sides sign and check with
 * the same secret.
 */
function collabSecretFromDotEnv(): string | undefined {
    if (process.env.NODE_ENV === "production" || !existsSync(".env")) {
        return undefined;
    }
    try {
        return parseDotEnv(readFileSync(".env", "utf8")).COLLAB_SECRET;
    } catch {
        return undefined;
    }
}

function parseEnv(): AppEnvConfig {
    const rawEnv = {
        PORT: process.env.COLLAB_PORT || process.env.PORT || "1234",
        HOST: process.env.COLLAB_HOST || process.env.HOST || "0.0.0.0",
        NODE_ENV: process.env.NODE_ENV || "development",
        CORS_ORIGIN: process.env.CORS_ORIGIN || "*",
        COLLAB_SECRET:
            process.env.COLLAB_SECRET || collabSecretFromDotEnv() || undefined,
        COLLAB_ROOM_IDLE_SECONDS:
            process.env.COLLAB_ROOM_IDLE_SECONDS || undefined,
    };

    const parsed = envSchema.safeParse(rawEnv);

    if (!parsed.success) {
        console.error(
            "[Collab Server] Invalid environment variables:",
            parsed.error.format(),
        );
        throw new Error("Server configuration validation failed.");
    }

    const {
        PORT,
        HOST,
        NODE_ENV,
        CORS_ORIGIN,
        COLLAB_SECRET,
        COLLAB_ROOM_IDLE_SECONDS,
    } = parsed.data;

    if (!COLLAB_SECRET && NODE_ENV === "production") {
        throw new Error(
            "COLLAB_SECRET must be set in production (the same value as the app's COLLAB_SECRET).",
        );
    }

    const corsOrigins =
        CORS_ORIGIN === "*"
            ? ["*"]
            : CORS_ORIGIN.split(",")
                  .map((origin) => origin.trim())
                  .filter((origin) => origin.length > 0);

    return {
        port: PORT,
        host: HOST,
        nodeEnv: NODE_ENV,
        corsOrigins,
        collabSecret: COLLAB_SECRET ?? DEV_COLLAB_SECRET,
        roomIdleMs: COLLAB_ROOM_IDLE_SECONDS * 1000,
    };
}

export const envConfig: AppEnvConfig = parseEnv();
