"use client";

import { useEffect } from "react";
import { CloudOff, History } from "lucide-react";
import { usePathname } from "next/navigation";
import { useStore } from "zustand";

import { useOnlineStatus } from "../hooks/use-online-status";
import { getSavedCopyTime } from "../lib/saved-pages";
import { savedCopyStore } from "../stores/saved-copy-store";

/**
 * A small line at the bottom of the screen while there is no connection, or
 * while the page on screen is a saved copy (which can also happen on a very
 * slow connection), so old content is never mistaken for current content.
 */
export function OfflineIndicator() {
    const online = useOnlineStatus();
    const pathname = usePathname();
    const copy = useStore(savedCopyStore, (s) => s.copy);

    // Asked once per page load; moving on inside the app gets live content.
    useEffect(() => {
        const loadedPath = window.location.pathname;
        getSavedCopyTime().then(
            (savedAt) => {
                if (savedAt === null) return;
                savedCopyStore.setState({
                    copy: { pathname: loadedPath, savedAt },
                });
            },
            () => undefined,
        );
    }, []);

    const shownCopy = copy?.pathname === pathname ? copy : null;
    // Never set during the server render, so local time is safe here.
    const savedAt = shownCopy
        ? new Date(shownCopy.savedAt).toLocaleString(undefined, {
              dateStyle: "medium",
              timeStyle: "short",
          })
        : null;
    const Icon = online ? History : CloudOff;

    return (
        <div
            role="status"
            className="pointer-events-none fixed bottom-4 left-4 z-50 max-w-[calc(100vw-2rem)] print:hidden"
        >
            {!online || shownCopy ? (
                <p className="paddock-in pointer-events-auto m-0 flex items-center gap-2.5 rounded-paddock bg-paddock-inverse px-3.5 py-2.5 text-sm font-semibold text-paddock-on-inverse shadow-paddock-float">
                    <Icon
                        aria-hidden="true"
                        className="size-4 shrink-0"
                        strokeWidth={2.2}
                    />
                    <span>
                        {online ? null : "You are offline. "}
                        {savedAt ? `This is a copy saved ${savedAt}.` : null}
                    </span>
                    {online ? (
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="cursor-pointer border-0 bg-transparent p-0 font-bold text-inherit underline underline-offset-4"
                        >
                            Reload
                        </button>
                    ) : null}
                </p>
            ) : null}
        </div>
    );
}
