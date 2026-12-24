"use client";

import type { ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { toast } from "sonner";

import { logoutAction } from "@/features/auth/actions/logout";
import {
    forgetSavedPages,
    resumeSavingPages,
} from "@/features/pwa/lib/saved-pages";
import { unsubscribeOnSignOut } from "@/features/push/lib/unsubscribe-on-sign-out";
import { reportCallFailure } from "@/lib/report-error";

export interface LogoutFormProps {
    /** The sign-in this page was rendered for (`session.sessionId`). */
    sessionId: string | null;
    className?: string;
    /** The submit button. */
    children: ReactNode;
}

async function signOutHere(sessionId: string | null): Promise<void> {
    // First, so nothing is left behind even if the tab closes half way, and
    // while the session can still remove this device's push subscription.
    // Neither throws, and both give up after a few seconds.
    await Promise.all([forgetSavedPages(sessionId), unsubscribeOnSignOut()]);
    try {
        await logoutAction();
    } catch (error) {
        // The action's redirect to /login arrives as an error to pass on.
        unstable_rethrow(error);
        reportCallFailure("[auth] logout call failed", error);
        await resumeSavingPages();
        toast.error("You are still signed in", {
            description:
                "Signing out needs a connection. Saved pages and notifications on this device were removed.",
        });
    }
}

/**
 * Every sign-out button goes through this form: it deletes the pages saved
 * for offline use and stops this device's notifications before ending the
 * session, so the next person on this browser sees neither.
 */
export function LogoutForm({
    sessionId,
    className,
    children,
}: LogoutFormProps) {
    return (
        <form action={() => signOutHere(sessionId)} className={className}>
            {children}
        </form>
    );
}
