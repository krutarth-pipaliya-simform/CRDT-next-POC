import { cache } from "react";

import { db } from "@/lib/db";

import "server-only";

/**
 * What the caller is called and looks like now. The session holds the name
 * and picture from when they signed in, which a profile change leaves behind,
 * so never show those. Shared within one page render.
 */
export const getUserProfile = cache((userId: string) =>
    db.user.findUnique({
        where: { id: userId },
        select: {
            id: true,
            name: true,
            email: true,
            image: true,
            status: true,
        },
    }),
);
