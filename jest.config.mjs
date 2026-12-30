import nextJest from "next/jest.js";

// `next/jest` wires the Next.js (SWC) compiler, stylesheet / image / next/font
// mocks and `.env` loading. See node_modules/next/dist/docs/01-app/02-guides/testing/jest.md.
const createJestConfig = nextJest({ dir: "./" });

/** @type {import('jest').Config} */
const config = {
    // Pure modules run in node; hooks and components opt in to jsdom with a
    // `@jest-environment jsdom` docblock at the top of the test file.
    testEnvironment: "node",
    globalSetup: "<rootDir>/jest.global-setup.mjs",
    setupFiles: ["<rootDir>/jest.env.ts"],
    setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],

    // Unit tests are colocated with the source as `*.test.ts(x)`. Everything
    // else (Playwright specs in e2e/, the standalone collab server, build
    // output and sibling git worktrees under .claude/) is never a unit test.
    roots: ["<rootDir>/src"],
    testMatch: ["<rootDir>/src/**/*.test.{ts,tsx}"],
    testPathIgnorePatterns: [
        "/node_modules/",
        "<rootDir>/e2e/",
        "<rootDir>/server/",
        "<rootDir>/.next/",
        "<rootDir>/.claude/",
    ],
    modulePathIgnorePatterns: [
        "<rootDir>/.next/",
        "<rootDir>/.claude/",
        "<rootDir>/server/",
    ],
    moduleNameMapper: {
        "^@/(.*)$": "<rootDir>/src/$1",
        // `server-only` throws outside a React Server environment.
        "^server-only$": "<rootDir>/jest.server-only.ts",
        // The collab server's own imports name the compiled `.js` files
        // (NodeNext); tests load its TypeScript sources.
        "^(\\./collab-auth|\\./awareness-schema|\\./sentry-scrub|\\.\\./config/(?:env|sentry))\\.js$":
            "$1",
    },

    clearMocks: true,
    coverageProvider: "v8",
    coverageDirectory: "coverage",
    coverageReporters: ["lcov", "text-summary", "text"],

    // WHAT THE 80% MEASURES: all runtime code under src/, tested or not (a
    // file no test imports counts as 0%). A file is left out only when it holds
    // nothing a test could check; each entry says why. Being hard to test, or
    // being covered by Playwright, is not a reason.
    collectCoverageFrom: [
        "src/**/*.{ts,tsx}",
        // The collab server, but only the files a test really loads: Jest leaves
        // the others out, while Sonar scans the folder and counts them as 0%.
        // Most need the server's own packages, which tests here cannot load;
        // `config/env.ts` does not, and is replaced by a fake.
        "server/src/**/*.ts",

        // Tests, their helpers and fakes.
        "!**/*.test.{ts,tsx}",
        "!src/test/**",

        // Types only: they compile to nothing, so a coverage tool can only
        // report their source lines as "uncovered".
        "!**/*.d.ts",
        "!src/components/layout/types.ts",
        "!src/components/ui/types.ts",
        "!src/features/billing/types.ts",
        "!src/features/dashboard/types.ts",
        "!src/features/document/types.ts",
        "!src/features/pwa/types.ts",
        // next/font declarations: no logic.
        "!src/components/paddock/paddock-fonts.ts",
        // Fixture data for the /design-system showcase.
        "!src/features/design-system/lib/paddock-demo-data.ts",
    ],
    coverageThreshold: {
        global: { statements: 80, branches: 80, functions: 80, lines: 80 },
    },
};

// createJestConfig is async so next/jest can load next.config.ts. It builds a
// `transformIgnorePatterns` that skips all of node_modules; the packages below
// ship ES modules only, so they must go through the transformer.
const ESM_ONLY_PACKAGES = [
    "lowlight",
    "devlop",
    "fault",
    "format",
    "web-push",
    // web-push brings these along.
    "https-proxy-agent",
    "agent-base",
    "proxy-agent-negotiate",
];

export default async function jestConfig() {
    const resolved = await createJestConfig(config)();
    return {
        ...resolved,
        transformIgnorePatterns: [
            `/node_modules/(?!(${ESM_ONLY_PACKAGES.join("|")})/)`,
            ...(resolved.transformIgnorePatterns ?? []).filter(
                (pattern) => !pattern.includes("node_modules"),
            ),
        ],
    };
}
