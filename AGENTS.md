<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

### Project Documentation & Context Rules

- **README.md Currency**: At the end of every feature or significant change, you MUST update `README.md` to reflect the latest project state.
- **AGENTS.md Currency**: You MUST keep `AGENTS.md` updated with any new context, rules, or environment changes so future agent chat sessions inherit the full historical context.

---

### Architecture Specification (Binding)

The file `docs/architecture-review.md` is the **authoritative technical specification** for this project.

**All AI agents MUST:**

1. **Read `docs/architecture-review.md` before writing feature code.**
2. **Follow the folder structure (Section 13).** Features go in `src/features/<feature-name>/`.
3. **Use `proxy.ts` (Never `middleware.ts`).**
4. **Always `await` params, cookies(), and headers().**
5. **Validate all inputs with Zod schemas.**

---

### Styling Conventions (Binding)

- **Design System First**: DO NOT use raw Tailwind color classes directly in components (e.g., `bg-blue-500`, `text-red-600`).
- **Semantic Tokens**: You MUST use the Paddock tokens (e.g., `bg-paddock-lime`, `text-paddock-danger`, `border-paddock-rule`). The older `--color-brand-*` tokens remain only for the v1 showcase at `/design-system` and the v1 primitives in `src/components/ui/`; do not use them in product surfaces.
- **Extending the System**: If a required color or design token does not exist, you must first define it in `src/app/globals.css` in the Paddock `@theme` block as a `--color-paddock-*` variable, give it a dark value in the Paddock `[data-theme="dark"]` block, and then consume it in the UI.

### Visual Language: "Paddock" (Binding)

The product's design language is Paddock: paper `#F4F4ED`, olive ink, one acid-lime accent, faint contour lines, two-voice headings (Instrument Serif caps over heavy wide Mona Sans caps), notched cards and a hand-drawn scribble. `/design-system/v2` renders every primitive. It replaced "Presence First" when the product was reskinned page by page from the "Converge — every page in the Paddock style" design canvas; `/design-system` (v1) is kept as a record of the previous direction.

