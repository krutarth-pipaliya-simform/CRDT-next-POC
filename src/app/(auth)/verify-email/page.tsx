import type { Metadata } from "next";
import Link from "next/link";
import { Link2, X } from "lucide-react";

import { PaddockLinkButton } from "@/components/paddock/paddock-button";
import { AUTH_TEXT_LINK } from "@/features/auth/components/auth-styles";
import { EmailVerifiedCard } from "@/features/auth/components/email-verified-card";
import { PublicScreen } from "@/features/auth/components/public-screen";
import { VerifyEmailCard } from "@/features/auth/components/verify-email-card";
import { VerifyEmailForm } from "@/features/auth/components/verify-email-form";
import { getVerificationLink } from "@/features/auth/lib/tokens";
import { VERIFICATION_PROBLEMS } from "@/features/auth/lib/verification-problem";
import { withReturnPath } from "@/lib/return-path";
import { verifyEmailSchema } from "@/schemas/auth";

export const metadata: Metadata = {
    title: "Verify your email",
};

interface VerifyEmailPageProps {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Opening the link changes nothing: a mail scanner may be what opens it. */
export default async function VerifyEmailPage({
    searchParams,
}: VerifyEmailPageProps) {
    const { token, callbackUrl } = await searchParams;
    return (
        <PublicScreen>
            {await cardFor(token, withReturnPath("/login", callbackUrl))}
        </PublicScreen>
    );
}

async function cardFor(
    token: string | string[] | undefined,
    loginHref: string,
) {
    if (!token || typeof token !== "string") {
        return (
            <VerifyEmailCard
                tag="Missing link"
                serif="No link"
                heavy="found"
                body="No verification token was included in this address. Open the link from your email again."
                Icon={Link2}
            >
                <PaddockLinkButton
                    href={loginHref}
                    variant="outline"
                    className="mt-2"
                >
                    Back to log in
                </PaddockLinkButton>
            </VerifyEmailCard>
        );
    }

    const wellFormed = verifyEmailSchema.shape.token.safeParse(token).success;
    const link = wellFormed
        ? await getVerificationLink(token)
        : ({ status: "invalid" } as const);

    if (link.status === "valid") {
        return (
            <VerifyEmailForm
                token={token}
                email={link.email}
                loginHref={loginHref}
            />
        );
    }
    const { status } = link;
    if (status === "verified") {
        return (
            <EmailVerifiedCard
                body="Your email address is already verified."
                loginHref={loginHref}
            />
        );
    }

    const passwordless = status === "passwordless";
    return (
        <VerifyEmailCard
            tag="Verification failed"
            serif="Verification"
            heavy="failed"
            body={VERIFICATION_PROBLEMS[status]}
            Icon={X}
        >
            <PaddockLinkButton
                href={passwordless ? "/forgot-password" : loginHref}
                variant="outline"
                className="mt-2"
            >
                {passwordless ? "Choose a password" : "Back to log in"}
            </PaddockLinkButton>
            {/* Logging in needs the password, which the owner of an address
                that someone else registered does not have. */}
            {status === "expired" ? (
                <Link href="/forgot-password" className={AUTH_TEXT_LINK}>
                    Choose a new password
                </Link>
            ) : null}
        </VerifyEmailCard>
    );
}
