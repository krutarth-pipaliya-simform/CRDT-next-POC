"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { reportCallFailure } from "@/lib/report-error";

import {
    isWorkerEnabled,
    registerWorker,
    unregisterLeftoverWorker,
} from "../lib/worker-client";
import type { WorkerRequest } from "../types";
import { OfflineIndicator } from "./offline-indicator";

// Loaded for its listener: the install offer can arrive before any menu that
// shows it has been opened.
import "../stores/install-store";

const UPDATE_CHECK_MS = 60 * 60 * 1000;

/** Offers the waiting version; it takes over only when the user says so. */
function offerUpdate(worker: ServiceWorker): void {
    toast("A new version of Converge is ready", {
        id: "pwa-update",
        description: "Reload to use it. Unsaved form text will be lost.",
        duration: Infinity,
        action: {
            label: "Reload",
            onClick: () => {
                // Another tab already let it take over, so nothing more will
                // change here: this tab only has to load the new version.
                if (worker.state !== "installed") {
                    window.location.reload();
                    return;
                }
                navigator.serviceWorker.addEventListener(
                    "controllerchange",
                    () => window.location.reload(),
                    { once: true },
                );
                worker.postMessage({
                    type: "SKIP_WAITING",
                } satisfies WorkerRequest);
            },
        },
    });
}

/** Calls back for a version already waiting and for each later one. */
function watchForUpdates(registration: ServiceWorkerRegistration): void {
    // Without a controller this is the first install, not an update.
    if (registration.waiting && navigator.serviceWorker.controller) {
        offerUpdate(registration.waiting);
    }
    registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
            if (
                worker.state === "installed" &&
                navigator.serviceWorker.controller
            ) {
                offerUpdate(worker);
            }
        });
    });
}

/**
 * Mounted once in the root layout: registers the service worker, offers its
 * updates, and says when the app is offline.
 */
export function PwaShell() {
    useEffect(() => {
        if (!isWorkerEnabled()) {
            void unregisterLeftoverWorker().catch(() => undefined);
            return;
        }

        let timer: ReturnType<typeof setInterval> | undefined;
        let unmounted = false;
        registerWorker().then(
            (registration) => {
                if (unmounted) return;
                watchForUpdates(registration);
                // An installed app can stay open for days.
                timer = setInterval(() => {
                    void registration.update().catch(() => undefined);
                }, UPDATE_CHECK_MS);
            },
            (error: unknown) => {
                // The browser refuses: a private window, or storage is off.
                const isRefused =
                    error instanceof DOMException &&
                    error.name === "SecurityError";
                if (isRefused) return;
                reportCallFailure("[pwa] service worker not registered", error);
            },
        );
        return () => {
            unmounted = true;
            clearInterval(timer);
        };
    }, []);

    return <OfflineIndicator />;
}
