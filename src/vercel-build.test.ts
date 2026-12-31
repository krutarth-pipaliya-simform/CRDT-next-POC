import type { NextConfig } from "next";

import { isVercelBuild } from "@/lib/upload-rules";

/** The config as `next build` or `next dev` loads it with these variables. */
async function loadConfig(variables: {
    VERCEL?: string;
    NODE_ENV: "production" | "development";
}): Promise<NextConfig> {
    jest.resetModules();
    jest.replaceProperty(process, "env", { ...process.env, ...variables });
    return (await import("../next.config")).default;
}

afterEach(() => {
    jest.restoreAllMocks();
});

it.each([
    ["a build on Vercel", { VERCEL: "1", NODE_ENV: "production" }, true],
    ["any other build", { VERCEL: undefined, NODE_ENV: "production" }, false],
    [
        "development with Vercel's variables",
        { VERCEL: "1", NODE_ENV: "development" },
        false,
    ],
] as const)("tells %s apart", async (_name, variables, isVercel) => {
    const { env } = await loadConfig(variables);
    // Next replaces `process.env.<name>` in the code with these values.
    Object.assign(process.env, env);
    expect(isVercelBuild()).toBe(isVercel);
});
