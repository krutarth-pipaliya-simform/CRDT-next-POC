"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { useStore } from "zustand";

import { installStore, needsIosInstallHint } from "../stores/install-store";

export interface InstallAppItemProps {
    /** The menu's own item classes. */
    className: string;
}

/**
 * "Install app" in the account menu. Shown only when the browser offers it,
 * or on iOS, where it explains the Share menu instead. The menu opens on a
 * click, so this never renders on the server.
 */
export function InstallAppItem({ className }: InstallAppItemProps) {
    const canInstall = useStore(installStore, (s) => s.promptEvent !== null);
    const install = useStore(installStore, (s) => s.install);
    const [needsHint] = useState(() => needsIosInstallHint(window));
    const [hintOpen, setHintOpen] = useState(false);

    if (!canInstall && !needsHint) return null;

    return (
        <>
            <button
                type="button"
                className={className}
                aria-expanded={canInstall ? undefined : hintOpen}
                onClick={() => {
                    if (canInstall) void install();
                    else setHintOpen((open) => !open);
                }}
            >
                <Download
                    aria-hidden="true"
                    className="size-4"
                    strokeWidth={2}
                />
                Install app
            </button>
            {hintOpen ? (
                <p className="m-0 px-4 pb-3 text-[0.8125rem] text-paddock-subtle">
                    In Safari, tap Share, then &ldquo;Add to Home Screen&rdquo;.
                </p>
            ) : null}
        </>
    );
}
