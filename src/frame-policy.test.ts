import nextConfig from "../next.config";

it("keeps our pages out of other sites' frames, and replaces no other policy", async () => {
    const rules = await nextConfig.headers?.();
    const policies = (path: string) =>
        (rules ?? [])
            // Enough of path-to-regexp for the sources that set a policy.
            .filter(({ headers }) =>
                headers.some(({ key }) => key === "Content-Security-Policy"),
            )
            .filter(({ source }) => new RegExp(`^${source}$`).test(path))
            .flatMap(({ headers }) => headers.map(({ value }) => value));

    for (const path of ["/", "/login", "/w1/tasks", "/api/ping", "/sw.js"]) {
        expect(policies(path)).toEqual(["frame-ancestors 'self'"]);
    }
    // That route sends its own (see its tests).
    expect(policies("/api/uploads/chat/w1/a.png")).toEqual([]);
});
