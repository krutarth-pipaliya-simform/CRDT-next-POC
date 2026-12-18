import { z } from "zod";

/**
 * The values of `UserStatus` in prisma/schema.prisma. Copied rather than
 * imported so the browser bundle never pulls in the Prisma client;
 * `presence.test.ts` fails if the two lists drift.
 */
export const USER_STATUSES = [
    "AVAILABLE",
    "AWAY",
    "BUSY",
    "DO_NOT_DISTURB",
] as const;

export type UserStatusValue = (typeof USER_STATUSES)[number];

export const USER_STATUS_LABELS: Record<UserStatusValue, string> = {
    AVAILABLE: "Available",
    AWAY: "Away",
    BUSY: "Busy",
    DO_NOT_DISTURB: "Do not disturb",
};

export const updateUserStatusSchema = z.object({
    status: z.enum(USER_STATUSES),
});

/**
 * What one tab publishes in a workspace presence room. Any peer can write
 * anything into awareness, so every entry is parsed before it is shown.
 */
export const presenceStateSchema = z.object({
    userId: z.string().min(1).max(64),
    status: z.enum(USER_STATUSES),
    /** When the status was chosen (epoch ms); the newest wins across tabs. */
    statusAt: z.number().int().nonnegative(),
    /** No input in this tab for a while (see `IDLE_AFTER_MS`). */
    idle: z.boolean(),
});

export type PresenceState = z.infer<typeof presenceStateSchema>;
