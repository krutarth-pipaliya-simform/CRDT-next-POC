"use client";

import {
    useEffect,
    useId,
    useState,
    useTransition,
    type ReactNode,
} from "react";
import { Check, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";

import { PaddockAvatar } from "@/components/paddock/paddock-avatar";
import { PaddockButton } from "@/components/paddock/paddock-button";
import { PaddockDialog } from "@/components/paddock/paddock-dialog";
import { RolePill } from "@/components/paddock/paddock-pills";
import type {
    PaddockButtonSize,
    PaddockButtonVariant,
} from "@/components/paddock/paddock-styles";
import { settleAction } from "@/features/pwa/lib/action-failure";
import { getTransferCandidatesAction } from "@/features/workspace/actions/get-transfer-candidates";
import { leaveWorkspaceAction } from "@/features/workspace/actions/leave-workspace";
import { cn } from "@/lib/cn";
import { personLabel } from "@/lib/person-label";
import { reportCallFailure } from "@/lib/report-error";
import { toWorkspaceRole } from "@/schemas/workspace";

export interface WorkspaceMemberInfo {
    id: string;
    role: string;
    user: {
        id: string;
        name: string | null;
        email: string | null;
        image?: string | null;
    };
}

export type LeaveWorkspaceButtonVariant =
    "primary" | "secondary" | "ghost" | "danger";

export interface LeaveWorkspaceButtonProps {
    workspaceId: string;
    workspaceName?: string;
    userRole?: "ADMIN" | "MEMBER" | "GUEST" | string;
    currentUserId?: string;
    /**
     * Carries email addresses, so pass it only where the page already shows
     * them (the members page). Otherwise the dialog loads the list on opening.
     */
    members?: WorkspaceMemberInfo[];
    variant?: LeaveWorkspaceButtonVariant;
    size?: PaddockButtonSize;
    className?: string;
    children?: ReactNode;
    redirectOnLeave?: boolean;
}

/** The existing variant names, restated as Paddock button variants. */
const TRIGGER_VARIANT: Record<
    LeaveWorkspaceButtonVariant,
    PaddockButtonVariant
> = {
    primary: "primary",
    secondary: "outline",
    ghost: "ghost",
    danger: "danger",
};

export function LeaveWorkspaceButton({
    workspaceId,
    workspaceName = "this workspace",
    userRole = "MEMBER",
    currentUserId,
    members,
    variant = "ghost",
    size = "sm",
    className,
    children,
    redirectOnLeave = true,
}: LeaveWorkspaceButtonProps) {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const [pickedMemberId, setPickedMemberId] = useState<string>("");
    // Null until loaded; the dialog must not claim anything about the other
    // members before then.
    const [fetched, setFetched] = useState<WorkspaceMemberInfo[] | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isPending, startTransition] = useTransition();
    const candidatesLabelId = useId();

    const isAdmin = userRole === "ADMIN";
    const known =
        members && members.length > 0 && currentUserId
            ? members.filter(
                  (m) => m.user.id !== currentUserId && m.id !== currentUserId,
              )
            : fetched;
    const candidates = known ?? [];
    // Derived rather than set on open: a refresh can turn a Member into an
    // Admin while the dialog is already open.
    const isLoadingCandidates =
        open && isAdmin && known === null && loadError === null;
    const isSoleAdmin = isAdmin && known !== null && known.length === 0;
    const selectedMemberId = candidates.some((c) => c.id === pickedMemberId)
        ? pickedMemberId
        : (candidates[0]?.id ?? "");
    // Another admin stays on, so no one needs to be appointed.
    const otherAdmin = isAdmin
        ? candidates.find((candidate) => candidate.role === "ADMIN")
        : undefined;
    const isTransfer = isAdmin && candidates.length > 0 && !otherAdmin;
    const leavesDirectly = !isAdmin || Boolean(otherAdmin);

    useEffect(() => {
        if (!isLoadingCandidates) return;

        let ignore = false;
        getTransferCandidatesAction(workspaceId)
            .then((res) => {
                if (ignore) return;
                if (res.success) setFetched(res.data);
                else setLoadError(res.error);
            })
            .catch((error: unknown) => {
                reportCallFailure("[workspace] candidates call failed", error);
                if (!ignore) setLoadError("Failed to load workspace members");
            });
        return () => {
            ignore = true;
        };
    }, [isLoadingCandidates, workspaceId]);

    const handleOpen = () => {
        setError(null);
        setLoadError(null);
        setFetched(null);
        setOpen(true);
    };

    const handleClose = () => {
        if (!isPending) {
            setOpen(false);
            setError(null);
        }
    };

    const handleLeave = () => {
        setError(null);

        if (isTransfer && !selectedMemberId) {
            setError(
                "Please select an eligible member to appoint as the new admin.",
            );
            return;
        }

        startTransition(async () => {
            const targetTransferId = isTransfer ? selectedMemberId : undefined;
            const res = await settleAction(
                leaveWorkspaceAction(workspaceId, targetTransferId),
                {
                    name: "[workspace] leave",
                    outcome: "you have not left",
                    check: "Reload the page to see whether you are still a member.",
                    extra: { callFailed: true },
                },
            );

            if ("callFailed" in res) {
                // No reload: without a connection it would lose the page.
                setError(res.error);
            } else if (res.error) {
                setError(res.error);
                // The role or the member list may be stale (another admin just
                // left): reload both so the dialog offers the right choice.
                setFetched(null);
                setLoadError(null);
                router.refresh();
            } else {
                setOpen(false);
                if (redirectOnLeave) {
                    router.push("/dashboard");
                }
            }
        });
    };

    const isGhost = variant === "ghost";

    return (
        <>
            <PaddockButton
                variant={TRIGGER_VARIANT[variant]}
                size={size}
                voice={isGhost ? "plain" : undefined}
                className={cn(
                    isGhost && "text-paddock-danger hover:bg-paddock-danger/10",
                    className,
                )}
                onClick={handleOpen}
                aria-label={`Leave ${workspaceName}`}
            >
                {children || "Leave Workspace"}
            </PaddockButton>

            {/* The dialog stays mounted so focus can return to the trigger,
                but its body only renders while open: every card on the
                dashboard has one, and their text must not exist twice. */}
            <PaddockDialog
                open={open}
                onClose={handleClose}
                titleSerif={isTransfer ? "Transfer Ownership" : "Leave"}
                titleHeavy={isTransfer ? "& Leave" : "Workspace"}
                className="w-[35rem]"
                footer={
                    open ? (
                        <>
                            <PaddockButton
                                variant="outline"
                                voice="plain"
                                onClick={() => {
                                    setOpen(false);
                                    setError(null);
                                }}
                                disabled={isPending}
                            >
                                {isSoleAdmin ? "Close" : "Cancel"}
                            </PaddockButton>

                            {/* Only show leave action if not sole admin member */}
                            {(leavesDirectly || isTransfer) && (
                                <PaddockButton
                                    variant="danger"
                                    voice="display"
                                    onClick={handleLeave}
                                    pending={isPending}
                                    disabled={
                                        (isAdmin && isLoadingCandidates) ||
                                        (isTransfer && !selectedMemberId)
                                    }
                                >
                                    {isPending
                                        ? isTransfer
                                            ? "Transferring & Leaving..."
                                            : "Leaving..."
                                        : isTransfer
                                          ? "Transfer & Leave"
                                          : "Leave Workspace"}
                                </PaddockButton>
                            )}
                        </>
                    ) : null
                }
            >
                {open ? (
                    <div className="flex flex-col gap-4.5">
                        {/* Member, or admin with another admin staying: plain confirmation */}
                        {leavesDirectly &&
                            !(isAdmin && isLoadingCandidates) && (
                                <p className="m-0 text-[0.90625rem] leading-relaxed text-paddock-subtle">
                                    Are you sure you want to leave{" "}
                                    <span className="font-semibold text-paddock-ink">
                                        {workspaceName}
                                    </span>
                                    ? You will lose access to all documents,
                                    tasks, and data in this workspace.
                                </p>
                            )}

                        {otherAdmin && !isLoadingCandidates && (
                            <p className="m-0 text-[0.8125rem] text-paddock-subtle">
                                <span className="font-semibold text-paddock-ink">
                                    {personLabel(otherAdmin.user)}
                                </span>{" "}
                                is also an admin, so the workspace keeps an
                                admin after you leave.
                            </p>
                        )}

                        {/* Admin case: Sole member */}
                        {isSoleAdmin && (
                            <div className="flex flex-col gap-3">
                                <p
                                    role="alert"
                                    className="m-0 flex items-center gap-2.5 rounded-paddock border-[1.5px] border-paddock-warning px-3.5 py-3 text-sm font-semibold text-paddock-warning"
                                >
                                    <TriangleAlert
                                        aria-hidden="true"
                                        className="size-4 shrink-0"
                                        strokeWidth={2.2}
                                    />
                                    Cannot Leave Workspace
                                </p>
                                <p className="m-0 text-[0.90625rem] leading-relaxed text-paddock-subtle">
                                    You are currently the{" "}
                                    <span className="font-semibold text-paddock-ink">
                                        only member
                                    </span>{" "}
                                    in this workspace. Workspace admins cannot
                                    leave without first appointing another
                                    member as admin.
                                </p>
                                <p className="m-0 text-[0.8125rem] text-paddock-subtle">
                                    To remove this workspace, you can delete it
                                    permanently from Workspace Settings, or
                                    invite another team member before leaving.
                                </p>
                            </div>
                        )}

                        {/* Admin case: Transfer ownership to another member */}
                        {isTransfer && !isLoadingCandidates && (
                            <div className="flex flex-col gap-4">
                                <p className="m-0 text-[0.90625rem] leading-relaxed text-paddock-subtle">
                                    As the workspace admin, you must transfer
                                    ownership by appointing another member as
                                    the new admin before leaving.
                                </p>

                                <div
                                    role="group"
                                    aria-labelledby={candidatesLabelId}
                                    className="flex flex-col gap-2"
                                >
                                    <p
                                        id={candidatesLabelId}
                                        className="m-0 mb-1 text-sm font-semibold text-paddock-ink"
                                    >
                                        Select New Workspace Admin
                                    </p>
                                    <div className="flex max-h-60 flex-col gap-2 overflow-y-auto overscroll-contain p-0.5">
                                        {candidates.map((candidate) => {
                                            const isSelected =
                                                selectedMemberId ===
                                                candidate.id;
                                            const role = toWorkspaceRole(
                                                candidate.role,
                                            );
                                            const name = personLabel(
                                                candidate.user,
                                            );
                                            return (
                                                <button
                                                    type="button"
                                                    key={candidate.id}
                                                    onClick={() =>
                                                        setPickedMemberId(
                                                            candidate.id,
                                                        )
                                                    }
                                                    aria-pressed={isSelected}
                                                    className={cn(
                                                        "flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-paddock border-[1.5px] px-3 py-2.5 text-left text-paddock-ink",
                                                        isSelected
                                                            ? "border-paddock-ink bg-paddock-sheet"
                                                            : "border-paddock-rule bg-transparent hover:bg-paddock-ink/5",
                                                    )}
                                                >
                                                    <PaddockAvatar
                                                        person={{
                                                            id: candidate.user
                                                                .id,
                                                            name,
                                                            image: candidate
                                                                .user.image,
                                                        }}
                                                        size="md"
                                                        decorative
                                                    />
                                                    <span className="flex min-w-0 flex-1 flex-col">
                                                        <span className="truncate text-[0.90625rem] font-semibold">
                                                            {name}
                                                        </span>
                                                        <span className="paddock-mono truncate text-xs text-paddock-subtle">
                                                            {
                                                                candidate.user
                                                                    .email
                                                            }
                                                        </span>
                                                    </span>
                                                    {role ? (
                                                        <RolePill
                                                            role={role}
                                                            className="shrink-0"
                                                        />
                                                    ) : null}
                                                    <span
                                                        aria-hidden="true"
                                                        className={cn(
                                                            "flex size-6 shrink-0 items-center justify-center rounded-full border-[1.5px]",
                                                            isSelected
                                                                ? "border-paddock-lime bg-paddock-lime text-paddock-on-fill"
                                                                : "border-paddock-rule text-transparent",
                                                        )}
                                                    >
                                                        <Check
                                                            className="size-3.5"
                                                            strokeWidth={3}
                                                        />
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <p className="m-0 text-[0.8125rem] text-paddock-subtle">
                                    Once confirmed, the selected member will
                                    receive Admin privileges, and your
                                    membership will be removed immediately.
                                </p>
                            </div>
                        )}

                        {/* Loading candidates state */}
                        {isAdmin && isLoadingCandidates && (
                            <p
                                role="status"
                                className="m-0 py-6 text-center text-sm text-paddock-subtle motion-safe:animate-pulse"
                            >
                                Loading eligible workspace members...
                            </p>
                        )}

                        {isAdmin && known === null && loadError && (
                            <div className="flex flex-col items-start gap-3">
                                <p
                                    role="alert"
                                    className="m-0 text-sm font-semibold text-paddock-danger"
                                >
                                    {loadError}. You need the member list to
                                    leave as an admin.
                                </p>
                                <PaddockButton
                                    variant="outline"
                                    voice="plain"
                                    size="sm"
                                    onClick={() => setLoadError(null)}
                                >
                                    Try again
                                </PaddockButton>
                            </div>
                        )}

                        {error && (
                            <p
                                role="alert"
                                className="m-0 rounded-paddock bg-paddock-danger px-3.5 py-3 text-sm font-semibold text-paddock-on-danger"
                            >
                                {error}
                            </p>
                        )}
                    </div>
                ) : null}
            </PaddockDialog>
        </>
    );
}
