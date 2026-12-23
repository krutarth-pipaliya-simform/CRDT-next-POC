import { auth } from "@/features/auth/lib/auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * A cheap "are you there" for `canReachServer`: 204 for a signed-in caller,
 * and nothing else to learn from it.
 */
export async function GET(): Promise<Response> {
    const session = await auth();
    return new Response(null, { status: session?.user?.id ? 204 : 401 });
}
