import { suppressTracing } from "@sentry/nextjs";
import { after } from "next/server";
import { sendNotification } from "web-push";

import { db } from "@/lib/db";
import { reportError } from "@/lib/report-error";

import { PUSH_SERVICE_HOSTS } from "../schemas";
import { getVapidDetails, type VapidDetails } from "./vapid";

import "server-only";

export interface PushNotification {
    id: string;
    recipientId: string;
    workspaceId: string;
    title: string;
    body: string | null;
    href: string | null;
}

/** How long a push service may stay silent before the socket is closed. */
const SOCKET_TIMEOUT_MS = 5_000;
/**
 * The most one send may take. web-push only times out an idle socket, and its
 * promise never settles when the connection drops halfway through a response,
 * so without this one bad connection would hold the whole batch.
 */
const SEND_DEADLINE_MS = 10_000;
/**
 * How long the push service holds a push for an offline device. It cannot be
 * recalled, so keep it short: the recipient may leave the workspace meanwhile.
 * The notification itself still waits in the inbox.
 */
const TTL_SECONDS = 60 * 60;
const CONCURRENT_SENDS = 20;
/**
 * The session lifetime (Auth.js default). A browser that has not opened the
 * app for this long is signed out, so it must not show the account's
 * notifications any more, even though nobody pressed "Log out".
 */
const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

function truncate(text: string, max: number): string {
    const characters = Array.from(text);
    return characters.length <= max
        ? text
        : `${characters.slice(0, max - 1).join("")}…`;
}

/** Push services cap payloads near 4 KB; the app has the full text anyway. */
export function toPushPayload(notification: PushNotification): string {
    const { id, title, body, href } = notification;
    const isRelative = href !== null && /^\/(?![/\\])/.test(href);
    return JSON.stringify({
        id,
        title: truncate(title, 120),
        body: body ? truncate(body, 240) : null,
        href: isRelative && href.length <= 1024 ? href : null,
    });
}

interface StoredSubscription {
    id: string;
    userId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
}

async function withDeadline<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            work,
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error("Timed out")),
                    SEND_DEADLINE_MS,
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

function pushServiceOf(endpoint: string): string {
    return (
        PUSH_SERVICE_HOSTS.find((host) =>
            new URL(endpoint).hostname.endsWith(host),
        ) ?? "other"
    );
}

/** Sends one push; true when the push service says the browser is gone. */
async function sendOne(
    subscription: StoredSubscription,
    payload: string,
    vapidDetails: VapidDetails,
): Promise<boolean> {
    try {
        // Monitoring records the URL of outgoing requests, and an endpoint is
        // a secret: suppressed, the request leaves no span or breadcrumb.
        const sending = suppressTracing(() =>
            sendNotification(
                {
                    endpoint: subscription.endpoint,
                    keys: {
                        p256dh: subscription.p256dh,
                        auth: subscription.auth,
                    },
                },
                payload,
                { vapidDetails, TTL: TTL_SECONDS, timeout: SOCKET_TIMEOUT_MS },
            ),
        );
        await withDeadline(sending);
        return false;
    } catch (error) {
        const status =
            error instanceof Error && "statusCode" in error
                ? error.statusCode
                : undefined;
        if (status === 404 || status === 410) return true;
        // Not the error itself: it carries the endpoint, which is a secret.
        const reason =
            status ??
            (error instanceof Error ? error.message : "unknown error");
        // One event for an outage, not one per device; per service, because one
        // of them refusing must not hide another.
        reportError(
            "[push] delivery failed",
            new Error(`Push delivery failed (${reason})`),
            {
                throttleKey: `push:${pushServiceOf(subscription.endpoint)}:${reason}`,
            },
        );
        return false;
    }
}

/** Drops notifications whose recipient has left the workspace since. */
async function forCurrentMembers(
    notifications: PushNotification[],
): Promise<PushNotification[]> {
    const members = await db.workspaceMember.findMany({
        where: {
            workspaceId: { in: notifications.map((n) => n.workspaceId) },
            userId: { in: notifications.map((n) => n.recipientId) },
        },
        select: { workspaceId: true, userId: true },
    });
    return notifications.filter((n) =>
        members.some(
            (m) =>
                m.workspaceId === n.workspaceId && m.userId === n.recipientId,
        ),
    );
}

export async function deliverPush(
    notifications: PushNotification[],
): Promise<void> {
    const vapidDetails = getVapidDetails();
    if (!vapidDetails) return;

    try {
        const subscriptions = await db.pushSubscription.findMany({
            where: {
                userId: { in: notifications.map((n) => n.recipientId) },
                lastSeenAt: { gt: new Date(Date.now() - SESSION_LIFETIME_MS) },
                // As the bell does for toasts: the notification still waits
                // in the inbox, it just does not interrupt.
                user: { status: { not: "DO_NOT_DISTURB" } },
            },
            select: {
                id: true,
                userId: true,
                endpoint: true,
                p256dh: true,
                auth: true,
            },
        });

        if (subscriptions.length === 0) return;

        const current = await forCurrentMembers(notifications);
        const sends = current.flatMap((notification) => {
            const payload = toPushPayload(notification);
            return subscriptions
                .filter((s) => s.userId === notification.recipientId)
                .map((subscription) => ({ subscription, payload }));
        });

        const gone: string[] = [];
        for (let i = 0; i < sends.length; i += CONCURRENT_SENDS) {
            await Promise.all(
                sends
                    .slice(i, i + CONCURRENT_SENDS)
                    .map(async ({ subscription, payload }) => {
                        if (await sendOne(subscription, payload, vapidDetails))
                            gone.push(subscription.id);
                    }),
            );
        }

        if (gone.length > 0) {
            await db.pushSubscription.deleteMany({
                where: { id: { in: gone } },
            });
        }
    } catch (error) {
        reportError("[push] could not deliver notifications", error);
    }
}

/**
 * Schedules delivery for after the response, so a slow push service never
 * delays the mutation. Never throws.
 */
export function queuePush(notifications: PushNotification[]): void {
    if (notifications.length === 0 || !getVapidDetails()) return;

    try {
        after(() => deliverPush(notifications));
    } catch {
        // `after` only exists inside a request; a script or a timer has no
        // response to wait for. deliverPush handles its own errors.
        void deliverPush(notifications);
    }
}
