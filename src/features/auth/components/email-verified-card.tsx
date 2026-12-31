import { Check } from "lucide-react";

import { PaddockLinkButton } from "@/components/paddock/paddock-button";
import { VerifyEmailCard } from "@/features/auth/components/verify-email-card";

export interface EmailVerifiedCardProps {
    body: string;
    loginHref: string;
}

export function EmailVerifiedCard({ body, loginHref }: EmailVerifiedCardProps) {
    return (
        <VerifyEmailCard
            tag="Email confirmed"
            serif="Email"
            heavy="verified"
            body={body}
            Icon={Check}
            verified
        >
            <PaddockLinkButton href={loginHref} className="mt-2">
                Proceed to log in
            </PaddockLinkButton>
        </VerifyEmailCard>
    );
}
