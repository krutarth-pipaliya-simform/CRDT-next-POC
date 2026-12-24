"use client";

import { RouteError } from "@/components/layout/route-error";

export interface RootErrorProps {
    error: Error & { digest?: string };
    retry: () => void;
}

/**
 * Errors in pages without a closer boundary: the landing page, sign-in,
 * invitations, and the layouts of the sections that have their own. Only the
 * root layout itself still falls through to `global-error.tsx`.
 */
export default function RootError({ error, retry }: RootErrorProps) {
    return <RouteError error={error} retry={retry} isPublic />;
}
