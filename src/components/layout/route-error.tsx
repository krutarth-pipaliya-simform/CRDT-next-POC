"use client";

import { useEffect } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import { paddockButtonClasses } from "@/components/paddock/paddock-styles";
import {
    AccessDenied,
    ForbiddenNumeral,
} from "@/features/auth/components/access-denied";
import { PublicScreen } from "@/features/auth/components/public-screen";
import { reportBoundaryError } from "@/lib/report-error";

import { ShellNotice } from "./shell-notice";

export interface RouteErrorProps {
    error: Error & { digest?: string };
    retry: () => void;
    /** Inside a workspace, offers its overview as a way out too. */
    workspaceId?: string | null;
    /** Outside the shell there is no header: fill the page, offer Home. */
    isPublic?: boolean;
}

/**
 * The body of an `error.tsx` boundary: try again, or leave by a
 * plain link: a full page load, because a client navigation to the page that
 * failed would leave this one up. The message is never shown, since a server error's message
 * is generic in production; the digest matches the server log instead.
 */
export function RouteError({
    error,
    retry,
    workspaceId,
    isPublic = false,
}: RouteErrorProps) {
    useEffect(() => {
        console.error(error);
        reportBoundaryError(error, "route-error-boundary");
    }, [error]);

    const wayOut = workspaceId
        ? { href: `/${workspaceId}`, label: "Back to the overview" }
        : isPublic
          ? { href: "/", label: "Home" }
          : null;
    const linkClass = paddockButtonClasses({
        variant: "outline",
        size: "lg",
        surface: "night",
    });
    const notice = {
        code: error.digest
            ? `Error · Reference ${error.digest}`
            : "Error · Something broke",
        serif: "Something",
        heavy: "went wrong",
        actions: (
            <>
                <PaddockButton size="lg" surface="night" onClick={retry}>
                    Try again
                </PaddockButton>
                {wayOut ? (
                    <a href={wayOut.href} className={linkClass}>
                        {wayOut.label}
                    </a>
                ) : null}
                {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                <a href="/dashboard" className={linkClass}>
                    All workspaces
                </a>
            </>
        ),
        children: error.digest
            ? "This page could not be loaded. Trying again often works; if it keeps happening, the reference above helps track it down."
            : "This page could not be loaded. Trying again often works.",
    };

    if (isPublic) {
        return (
            <PublicScreen
                surface="night"
                align="start"
                reloadsHome
                decoration={
                    <ForbiddenNumeral
                        numeral="500"
                        className="-right-8 hidden text-[22rem] xl:block"
                    />
                }
            >
                <AccessDenied {...notice} />
            </PublicScreen>
        );
    }

    return <ShellNotice numeral="500" {...notice} />;
}
