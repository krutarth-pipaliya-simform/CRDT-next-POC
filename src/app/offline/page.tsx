import type { Metadata } from "next";

import { PaddockLinkButton } from "@/components/paddock/paddock-button";
import { AccessDenied } from "@/features/auth/components/access-denied";
import { PublicScreen } from "@/features/auth/components/public-screen";
import { RetryConnection } from "@/features/pwa/components/retry-connection";

export const metadata: Metadata = {
    title: "Offline",
    robots: { index: false },
};

// Saved by the service worker when it installs and shown to anyone using the
// browser, so it must stay free of session data.
export const dynamic = "force-static";

export default function OfflinePage() {
    return (
        <PublicScreen surface="night" align="start">
            <AccessDenied
                code="Offline"
                serif="No"
                heavy="connection"
                actions={
                    <>
                        <RetryConnection />
                        <PaddockLinkButton
                            href="/dashboard"
                            variant="outline"
                            size="lg"
                            surface="night"
                            prefetch={false}
                        >
                            Your workspaces
                        </PaddockLinkButton>
                    </>
                }
            >
                This page is not saved on this device. Pages you opened recently
                still work, and this one loads as soon as you are back online.
                Documents always need a connection to open, so that an old copy
                never overwrites newer work; one that is already open in another
                tab keeps working.
            </AccessDenied>
        </PublicScreen>
    );
}
