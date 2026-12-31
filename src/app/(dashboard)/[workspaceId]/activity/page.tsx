import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { PAGE_CONTAINER } from "@/components/layout/layout-styles";
import { PageHeader } from "@/components/layout/page-header";
import { TeamActivityFeed } from "@/features/activity/components/team-activity-feed";
import { getActivityEvents } from "@/features/activity/queries/get-activity-events";
import { ActivityFeed } from "@/features/notification/components/activity-feed";
import { toNotificationPayload } from "@/features/notification/lib/serialize";
import { getWorkspaceActivity } from "@/features/notification/queries/get-workspace-activity";
import { ACTIVITY_FEED_LIMIT } from "@/features/notification/types";
import { verifyWorkspaceRole } from "@/features/workspace/lib/rbac";
import { getWorkspace } from "@/features/workspace/queries/get-workspace";
import { cn } from "@/lib/cn";

export const metadata: Metadata = { title: "Activity" };

export const dynamic = "force-dynamic";
export const revalidate = 0;

export interface ActivityPageProps {
    params: Promise<{ workspaceId: string }>;
}

export default async function ActivityPage({ params }: ActivityPageProps) {
    const { workspaceId } = await params;
    await verifyWorkspaceRole(workspaceId, ["ADMIN", "MEMBER", "GUEST"]);

    const workspace = await getWorkspace(workspaceId);
    if (!workspace) {
        notFound();
    }

    const asOf = new Date().toISOString();
    const [events, activity] = await Promise.all([
        getActivityEvents(workspaceId),
        getWorkspaceActivity(workspaceId, ACTIVITY_FEED_LIMIT),
    ]);

    return (
        <main className="pb-24">
            <PageHeader
                eyebrow={`${workspace.name} — Activity`}
                serif="What"
                heavy="changed"
                description="What everyone did here, live, beside what was addressed to you."
            />

            <div
                className={cn(
                    PAGE_CONTAINER,
                    "flex flex-wrap items-start gap-6",
                )}
            >
                <div className="min-w-0 flex-[999_1_40rem]">
                    <TeamActivityFeed
                        workspaceId={workspaceId}
                        initialEvents={events}
                        asOf={asOf}
                    />
                </div>

                <section
                    aria-labelledby="for-you-heading"
                    className="flex min-w-0 flex-[1_1_24rem] flex-col gap-3"
                >
                    <h2 id="for-you-heading" className="m-0 leading-[0.86]">
                        <span className="paddock-serif text-[1.75rem]">
                            For
                        </span>{" "}
                        <span className="paddock-heavy text-[1.5rem]">you</span>
                    </h2>
                    <ActivityFeed
                        workspaceId={workspaceId}
                        initialActivity={activity.map(toNotificationPayload)}
                    />
                </section>
            </div>
        </main>
    );
}
