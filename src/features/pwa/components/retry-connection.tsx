"use client";

import { useEffect } from "react";

import { PaddockButton } from "@/components/paddock/paddock-button";

/**
 * The offline page is served in place of the page that was asked for, at
 * that page's address, so reloading tries it again.
 */
function retry() {
    if (window.location.pathname === "/offline") {
        window.location.replace("/dashboard");
    } else {
        window.location.reload();
    }
}

/** Tries the page again, by hand or as soon as there is a connection. */
export function RetryConnection() {
    useEffect(() => {
        window.addEventListener("online", retry);
        return () => window.removeEventListener("online", retry);
    }, []);

    return (
        <PaddockButton size="lg" surface="night" onClick={retry}>
            Try again
        </PaddockButton>
    );
}
