import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PAGE_CONTAINER } from "@/components/layout/layout-styles";
import { PageHeader } from "@/components/layout/page-header";
import { auth } from "@/features/auth/lib/auth";
import { PasswordForm } from "@/features/profile/components/password-form";
import { ProfileForm } from "@/features/profile/components/profile-form";
import { ProfilePicture } from "@/features/profile/components/profile-picture";
import { resolveProfileBackLink } from "@/features/profile/lib/resolve-profile-back-link";
import { profileSearchParamsSchema } from "@/features/profile/schemas";
import { PushSettings } from "@/features/push/components/push-settings";
import { getPushPublicKey } from "@/features/push/lib/vapid";
import { db } from "@/lib/db";

export const metadata: Metadata = { title: "Account settings" };

const PROVIDER_NAMES: Record<string, string> = {
    google: "Google",
    github: "GitHub",
};

export interface ProfilePageProps {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ProfilePage({ searchParams }: ProfilePageProps) {
    const session = await auth();
    if (!session?.user?.id) {
        redirect("/login");
    }

    const user = await db.user.findUnique({
        where: { id: session.user.id },
        // Only what the page shows; the password hash is read to learn
        // whether one exists and is never passed on.
        select: {
            id: true,
            name: true,
            email: true,
            image: true,
            password: true,
            accounts: { select: { provider: true } },
        },
    });

    if (!user) {
        redirect("/login");
    }

    // Back to wherever profile was opened from, so leaving it never costs
    // the workspace the user was in.
    const { from } = profileSearchParamsSchema.parse(await searchParams);
    const back = await resolveProfileBackLink(from);

    // Determine initials
    const initials = user.name
        ? user.name
              .split(" ")
              .map((n: string) => n[0])
              .join("")
              .substring(0, 2)
              .toUpperCase()
        : user.email?.substring(0, 2).toUpperCase() || "U";

    // Google/GitHub accounts have no password until they set one; the hash
    // itself never leaves the server, only whether it exists.
    const hasPassword = Boolean(user.password);
    const providers = [
        ...new Set(
            user.accounts.map(
                (account) =>
                    PROVIDER_NAMES[account.provider] ?? account.provider,
            ),
        ),
    ];

    const identity = [user.name, user.email].filter(Boolean).join(" · ");

    return (
        <main className="pb-24">
            <PageHeader
                back={back}
                eyebrow={identity || undefined}
                serif="Account"
                heavy="Settings"
                action={
                    <p className="m-0 max-w-[21.25rem] text-paddock-subtle">
                        Manage your personal information and account
                        preferences.
                    </p>
                }
            />

            <div className={`${PAGE_CONTAINER} flex flex-col`}>
                <ProfilePicture
                    initialImageUrl={user.image}
                    initials={initials}
                    userId={user.id}
                />

                <ProfileForm initialName={user.name || ""} />

                <PushSettings publicKey={getPushPublicKey()} />

                <PasswordForm hasPassword={hasPassword} providers={providers} />
            </div>
        </main>
    );
}
