import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { NotchedCard } from "@/components/paddock/notched-card";
import { Scribble } from "@/components/paddock/scribble";
import { Tag } from "@/components/paddock/tag";
import { AuthHeading } from "@/features/auth/components/auth-heading";
import { cn } from "@/lib/cn";

export interface VerifyEmailCardProps {
    tag: string;
    serif: string;
    heavy: string;
    body: string;
    Icon: LucideIcon;
    /** Lime and scribbled: the address is verified. */
    verified?: boolean;
    children: ReactNode;
}

/** The one card of `/verify-email`, whatever it has to say. */
export function VerifyEmailCard({
    tag,
    serif,
    heavy,
    body,
    Icon,
    verified = false,
    children,
}: VerifyEmailCardProps) {
    return (
        <div className="w-full max-w-[35rem]">
            <Tag as="p" tone="ink" className="mb-1.5">
                {tag}
            </Tag>
            <NotchedCard
                notch="top"
                bodyClassName="flex flex-col items-center gap-4.5 px-6 pt-16 pb-11 text-center sm:px-12"
            >
                <span
                    aria-hidden="true"
                    className={cn(
                        "flex size-18 items-center justify-center rounded-full",
                        verified
                            ? "bg-paddock-lime text-paddock-on-fill"
                            : "bg-paddock-inverse text-paddock-on-inverse",
                    )}
                >
                    <Icon className="size-7.5" strokeWidth={3} />
                </span>

                <div className="relative">
                    {verified ? (
                        <Scribble
                            shape="loop"
                            className="absolute -top-2.5 left-1/2 h-20 w-60 -translate-x-1/2"
                        />
                    ) : null}
                    {/* Positioned after the scribble so the type paints over
                        the stroke, like ink over a highlighter. */}
                    <AuthHeading
                        serif={serif}
                        heavy={heavy}
                        align="center"
                        className="relative"
                    />
                </div>

                <p className="m-0 max-w-[25rem] break-words text-paddock-subtle">
                    {body}
                </p>

                {children}
            </NotchedCard>
        </div>
    );
}
