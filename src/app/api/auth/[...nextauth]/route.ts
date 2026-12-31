import { handlers } from "@/features/auth/lib/auth";
import { withForcedCheck } from "@/features/auth/lib/session-check";

export const GET: typeof handlers.GET = (request) =>
    withForcedCheck(() => handlers.GET(request));

export const POST: typeof handlers.POST = (request) =>
    withForcedCheck(() => handlers.POST(request));
