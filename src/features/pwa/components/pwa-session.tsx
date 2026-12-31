"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";

import { subscribeToOutbox, takeUnreportedRefusals } from "../lib/outbox";
import { probeConnection } from "../lib/probe-connection";
import { tellWorker } from "../lib/worker-client";
import { isShowingSavedCopy, savedCopyStore } from "../stores/saved-copy-store";

export interface PwaSessionProps {
    userId: string;
    /** `session.sessionId`: which sign-in this page was rendered for. */
    sessionId: string;
}

async function reportRejectedTasks(userId: string): Promise<void> {
    // A hidden tab would use up the message without anyone reading it.
    if (document.visibilityState !== "visible") return;
    for (const entry of await takeUnreportedRefusals(userId)) {
        // The server's reasons do not all end with a full stop.
        const reason = (entry.error ?? "The server refused it").replace(
            /\.?$/,
            ".",
        );
        toast.error(`"${entry.task.title}" was not created`, {
            description: `${reason} Its text is kept on the board and on your dashboard.`,
            duration: 15_000,
        });
    }
}

/**
 * Replaces a saved copy with live content. Only then, and only once the
 * server answers: a refresh that fails makes Next.js reload the page, which
 * would throw away whatever is being typed.
 */
async function refreshSavedCopy(refresh: () => void): Promise<void> {
    const { pathname } = window.location;
    if (!isShowingSavedCopy(pathname) || !(await probeConnection())) return;
    if (!isShowingSavedCopy(window.location.pathname)) return;
    savedCopyStore.setState({ copy: null });
    refresh();
}

/**
 * Mounted in the signed-in layout. Tells the service worker who is signed in
 * and which page is open (so it can save it for offline use and send waiting
 * tasks), and shows what became of those tasks.
 */
export function PwaSession({ userId, sessionId }: PwaSessionProps) {
    const pathname = usePathname();
    const router = useRouter();

    useEffect(() => {
        void tellWorker({
            type: "PAGE_VIEW",
            url: window.location.href,
            userId,
            sessionId,
        }).catch(() => undefined);
    }, [pathname, userId, sessionId]);

    useEffect(() => {
        const report = () => {
            void reportRejectedTasks(userId).catch(() => undefined);
        };
        report();
        const unsubscribe = subscribeToOutbox(report);
        document.addEventListener("visibilitychange", report);
        return () => {
            unsubscribe();
            document.removeEventListener("visibilitychange", report);
        };
    }, [userId]);

    useEffect(() => {
        const onOnline = () => {
            void tellWorker({ type: "REPLAY", userId }).catch(() => undefined);
            void refreshSavedCopy(router.refresh);
        };
        const onMessage = (event: MessageEvent) => {
            const { type, sent } = event.data ?? {};
            if (type !== "OUTBOX_CHANGED" || !(sent > 0)) return;
            toast.success(
                sent === 1
                    ? "Your offline task was created"
                    : `${sent} offline tasks were created`,
                { id: "pwa-outbox-sent" },
            );
            router.refresh();
        };
        const workers =
            "serviceWorker" in navigator ? navigator.serviceWorker : null;
        window.addEventListener("online", onOnline);
        workers?.addEventListener("message", onMessage);
        return () => {
            window.removeEventListener("online", onOnline);
            workers?.removeEventListener("message", onMessage);
        };
    }, [router, userId]);

    // The browser can bring a whole page back from memory with its Back
    // button, even one from before signing out. Ask the server again.
    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            if (!event.persisted) return;
            document.documentElement.style.visibility = "hidden";
            window.location.reload();
        };
        window.addEventListener("pageshow", onPageShow);
        return () => window.removeEventListener("pageshow", onPageShow);
    }, []);

    return null;
}
