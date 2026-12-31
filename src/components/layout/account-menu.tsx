"use client";

import {
    useOptimistic,
    useRef,
    useTransition,
    type KeyboardEvent,
} from "react";
import { LogOut, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "sonner";

import { PaddockAvatar } from "@/components/paddock/paddock-avatar";
import { LogoutForm } from "@/features/auth/components/logout-form";
import { updateUserStatusAction } from "@/features/presence/actions/update-user-status";
import { StatusBadge } from "@/features/presence/components/status-badge";
import { profileHref } from "@/features/profile/lib/profile-href";
import { InstallAppItem } from "@/features/pwa/components/install-app-item";
import { useOutsideClick } from "@/hooks/use-outside-click";
import { cn } from "@/lib/cn";
import { reportCallFailure } from "@/lib/report-error";
import {
    USER_STATUSES,
    USER_STATUS_LABELS,
    type UserStatusValue,
} from "@/schemas/presence";
import { useShellPanel } from "@/stores/shell-ui-store";

export interface AccountMenuProps {
    user: {
        id: string;
        name: string;
        email: string | null;
        image: string | null;
    };
    /** The saved status (FR-12); without it the menu has no status picker. */
    status?: UserStatusValue;
    /** Which sign-in "Log out" ends. */
    sessionId: string | null;
}

const itemClasses =
    "flex w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-3 text-left text-[0.9375rem] font-semibold text-paddock-ink no-underline transition-colors hover:bg-paddock-ink/6";

/**
 * The caller's own face in the header. It opens a small menu with who is
 * signed in, their status, their profile and logging out, so leaving never
 * depends on finding the full-screen menu.
 */
export function AccountMenu({ user, status, sessionId }: AccountMenuProps) {
    const { open, toggle, close } = useShellPanel("account");
    const pathname = usePathname();
    const containerRef = useRef<HTMLDivElement>(null);
    // The status being saved, shown until the re-rendered header brings it
    // (the action revalidates the layout within the same transition)
    const [shownStatus, setShownStatus] = useOptimistic(status);
    const [, startTransition] = useTransition();

    function chooseStatus(next: UserStatusValue) {
        if (next === shownStatus) return;
        startTransition(async () => {
            setShownStatus(next);
            try {
                const result = await updateUserStatusAction({ status: next });
                if (!result.success) toast.error(result.error);
            } catch (error) {
                reportCallFailure("[presence] status call failed", error);
                toast.error("Could not save your status.");
            }
        });
    }

    useOutsideClick(containerRef, close, open);

    function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key === "Escape" && open) {
            event.stopPropagation();
            close();
        }
    }

    return (
        <div
            ref={containerRef}
            onKeyDown={handleKeyDown}
            className="relative shrink-0"
        >
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                aria-haspopup="true"
                aria-label={
                    shownStatus
                        ? `Account menu, ${user.name}, ${USER_STATUS_LABELS[shownStatus]}`
                        : `Account menu, ${user.name}`
                }
                className="paddock-press relative flex cursor-pointer rounded-full border-0 bg-transparent p-0"
            >
                <PaddockAvatar person={user} size="xl" decorative />
                {shownStatus ? (
                    <StatusBadge
                        status={shownStatus}
                        className="right-0 bottom-0 size-3"
                    />
                ) : null}
            </button>

            {open ? (
                <div className="paddock-in absolute top-[calc(100%+0.5rem)] right-0 z-50 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-paddock-card border-[1.5px] border-paddock-ink bg-paddock-sheet shadow-paddock-float">
                    <div className="border-b border-paddock-rule px-4 py-3.5">
                        <p className="m-0 truncate font-bold">{user.name}</p>
                        {user.email ? (
                            <p className="paddock-mono m-0 truncate text-xs text-paddock-subtle">
                                {user.email}
                            </p>
                        ) : null}
                    </div>
                    {shownStatus ? (
                        <div
                            role="radiogroup"
                            aria-label="Your status"
                            className="border-b border-paddock-rule py-1.5"
                        >
                            {USER_STATUSES.map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    role="radio"
                                    aria-checked={option === shownStatus}
                                    onClick={() => chooseStatus(option)}
                                    className={cn(
                                        itemClasses,
                                        "py-2",
                                        option === shownStatus
                                            ? "font-bold"
                                            : "font-medium",
                                    )}
                                >
                                    <span className="flex size-4 items-center justify-center">
                                        <StatusBadge
                                            status={option}
                                            placement="inline"
                                        />
                                    </span>
                                    {USER_STATUS_LABELS[option]}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    <Link
                        href={profileHref(pathname)}
                        onClick={close}
                        className={itemClasses}
                    >
                        <UserRound
                            aria-hidden="true"
                            className="size-4"
                            strokeWidth={2}
                        />
                        Profile
                    </Link>
                    <InstallAppItem className={itemClasses} />
                    <LogoutForm
                        sessionId={sessionId}
                        className="border-t border-paddock-rule"
                    >
                        <button type="submit" className={itemClasses}>
                            <LogOut
                                aria-hidden="true"
                                className="size-4"
                                strokeWidth={2}
                            />
                            Log out
                        </button>
                    </LogoutForm>
                </div>
            ) : null}
        </div>
    );
}
