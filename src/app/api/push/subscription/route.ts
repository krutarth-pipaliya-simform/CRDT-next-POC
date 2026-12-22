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

/**
 * The two subscription changes that cannot be Server Actions: the service
 * worker reporting a replaced subscription (POST), and signing out (DELETE),
 * which needs a request it can time out and that survives leaving the page.
 */
export async function POST(request: Request): Promise<Response> {
    if (!isSameOriginRequest(request)) {
        return new Response(null, { status: 403 });
    }
    const session = await auth();
    if (!session?.user?.id) return new Response(null, { status: 401 });

    const validated = rotatePushSubscriptionSchema.safeParse(
        await request.json().catch(() => null),
    );
    if (!validated.success) return new Response(null, { status: 400 });

    const { oldEndpoint, subscription } = validated.data;
    const rotated = await rotatePushSubscription(
        session.user.id,
        oldEndpoint,
        subscription,
    );
    return new Response(null, { status: rotated ? 204 : 404 });
}

export async function DELETE(request: Request): Promise<Response> {
    if (!isSameOriginRequest(request)) {
        return new Response(null, { status: 403 });
    }
    const session = await auth();
    if (!session?.user?.id) return new Response(null, { status: 401 });

    const validated = pushEndpointInputSchema.safeParse(
        await request.json().catch(() => null),
    );
    if (!validated.success) return new Response(null, { status: 400 });

    await removePushSubscription(session.user.id, validated.data.endpoint);
    return new Response(null, { status: 204 });
}
