import type { Pagination } from "../schemas/content";

/**
 * Whether a list was asked for a page past its last one. Strapi answers that
 * with an empty list, which must not be mistaken for a list with nothing
 * published (`pageCount` 0).
 */
export function isPageOutOfRange({ page, pageCount }: Pagination): boolean {
    return pageCount > 0 && page > pageCount;
}

/** The URL of a list page; page 1 has no query string. */
export function pageHref(basePath: string, page: number): string {
    return page <= 1 ? basePath : `${basePath}?page=${page}`;
}
