import type { ActivityPayload } from "../types";

/**
 * An event as a sentence around its subject: "{actor} {before} “{subject}”
 * {after}". The subject is kept apart so the feed can set it in bold.
 */
export interface ActivitySentence {
    before: string;
    subject: string | null;
    after: string | null;
}

export function describeActivity(
    event: Pick<ActivityPayload, "kind" | "subject" | "detail">,
): ActivitySentence {
    switch (event.kind) {
        case "DOCUMENT_CREATED":
            return {
                before: "started the document",
                subject: event.subject,
                after: null,
            };
        case "TASK_CREATED":
            return {
                before: "created the task",
                subject: event.subject,
                after: null,
            };
        case "TASK_ASSIGNED":
            return {
                before: "assigned",
                subject: event.subject,
                after: `to ${event.detail || "a teammate"}`,
            };
        case "TASK_COMPLETED":
            return {
                before: "completed",
                subject: event.subject,
                after: null,
            };
        case "MEMBER_JOINED":
            return {
                before: "joined the workspace",
                subject: null,
                after: null,
            };
    }
}

/** The whole sentence as plain text, with the actor's name. */
export function activityText(
    event: Pick<ActivityPayload, "kind" | "subject" | "detail" | "actor">,
): string {
    const { before, subject, after } = describeActivity(event);
    return [
        event.actor?.name || "Someone",
        before,
        subject ? `“${subject}”` : null,
        after,
    ]
        .filter(Boolean)
        .join(" ");
}
