import type { CreateTaskFormInput } from "@/schemas/task";

/** A task written offline, waiting in IndexedDB. */
export interface OutboxEntry {
    /** Also the `clientKey` of the task, which makes sending it repeatable. */
    key: string;
    /** Who wrote it; it is never sent for anybody else. */
    userId: string;
    workspaceId: string;
    task: CreateTaskFormInput;
    createdAt: number;
    /** `rejected`: the server refused it; its author retries or discards. */
    status: "pending" | "rejected";
    /** Why the server refused it. */
    error?: string;
    /** How often our own server failed on it. */
    attempts?: number;
    /** The author has seen a message about the refusal. */
    reported?: boolean;
}

/** What `POST /api/sync/tasks` answers. */
export type SyncTaskResponse =
    | { success: true; taskId: string; created: boolean }
    | {
          success: false;
          code:
              | "BAD_ORIGIN"
              | "SIGNED_OUT"
              | "WRONG_ACCOUNT"
              | "INVALID"
              | "FORBIDDEN"
              | "FAILED";
          error: string;
      };

/** What the page asks of the service worker. */
export type WorkerRequest =
    | { type: "PAGE_VIEW"; url: string; userId: string; sessionId: string }
    | { type: "PAGE_SOURCE" }
    | { type: "REPLAY"; userId: string }
    | { type: "RECHECK_ACCESS" }
    | { type: "SIGN_OUT"; sessionId: string | null }
    | { type: "SIGN_OUT_FAILED" }
    | { type: "SIGNED_OUT" }
    | { type: "SKIP_WAITING" };
