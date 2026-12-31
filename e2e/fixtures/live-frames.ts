import type { Page } from "@playwright/test";

/**
 * Opens a live stream from the page and returns the names of the frames that
 * answer the request, sorted: the inbox and what the feed in `query` sent.
 */
export function openingFrames(page: Page, query: string): Promise<string[]> {
    return page.evaluate(
        (search) =>
            new Promise<string[]>((resolve, reject) => {
                const names: string[] = [];
                const source = new EventSource(`/api/live?${search}`);
                const events = ["inbox", "board", "catch-up", "revoked"];
                for (const name of events) {
                    source.addEventListener(name, () => {
                        names.push(name);
                        if (names.length < 2) return;
                        source.close();
                        resolve(names.sort());
                    });
                }
                source.onerror = () => {
                    source.close();
                    reject(new Error("The live stream failed"));
                };
            }),
        query,
    );
}
