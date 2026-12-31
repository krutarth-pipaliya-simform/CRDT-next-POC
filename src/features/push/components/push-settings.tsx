"use client";

import { useEffect, useState } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";
import {
    ProfileNotice,
    ProfileSection,
} from "@/features/profile/components/profile-section";

import {
    disablePush,
    enablePush,
    getPushSupport,
    hasOutdatedKey,
    reconcilePushSubscription,
    reportPushFailure,
} from "../lib/push-client";

type PushState =
    | "checking"
    | "unsupported"
    | "needs-install"
    | "not-configured"
    | "blocked"
    | "off"
    | "outdated"
    | "on";

const MESSAGES: Record<PushState, string> = {
    checking: "Checking this device...",
    unsupported: "This browser cannot show push notifications.",
    "needs-install":
        "On iPhone and iPad, notifications need the installed app. Open the Share menu, choose Add to Home Screen, then turn them on from there.",
    "not-configured": "Push notifications are not configured on this server.",
    blocked:
        "Notifications are blocked for this site. Allow them in your browser's site settings, then reload this page.",
    off: "Notifications are off on this device.",
    outdated:
        "Notifications stopped working on this device after a change on the server. Turn them on again.",
    on: "Notifications are on for this device.",
};

export interface PushSettingsProps {
    /** The VAPID public key, or null when the server has no push set up. */
    publicKey: string | null;
}

async function readState(publicKey: string | null): Promise<PushState> {
    if (!publicKey) return "not-configured";
    const support = getPushSupport();
    if (support !== "supported") return support;
    if (Notification.permission === "denied") return "blocked";
    if (!(await reconcilePushSubscription())) return "off";
    if (await hasOutdatedKey(publicKey)) {
        await disablePush();
        return "outdated";
    }
    return "on";
}

/** Turns system notifications on or off for the browser it is opened in. */
export function PushSettings({ publicKey }: PushSettingsProps) {
    const [state, setState] = useState<PushState>("checking");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        readState(publicKey)
            .then((next) => {
                if (active) setState(next);
            })
            .catch((error: unknown) => {
                reportPushFailure("[push] checking this device failed", error);
                if (!active) return;
                setState("off");
                setError(
                    "This device could not be checked. Reload the page to try again.",
                );
            });
        return () => {
            active = false;
        };
    }, [publicKey]);

    async function turnOn(key: string) {
        setBusy(true);
        setError(null);
        try {
            // Asked only here, on a click: browsers ignore or penalise
            // prompts nobody asked for.
            const permission = await Notification.requestPermission();
            if (permission === "denied") {
                setState("blocked");
                return;
            }
            // Dismissed without an answer: still off, and free to try again.
            if (permission !== "granted") return;

            const result = await enablePush(key);
            if (result.success) setState("on");
            else setError(result.error);
        } catch (error) {
            reportPushFailure("[push] turning on failed", error);
            setError(
                "Notifications could not be turned on. Reload the page and try again.",
            );
        } finally {
            setBusy(false);
        }
    }

    async function turnOff() {
        setBusy(true);
        setError(null);
        try {
            await disablePush();
            setState("off");
        } catch (error) {
            reportPushFailure("[push] turning off failed", error);
            setError("Notifications could not be turned off. Try again.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <ProfileSection
            serif="Push"
            heavy="notifications"
            description="Get mentions and assignments on this device while the app is closed. Do not disturb pauses them."
        >
            <div
                className="flex flex-col items-start gap-4"
                data-testid="push-settings"
                data-state={state}
            >
                {error ? (
                    <ProfileNotice intent="danger">{error}</ProfileNotice>
                ) : null}
                <p role="status" className="m-0 text-paddock-ink">
                    {MESSAGES[state]}
                </p>
                {(state === "off" || state === "outdated") && publicKey ? (
                    <PaddockButton
                        disabled={busy}
                        onClick={() => void turnOn(publicKey)}
                    >
                        {busy ? "Turning on..." : "Turn on"}
                    </PaddockButton>
                ) : null}
                {state === "on" ? (
                    <PaddockButton
                        variant="outline"
                        disabled={busy}
                        onClick={() => void turnOff()}
                    >
                        {busy ? "Turning off..." : "Turn off"}
                    </PaddockButton>
                ) : null}
            </div>
        </ProfileSection>
    );
}
