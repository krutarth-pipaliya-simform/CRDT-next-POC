import { cn } from "@/lib/cn";

import { SHOWN_STATUS_LABELS, type ShownStatus } from "../lib/resolve-presence";

/**
 * Each status differs in shape as well as colour, so it never relies on
 * colour alone: a filled dot, a hollow ring, a half-filled dot, and a dot
 * crossed by a bar. Offline shows nothing.
 */
const SHAPES: Record<Exclude<ShownStatus, "OFFLINE">, string> = {
    AVAILABLE: "bg-paddock-lime border-paddock-ink",
    AWAY: "bg-paddock-paper border-paddock-ink",
    BUSY: "border-paddock-warning bg-[linear-gradient(90deg,var(--color-paddock-warning)_50%,var(--color-paddock-paper)_50%)]",
    DO_NOT_DISTURB: "bg-paddock-danger border-paddock-danger",
};

export interface StatusBadgeProps {
    status: ShownStatus;
    /** Corner badge over an avatar (default), or a dot in a line of text. */
    placement?: "corner" | "inline";
    className?: string;
}

export function StatusBadge({
    status,
    placement = "corner",
    className,
}: StatusBadgeProps) {
    if (status === "OFFLINE") return null;

    return (
        <span
            aria-hidden="true"
            title={SHOWN_STATUS_LABELS[status]}
            className={cn(
                "inline-flex size-2.5 shrink-0 items-center justify-center rounded-full border-[1.5px]",
                SHAPES[status],
                placement === "corner" &&
                    "absolute -right-0.5 -bottom-0.5 box-content outline-2 outline-paddock-paper",
                className,
            )}
        >
            {status === "DO_NOT_DISTURB" ? (
                <span className="h-[1.5px] w-1.5 rounded-full bg-paddock-on-danger" />
            ) : null}
        </span>
    );
}
