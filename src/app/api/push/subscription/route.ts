import { auth } from "@/features/auth/lib/auth";
import {
    removePushSubscription,
    rotatePushSubscription,
} from "@/features/push/lib/push-subscriptions";
import {
    pushEndpointInputSchema,
    rotatePushSubscriptionSchema,
} from "@/features/push/schemas";
import { isSameOriginRequest } from "@/lib/same-origin";

function signedOut(): Response {
    return Response.json(
        { success: false, code: "SIGNED_OUT", error: "Sign in first." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
    );
}

/**
 * The two subscription changes that cannot be Server Actions: the service
 * worker reporting a replaced subscription (POST), and signing out (DELETE),
 * which needs a request it can time out and that survives leaving the page.
 * `api/push` is excluded from the `proxy.ts` matcher, so a signed-out caller
 * gets a 401 instead of a redirect.
 */
export async function POST(request: Request): Promise<Response> {
    if (!isSameOriginRequest(request)) {
        return new Response(null, { status: 403 });
    }
    const session = await auth();
    if (!session?.user?.id) return signedOut();

    const validated = rotatePushSubscriptionSchema.safeParse(
        await request.json().catch(() => null),
    );
    if (!validated.success) return new Response(null, { status: 400 });

    const { oldEndpoint, subscription } = validated.data;
    const result = await rotatePushSubscription(
        session,
        oldEndpoint,
        subscription,
    );
    if (result === "session_ended") return signedOut();
    return new Response(null, { status: result === "saved" ? 204 : 404 });
}

export async function DELETE(request: Request): Promise<Response> {
    if (!isSameOriginRequest(request)) {
        return new Response(null, { status: 403 });
    }
    const session = await auth();
    if (!session?.user?.id) return signedOut();

    const validated = pushEndpointInputSchema.safeParse(
        await request.json().catch(() => null),
    );
    if (!validated.success) return new Response(null, { status: 400 });

    await removePushSubscription(session.user.id, validated.data.endpoint);
    return new Response(null, { status: 204 });
}
