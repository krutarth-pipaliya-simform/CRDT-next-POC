/** Stands in for the browser's `EventSource`, which jsdom does not have. */
export class FakeEventSource {
    static instances: FakeEventSource[] = [];

    static latest(): FakeEventSource {
        const latest = FakeEventSource.instances.at(-1);
        if (!latest) throw new Error("No EventSource was opened");
        return latest;
    }

    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    isClosed = false;
    private listeners = new Map<string, (event: { data: string }) => void>();

    constructor(readonly url: string) {
        FakeEventSource.instances.push(this);
    }

    addEventListener(
        type: string,
        listener: (event: { data: string }) => void,
    ): void {
        this.listeners.set(type, listener);
    }

    close(): void {
        this.isClosed = true;
    }

    /** Delivers one frame, as the server would send it. */
    emit(type: string, data: unknown): void {
        this.listeners.get(type)?.({ data: JSON.stringify(data) });
    }
}
