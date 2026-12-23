export interface RetrierOptions {
    /** Wait after the first failure; doubles with each further one. */
    initialDelayMs?: number;
    maxDelayMs?: number;
}

export interface Retrier {
    /** Attempt now. During an attempt, asks for one more after it. */
    run: () => void;
    /** Owe the work: attempt after the current wait unless something is sooner. */
    arm: () => void;
    /** Attempt now, but only if work is owed (the connection looks back). */
    nudge: () => void;
    dispose: () => void;
}

export const RETRY_DELAY_MS = 5_000;
export const MAX_RETRY_DELAY_MS = 60_000;

/**
 * Repeats `attempt` with backoff until it answers true. One attempt runs at a
 * time, however many callers ask. A rejected attempt counts as a failed one.
 */
export function createRetrier(
    attempt: () => Promise<boolean>,
    {
        initialDelayMs = RETRY_DELAY_MS,
        maxDelayMs = MAX_RETRY_DELAY_MS,
    }: RetrierOptions = {},
): Retrier {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = initialDelayMs;
    let isOwed = false;
    let isRunning = false;
    let isAskedAgain = false;
    let isDisposed = false;

    const clearTimer = () => {
        if (timer) clearTimeout(timer);
        timer = null;
    };

    const arm = () => {
        isOwed = true;
        // A running attempt arms the timer itself if it fails.
        if (isDisposed || isRunning || timer) return;
        timer = setTimeout(() => {
            timer = null;
            void execute();
        }, delay);
        delay = Math.min(delay * 2, maxDelayMs);
    };

    const execute = async () => {
        if (isDisposed) return;
        isOwed = true;
        if (isRunning) {
            isAskedAgain = true;
            return;
        }

        clearTimer();
        isRunning = true;
        let isDone = false;
        do {
            isAskedAgain = false;
            try {
                isDone = await attempt();
            } catch {
                isDone = false;
            }
        } while (isAskedAgain && !isDisposed);
        isRunning = false;

        if (isDone) {
            isOwed = false;
            delay = initialDelayMs;
        } else {
            arm();
        }
    };

    return {
        run: () => void execute(),
        arm,
        nudge: () => {
            if (isOwed) void execute();
        },
        dispose: () => {
            isDisposed = true;
            clearTimer();
        },
    };
}
