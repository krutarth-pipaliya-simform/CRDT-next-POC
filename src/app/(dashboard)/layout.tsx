import type { ReactNode } from "react";

import { SentryScope } from "@/components/layout/sentry-scope";
import { SiteHeader } from "@/components/layout/site-header";
import { auth } from "@/features/auth/lib/auth";
import { NotificationInboxProvider } from "@/features/notification/components/notification-inbox-provider";
import { PwaSession } from "@/features/pwa/components/pwa-session";

export interface DashboardLayoutProps {
    children: ReactNode;
}

export default async function DashboardLayout({
    children,
}: DashboardLayoutProps) {
    // The session is read here only for monitoring and the service worker:
    // pages and actions still check it themselves. The id is all Sentry gets.
    const session = await auth();

    // One inbox store for the whole signed-in shell: the header bell and a
    // page's activity feed are siblings, so it has to sit above both.
    return (
        <NotificationInboxProvider>
            <div className="flex flex-col min-h-full w-full max-w-full overflow-x-hidden">
                <SentryScope userId={session?.user?.id} />
                {session?.user?.id && session.sessionId ? (
                    <PwaSession
                        userId={session.user.id}
                        sessionId={session.sessionId}
                    />
                ) : null}
                <SiteHeader />
                <div className="dashboard-layout flex-1 w-full max-w-full overflow-x-hidden min-w-0">
                    {children}
                </div>
            </div>
        </NotificationInboxProvider>
    );
}
