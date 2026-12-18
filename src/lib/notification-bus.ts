import type { NotificationPayload } from "@/features/notification/types";
import { KeyedBus, type KeyedListener } from "@/lib/keyed-bus";

import "server-only";

export type NotificationListener = KeyedListener<NotificationPayload>;

/**
 * Per-user hub behind `/api/notifications/stream`: `notify` publishes each
 * freshly written row under its recipient's id.
 */
class NotificationBus extends KeyedBus<NotificationPayload> {
    constructor() {
        super("NotificationBus");
    }
}

// One hub per process: survives dev-server hot reloads, so open SSE connections keep their subscription
export const notificationBus: NotificationBus =
    globalThis.notificationBus ?? new NotificationBus();

// Also in production: every module copy that imports this (server actions,
// route handlers) must publish to and read from the same hub.
globalThis.notificationBus = notificationBus;

export type { NotificationBus };
