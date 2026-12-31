"use server";

import { auth } from "@/features/auth/lib/auth";
import { reportError } from "@/lib/report-error";

import {
    removePushSubscription,
    savePushSubscription,
    touchPushSubscription,
} from "../lib/push-subscriptions";
import { getVapidDetails } from "../lib/vapid";
import { pushEndpointInputSchema, pushSubscriptionSchema } from "../schemas";

export type PushActionResult =
    { success: true } | { success: false; error: string };

export type CheckPushResult =
    { success: true; data: { owned: boolean } } | { success: false };

const SESSION_ENDED = "Your session has ended. Log in again.";

/** Turns system notifications on for the browser that owns the subscription. */
export async function subscribeToPushAction(
    input: unknown,
): Promise<PushActionResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return {
            success: false,
            error: SESSION_ENDED,
        };
    }
    if (!getVapidDetails()) {
        return {
            success: false,
            error: "Push notifications are not configured on this server.",
        };
    }

    const validated = pushSubscriptionSchema.safeParse(input);
    if (!validated.success) {
        return {
            success: false,
            error: "This browser uses a push service the app does not support.",
        };
    }

    try {
        const result = await savePushSubscription(session, validated.data);
        if (result === "saved") return { success: true };
        return {
            success: false,
            error:
                result === "session_ended"
                    ? SESSION_ENDED
                    : "This browser is registered to another account. Try again.",
        };
    } catch (error) {
        reportError("[push] subscribe failed", error);
        return {
            success: false,
            error: "Notifications could not be turned on. Try again.",
        };
    }
}

export async function unsubscribeFromPushAction(
    input: unknown,
): Promise<PushActionResult> {
    const session = await auth();
    if (!session?.user?.id) {
        return {
            success: false,
            error: SESSION_ENDED,
        };
    }

    const validated = pushEndpointInputSchema.safeParse(input);
    if (!validated.success) {
        return { success: false, error: "Invalid subscription." };
    }

    try {
        await removePushSubscription(session.user.id, validated.data.endpoint);
        return { success: true };
    } catch (error) {
        reportError("[push] unsubscribe failed", error);
        return {
            success: false,
            error: "Notifications could not be turned off. Try again.",
        };
    }
}

/**
 * Whether this browser's subscription belongs to the signed-in account. A
 * finished session owns nothing, so the browser then drops its subscription.
 */
export async function checkPushSubscriptionAction(
    input: unknown,
): Promise<CheckPushResult> {
    const session = await auth();
    const validated = pushEndpointInputSchema.safeParse(input);
    if (!session?.user?.id || !validated.success) {
        return { success: true, data: { owned: false } };
    }

    try {
        const owned = await touchPushSubscription(
            session.user.id,
            validated.data.endpoint,
        );
        return { success: true, data: { owned } };
    } catch (error) {
        reportError("[push] subscription check failed", error);
        return { success: false };
    }
}