- **Build From the Paddock Primitives.** Product UI is composed from `src/components/paddock/` (buttons, fields, dialogs, cards, tabs, avatars, pills, chat, notification rows, plan cards) and the shell in `src/components/layout/`. The v1 primitives in `src/components/ui/` are not used by product pages. `ThemeToggle` is the exception: it lives in `ui/` and is Paddock-styled, with `surface="paper" | "night"`.
- **Every Route Is Inside `<PaddockRoot>`.** The root layout wraps all routes (and the toaster) in it, which attaches the two Paddock fonts and turns on the scoped `.paddock-*` classes. Do not add a second root.
- **The Shell Is Shared.** `SiteHeader` (wordmark, `WorkspaceSwitcher`, `NotificationBell`, avatar, `AppMenu` burger + `MenuOverlay`), `WorkspaceNav` (`WorkspaceTabs` + the team's `AvatarStack`) and `PageHeader` (the contour-backed two-voice hero, props `serif` / `heavy` / `eyebrow` / `description` / `meta` / `action`) are the only page chrome. Workspace sections come from `workspaceSections()` in `workspace-sections.ts`, so the tab bar and the menu cannot disagree. `PageHeader` is full-bleed: render it outside the page's `PAGE_CONTAINER` column.
- **Lime Is the System.** Lime is primary actions, selection and the focus ring. It is a fill with `paddock-on-fill` text, or text on `night` / `deep` grounds only. Lime is about 1.1:1 on paper, so the focus ring is lime with an ink outline outside it (`--paddock-focus-edge` switches that edge to lime on night grounds). `--color-paddock-danger` is destructive intent and `--color-paddock-warning` is attention.
- **Two Kinds of Dark.** `paddock-ink` / `paddock-inverse` flip with the theme; use them for text, strokes and selected fills. `paddock-night` / `paddock-deep` stay dark in both themes; use them for inverted bands, the menu and the toolbar. Never put lime text on an ink fill, because ink turns light in dark mode.
- **People Keep Their Colour.** Paddock has eight people hues (coral, amber, cyan, violet, green, pink, blue, sand), assigned by `paddockPresenceVar(userId)` / `paddockPresenceTint()` / `paddockCaretVar()` in `src/components/paddock/paddock-presence.ts`, never by hand. `PaddockAvatar` / `AvatarStack` render a person (with their uploaded photo when there is one). Statuses, priorities, categories and charts of counts are not people, so they use ink, neutrals and lime. Two people can still hash onto one hue; that is accepted. A new hue needs `presence-n` and `caret-n` in both themes, and `paddock-presence-tokens.test.ts` checks their contrast and that every pair stays distinguishable. `getUserColor()` in `src/lib/presence.ts` still exists solely for CRDT awareness payloads, which must be theme-independent because a peer renders them on their own screen.
- **Never `overflow-x-hidden` Around a Page.** It makes the element a scroll container, so the sticky `SiteHeader` and editor toolbar stop sticking. Cut sideways overflow off with `overflow-x-clip`; only `html` (the viewport) is `hidden`.
- **Tokens Read at Runtime MUST NOT Live in `@theme`.** Tailwind v4 only emits a theme variable whose name it can find spelled out in the source. Names composed from a hash (`--color-paddock-presence-*`, `--color-paddock-caret-*`) and values read with `getComputedStyle` (chart colours) are declared as plain custom properties in `:root`, outside `@theme`; put any future runtime-read token there too.
- **Uppercase Is CSS, Never Source.** Tags and display headings are uppercase through `text-transform` (`.paddock-tag`, `.paddock-serif`, `.paddock-heavy`). Write the source in sentence case, so a screen reader hears words, not letters, and tests can select by the sentence. A two-voice heading's accessible name is "serif heavy" ("Your" + "workspaces" = "Your workspaces").
- **Mono Is for Real Data.** `.paddock-mono` (Geist Mono) is for timestamps, ids, counters and tabular figures, never for buttons, tabs or labels.
- **Elevation Is Rationed.** `--shadow-paddock-*` is for surfaces that genuinely float: dialogs, menus, dropdowns, a card mid-drag. Cards use a notch or a hairline rule, not a shadow.
- **Motion Stops on Request.** Paddock's menu reveal, rising menu items, drifting recent-document columns, scribbles, marquee and word reveal may move unprompted, but every one of them stops under `prefers-reduced-motion`, and anything that loops longer than five seconds has a pause control (WCAG 2.2.2). Read the preference with `usePrefersReducedMotion` (`src/hooks/`), never with a `setState` inside an effect.
- **Scoped, Unlayered CSS.** The `.paddock-*` voices, devices and keyframes only apply under `.paddock-root`. They are unlayered on purpose: the global `:focus-visible`, `::selection` and theme-transition rules are unlayered, and an unlayered rule beats any layered utility. These classes never set `font-size`, so a size utility on the same element never competes with them.
- **Modals Use `useModalDialog`.** It drives a native `<dialog>` as a controlled modal: inert background, Escape, backdrop click, scroll lock via `useScrollLock`, and focus returned to the trigger. `PaddockDialog` and `MenuOverlay` are built on it; use it for any new modal instead of hand-rolling a focus trap.
- **Current Is Not Hover.** A selected item gets a marker hover never produces: the current `WorkspaceTabs` tab is a lime pill with `paddock-on-fill` text and ignores hover, and the hand-drawn scribble answers hover and focus on the other tabs only.
- **Every Page Has a Way Out.** A page below a top-level section passes `back` to `PageHeader` (or renders `BackLink`) pointing at a real parent route, resolved on the server; links to Profile go through `profileHref(pathname)` so it can link back. Missing pages and errors render inside the shell through `ShellNotice` / `RouteError` from the `not-found.tsx` / `error.tsx` files at the root, `(dashboard)` and `[workspaceId]` levels. In this Next version `error.tsx` receives `retry`.
- **Role and Time Labels Come From One Place.** `WORKSPACE_ROLE_LABELS` in `src/schemas/workspace.ts` and the helpers in `src/lib/format-time.ts` are shared. Do not re-declare either inside a feature.

### Server/Client Module Boundaries for Shared Styles (Binding)

- **Style Constants Must Not Live in a `"use client"` Module.** When a server component imports a value from a client module the bundler returns a client reference and the value arrives `undefined`. This once silently rendered every `<LinkButton>` with `class=""`. Shared class maps live in modules with no `"use client"` directive: `src/components/paddock/paddock-styles.ts` (which also holds the `CssVariableStyle` type), `src/components/layout/layout-styles.ts` (`PAGE_CONTAINER`), `src/components/layout/workspace-sections.ts`, and v1's `src/components/ui/button-styles.ts`.

### Theming & Dark Mode Conventions (Binding)

- **Two Palettes, One Component Tree**: Dark mode is a restatement of token _values_ under `[data-theme="dark"]` in `src/app/globals.css`, never a second set of styles. Do NOT use Tailwind's `dark:` variant, and do not branch component markup on the theme — if a surface needs a `dark:` class, the colour it uses should have been a token.
- **Every New Token Needs Both Values**: A `--color-paddock-*` added to the Paddock `@theme` (or `:root`) block MUST also be given a dark value in the Paddock `[data-theme="dark"]` block. A token defined in only one place silently breaks one theme.
- **Text on Lime and People Hues Uses `--color-paddock-on-fill`**: It stays dark in both themes because lime and the people hues stay light in both. Text on `paddock-inverse` uses `paddock-on-inverse`; text on danger uses `paddock-on-danger`. Never hardcode `text-white` or `text-black` on a filled element.
- **The Theme Is Resolved Before Paint**: `THEME_INIT_SCRIPT` in `src/lib/theme.ts` runs synchronously in `<head>` and is the only thing that decides the initial theme. `<html>` keeps `suppressHydrationWarning` because that script rewrites the server-rendered attribute.
- **Never Derive Theme State From the DOM During Render**: `ThemeProvider` reads the preference via `useSyncExternalStore` with a server snapshot so the hydrating render matches the server. Reading `localStorage` or `document.documentElement` in a render (or seeding `useState` from them) reintroduces the hydration mismatch this is built to avoid.
- **Theme Writes Happen Outside the Render Cycle**: A preference change writes `data-theme` synchronously in the handler, before React re-renders. Anything reading resolved tokens back out of the cascade during render would otherwise be one frame stale.
- **Colour Read in JavaScript Takes the Theme as an Argument**: `readChartPalette(theme)` — the resolved theme is an explicit input with a per-theme fallback, so memoising on it declares a real dependency instead of an unused one.
- **The Toaster Is Themed Through Sonner's Variables**: `AppToaster` maps Sonner's `--normal-*` / `--error-*` variables onto Paddock tokens and sits inside `<PaddockRoot>` so toasts inherit the fonts.

---

### Reusable Components & DRY Architecture (Binding)

- **Reuse Before Create**: Check the Paddock primitives in `src/components/paddock/` and the shell in `src/components/layout/` before creating new components.
- **Extend Backward-Compatibly**: If an existing component is missing a capability, extend its props in a backward-compatible manner rather than duplicating similar UI or logic.
- **Single Source of Truth**: Shared navigation, tab bars, forms, dialogs, and headers must consume centralized primitives (such as `<WorkspaceTabs>`, `<PageHeader>` and `<PaddockDialog>`) across all feature pages.

---

### Real-Time Server-Side Authorization & Cache Invalidation (Binding)

- **Strict Server-Side RBAC**: Authorization must always be validated dynamically on the server on every request. Never rely on stale client router cache.
- **The Proxy Is Only the Optimistic Check**: `proxy.ts` redirects signed-out visitors early, but every protected page must also check the session itself: `requireUserId(returnTo)` from `src/features/auth/lib/session.ts` for account pages, `verifyWorkspaceRole()` (which calls it) for workspace pages, and `auth()` in every Server Action. Never put the only auth check in a layout; layouts do not re-run on navigation.
- **Server Actions Answer Their Own Auth Failures**: `proxy.ts` does not redirect a POST carrying the `Next-Action` header, because a redirect to `/login` is not a valid action result and drops the page into its error boundary with no explanation. Every action therefore MUST check `auth()` (or a guard that does) and return a readable error; the only unguarded actions are the public auth flows.
- **A Session Outlives Nothing**: the `jwt` callback in `auth.ts` re-checks at most once a minute that the token's user still exists and returns `null` (clearing the cookie) when it does not; a failed lookup keeps the session. An action that discovers a missing user (Prisma `P2003` on the user foreign key) calls `signOut({ redirect: false })` before returning, so its "Log in" link is not bounced back by the proxy.
- **Signing Out Leaves A Marker**: the proxy renews the session cookie on every request, so a response already in flight can put it back after sign-out. The `signOut` event in `auth.ts` therefore sets an httpOnly `converge.signed-out.<ms>` cookie (`src/features/auth/lib/sign-out-marker.ts`), and `jwt.decode` plus the `jwt` callback ignore any session whose `signedInAt` is not later (decode matters: an OAuth sign-in links accounts to whoever the raw cookie names). Signing in over another session leaves the marker too. Always end a session with `signOut()`, never by deleting the session cookie, and keep `MARKER_MAX_AGE_SECONDS` longer than the session's `maxAge`.
- **Failures Say Why**: an action's error names the cause and what to do next, separates field errors from request errors, logs unexpected errors with `console.error`, and returns what was typed so the form can keep it (as `defaultValue`, never by remounting the field, which loses focus).
- **Force Dynamic on Protected Layouts**: Workspace layouts and protected routes must specify `export const dynamic = "force-dynamic"` and `export const revalidate = 0`.
- **Roles Change Only Through `updateMemberRoleAction`**: admin-only, never on the caller's own membership. It and `removeMemberAction` re-check the caller's admin row inside a `Serializable` transaction (a conflict, which arrives as P2034 or as the driver's raw `40001` at commit, becomes `CONFLICT_ERROR`; check it with `isSerializationConflict`), so two admins acting on each other at once cannot leave a workspace without an admin; any new action that demotes or removes members must do the same. Any action that lowers a role or removes a member must also call `revokeInvitationsAbove` (`src/features/workspace/lib/revoke-invitations.ts`) in that transaction, before the membership write (same lock order as accepting a link): it deletes the outstanding links that would undo the change, and a deleted link reads as "no longer exists", never as used or expired. A promotion through an invite link updates the role only if it is still the one read before (`updateMany` on `role`), and `joinWorkspaceAction` rejects links whose role is not in `INVITABLE_ROLES`. Invite links grant only `INVITABLE_ROLES` (Member, Guest); Admin comes from promotion. Accepting a link must claim it with the conditional `updateMany` in `join-workspace.ts`, never a read-then-write; that also applies to an existing member promoted by a link for more access (`grantsMoreAccess` in `src/schemas/workspace.ts`). A link never demotes. `leaveWorkspaceAction` reads the caller's role and every other member inside its `Serializable` transaction: an admin leaves without a transfer only while another admin remains, only a current admin can appoint one, and Members and Guests can always leave, even a workspace without an admin.
- **Query Authorization Guards**: Database queries (such as `getWorkspace`) must independently enforce caller permissions via `getWorkspaceRole` so unauthorized data can never leak.
- **Emails Are for Admins Only**: only an admin, who manages members, and the person themselves may receive an email address. `getWorkspaceRole` answers `GUEST` for any signed-in visitor of a public workspace, so a role is not proof of membership. Never select an email for the board, chat (history, room broadcasts, receipts), activity, analytics, dashboard cards or notifications (titles included). Name people with `personLabel` (`src/lib/person-label.ts`) on the server, never with an email fallback. `getWorkspace` returns `email: null` to everyone but admins, and `getTransferCandidatesAction` is admin-only; only the admin members page and the leave/transfer dialog show addresses. A page that lists emails checks the role itself, because its layout does not re-run on navigation.
- **Layout Invalidation on Membership Changes**: All membership and visibility mutations must call `revalidatePath` with `"layout"` across affected route hierarchies (`revalidatePath("/[workspaceId]", "layout")`, `revalidatePath("/dashboard", "layout")`).

---

### Codebase Consistency & Import Conventions (Binding)

All TypeScript/React source files MUST strictly follow these ordering and naming rules:

1. **Import Order (Top → Bottom)**:
    - **Group 1: External Libraries**: `react` / `react-dom` first, followed by third-party packages alphabetically (`@prisma/*`, `bcryptjs`, `next/*`, `zod`, etc.).
    - **Group 2: Absolute Imports**: Project aliases (`@/...`) sorted alphabetically.
    - **Group 3: Relative Imports**: Parent directories (`../`) before same-directory (`./`), sorted alphabetically.
    - **Group 4: Side-Effect Imports**: CSS styles (`./globals.css`), `server-only`, polyfills always last.
    - Leave **exactly one blank line** between each import group.
    - Sort imports **alphabetically** within each group.
    - Group React hooks together in the React import.
    - Prefer named imports over default imports where available.
    - Avoid deep relative paths; prefer project aliases (`@/...`).
    - Use `import type` for TypeScript-only imports.

2. **Naming & Props Conventions**:
    - Props interfaces/types MUST be named consistently as `<ComponentName>Props` (e.g., `WorkspaceCardProps`, `UserDropdownProps`).
    - File and folder names MUST strictly use `kebab-case`.
    - Components, interfaces, and types MUST strictly use `PascalCase`.
    - Maintain naming consistency across component, file, folder, interface, type, and export names.

### Database Client Singleton Convention (Binding)

- **Single Canonical Client (`db`)**: Always import `db` from `@/lib/db` (`import { db } from "@/lib/db"`).
- **No Duplicate Connection Pools**: Never create secondary `PrismaClient` instances or raw unextended clients. The singleton `db` client in `@/lib/db` manages connection pooling via `@prisma/adapter-pg` and `pg.Pool` (or `prisma://` Accelerate URL) with lazy singleton instantiation.
- **Auth.js Compatibility**: `@auth/prisma-adapter` natively accepts the extended `db` client (`PrismaAdapter(db)`).

### TypeScript & End-to-End Type Safety (Binding)

- **Zero Unsafe Assertions**: Never use `as Type`, `as unknown as`, or non-null assertions `!` to bypass type safety.
- **Runtime Validation First**: Parse unvalidated input (`FormData`, URL search params, request bodies) with Zod schemas (`schema.safeParse(Object.fromEntries(formData.entries()))`) before using data.
- **Discriminated Unions**: All Server Actions and asynchronous procedures must return strictly discriminated unions (`{ success: true, data: ... } | { success: false, error: string }`) to prevent `!` and `as` in client components.
- **DOM Event Narrowing**: Use `event.target instanceof Node` and `e.currentTarget` instead of `event.target as Node` / `as HTMLInputElement`.
- **NextAuth Augmentations**: Extend `Session`, `User`, and `JWT` interfaces in `src/types/next-auth.d.ts` rather than casting `(token.id as string)`.

---

### Workflow Rules

- **Always Read Skills**: Before executing complex tool workflows (like Git operations), you MUST check the `Available skills` list and read the corresponding `SKILL.md` file. You are bound by the instructions within those skills.

---

### Multi-Session Document Concurrency & Read-Only Lock Convention (Binding)

- **Single Active Editor per Account**: A user cannot edit the same document simultaneously from multiple sessions (tabs, windows, or devices) using the same account.
- **Real-Time Read-Only Mode**: When a second session opens a document already active in another tab for that user, it is automatically placed into Read-Only Mode (`editor.setEditable(false)`, disabled title input, disabled toolbar) while continuing to receive live CRDT updates.
- **Session Takeover Protocol**: Read-only sessions display `<ReadOnlyBanner>` allowing the user to click "Take Over Editing", which updates awareness timestamps, promoting that session to active editor and cleanly demoting earlier sessions to read-only.
- **Autosave Suppression**: Secondary/read-only sessions must NEVER trigger autosaves or write to the database.
- **The First Sync Counts as an Edit.** Content that arrives before a tab's first sync is content the stored copy lacks, so `useDocumentCollab` saves it; only later updates from the room are left to their authors.
- **Arbitration Is A Pure Function**: Which tab edits, and the read-only reason, come from `resolveEditingSession` (`src/features/document/lib/editing-session.ts`). `taken_over` means the editing tab took over after this tab opened; a tab that opens while another is editing is `another_session`. Change the rules there, with a unit test, not inline in the hook.
- **Seed Hook State With Constants**: Never seed `useState` from the WebSocket provider (null on the server, set in the browser); it breaks hydration.

### Kanban Drag-and-Drop Conventions (Binding)

- **The Preview Is the Promise.** The task lands exactly where its ghost was shown: the drop index comes from the same `arrayMove` the sortable strategy previews with, and a cross-column move happens in `onDragOver`, mid-drag, so the ghost and the column outline are in the target column. A drag that ends where it started writes nothing.
- **Overlap Picks the Column.** Target selection lives in `columnOverlapCollision` and arrow-key movement in `boardKeyboardCoordinates` (`src/features/task/lib/board-dnd.ts`); extend those rather than swapping in a built-in strategy. Each `SortableContext` has `id={status}`, which is how a card is tied to its column.
- **Keys and Ids.** Space picks a card up and Enter opens it. `DndContext` gets a stable `useId()` so its `aria-describedby` ids match across hydration.

### Debouncing & Editor Rendering (Binding)

- **Debounce Through `src/hooks/`.** Use `useDebouncedValue` / `useDebouncedCallback` (with `flushOnUnmount` for writes the user expects to land). A control that repeats a write (the priority badge) updates its label per click and saves the final target value once.
- **The Editor Re-Renders on Selected State Only.** `useEditor` runs with `shouldRerenderOnTransaction: false`; anything that shows editor state reads it through `useEditorState` with a selector (toolbar and bubble menu share `selectFormatState`).
- **Document Content Is Merged, Never Replaced.** Anything that writes `Document.content` goes through `withLockedDocument` (row lock) and the pure functions in `src/features/document/lib/document-state.ts`. Never write a client's state straight to the column, and never overwrite stored content that does not decode.
- **The Title Lives In The Y.Doc.** `readDocumentTitle` / `writeDocumentTitle` (`src/features/document/lib/document-title.ts`, root map `meta`); `Document.title` is the copy that lists and metadata read, and the title until the first rename. Never seed the map from `Document.title`, never send a title with a save, and rename on the server only through `updateDocumentAction`, which changes both.
- **Save Failures Have Codes.** `saveDocumentAction` answers with a `SaveFailure`: `deleted` and `forbidden` lock the editor, `rejected` is not retried until the next edit, the rest are retried. A request that throws without a connection is `offline`, not `failed`.
- **Typed Addresses Go Through `editor-urls.ts`.** Links use `applyLink` (`normalizeLinkUrl`) and image addresses `normalizeImageUrl`; never pass typed text to `setLink` / `setImage`. A failed image upload inserts nothing: never fall back to a data URL.
- **Autosave Is Single-Flight.** `performSave` joins an in-flight save, clears the dirty flag only if no edit arrived during it, and flushes on unmount and on page hide. On unmount it uses `saveUntilClean` (`src/features/document/lib/save-until-clean.ts`): joining an in-flight save alone would drop edits typed during it, since no interval runs after unmount.
- **`SiteHeader` Needs The Inbox Provider.** A layout that renders `SiteHeader` must wrap it in `NotificationInboxProvider` (`src/features/notification/components/notification-inbox-provider.tsx`); a signed-in header renders the bell, which throws without the store.
- **One Refresher per Page.** The header bell owns the notification stream (`useNotificationStream`) and refreshes the router (debounced); the activity feed reads the shared notification store and opens no stream of its own. An unprompted refresh must first pass `canReachServer()` and be retried through `useRetrier` (`src/hooks/use-retrier.ts`): when the fetch behind `router.refresh()` fails, this Next version navigates the whole page away and typed text is lost.

### State Management (Zustand) (Binding)

- **What Belongs in a Store**: client state that several components share or that has outgrown prop drilling: the optimistic Kanban board and its dialogs, the notification inbox, the header's open panel. Stores live next to their feature in `src/features/<feature>/stores/` (`<name>-store.ts` plus `<name>-store-provider.tsx`); a store shared across features lives in `src/stores/`.
- **What Does Not**: server data (Server Components and Server Actions own it; a store may hold an optimistic copy seeded from the server, never a fetch cache), the Yjs document and awareness (Yjs owns them), theme state (`ThemeProvider` uses `useSyncExternalStore` on purpose), chat (the chat hook owns its room), and state used by one component or one parent and its children (`useState`).
- **SSR-Safe Pattern**: a store seeded from server-rendered props is created with `createStore` (`zustand/vanilla`) inside a provider (`useState(() => createXStore(seed))`) and read through a context hook, never as a module-level singleton, which would share state between requests. Re-seeding after `router.refresh()` happens in an effect in the provider, never by writing to the store during render. A plain module store (`create`) is acceptable only for purely client-side UI state that is `null`/constant on the server and the first client render and is written only from event handlers and effects (`useShellUiStore`). It survives client-side navigation and sign-out, so state that belongs to a mounted component is cleared when that component unmounts (`useShellPanel` does this).
- **Hydration**: initial state must equal what the server rendered. Seed status flags to constants (`"connecting"`), never from `EventSource`, `window` or `localStorage`. `persist` is not used; if a preference must survive reloads later, add it with `skipHydration` and rehydrate in an effect.
- **Selectors and Actions**: components subscribe with selectors (`useBoardStore((s) => s.searchQuery)`); a selector must return a stable reference (derive filtered or sliced arrays with `useMemo`, or use `useShallow` for a picked object). Actions live inside the store; handlers that need the latest state on demand read `store.getState()` instead of subscribing. No `as` or `!` in store code. `devtools` is enabled only when `NODE_ENV === "development"`.
- **Kanban and Notification Rules Still Hold**: a drag that ends where it started writes nothing; a failed move calls `restorePlacement` and toasts. Exactly one `useNotificationStream` (the header bell's) runs per page and owns the one refresher.

### Realtime Chat & Notification Conventions (Binding)

- **PostgreSQL Is the Source of Truth for Chat**: A chat message MUST be persisted by `sendMessageAction` _before_ it is appended to the shared `Y.Array`. The CRDT room (`chat:<workspaceId>`) is a fan-out channel, never the system of record. Clients de-duplicate by database id so the server-rendered history and the CRDT replay converge. The sender makes that id (`createMessageId`) and every retry reuses it; the action answers a duplicate id with the stored row and no second notification. Never retry a send under a new id.
- **One Collaboration Server**: Chat and documents share the standalone Yjs WebSocket server and the `NEXT_PUBLIC_COLLAB_WS_URL` variable. Do NOT introduce a second realtime transport or a bespoke JSON WebSocket protocol.
- **Analytics Filters Live In The URL**: analytics state the server reads (range, assignee, priority) is a search param parsed by `analyticsSearchParamsSchema` (unknown values fall back, never throw); build every analytics link with `analyticsHref` so filters survive. A new filter must say which numbers it does not apply to.
- **Presence Is Awareness Only**: the workspace presence room (`collabRooms.presence`) never holds document state, so its tickets are read-only for every role, and the server binds each connection to one awareness client id carrying its own user's presence (`createAwarenessGuard` in `server/src/services/collab-auth.ts`; it guards chat and document rooms too, by `user.id`, because tabs of one browser echo each other's awareness and an echoed entry would outlive its tab). Parse every awareness entry (`presenceStateSchema`) and list only workspace members (`presenceRoster`); never trust a name or image from awareness. A user's status is stored on `User.status` and rendered from the database; the presence hook only republishes it. New statuses need the Prisma `UserStatus` enum, `USER_STATUSES` (a test checks they match), a label and a badge shape that is not colour alone.
- **Every Room Needs A Ticket**: Build room names only with `collabRooms` (`src/lib/collab-rooms.ts`). A page that opens a room gets a ticket from `getCollabTicketAction` and passes it to its hook, which sets it as the provider's `token` param and calls `useCollabTicketRenewal` (or `startTicketRenewal` inside its own effect). A new room kind means a new `collabTargetSchema` variant with its own access check. The ticket format lives twice, signed in `src/lib/collab-token.ts` and verified in `server/src/services/collab-auth.ts`: change both together. Both read `COLLAB_SECRET` (required in production, a fixed dev value otherwise). Read-only sockets are filtered by an allowlist (`isReadOnlyMessage`, lib0-decoded); never switch it to a denylist or a raw byte check. Guests must also get a read-only UI (`canEdit` on the document editor), not just a server that drops their writes.
- **Live Access Expires**: a socket or event stream may go at most `liveAccessTtlSeconds()` (`src/lib/live-access.ts`, five minutes) without a new access check; `joinRoom` closes a socket at its ticket's expiry (code 4401) and `createSseResponse` ends a stream with `renew`. Never extend a connection without re-checking membership on the server. In `startTicketRenewal` only an explicit refusal ends access: a failed request must retry, and must not lock the editor or drop unsaved text. Time renewals by `lifetimeMs`, never by comparing a server time with the browser's clock. UI and docs must not say live access ends "immediately". Tests shorten the lifetime with `LIVE_ACCESS_TEST_TTL_SECONDS` (ignored in production; it cannot lengthen it).
- **Notifications Are Best-Effort**: All notification emission goes through `notify()` in `src/features/notification/lib/notify.ts`, which writes one row per recipient and then publishes to `notificationBus`. `notify()` logs and swallows its own failures — a notification problem must NEVER fail the mutation that triggered it, so never wrap a mutation's success path in its error handling.
- **Mentions Resolve Exact Before Alias**: `resolveMentionedUserIds` checks names and email handles (longest first) before first-name aliases, and drops any handle two members share; callers leave the author out of the candidates. Keep that order; a wrong-person notification is worse than none.
- **Never Notify the Actor**: Every trigger must exclude the user who caused it, via `excludeUserIds` or an explicit `recipientIds` list.
- **Workspace Events Go Through `recordActivity`**: every action that should appear in the team activity stream calls `recordActivity()` (`src/features/activity/lib/record-activity.ts`) after its write succeeds; like `notify()`, it swallows its own failures. A new kind needs a value in the Prisma `ActivityKind` enum, in `ACTIVITY_KINDS` (`src/schemas/activity.ts`, a test checks they match), an icon and a sentence in `describeActivity`. Streams keyed by something other than the user re-check access on every heartbeat (`getWorkspaceRoleForUser`, session-free) and must clean up in `cancel` as well as on abort.
- **Task Notifications Are Centralized**: Every task write path (create, update, move/drag) MUST emit through `notifyTaskChange()` in `src/features/task/lib/notify-task-change.ts` so a task reaching `DONE` or landing on someone's plate is announced (and recorded as activity) identically regardless of entry point.
- **SSE Recipients Come From the Session**: `/api/notifications/stream` MUST derive the recipient from `auth()`, never from a query parameter or header. Build every SSE route on `createSseResponse` (`src/lib/sse-stream.ts`): it sends the opening frame, heartbeats, and runs one teardown on abort, cancel, a failed write, or `channel.close()`. Never hand-roll a `ReadableStream` for SSE. A stream has no replay, so every route passes `catchUp`, which sends the current state on each connection; live frames wait for it, and if it fails the stream closes so the client asks again. It runs after the response has started, so its query takes the user id instead of calling `auth()`.
- **Realtime State Must Not Break Hydration**: Client hooks that create a provider only in the browser MUST seed their connection status to a constant (e.g. `"connecting"`) rather than deriving it from the provider. Deriving it produces a server/client mismatch that makes React discard and re-render the tree, which silently drops in-flight user input. See `useWorkspaceChat`.

### Uploads, Chat Files & Read Receipts (Binding)

- **One Storage Module**: Every read, write and delete under `storage/uploads` goes through `src/lib/upload-storage.ts` (`saveUpload`, `readUpload`, `deleteUpload`, `deleteUploadFolder`, `resolveUploadPath`), which rejects path segments that could escape the upload root. Do not call `fs` on upload paths from a feature.
- **Uploads Ride Server Actions**: `serverActions.bodySizeLimit` in `next.config.ts` is 9 MB, sized for the 8 MB chat cap plus multipart overhead. Raise it with any larger cap, or the action fails before your code runs.
- **Chat Files Are Private**: Files live at `chat/<workspaceId>/<uuid>.<ext>`; `deleteWorkspaceAction` removes that folder after the workspace row. `/api/uploads/[...path]` serves a `chat/` path only to a signed-in caller with a role in the workspace of the message row whose `attachmentUrl` matches (401 signed out, 404 otherwise). Never link a chat file through `next/image` optimisation (it fetches without the session); use `unoptimized`. Only `profiles` and `documents` are public (`PUBLIC_FOLDERS` in the route, exactly `<folder>/<file>`); a new upload folder is a 404 until the route serves it deliberately. Every upload response carries `nosniff` and `Content-Security-Policy: sandbox`, because it is user content on the app origin. Uploads take their stored extension from a server-side allow-list and check the bytes with `sniffAttachment`, never trusting `file.name` or `file.type` alone.
- **One Allow-List, Checked Twice**: Allowed extensions, content types and the size cap live only in `CHAT_ATTACHMENT_KINDS` / `CHAT_ATTACHMENT_MAX_BYTES` (`src/schemas/chat.ts`). The composer and `sendMessageAction` share `chatAttachmentSchema`; the server then checks the bytes with `sniffAttachment` and stores the allow-list's content type, never the browser's. Do not add SVG or HTML: chat files are served from the app origin.
- **Persist, Then Fan Out — Files Too**: The file is saved, then the `Message` row is written (deleting the file if the row fails), then the client appends to the `Y.Array`. A message may be attachment-only.
- **CRDT Payloads Are Parsed**: Anything read from the chat room (`messages` array, `receipts` map) is parsed with `chatBroadcastSchema` / `chatReadReceiptSchema`; an entry that does not parse is dropped. Any client can write to the room.
- **Read Cursors Name a Message, Not a Time**: `markChatReadAction` takes a `messageId`, uses that message's `createdAt`, and only moves the cursor forward (a conditional `updateMany`; on a first read it creates the row and, if a concurrent read created it first (P2002), advances it again). A failed receipt clears `lastRequestedRef` so it is asked for again. It is written only while the tab is visible and the log is scrolled to the newest message, debounced by `READ_RECEIPT_DEBOUNCE_MS`. The persisted result is then set on the room's `receipts` `Y.Map` under the reader's id. PostgreSQL stays the source of truth; the page seeds receipts from `getChatReadReceipts`.
- **Receipts Are for Members**: Guests do not write cursors (the action refuses them) and are not shown in receipts, as with presence and typing. Never show viewers their own receipt, and do not list an author under their own message.

### Billing, Subscriptions & Stripe Conventions (Binding)

- **Stripe Is the Source of Truth for Entitlement**: The `Subscription` row is a projection of Stripe state, never the origin of it. Plan changes are written through `syncSubscriptionToWorkspace` / `downgradeWorkspaceToFree` from a subscription Stripe returned (the webhook, or the response to an in-place plan change), never by a client-triggered action optimistically flipping a workspace to a paid plan.
- **Never Trust the Return URL**: A Checkout success URL proves nothing. Attribution comes from the `workspaceId` stamped into the session metadata, the subscription metadata, and `client_reference_id`, and the checkout branch re-fetches the subscription from Stripe rather than trusting the session snapshot.
- **Webhooks Verify the Raw Body**: The handler must read `await request.text()` and pass those exact bytes to `stripe.webhooks.constructEventAsync`. Parsing to JSON first invalidates the signature. `api/webhooks` must stay excluded from the `proxy.ts` matcher so Stripe is never redirected to `/login`.
- **Webhook Delivery Is At-Least-Once**: Every event id is claimed in `StripeWebhookEvent` before any work is done; a duplicate returns 200 without re-applying. A handler failure must release the claim and return 500 so Stripe retries.
- **Webhooks Re-Read, Never Trust Order**: Stripe does not deliver events in order. Subscription handlers re-fetch the subscription (`stripe.subscriptions.retrieve`) and write its current state, and skip events for a subscription the workspace has replaced (`isCurrentSubscription` in `src/features/billing/lib/subscription-guards.ts`). Webhook writes go through `syncSubscriptionIfCurrent` (check and write in one statement) and `downgradeWorkspaceToFree` only touches the row of the subscription that ended. Checkout is gated by `checkoutBlockReason` and by asking Stripe for live subscriptions (`isLiveStripeStatus`), and expires the customer's other open Checkout sessions; never start a second subscription while one is live, unpaid or confirming.
- **Entitlement Is Resolved Server-Side, Every Request**: Gate features through `resolveEffectivePlan()` (plan + status), never on `plan === "PRO"` alone, and never on a client-supplied value. A search param that requests a paid capability (e.g. `?range=90d`) must fall back on the server, not merely be hidden in the UI.
- **One Plan Catalog**: Plan names, prices, copy, and per-plan limits live only in `src/features/billing/lib/plans.ts`. UI and entitlement checks both read from it, so a new limit is added in one place. Every paid perk a plan's `features` copy advertises must also be a `PlanPerk` in its `perks` list and be enforced on the server with `planHasPerk`; advertising a perk the server does not gate is a bug.
- **Read Subscription Fields From the Pinned API Version, Not From Memory**: On the version stripe-node pins here (`2026-08-26.dahlia`), the billing period lives on `subscription.items.data[].current_period_end`, and a cancellation booked through the billing portal arrives as a `cancel_at` timestamp with `cancel_at_period_end` still `false`. Both are handled in `sync-subscription.ts`; check the shipped `.d.ts` before trusting an older field name.
- **The Plan Comes From the Price**: `syncSubscriptionToWorkspace` sets `plan` from `planForPriceId(stripePriceId)`; never from what the client asked for. Paid plans are `PRO` and `ENTERPRISE` (`paidPlanSchema`); entitlement for both goes through `resolveEffectivePlan()`.
- **Paying Workspaces Change Plan In Place**: Checkout is only for a Free workspace. Switching Pro ⇄ Enterprise uses `changeSubscriptionPlanAction` and cancellation uses `setCancelAtPeriodEndAction`; both write the row from the subscription Stripe returns, which the webhook later writes again identically. Billing mutations and reads share the `getManagedSubscription()` guard (session, admin role, Stripe config).
- **Never Offer an Action the Server Refuses**: the billing page takes its unpaid and confirming states from `outstandingPayment()` (`lib/outstanding-payment.ts`), which must agree with `checkoutBlockReason`; while it returns a payment, the portal is the main action and no upgrade is shown. `PlanUpsell` needs `canManageBilling`: only admins can open billing settings, so only they get the link.
- **Billing History Is Read Live**: invoices and payments come from Stripe on each visit (`getBillingHistory`); nothing about them is stored locally.
- **Stripe Config Is Optional at Boot**: `src/lib/env.ts` keeps the Stripe variables optional and `getStripeContext()` returns a discriminated union. The app must start, build, and run without billing configured — surfaces degrade with a readable notice instead of throwing.

### Analytics & Charting Conventions (Binding)

- **Charts Read the Design System**: ECharts colors come from `readChartPalette()`, which reads the `--color-paddock-chart-*` tokens (declared in the Paddock `:root` block, each with a dark value) out of the cascade at runtime. Charts sit on a `paddock-night` band, so the chart tokens are tuned for night in both themes and use only lime, paper, neutrals and one blue (`cool`, for a series a second grey would hide) — counts are not people. Never hardcode hex values in a chart option; add a token in `globals.css` first, exactly as with Tailwind classes.
- **ECharts Is Always Dynamically Imported**: The library loads inside `src/features/dashboard/components/echart.tsx` via `import("echarts")` so its payload never reaches routes that draw nothing. Charts are created once per mount; option changes go through `setOption(option, true)`.
- **Every Chart Carries a Text Summary**: Charts render as `role="img"` with an `aria-label` stating the actual numbers, and headline figures are duplicated in server-rendered `<StatTile>`s so the page is useful before (and without) hydration.
- **Time Series Zoom, Every Chart Exports**: a chart with a date axis uses `timeSeriesZoom(palette)` and leaves `SLIDER_SPACE` at the bottom of its grid. Pass `exportable={{ title, csv }}` to `EChart` so the chart gets PNG and CSV buttons; build CSV with `toCsv()` from `chart-export.ts`, which guards against spreadsheet formula injection. A translucent token colour is made with `withAlpha(token, alpha)`, never a literal.
- **A PNG Must Stand Alone**: when a chart's key is HTML beside the canvas, pass `exportable.png` with an option that draws the legend itself. A legend that wraps on a narrow chart needs a `media` entry that moves the grid down.
- **Aggregation Queries Guard Themselves**: `getWorkspaceAnalytics` re-checks membership via `getWorkspaceRole` and returns `null` for non-members, independently of the page's own guard.

### Headless CMS Content (Binding)

- **Strapi v5 REST Is the Source of Truth for Marketing Content**: blog articles, announcements, docs and release notes come from `src/features/cms/`; never hardcode such content. Config is optional at boot: `getCmsContext()` (server-only, over the pure `resolveCmsContext`) returns a discriminated union and pages render `ContentNotice` instead of throwing.
- **One Client**: every CMS call goes through `fetchCollection` / `fetchBySlug` in `lib/cms-client.ts` (token server-side only, `next: { revalidate, tags: ["cms", "cms:<collection>"] }`, Zod-validated envelope, `CmsResult` union with `notConfigured`). New content types add a schema in `schemas/content.ts`, a collection id in `CMS_COLLECTIONS` and a query in `queries/get-content.ts`, and a `cms/schemas/<name>/schema.json` definition.
- **Caching Uses the Pre-Cache-Components Model**: `cacheComponents` is not enabled, so use `fetch` `next.revalidate` / `next.tags` and `revalidateTag`: `"max"` (stale-while-revalidate) for in-app changes, `{ expire: 0 }` in the publish webhook so the next visit is fresh; do not add `use cache` here without enabling it app-wide.
- **Rich Text Is Blocks JSON Rendered by React**: `BlocksRenderer` never injects HTML. Every CMS URL passes `safeLinkUrl` / `safeImageUrl`, which decide "site-relative" by resolving the URL (browsers read `/\evil.com` as `//evil.com`), never by its first characters. CMS widgets on non-CMS pages (`LatestAnnouncement`) stream behind their own `Suspense`, so a slow CMS never holds the page. Do not add `dangerouslySetInnerHTML` for CMS content.
- **Missing Slugs Answer 404, So No `loading.tsx` Above `[slug]`**: a loading file starts the stream as a 200 before `notFound()` can run. The content skeleton lives in the `(content)/(lists)` route group; put new list pages there and never add a loading file at `(content)` or above a `[slug]` page. Lists use `isPageOutOfRange()` / `ContentPageMissing` for a `?page=` past the end.
- **Public Paths Live in `src/lib/routes.ts`**: `publicRoutePrefixes` + `isPublicPath()` cover `/blog`, `/docs`, `/changelog`, `/announcements` and their children. `api/cms` is excluded in the `proxy.ts` matcher so the Strapi webhook is never redirected to `/login`; the route authenticates with `CMS_REVALIDATE_SECRET` (constant-time compare).
- **Content Sections Come From One List**: `CONTENT_SECTIONS` (`lib/content-sections.ts`) drives the section tabs, landing header/footer and menu footer links.
- **E2E Uses a Fixture CMS**: `e2e/fixtures/cms-server.mjs` (port 4103, `E2E_CMS_PORT`) is a second Playwright `webServer`; the config passes `CMS_API_URL` / `CMS_API_TOKEN` / `CMS_REVALIDATE_SECRET` to Next. The app never references the fixture.

### Monitoring & Error Reporting (Binding)

- **Sentry Is Optional.** No DSN means the SDK is never initialised (`src/instrumentation-client.ts`, `src/sentry.server.config.ts`, `src/sentry.edge.config.ts` all guard on it). Never make the app require a DSN or `SENTRY_AUTH_TOKEN`; source-map upload is disabled without the token in `next.config.ts`.
- **Report Unexpected Errors Through `reportError`.** A `catch` that turns an exception into a readable action/route error calls `reportError(label, error, { workspaceId?, extra? })` from `src/lib/report-error.ts` (it logs and captures). Do not import `@sentry/nextjs` in features or add `console.error` in those catches. Expected outcomes (validation, auth refusal, an unconfigured integration) are NOT reported.
- **Boundaries Report Once.** `RouteError` and `global-error.tsx` call `reportBoundaryError`, which skips errors with a `digest` (already captured by `onRequestError`).
- **No PII.** Sentry 11 has no `sendDefaultPii`; use `dataCollection` (`SENTRY_DATA_COLLECTION`). The user is the id only (`SentryScope`); never send an email or name. Do not add request bodies, headers or cookies to events.
- **Config Is Read Through `src/lib/sentry-config.ts`.** `NEXT_PUBLIC_*` values must be spelled out literally in the client file so they are inlined; the parser never throws. `withSentryConfig` is imported from `@sentry/nextjs/config` in this major version.
- **Scrub Before Send.** Every `init` spreads `SENTRY_SCRUB_HOOKS` and lists `sentryScrubIntegration` (`src/lib/sentry-scrub.ts`). The integration works on whole envelopes, so spans and the trace header are covered whatever `traceLifecycle` is; do not rely on `beforeSendTransaction`, which SDK 11 ignores by default. `src/sentry.*.config.test.ts` and `src/instrumentation-client.test.ts` run the real SDK and fail when a secret gets out. Together they redact invite paths, `token`/`code` query values, Web Push endpoints and email addresses in every string. A new secret that can appear in a URL (path segment or query) must be added to its patterns. Session Replay bypasses `beforeEnvelope`, so the same integration also wraps `transport.send` for it and drops any recording it cannot scrub: keep `useCompression: false` and Replay's default input masking (`maskAllInputs`).
- **The Tunnel Uses A Route Handler, Never A Plain Rewrite.** `src/app/sentry-tunnel/route.ts` must stay: without it the plugin falls back to a rewrite that forwards the session cookie to Sentry and relays to any Sentry project.
- **The Tunnel Path Is Excluded From `proxy.ts`.** If `tunnelRoute` changes, change the matcher too. `/sentry-test` and `/api/sentry-test` are development-only and 404 in production.

### Offline, Install & Service Worker (Binding)

- **`public/sw.js` Is Hand-Written and Served As Is**: no imports, no build step. Names it shares with the app are repeated from `src/features/pwa/lib/constants.ts`; `service-worker.test.ts` runs the real file and fails when they differ. Bump `VERSION` when the shape of a cache changes. Push handlers live only in `public/sw-push.js`.
- **It Runs in Production Builds Only**, or in `next dev` with `NEXT_PUBLIC_PWA_DEV="true"` (registered as `/sw.js?dev=1`, which never caches build assets). Playwright blocks service workers except in `e2e/pwa.spec.ts`.
- **Saved Pages Belong to One Sign-In**: `auth.ts` gives each sign-in a random `sessionId`, `proxy.ts` puts it on private pages (`x-converge-session`; `none` on the sign-in pages), and the worker stores a page only for that id and wipes everything when another id or `none` answers. Only that header changes who is current; a message from a tab never does, because the tab may be older than the sign-in. Our own 401/403/404/410 or a redirect deletes the copy, and the workspace's copies when it led to `/unauthorized`. A signed-out id is retired and never stores again. Do not store a page without the header, and do not weaken these checks to fix a caching bug.
- **Every Sign-Out Button Is a `LogoutForm`** (`src/features/auth/components/logout-form.tsx`): it wipes saved pages and the push subscription before `logoutAction()`. Never call `logoutAction` directly. `/login` and `/register` render `<PwaSignedOut />`; do not put it on a page signed-in people can open (`/reset-password`, `/verify-email`).
- **Saving Is an Allow-List**: `isSavablePath` in `sw.js` (dashboard, profile, workspace pages except billing and single documents). **Never add `/documents/<id>`**: the editor starts from the text in the page and autosaves, so an old copy would overwrite newer work. Never save `/api/*`, invites, resets or anything with a secret in its URL.
- **RSC Requests Are Not Handled**: offline they fail, Next.js falls back to a full navigation, and the worker answers that. Do not turn on `experimental.useOffline`: it would hold the navigation instead.
- **New Tasks Have One Write Path**: `createTaskForUser()` (`src/features/task/lib/create-task.ts`), used by `createTaskAction` and `POST /api/sync/tasks`. `Task.clientKey` is unique and makes a repeat harmless; keep the key when the same text is sent again, and take a new one when it changed.
- **Only the Worker Replays the Outbox**, one pass at a time. Online, `requestReplay()` messages it directly; registering a Background Sync tag the browser is backing off from sends nothing for minutes. It removes an entry only on our own JSON success and refuses it only on `INVALID`/`FORBIDDEN` or after 10 `FAILED` answers. A refused task is never deleted: it stays on the board and the dashboard with Retry and Discard; signed-out and wrong-account entries wait, everything else is retried. Entries carry their author's id, which the route compares with the session.
- **Cookie-Authenticated Route Handlers That Write Check the Origin** with `isSameOriginRequest()` (`src/lib/same-origin.ts`); Server Actions get this from Next.js. `api/sync` and `api/push` are excluded from the `proxy.ts` matcher so they can answer 401 instead of a redirect; each does its own auth.
- **An Action Called From a Page That Works Offline Goes Through `settleAction()`** (`src/features/pwa/lib/action-failure.ts`), or a lost connection ends in the error boundary.

### Web Push (Binding)

- **Push lives in `src/features/push/`.** `notify()` is the only caller of `queuePush()`; do not send pushes from features. Delivery runs in `after()`, is best effort, and removes subscriptions the push service answers 404/410 for.
- **Endpoints are SSRF input.** The server POSTs to them, so every write goes through `pushSubscriptionSchema` (https and an allowlist of push-service hosts). Extend `PUSH_SERVICE_HOSTS`, never bypass it.
- **A subscription belongs to one account.** Re-registering an endpoint moves it, only with the same keys. Every "Log out" control awaits `unsubscribeOnSignOut()` before `logoutAction()` (through `LogoutForm`); the header bell drops a subscription the signed-in account does not own, and rows not seen for 30 days (the session lifetime) are not sent to. Signing out and the sign-in pages also close notifications already on screen, whether or not push is still on.
- **`pushManager.subscribe()` always gets a time limit** (20 s): it never settles while the browser's push service is unreachable, and it runs under a lock that other tabs and the worker wait for.

### Server & Monorepo Build Isolation Convention (Binding)

- **Standalone `server/` Directory**: The Node.js Express collaboration server lives in `server/` with its own `package.json` and `tsconfig.json`.
- **Root `tsconfig.json` Exclusion**: The root `tsconfig.json` MUST exclude `"server"` so Next.js / Vercel builds do not attempt to typecheck Express/Helmet/CORS dependencies from the root Next.js build environment.

---

### Account Recovery & Email Links (Binding)

- **Reset Tokens Are Hashed and Namespaced**: password reset tokens live in `VerificationToken` with identifier `password-reset:<email>` and the SHA-256 of the emailed token; only `src/features/auth/lib/password-reset-tokens.ts` reads or writes them. Redemption claims the token with a conditional delete in the same transaction that sets the password.
- **Emails Are Lower Case, Lookups Go Through `findUserByEmail`**: every schema that takes an address uses `emailSchema` (`src/schemas/auth.ts`). Find an account with `findUserByEmail` / `isEmailTaken` (`src/features/auth/lib/find-user.ts`), never `db.user.findUnique({ where: { email } })`: accounts that differ only by letter case may be left from before the rule. Pass it the address as typed, and issue tokens for and send mail to the returned user's own `email`. Prisma's `mode: "insensitive"` is an ILIKE, so `_` in an address is a wildcard; compare the results in code.
- **No Account Enumeration**: the forgot-password action answers the same way for unknown addresses, during the cooldown, and on success.
- **Email Links Come From `APP_URL`**: `getAppUrl()` prefers `APP_URL` over the `Host` header, and in production it never reads the `Host` header (falls back to `VERCEL_URL`, else throws). Set it in every deployed environment.
- **One Membership Per Person And Workspace**: `WorkspaceMember` is unique on (`workspaceId`, `userId`). Checking for a membership before creating one is not enough, since two joins can run at once: also treat `isDuplicateMembership(error)` (`src/features/workspace/lib/duplicate-membership.ts`) from the insert as "already a member".
- **Task Assignees Must Belong To The Workspace**: `Task.assigneeId` points at a `WorkspaceMember` row, and the foreign key accepts any workspace's member. Every action that writes an assignee checks it with `isWorkspaceMember()` (`src/features/task/lib/assignee.ts`) first.
- **Return Paths Go Through `safeReturnPath`**: `callbackUrl` is attacker-controlled. Read it only with `safeReturnPath` and add it to a link only with `withReturnPath` (`src/lib/return-path.ts`), which refuse anything but a path on this site (`//host`, `/\host`, encoded and dot-segment forms). Every link between `/login`, `/register` and `/verify-email`, and every verification email, must carry it, or an invited newcomer loses the invitation.
- **The GUEST Role Is Not A Membership**: visitors to a public workspace also get `GUEST` from `getWorkspaceRole`. To decide between "Join" and "Leave", or to word a refusal, look for the caller in `workspace.members`; a guest member cannot join their way to Member.
- **A Due Date Is a Calendar Day**: `Task.dueDate` is stored as UTC midnight. Format, parse and compare it only through `src/lib/due-date.ts` (never `toLocaleDateString()` or `Date.now()`), and take the viewer's day from `useViewerToday()`, which is null until hydration because the server does not know the viewer's zone.
- **Dev-Only Links Stay Dev-Only**: verification and reset links reach the browser only through `devOnlyLink` (`src/features/auth/lib/dev-link.ts`), i.e. only when `NODE_ENV !== "production"`, regardless of SMTP configuration. Production needs `EMAIL_SERVER_HOST`: `email.ts` throws instead of falling back to Ethereal.

### Kanban Columns (Binding)

- **`COLUMN_ORDER` Is the Board**: Backlog, To Do, In Progress, Review, Completed. Status labels, select options, pills and chart ordering read from `TASK_STATUS_LABELS` / `COLUMN_ORDER` (`src/features/task/types.ts`); `DONE` is the completion state that notifications and analytics key on.
- **`completedAt` Follows `status`**: every write that sets `Task.status` also sets `completedAt: completedAtFor(status, previousCompletedAt)` (`src/features/task/lib/completed-at.ts`), including seeds. Date completions by it, never by `updatedAt`.

### Local Testing

- **The Dev Server Must Restart After a Schema Change**: `@prisma/client` is loaded once per process, so after `prisma migrate dev` (or `db push`) + `prisma generate` a running `next dev` rejects new enum values until restarted.
- **E2E on Another Port**: `E2E_PORT=3001 npm run test:e2e` targets a server on that port. The collab server also reads `PORT`, so a custom port is passed to `next dev --port`, never through `PORT`.

### Unit Testing (Binding)

- **Jest, Colocated.** Unit tests use Jest through `next/jest` (`jest.config.mjs`) and live next to the code as `<file>.test.ts(x)` under `src/`. Playwright specs stay in `e2e/`; Jest never looks there, in `server/`, `.next/` or `.claude/`. Shared helpers are in `src/test/` (`mock-db.ts`, `mock-auth.ts`, `factories.ts`).
- **Commands.** `npm test` (once), `npm run test:watch`, `npm run test:coverage` (writes `coverage/lcov.info`; CI calls these names, do not rename them). Install test packages with `--legacy-peer-deps`.
- **Threshold.** `coverageThreshold` is 80% for statements, branches, functions and lines over `collectCoverageFrom`. A new file under `src/lib`, `src/schemas`, `src/hooks`, `src/stores`, a feature's `lib/`, `stores/`, `hooks/`, `schemas`, or a Paddock/layout logic module gets a test in the same change. Never add an exclusion to reach the number: an exclusion needs a comment saying why the file is integration-shaped, and Server Actions, queries, routes and feature components stay out of the globs because they need a real database and Next runtime. Playwright covers many of them, not all (the Stripe webhook route has no test), so a change there needs its own e2e test.
- **What a test must assert.** Behaviour: edge cases, error paths and security-relevant logic (formula-injection guarding, token hashing, path-escape guards, file sniffing, RBAC, entitlement, open-redirect guards). No assertion-free tests and no snapshot dumps. Debounce and timers use fake timers; dates assume `TZ=UTC` (set by `jest.global-setup.mjs`); a test about other zones opts into `jest.timezone-environment.mjs` and calls `setTimeZone(zone)`.
- **The Collab Server Is Tested From `src/`.** `src/features/collab/collab-server.test.ts` drives `joinRoom` (`server/src/services/ws-service.ts`) through fake sockets; `jest.config.mjs` maps that server's `.js` import names to its TypeScript files.
- **Boundaries Are Mocked, Not Reached.** No test touches the database, network or `.env`. Use `jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"))` and the `mock-auth` equivalent; module-level env (`@/lib/env`) is mocked with an empty object that the test fills. Prefer typed helpers to casts in tests; where a library type cannot be built (dnd-kit's sensor context), keep the single cast inside one documented helper.
- **Environment.** Pure modules run in node; a hook or component test opts into jsdom with a `@jest-environment jsdom` docblock. ESM-only packages (`lowlight` and its deps) are transformed via `ESM_ONLY_PACKAGES` in `jest.config.mjs`; add to it when a new ESM-only import fails with "Must use import to load ES Module".

### Dependency Hygiene (Binding)

- **Install With `--legacy-peer-deps`**: Tiptap's strict `@tiptap/core` peer range means a plain `npm install` fails. Every install in this repo uses `--legacy-peer-deps`.
- **Peer Dependencies Must Be Explicit**: `--legacy-peer-deps` prunes hoisted peers that nothing declares directly. `y-prosemirror` and `highlight.js` were silently removed by an unrelated install and broke the document editor build, so both are now explicit `dependencies`. If an install reports "removed N packages", check the lockfile diff before moving on.

### API Design & Refactoring Instructions

- **Document API Payload Refactoring (Pending)**: In future refactors, update document-related schemas (e.g., `updateDocumentSchema`, `deleteDocumentSchema`, `saveDocumentStateSchema`) to only require the `documentId` (renaming the ambiguous `id` field to `documentId`) and remove `workspaceId` from the client payload. The server should fetch the document by `documentId` to determine its `workspaceId` and verify permissions dynamically. This simplifies the API payload and prevents the client from ever sending mismatched IDs.

### CI/CD & Docker (Binding)

- **CI installs with `npm ci --legacy-peer-deps`**; the collab server (`server/`) uses plain `npm ci`. Workflows: `.github/workflows/ci.yml`, `cd.yml`; full reference in `docs/ci-cd.md`.
- **CD Ships Only What CI Passed**: `cd.yml` runs on `workflow_run` of `CI` (push to `main`, conclusion `success`) and builds `workflow_run.head_sha`. Secrets never go into a remote command line (pipe them to `--password-stdin` or similar), and SSH never trusts an unpinned host key: `DEPLOY_KNOWN_HOSTS` is required to deploy.
- **New required env vars go in three places**: the `env` block of `ci.yml`, the builder stage of `Dockerfile` (`src/lib/env.ts` has no skip switch, so build needs placeholders) and `docker-compose.yml`. Optional integrations (Stripe, OAuth, SMTP, Sentry) stay unconfigured in CI.
- **CI contract with Jest**: `npm test` runs unit tests and `npm run test:coverage` writes `coverage/lcov.info`, which the Sonar job consumes (`sonar-project.properties`). Keep both.
- **`NEXT_PUBLIC_*` are Docker build args** (inlined at build), never runtime env. `next.config.ts` keeps `output: "standalone"` for every build except Vercel's (`process.env.VERCEL`), whose adapter fails with standalone output.
- **A new `NEXT_PUBLIC_*` variable gets an `ARG`/`ENV` pair in the Dockerfile `builder` stage, a `build-args` line in `cd.yml` and in `docker-compose.yml`.** Without them it is silently undefined in every image (as `NEXT_PUBLIC_SENTRY_DSN` was).
- **`APP_URL` is required wherever the app runs with `NODE_ENV=production`** (compose enforces it with `:?`); `getAppUrl()` throws without it.
- **Uploads need a volume**: `storage/` is written at runtime; mount `/app/storage`. Containers set `AUTH_TRUST_HOST=true` (Auth.js `UntrustedHost`).
- **Schema sync is `prisma migrate deploy`** in CI, the compose `migrate` service and deploy. Every `schema.prisma` change ships with a migration (`prisma migrate dev --name <change>`); CI's "Check migrations match schema.prisma" step (`prisma migrate diff --from-config-datasource --to-schema ... --exit-code`) fails otherwise. Review generated SQL for column drops: a type change Prisma renders as drop-and-add loses data (the `20261218090000_sync_schema` migration converts `Task.status` in place instead). The Prisma CLI connects through `DIRECT_URL` when set, else `DATABASE_URL` (`prisma.config.ts`), because migrations break behind a transaction pooler. Databases first created with `db push` are baselined only after a clean drift check; steps in `docs/ci-cd.md`.
- **Sonar and deploy skip cleanly** when `SONAR_TOKEN` / `DEPLOY_*` are not set; keep that behaviour. The deploy job has never been run against a real host.
