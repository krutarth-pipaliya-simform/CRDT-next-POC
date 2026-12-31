import { closeShownNotifications, getBrowserSubscription } from "./push-client";

const SIGN_OUT_TIMEOUT_MS = 3_000;

async function unsubscribe(): Promise<void> {
    const subscription = await getBrowserSubscription();
    // Shown before push was turned off, so there is still something to close.
    if (!subscription) return closeShownNotifications();

    // Without the shared lock: a stuck tab must not keep this one subscribed.
    // Turning on at the same moment fails to save once the session is gone,
    // and is undone then.
    // Independent on purpose: either one alone stops delivery. A fetch rather
    // than a Server Action, because actions queue and a slow one would hold
    // up the logout action behind it.
    await Promise.allSettled([
        subscription.unsubscribe(),
        fetch("/api/push/subscription", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
            keepalive: true,
            signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
        }),
        closeShownNotifications(),
    ]);
}

/**
 * Stops this browser from showing the account's notifications. Await it
 * before `logoutAction()`, while the session can still remove the row. It
 * never throws and never holds sign-out up for more than a few seconds.
 */
export async function unsubscribeOnSignOut(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            unsubscribe(),
            new Promise<void>((resolve) => {
                timer = setTimeout(resolve, SIGN_OUT_TIMEOUT_MS);
            }),
        ]);
    } catch {
        // Signing out matters more than tidying up after it.
    } finally {
        clearTimeout(timer);
    }
}
