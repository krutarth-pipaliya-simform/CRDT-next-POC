import { NotchedCard } from "@/components/paddock/notched-card";
import { PaddockLinkButton } from "@/components/paddock/paddock-button";

import { pageHref } from "../lib/pagination";
import type { Pagination } from "../schemas/content";

export interface ContentPageMissingProps {
    basePath: string;
    pagination: Pagination;
}

/** A list page past the last one: says so and links back into the list. */
export function ContentPageMissing({
    basePath,
    pagination,
}: ContentPageMissingProps) {
    const { page, pageCount } = pagination;

    return (
        <NotchedCard
            tone="sheet"
            bodyClassName="flex flex-col items-center gap-4 px-6 pt-12 pb-16 text-center"
            className="mx-auto max-w-xl"
        >
            <p className="paddock-heavy m-0 text-xl">There is no page {page}</p>
            <p className="m-0 text-paddock-subtle">
                {pageCount === 1
                    ? "This list has only one page."
                    : `This list ends at page ${pageCount}.`}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
                <PaddockLinkButton href={basePath} size="sm">
                    Newest
                </PaddockLinkButton>
                {pageCount > 1 ? (
                    <PaddockLinkButton
                        href={pageHref(basePath, pageCount)}
                        variant="outline"
                        voice="plain"
                        size="sm"
                    >
                        Last page
                    </PaddockLinkButton>
                ) : null}
            </div>
        </NotchedCard>
    );
}
