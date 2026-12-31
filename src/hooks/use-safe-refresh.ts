"use client";

import { useRouter } from "next/navigation";

import { useRetrier } from "@/hooks/use-retrier";
import { canReachServer } from "@/lib/can-reach-server";
import type { Retrier } from "@/lib/retrier";

/**
 * `router.refresh()` for a refresh nobody asked for. One whose fetch fails
 * makes Next fall back to a full navigation, which replaces the page (and
 * anything typed) with the browser's offline page. So it runs only once the
 * server has answered a probe; until then it stays owed and is retried.
 */
export function useSafeRefresh(): Omit<Retrier, "dispose"> {
    const router = useRouter();
    return useRetrier(async () => {
        if (!(await canReachServer())) return false;
        router.refresh();
        return true;
    });
}
