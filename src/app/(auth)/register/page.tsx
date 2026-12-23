import { Suspense } from "react";
import type { Metadata } from "next";

import { AuthSplitScreen } from "@/features/auth/components/auth-split-screen";
import { RegisterForm } from "@/features/auth/components/register-form";
import { PwaSignedOut } from "@/features/pwa/components/pwa-signed-out";

export const metadata: Metadata = {
    title: "Create your account",
    description: "Create a Converge account",
};

export default function RegisterPage() {
    return (
        <AuthSplitScreen>
            <PwaSignedOut />
            <Suspense
                fallback={
                    <div className="h-96 w-full rounded-paddock bg-paddock-rule motion-safe:animate-pulse" />
                }
            >
                <RegisterForm />
            </Suspense>
        </AuthSplitScreen>
    );
}
