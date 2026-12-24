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
        "^(\\./collab-auth|\\./sentry-scrub|\\.\\./config/(?:env|sentry))\\.js$":
            "$1",
    },

    clearMocks: true,
    coverageProvider: "v8",
    coverageDirectory: "coverage",
    coverageReporters: ["lcov", "text-summary", "text"],

    // WHAT THE 80% MEASURES: the unit-testable logic of the app, not every
    // file. Included: shared libs, Zod schemas, hooks, stores, each feature's
    // lib/stores/hooks/schemas and the Paddock/layout modules. Server Actions
    // (`actions/`), DB queries (`queries/`), route files (`src/app/**`),
    // feature components and `src/components/ui` are not globbed in at all:
    // they need a real Postgres / Next runtime, and Playwright (e2e/) covers
    // many of them but not all. Each exclusion below says why.
    collectCoverageFrom: [
        "src/lib/**/*.{ts,tsx}",
        "src/schemas/**/*.ts",
        "src/hooks/**/*.ts",
        "src/stores/**/*.ts",
        "src/features/*/lib/**/*.ts",
        "src/features/*/schemas.ts",
        "src/features/*/schemas/**/*.ts",
        "src/features/*/stores/**/*.{ts,tsx}",
        "src/features/*/hooks/**/*.ts",
        "src/features/*/types.ts",
        "src/components/paddock/**/*.{ts,tsx}",
        "src/components/layout/**/*.{ts,tsx}",

        // Type declarations and test files hold no runtime code.
        "!**/*.d.ts",
        "!**/*.test.{ts,tsx}",
        // Interface-only modules: they compile to nothing, so a coverage tool
        // can only report their source lines as "uncovered".
        "!src/features/billing/types.ts",
        "!src/features/dashboard/types.ts",
        "!src/features/document/types.ts",
        "!src/components/layout/types.ts",
        // Shell composites: they need the App Router (usePathname, session,
        // the notification store, the menu overlay) and are exercised by the
        // Playwright navigation specs. Their logic lives in
        // workspace-sections.ts and use-modal-dialog.ts, which are covered.
        "!src/components/layout/account-menu.tsx",
        "!src/components/layout/app-menu.tsx",
        "!src/components/layout/page-header.tsx",
        "!src/components/layout/route-error.tsx",
        "!src/components/layout/sentry-scope.tsx",
        "!src/components/layout/shell-notice.tsx",
        "!src/components/layout/site-header.tsx",
        "!src/components/layout/workspace-nav.tsx",
        "!src/components/layout/workspace-switcher.tsx",
        // Decorative / motion-only Paddock pieces (SVG drawing, marquee, word
        // reveal, contour art, loader) and interaction composites built from
        // the primitives that ARE tested; verified visually at /design-system/v2.
        "!src/components/paddock/chat-composer.tsx",
        "!src/components/paddock/contour-background.tsx",
        "!src/components/paddock/cursor-flag.tsx",
        "!src/components/paddock/floating-toolbar.tsx",
        "!src/components/paddock/loader-screen.tsx",
        "!src/components/paddock/marquee.tsx",
        "!src/components/paddock/menu-overlay.tsx",
        "!src/components/paddock/paddock-root.tsx",
        "!src/components/paddock/scribble.tsx",
        "!src/components/paddock/word-reveal.tsx",
        "!src/components/paddock/wordmark.tsx",
        // Yjs / WebSocket collab hooks: need a live provider; e2e covers them.
        "!src/features/chat/hooks/use-workspace-chat.ts",
        "!src/features/chat/hooks/use-chat-read-receipts.ts",
        "!src/features/document/hooks/use-document-collab.ts",
        // EventSource-backed hook: covered by the notification e2e flow.
        "!src/features/notification/hooks/use-notification-stream.ts",
        // Same for the workspace activity stream (e2e/activity.spec.ts).
        "!src/features/activity/hooks/use-activity-stream.ts",
        // WebSocket-backed presence room: covered by e2e/presence.spec.ts.
        "!src/features/presence/hooks/use-workspace-presence.ts",
        // Static fixture data for the /design-system showcase, no behaviour.
        "!src/features/design-system/**",
        // Prisma client singleton: construction only.
        "!src/lib/db.ts",
        // next/font declarations: no logic.
        "!src/components/paddock/paddock-fonts.ts",
        // Auth.js wiring (providers, adapter, callbacks need a live DB).
        "!src/features/auth/lib/auth.ts",
        // ECharts option builders are visual configuration, verified in e2e.
        "!src/features/dashboard/lib/chart-theme.ts",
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
