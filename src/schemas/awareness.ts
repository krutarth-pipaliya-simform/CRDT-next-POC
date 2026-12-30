import { z } from "zod";

/**
 * What one tab may publish as Yjs awareness in a document or chat room. Any
 * participant, a guest of a public workspace included, can send anything, so
 * the collaboration server relays only what these parse to, and the browser
 * parses every entry again before using it.
 *
 * `src/schemas/awareness.ts` and `server/src/services/awareness-schema.ts`
 * hold the same code (the server's image is built from `server/` alone):
 * change both, a test compares them. Fields missing here are not relayed.
 */

const NAME_MAX = 100;
const AVATAR_URL_MAX = 2048;

const timestampSchema = z.number().int().nonnegative();

/**
 * Only the pictures the app itself stores: `next/image` throws while
 * rendering for some other URLs, and would load the rest from anywhere. The
 * hosts are those of `images.remotePatterns` in `next.config.ts`.
 */
const avatarUrlSchema = z
    .string()
    .max(AVATAR_URL_MAX)
    .regex(
        /^(?:\/api\/uploads(?:\/[A-Za-z0-9][\w.-]*)+|https:\/\/(?:lh3\.googleusercontent\.com|avatars\.githubusercontent\.com)\/[^\\\s]*)$/,
    );

const awarenessUserSchema = z.object({
    id: z.string().min(1).max(64),
    // Cut, not refused: a name from Google or GitHub has no limit of ours.
    name: z
        .string()
        .transform((name) => name.slice(0, NAME_MAX))
        .optional(),
    color: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
    // A person with an unusual picture is still here: show their initials.
    avatarUrl: avatarUrlSchema.nullish().catch(null),
});

const yjsIdSchema = z.object({
    client: z.number().int().nonnegative(),
    clock: z.number().int().nonnegative(),
});

/** `Y.RelativePosition` as JSON. Yjs throws for one that points at nothing. */
const relativePositionSchema = z
    .object({
        type: yjsIdSchema.nullish(),
        /** The editor's fragment; Yjs would create a type of any other name. */
        tname: z.literal("default").nullish(),
        item: yjsIdSchema.nullish(),
        assoc: z.number().int().min(-1).max(1).nullish(),
    })
    .refine(({ type, tname, item }) => Boolean(type ?? tname ?? item));

export const documentAwarenessSchema = z.object({
    user: awarenessUserSchema,
    session: z
        .object({
            sessionId: z.string().max(64),
            joinedAt: timestampSchema,
            takeoverTimestamp: timestampSchema.optional(),
        })
        .optional(),
    cursor: z
        .object({
            anchor: relativePositionSchema,
            head: relativePositionSchema,
        })
        .nullish(),
});

export const chatAwarenessSchema = z.object({
    user: awarenessUserSchema,
    typing: z.object({ typingAt: timestampSchema }).optional(),
});
