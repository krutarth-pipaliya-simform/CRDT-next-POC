import {
    createTaskSchema,
    type CreateTaskFormInput,
    type CreateTaskInput,
} from "@/schemas/task";

import type { OutboxEntry } from "../types";
import { OUTBOX_STORE } from "./constants";
import { withPwaStore } from "./pwa-db";

export type QueueTaskResult =
    { success: true; data: OutboxEntry } | { success: false; error: string };

type Listener = () => void;

const listeners = new Set<Listener>();

function notifyListeners(): void {
    listeners.forEach((listener) => listener());
}

/**
 * Calls back when the outbox may have changed: in this tab, or because the
 * service worker sent or refused an entry.
 */
export function subscribeToOutbox(listener: Listener): () => void {
    listeners.add(listener);
    const onMessage = (event: MessageEvent) => {
        if (event.data?.type === "OUTBOX_CHANGED") listener();
    };
    const workers =
        "serviceWorker" in navigator ? navigator.serviceWorker : null;
    workers?.addEventListener("message", onMessage);
    return () => {
        listeners.delete(listener);
        workers?.removeEventListener("message", onMessage);
    };
}

/**
 * Keeps a task for later. It is checked with the server's own schema first,
 * so a mistake is reported while the form is still open, not hours later.
 */
export async function queueTask(
    userId: string,
    input: CreateTaskFormInput & { clientKey: string },
): Promise<QueueTaskResult> {
    const parsed = createTaskSchema.safeParse(input);
    if (!parsed.success) {
        return {
            success: false,
            error: parsed.error.issues[0]?.message ?? "Invalid input",
        };
    }

    const task: CreateTaskInput = parsed.data;
    const entry: OutboxEntry = {
        key: input.clientKey,
        userId,
        workspaceId: task.workspaceId,
        task,
        createdAt: Date.now(),
        status: "pending",
    };
    try {
        await withPwaStore(OUTBOX_STORE, "readwrite", (store) =>
            store.put(entry),
        );
    } catch {
        return {
            success: false,
            error: "This browser could not keep the task. Try again when you are online.",
        };
    }
    notifyListeners();
    return { success: true, data: entry };
}

/**
 * This person's tasks that are not on the server, waiting or refused, oldest
 * first. In one workspace, or in all of them.
 */
export async function listOutboxTasks(
    userId: string,
    workspaceId?: string,
): Promise<OutboxEntry[]> {
    const entries = await withPwaStore<OutboxEntry[]>(
        OUTBOX_STORE,
        "readonly",
        (store) => store.getAll(),
    );
    return entries
        .filter(
            (entry) =>
                entry.userId === userId &&
                (workspaceId === undefined ||
                    entry.workspaceId === workspaceId),
        )
        .sort((a, b) => a.createdAt - b.createdAt);
}

export async function discardOutboxTask(key: string): Promise<void> {
    await withPwaStore(OUTBOX_STORE, "readwrite", (store) => store.delete(key));
    notifyListeners();
}

/** Puts a refused task back in line. The caller asks for the replay. */
export async function retryRefusedTask(key: string): Promise<void> {
    await withPwaStore<OutboxEntry | undefined>(
        OUTBOX_STORE,
        "readwrite",
        (store) => {
            const request: IDBRequest<OutboxEntry | undefined> = store.get(key);
            request.onsuccess = () => {
                if (!request.result) return;
                const entry: OutboxEntry = {
                    ...request.result,
                    status: "pending",
                    attempts: 0,
                    reported: false,
                };
                delete entry.error;
                store.put(entry);
            };
            return request;
        },
    );
    notifyListeners();
}

/**
 * The refusals this person has not been told about, marked as told, so each
 * message is shown once however many tabs are open. The tasks stay.
 */
export async function takeUnreportedRefusals(
    userId: string,
): Promise<OutboxEntry[]> {
    const taken: OutboxEntry[] = [];
    await withPwaStore<OutboxEntry[]>(OUTBOX_STORE, "readwrite", (store) => {
        const request: IDBRequest<OutboxEntry[]> = store.getAll();
        request.onsuccess = () => {
            for (const entry of request.result) {
                if (
                    entry.userId === userId &&
                    entry.status === "rejected" &&
                    !entry.reported
                ) {
                    taken.push(entry);
                    store.put({ ...entry, reported: true });
                }
            }
        };
        return request;
    });
    return taken;
}
