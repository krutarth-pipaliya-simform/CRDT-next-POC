import { redirect } from "next/navigation";

import { requireUserId } from "@/features/auth/lib/session";
import { landingPathFor } from "@/features/workspace/lib/landing-path";

export const dynamic = "force-dynamic";

export interface ContinuePageProps {
    searchParams: Promise<{ callbackUrl?: string | string[] }>;
}

/**
 * Where a sign-in goes when it was leading into a workspace (see
 * `afterSignInPath`). After signing out, the browser's Back button puts the
 * previous person's address into the login link; the next person to sign in
 * goes to their own dashboard rather than to "Unauthorized".
 */
export default async function ContinuePage({
    searchParams,
}: ContinuePageProps) {
    const { callbackUrl } = await searchParams;
    const userId = await requireUserId();
    redirect(await landingPathFor(userId, callbackUrl));
}
