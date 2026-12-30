import { db } from "@/lib/db";

import "server-only";

export interface GetPublicWorkspacesParams {
    query?: string;
    page?: number;
    pageSize?: number;
}

/**
 * The text to search for, or "" for no search. PostgreSQL text cannot hold a
 * NUL, and Prisma's `contains` is an ILIKE that leaves "%", "_" and "\" in the
 * value as wildcards and escapes, so they are escaped here.
 */
function searchPattern(query: string): string {
    return query
        .replaceAll("\0", "")
        .trim()
        .replace(/[\\%_]/g, "\\$&");
}

/**
 * One page of the public workspaces. A page past the end is the last page, so
 * an old link or a hand-typed `?page=` still shows workspaces.
 */
export async function getPublicWorkspaces({
    query = "",
    page = 1,
    pageSize = 6,
}: GetPublicWorkspacesParams = {}) {
    const pattern = searchPattern(query);

    const where = {
        visibility: "PUBLIC" as const,
        ...(pattern
            ? {
                  name: {
                      contains: pattern,
                      mode: "insensitive" as const,
                  },
              }
            : {}),
    };

    // Counted first: the last page is only known from the count.
    const totalCount = await db.workspace.count({ where });
    const totalPages = Math.ceil(totalCount / pageSize) || 1;
    const currentPage = Math.min(Math.max(1, page), totalPages);

    const workspaces = await db.workspace.findMany({
        where,
        include: {
            members: { select: { role: true, userId: true } },
            _count: { select: { members: true } },
        },
        // The id settles equal times, or paging could skip or repeat a row.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (currentPage - 1) * pageSize,
        take: pageSize,
    });

    return {
        workspaces,
        totalCount,
        totalPages,
        currentPage,
    };
}
