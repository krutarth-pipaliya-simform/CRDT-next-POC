# CRDT Next.js POC

An enterprise-grade collaborative SaaS workspace built with Next.js 16 and React 19.

## Project Tooling & Architecture

- **Framework**: Next.js 16.3.1 (App Router), React 19
- **Language**: TypeScript (Strict Mode)
- **Styling**: Tailwind CSS v4 with the custom "Presence First" design system (see below)
- **Database**: PostgreSQL with Prisma ORM
- **Billing**: Stripe Checkout + Billing Portal, verified webhooks at `/api/webhooks/stripe`
- **Client State**: Zustand (`zustand`) for genuinely shared client state only: the Kanban board, the notification inbox and the header panels. Server data stays with Server Components and Server Actions; the Yjs document stays in Yjs.
- **Charts**: Apache ECharts, dynamically imported on the analytics route only
- **Typography**: Schibsted Grotesk for product chrome, Newsreader for the document canvas, Geist Mono for data
- **Authentication**: NextAuth v5 (Auth.js) supporting Google OAuth & Email/Password Credentials
- **Formatting**: Prettier (4 spaces, enforced via `.prettierrc`)
- **Git Hooks**: Husky & lint-staged (Formats code, checks types on commit, runs build on push)
- **Workflow**: Strict Git Flow (`feature/`, `chore/`, `docs/`, `bugfix/` branch from `develop`)
- **AI Tooling**: Uses custom Antigravity skills (`.agents/skills/`) for automated branch management, UI design, and agent tuning.

## Design System: "Paddock"

Every page of the product is built in Paddock: off-white paper, olive ink, one acid-lime accent, faint contour-line backgrounds, two-voice display headings (Instrument Serif caps over heavy wide Mona Sans caps), notched-corner cards and a hand-drawn scribble. The pages follow the "Converge — every page in the Paddock style" design canvas, one artboard per route. `/design-system/v2` renders every primitive; `/design-system` (v1) is kept as a record of the previous "Presence First" direction, which Paddock replaced.

| Where                                         | What                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app/layout.tsx`                          | Wraps every route (and the toaster) in `<PaddockRoot>`, which attaches the Paddock fonts and turns on the scoped `.paddock-*` classes                                                                                                                                                                |
| `src/components/paddock/`                     | The primitives: Wordmark, DisplayHeading, Tag, buttons, `BackLink`, fields, RadioCardGroup, NotchedCard, ContourBackground, Scribble, WorkspaceTabs, PillTabs, MenuOverlay, avatars, pills, dialog and more                                                                                          |
| `src/components/layout/`                      | The shell: `SiteHeader` (wordmark, workspace switcher, notification bell, avatar, burger + full-screen menu), `WorkspaceNav` (section tabs + the team), `PageHeader` (the contour hero, with an optional `back` link), and `ShellNotice` / `RouteError` (404, 403 and error panels inside the shell) |
| `src/components/layout/workspace-sections.ts` | The one list of workspace sections, shared by the tab bar and the menu                                                                                                                                                                                                                               |
| `src/app/globals.css` (Paddock block)         | `--color-paddock-*` (with dark values), `--font-paddock-*`, `--radius-paddock*`, `--shadow-paddock-*`, runtime-read people and chart colours in `:root`, and the `.paddock-*` devices                                                                                                                |
| `src/hooks/`                                  | `usePrefersReducedMotion`, `useScrollLock`, `useModalDialog` (native `<dialog>` as a controlled modal; a `data-autofocus` field takes first focus), `useCurrentWorkspace`, and `useDebouncedValue` / `useDebouncedCallback` (trailing debounce, with `flush` / `cancel`)                             |

- **Lime is the system.** Primary actions, selection and the focus ring (lime with an ink outline, because lime is about 1.1:1 on paper). Lime is a fill with dark `on-fill` text, or text on the always-dark `night` / `deep` grounds only.
- **People keep their colour.** Four people hues (coral, amber, cyan, violet), hashed from the user id by `paddockPresenceVar()`, appear on avatars, card rails, chat rails and collaborator carets. Statuses, priorities and charts of counts use ink, neutrals and lime instead.
- **Uppercase is CSS.** Tags and display headings are uppercased by `text-transform`; source text stays in sentence case, so screen readers and tests read words.
- **Motion stops on request.** The menu reveal, drifting recent documents, scribbles, marquee and word reveal all stop under `prefers-reduced-motion`, and the marquee has a pause control.
- **Where you are never looks like where you could go.** The current workspace tab is a lime pill (lime is selection) and ignores hover; the hand-drawn scribble only answers hover and focus on the other tabs.
- **Every page has a way out.** Pages below a top-level section carry a `BackLink` to a real parent route (never browser history): the editor back to Documents, a workspace's overview back to All workspaces, and Profile back to the page it was opened from (`/profile?from=…`, validated server-side as a same-origin path in a workspace the caller can still open). Missing pages and errors render inside the shell (`not-found.tsx` / `error.tsx` at the root, `(dashboard)` and `[workspaceId]` levels) with links out.
- **Charts sit on a night band.** Analytics reads `--color-paddock-chart-*` (lime, paper and neutrals) through `readChartPalette(theme)`.

> **Note on tokens read at runtime.** Tailwind v4 only emits an `@theme` variable whose name appears literally in the source. The people and chart palettes are composed or read at runtime (`paddockPresenceVar()`, `readChartPalette()`), so they are declared as plain custom properties in `:root`, outside `@theme`. Any future runtime-read token belongs there too.

## Current State / Implemented Features

1. **Design System & Component Library**
    - Built a robust, centralized design system utilizing Tailwind v4 `@theme` block in `globals.css`.
    - **Strict Styling Convention**: Usage of raw Tailwind colors (e.g. `bg-blue-500`) is prohibited. All UI must be styled using semantic brand tokens (e.g. `bg-brand-accent`). New colors must be added to the design system first.
    - **Light & Dark Themes**: Every colour is a semantic token, so dark mode is a second set of token values rather than a second set of components — no `dark:` variants anywhere in the tree. `src/app/globals.css` defines the light palette in `@theme` and restates only the values under `[data-theme="dark"]`.
    - Base primitives (Button, LinkButton, Input, FormField, Card, Badge, Alert, Dialog, NavTabs, etc.) established in `src/components/ui/`.
    - **Reusable Navigation Primitive (`NavTabs`)**: Extracted a unified, accessible, and fully configurable navigation tabs component (`src/components/ui/nav-tabs.tsx`) serving as the single source of truth for tabbed routing, workspace sections, settings sub-navigation, and dashboard workspace filter bars with automatic `usePathname()` route matching, explicit `activeValue` support, and WAI-ARIA compliance.

2. **Authentication Flow (Frontend & Backend)**
    - Custom `login` and `register` pages carrying the "Presence First" design language.
    - Robust Next.js 16 Server Actions (`loginAction`, `registerAction`) for handling credentials securely.
    - Full email verification flow using Nodemailer, generating secure 24-hour verification tokens. Users cannot log in until their email is verified. The development quick link (`devOnlyLink`, `src/features/auth/lib/dev-link.ts`) is never returned in production, with or without SMTP; production without `EMAIL_SERVER_HOST` refuses to send rather than using the Ethereal test inbox. That includes Vercel previews (they run with `NODE_ENV=production`): without SMTP variables, sign-up there reports that the confirmation email could not be sent, and the reset form gives its usual generic answer while no email goes out.
    - Route protection established via `proxy.ts` (Next.js 16 middleware replacement).
    - Zod validation at both the client layer and server boundaries.
    - Password hashing with `bcryptjs`.

3. **Database (Prisma)**
    - Configured `schema.prisma` for NextAuth integration (User, Account, Session, VerificationToken) alongside the domain models (Workspace, WorkspaceMember, WorkspaceInvitation, Document, Task, Message, Notification) and the billing models (Subscription, StripeWebhookEvent).

4. **User Profile & Account Settings**
    - Comprehensive profile page at `/profile` for users to manage personal details and account preferences.
    - Features Profile Picture Upload (local file storage) supporting JPEG, PNG, and WebP up to 5MB, with image preview before uploading, and removal behind a confirmation dialog.
    - Supports modifying the user's Full Name.
    - Secure Change Password functionality with current password validation. Accounts created through Google or GitHub have no password, so instead of a form that cannot succeed they get **Set a password**: one button that emails a reset link to the signed-in address (taken from the session, never the form), after which they can also sign in by email.
    - Built with Server Actions and Zod validation.

5. **Universal Landing Page & Navigation**
    - Created a universal marketing landing page at `/` accessible by both authenticated and unauthenticated users.
    - Relocated the authenticated Workspace Selector to `/dashboard`.
    - Enhanced the global navigation bar with a responsive `UserDropdown` component for quick access to Profile Settings and Logout.
    - Built a reusable `LinkButton` component in the design system to ensure all links styled as buttons adhere to the project's aesthetic constraints.

6. **Workspace Management & Collaboration (FR-5 to FR-8)**
    - **Workspace Lifecycle (FR-5)**: Full CRUD support to create, update, and permanently delete workspaces via Server Actions and responsive UI.
    - **Workspace Membership & RBAC (FR-4, FR-6)**: Automatic `ADMIN` role assignment for workspace creators, with strict Server Action, data layer, query, and layout RBAC verification.
    - **Role Management (FR-4)**: On `/[workspaceId]/settings/members` an admin changes any other member's role (Admin, Member, Guest) with a select in their row (`updateMemberRoleAction`). Admins cannot change their own role, so a workspace always keeps the admin making the change; demoting another admin is allowed. Changes revalidate the workspace and dashboard layouts, so the new role applies on the next request. Lowering a role also deletes the workspace's unused, unexpired invite links that grant more than the new role, so a link cannot undo the demotion; removing a member deletes all of them (links are not tied to a person). Whoever opens a deleted link reads that it is invalid or no longer exists.
    - **Member Removal & Real-Time Access Revocation (FR-6)**: Workspace Admins can remove existing members from the workspace via an accessible confirmation `<Dialog>` modal, guarded against self-removal. Role badges (`ADMIN`, `MEMBER`) are positioned at the end of the line on every row, and the dialog pattern eliminates row layout shifts (zero CLS). When a user is removed from a private workspace, their access is immediately revoked across all routes (`/[workspaceId]`, `/documents`, etc.), redirecting to the 403 Access Denied page without relying on stale client caches.
    - **Workspace Visibility Settings**: Workspaces can be toggled between **Private** (members only) and **Public** (open access).
    - **Public Workspace Discovery, Search, Pagination & Self-Join**: Public workspaces are discoverable by all users on `/dashboard?tab=public` with real-time keyword search and URL-synchronized pagination. Any authenticated user can view public workspaces as a guest or join with one click, immediately gaining `MEMBER` status and having the workspace pinned to their **"My Workspaces"** dashboard and switcher.
    - **Team Invitations (FR-7)**: Secure invite link generation with tokenized URLs (`/invite/[token]`). The admin picks the role the link grants, Member (default) or Guest (`WorkspaceInvitation.role`); Admin is never granted by a link. The invite page names the role. A Guest who opens a Member link is promoted (the link is used up); a link for less access than the person already has changes nothing, says so, and stays unused.
    - **Invitation Expiration & Single-Use (FR-8)**: 24-hour expiration on invitation links. Accepting claims the link with a conditional update (`usedAt` still null and not expired) inside the transaction that creates the membership, so of two people accepting the same link at once exactly one joins.
    - **Workspace Navigation & Switcher**: Comprehensive top navigation inside workspaces (`WorkspaceNav`) featuring active tab indicators (Overview, Documents, Tasks, Chat, Analytics, Settings) and quick workspace switcher dropdown.
    - **Leave Workspace & Admin Ownership Transfer**:
        - Any regular workspace member (`MEMBER`, `GUEST`) can leave a workspace at any time via an accessible confirmation dialog, immediately revoking their access and removing the workspace from their dashboard and switcher.
        - **Admin Ownership Transfer Guard**: Workspace Admins cannot leave without appointing another active member as the new Admin, unless another Admin stays on, in which case they leave directly. The server action reads the caller's role and the other members, appoints and deletes in one `Serializable` transaction, so two admins leaving at once cannot leave the workspace without one and a just-demoted admin cannot appoint one. Members and Guests can always leave, even a workspace that has no admin.
        - **Sole Member Edge Case Handling**: If an Admin is the sole member of a workspace, they are prevented from leaving and shown a clear validation dialog prompting them to either invite collaborators first or delete the workspace from the Danger Zone.
        - **Cache Invalidation & Redirection**: All affected route hierarchies (`/[workspaceId]`, `/[workspaceId]/settings`, `/dashboard`, with layout scope) are invalidated upon departure and users are cleanly redirected back to `/dashboard`.
    - **E2E Test Suite**: Comprehensive Playwright test coverage (`e2e/workspace.spec.ts`) validating creation, settings management, deletion confirmation, member removal, immediate private workspace access revocation, visibility toggling (private/public), public workspace search & pagination, self-joining, invitation expiration, member workspace leaving, sole admin leave prevention, one of two admins leaving directly, admin ownership transfer leave, a Guest promoted by a Member link, and a lower-role link that changes nothing.

7. **Codebase Consistency & Architectural Hygiene**
    - Standardized 100% of codebase imports across `src/`, `prisma/`, and `e2e/` adhering to strict 4-tier grouping: External Libraries (React first) → Absolute Project Imports (`@/...`) → Relative Imports (`../` before `./`) → Side-Effect Imports (always last).
    - Alphabetical sorting within import groups and unified TypeScript `import type` usage.
    - Normalized all component props interfaces to `<ComponentName>Props` with strict `kebab-case` file naming and `PascalCase` component/type exports.
    - **Unified Database Client Singleton**: Consolidated all database operations across the repository to the canonical `db` client exported from `src/lib/db.ts` (extended with `withAccelerate()` and backed by `@prisma/adapter-pg` with `pg.Pool`), eliminating duplicate connection pools and unextended `rawDb` client instances.
    - **DRY & Reusable Abstractions (Anti-Copy-Paste Protocol)**:
        - Extracted `UserAvatar` (`src/components/ui/user-avatar.tsx`) with centralized initials generation and image fallback logic.
        - Extracted `EmptyState` (`src/components/ui/empty-state.tsx`) and `PageHeader` (`src/components/layout/page-header.tsx`) unifying all workspace and dashboard sub-pages.
        - Extracted `useOutsideClick` (`src/hooks/use-outside-click.ts`) eliminating duplicated DOM event listeners across navigation dropdowns.
        - Extracted `SocialAuthButtons` and `DevVerifyQuickLink` (`src/features/auth/components/`) unifying OAuth sign-in and development verification links across login and registration flows.
        - Unified `WorkspaceCard` (`src/features/workspace/components/workspace-card.tsx`) to support both my-workspaces and public discovery cards seamlessly.
        - Extracted `getAppUrl` (`src/lib/url.ts`) for centralized server-side base URL resolution from request headers.
        - Added dedicated `dry-and-reusability` agent skill (`.agents/skills/dry-and-reusability/SKILL.md`).

8. **Collaborative Document Editor (FR-8, FR-9, FR-10)**
    - **Rich Text Editing Engine (FR-8)**: TipTap v2 over ProseMirror with structured schema support for headings (H1–H4), lists (bullet, ordered, and nested task list / checklist with interactive checkboxes), blockquotes, horizontal rules, inline formatting (bold, italic, underline, strikethrough, inline code, highlight, links), syntax-highlighted code blocks (`lowlight`), and resizable/aligned images.
    - **Interactive UI & Keyboard Navigation**:
        - Fixed formatting toolbar with active state reflection and accessible ARIA roles.
        - Selection-aware floating bubble menu (`EditorBubbleMenu`) for instant inline formatting.
        - Slash Command menu (`/` trigger) supporting keyboard navigation and instant block insertion.
        - Contextual table controls for dynamic row/col insertion, deletion, and header toggling.
        - Live word and character counter in the editor status bar.
    - **Real-Time Multiplayer Collaboration (FR-9)**:
        - Conflict-free collaborative CRDT editing powered by `yjs`, `@tiptap/extension-collaboration`, and `@tiptap/extension-collaboration-cursor`.
        - **Scalable Express 5 Collaboration Server (`server/`)**: Production-ready, modular Express 5 architecture providing:
            - **Layered Architecture**: Encapsulated WebSocket service (`ws-service.ts`), controllers (`health-controller.ts`, `collab-controller.ts`, `info-controller.ts`), and modular routes (`/health`, `/api/collab/stats`, `/`).
            - **Security & Middlewares**: Security headers via `helmet`, configurable CORS via `cors`, structured request logging, and centralized error/404 handling.
            - **Room Tickets**: A WebSocket is accepted only with a ticket the app signed for that room (HMAC-SHA256 over room, user, access and a one-hour expiry, with the `COLLAB_SECRET` both servers share); anything else gets `401` before the upgrade. The app issues tickets in `getCollabTicketAction` (`src/features/collab/`) after the page's own role check, and the browser renews them five minutes before they expire (`useCollabTicketRenewal`). Admins and members get read-write tickets; guests get read-only ones. From a read-only socket the server passes only sync step 1, awareness and awareness queries, decoded with lib0 exactly as y-websocket reads them (so non-canonical encodings cannot slip an update through); guests also get a read-only editor with a "View only" banner. With no ticket the page stays offline instead of retrying a refused socket. `/api/collab/stats` answers only to `Authorization: Bearer <COLLAB_SECRET>`. Without `COLLAB_SECRET` both sides use a fixed development secret; in production both refuse to run. In development the collab server also reads `COLLAB_SECRET` (and nothing else) from `.env`, because `npm run dev` gives it no environment of its own.
            - **Config & Health Probes**: Validated environment configuration via `zod` (`src/config/env.ts`), supporting `/health` diagnostics (uptime, memory, active rooms, connection count) as well as `/health/liveness` and `/health/readiness` probes.
            - **Live CRDT Multiplexing & Observability**: Real-time room multiplexing, sync steps 1/2, awareness broadcasting, and live `/api/collab/stats` room tracking.
            - **Graceful Shutdown**: Intercepts `SIGTERM` / `SIGINT` signals to cleanly drain WebSocket connections and close HTTP servers without data loss.
        - Live Presence Bar displaying active collaborator avatars, deterministic high-contrast user colors, online/offline status, live participant counts, and live remote carets with user name tags.
        - **Multi-Session Document Edit Lock & Read-Only Enforcement**: Prevents simultaneous conflicting edits from multiple tabs or sessions using the same user account. If a document is already open in one session, secondary sessions for that user automatically switch to **Read-Only Mode** (disabling the editor canvas, title input, and formatting toolbar) while continuing to receive live CRDT updates. Includes a prominent `<ReadOnlyBanner>` with an instant **"Take Over Editing"** action and automatic promotion when earlier sessions close.
        - **Document Image Upload & Embedding**: Dedicated `<ImageDialog>` supporting local device image uploads (PNG, JPG, WebP, GIF, SVG up to 5MB) with drag-and-drop, live thumbnail preview, file size metadata, server-side storage at `/api/uploads/documents/`, and web URL embedding with alt text.
        - Offline-first local durability via `y-indexeddb` (`IndexeddbPersistence`), allowing unimpeded editing during network disconnects and commutative merge on reconnect.
    - **Autosave & Persistence (FR-10)**:
        - 5-second dirty-checked autosave interval persisting Yjs binary state snapshots to PostgreSQL via the `saveDocumentAction` Server Action (strictly suppressed during read-only sessions to prevent accidental overwrites). Only one save runs at a time, edits typed while a save is in flight stay dirty for the next one, and pending edits are flushed when the editor unmounts (including edits typed during a save that was still in flight) or the page is hidden.
        - The editor does not re-render on every ProseMirror transaction (`shouldRerenderOnTransaction: false`); the toolbar and bubble menu subscribe to one shared `selectFormatState` selector via `useEditorState`, and the word count recounts after a 300 ms pause in typing.
        - Live save status indicator reflecting `Saved`, `Saving...`, `Offline (saved locally)`, and `Failed (retry)` states.
        - In-place collaborative document title editing with real-time propagation.
    - **Workspace Document Management**: Search, filtering, creation modal, and document deletion with accessible confirmation dialogs.
    - **E2E Test Suite**: Comprehensive Playwright test coverage (`e2e/document.spec.ts`) validating document creation, rich text editor mounting, real-time typing, title editing, autosave persistence, workspace listing, multi-session edit prevention, read-only mode enforcement, and session takeover.

9. **Task Management & Kanban Board (Phase 4 / FR-11, FR-12)**
    - **Kanban Board Workflow Engine**: Three-column workflow board (`To Do`, `In Progress`, `Done`) powered by `@dnd-kit/core` and `@dnd-kit/sortable` with droppable column containers, drag overlays, and status indicators.
    - **Drag-and-Drop That Lands Where It Shows**: The target column is the one under most of the dragged card (each column counts as a full-height lane), wherever the card was grabbed; inside it the nearest card picks the slot (`columnOverlapCollision` in `src/features/task/lib/board-dnd.ts`). The card moves between columns mid-drag, so the target column is outlined and the card's ghost sits at the insertion point while the source column closes up. The drop position is computed with the same `arrayMove` the preview uses, saved through `moveTaskAction` with fractional positions (`Float`), applied instantly, and rolled back with a toast if the server refuses. A drag that ends where it started writes nothing, and Escape restores the board.
    - **Touch**: a swipe on a card scrolls the page or the board; pressing and holding for a quarter of a second picks the card up.
    - **Live Between People (FR-15)**: creates, edits, moves and deletes appear on every open board within about a second, over the workspace activity stream (`/api/workspaces/[workspaceId]/activity/stream?board=1`). Access is checked again before every update, and someone removed from the workspace is moved off the board. The stream opens with the whole board, so a board that was offline or in a hidden tab catches up on its own; a hidden tab drops its stream after five seconds.
    - **Two People, One Task**: saving the edit dialog sends only the changed fields. When someone else changed the same field meanwhile, nothing is overwritten: the dialog keeps your text, shows theirs, and offers "Use theirs" or "Keep mine". Fields you did not touch follow the other person's edits, and a task deleted while open says so with your text still there to copy.
    - **All Five Columns Fit** from a 1280 px window up; narrower windows scroll the board sideways inside its own box.
    - **Keyboard and Screen Readers**: Space picks a card up, arrows move it (Left/Right between columns, Up/Down within one), Space or Enter drops it, Escape cancels; Enter on a resting card opens it. Live-region announcements use task titles and column names. `DndContext` takes a stable `useId()` so its `aria-describedby` ids survive hydration.
    - **Priority Cycling**: One-click priority cycling (`LOW` → `MEDIUM` → `HIGH` → `URGENT` → `LOW`) via `<PriorityBadge>`. The label moves on every click, but only where the clicking stops is saved (`setTaskPriorityAction`, 500 ms debounce): Low to Urgent is three clicks and one request, and a full circle sends none.
    - **Task CRUD & Modal Lifecycle**:
        - Create task modal with key-based form reset and pending state management via `useActionState`.
        - Detailed task inspection and field-level updates in `<TaskDetailDialog>` (title, description, column, priority, assignee, due date).
        - Workspace member assignment with avatar resolution via `<AssigneePicker>`.
        - Task deletion with confirmation safety banner.
    - **Real-Time Search & Filtering**: Fast client-side filtering by task title, description, or assigned collaborator.
    - **Strict Role-Based Access Control (RBAC)**: Admins and Members can create, edit, move, and delete tasks; Guests are restricted to view-only mode with disabled drag, non-interactive badges, and hidden action triggers.
    - **Live Board E2E**: `e2e/board-live.spec.ts` (3 scenarios): changes reaching a second member and a guest, an edit conflict, and a removed member being cut off.
    - **E2E Test Suite**: Comprehensive Playwright test suite (`e2e/task.spec.ts`) with 8 scenarios verifying empty state, task creation, priority cycling, detail editing, search filtering, drag-and-drop column transition, deletion confirmation, and guest RBAC enforcement. `e2e/task-dnd.spec.ts` adds 5 drag scenarios: a cross-column drop between two cards (outline, ghost and stored order), a same-column move landing where the preview showed it, column choice by overlap when grabbed near the card's edge, a drag ending on its own slot writing nothing, and a keyboard move between columns.

10. **Team Chat, Presence & Notifications (Phase 5 / FR-13, FR-14)**
    - **Realtime Workspace Chat**: A `#general` channel per workspace at `/[workspaceId]/chat`, backed by the same standalone Yjs collaboration server as the document editor (room `chat:<workspaceId>`). PostgreSQL is the source of truth — `sendMessageAction` persists the message first, then the author appends it to a shared `Y.Array` that fans it out to every connected client. Messages are de-duplicated by database id, so the server-rendered history and the CRDT replay converge on one list.
    - **Optimistic Message Delivery**: Messages render immediately in a `sending` state, swap to the persisted row on success, and fall back to an inline `Not sent / Retry` affordance on failure — no message is ever silently lost.
    - **Workspace Presence & User Status (FR-12)**: every user has a saved status (`User.status`: Available, Away, Busy, Do not disturb), chosen in the account menu (`updateUserStatusAction`). Each workspace has a presence room on the collaboration server (`collabRooms.presence`, read-only tickets for everyone, so only awareness passes, and each connection only for its own user and client id); every open tab publishes `{ userId, status, statusAt, idle }` and the workspace nav shows the team with online faces first and a status badge whose shape differs per status, offline faces dimmed, "n online", live (`useWorkspacePresence`, `resolvePresence`). Available turns into Away after five minutes without input in every tab; across tabs the most recently chosen status wins (`User.statusChangedAt`), and a tab that sees a newer status of its own refreshes. Do not disturb mutes notification toasts (the bell and its badge still update). Only Admins' roster links to the members page, which is Admin-only.
    - **Online Presence & Typing Indicators**: Yjs awareness drives a live participant bar (deterministic per-user colors via the shared `getUserColor` palette, overflow chip, and connection status) plus a debounced typing indicator. Typing flags are re-derived on a timer so a peer who goes quiet expires correctly instead of appearing stuck.
    - **Composer Ergonomics**: Auto-growing textarea, `Enter` to send / `Shift+Enter` for a newline, a 2000-character limit with a counter that appears near the threshold, and `@mention` support.
    - **SSE Notification Stream**: `GET /api/notifications/stream` is an authenticated Server-Sent Events route handler. The recipient is taken from the session — never the request — so a client cannot subscribe to another user's notifications. It sends an opening `ready` frame, 25-second heartbeat comments to defeat proxy buffering, and unsubscribes cleanly however the stream ends: request abort, reader cancel, a failed write, or the source closing it. Both SSE routes (notifications and workspace activity) are built on `createSseResponse` in `src/lib/sse-stream.ts`, which owns that single teardown. The client reconnects automatically on error, backing off from 5 s to a minute. A burst of notifications triggers one `router.refresh()` (750 ms debounce), and only the header bell refreshes, so the activity page's second stream does not double it.
    - **Notification Bell & Activity Feed**: A bell in the site header shows a live unread badge, a dropdown of recent notifications with a per-item read state, `Mark all read`, and a live-connection dot. Each workspace's `/[workspaceId]/activity` page shows the team activity stream (below) beside "For you", that user's notifications in the workspace, read and unread alike.
    - **Workspace Activity Stream (FR-13)**: Everything anyone does in a workspace, once per event (`ActivityEvent`): a document started, a task created, assigned or completed, a member joining (invite link or public self-join). `recordActivity` (`src/features/activity/lib/record-activity.ts`) writes the row and publishes it on `activityBus`; `GET /api/workspaces/[workspaceId]/activity/stream` streams it over SSE to everyone who can open the workspace (guests of a public workspace included). The route re-checks access on every 25-second heartbeat and sends `revoked` and closes when it is gone; it also cleans up through the stream's `cancel`. The page renders the latest 50 from the database and merges live frames (validated with `activityPayloadSchema`) on top. Deleting a task or document deletes its events in the same transaction (`forgetActivity`, by `targetId`), so a deleted title does not stay in the feed. `KeyedBus` (`src/lib/keyed-bus.ts`) backs both this and the notification bus.
    - **Notification Triggers**: `TASK_ASSIGNED` (on creation and on reassignment, never to the actor), `TASK_COMPLETED` (any path into the `Done` column, including a drag), `DOCUMENT_CREATED`, `MEMBER_JOINED` (invite link and public self-join), and `MENTION` (chat `@mentions` resolved against workspace display names and email handles).
    - **Best-Effort Delivery**: `notify()` fans out one persisted row per recipient and then publishes to an in-process bus. Failures are logged and swallowed, so a notification problem can never fail the mutation that triggered it.
    - **Strict RBAC**: Admins and Members can post; Guests read the channel with the composer replaced by a join prompt. `getWorkspaceMessages` and `getWorkspaceActivity` each re-verify membership independently of the calling page.
    - **E2E Test Suite**: Playwright coverage (`e2e/chat.spec.ts`) with 8 scenarios verifying channel rendering, message persistence across reloads, Enter/Shift+Enter behaviour, guest read-only mode, cross-session realtime broadcast, cross-session typing indicators, SSE-driven mention notifications reaching the bell and the activity feed, and workspace-scoped `Mark all read`.

11. **Billing & Analytics Dashboard (Phase 6 / FR-15, FR-16)**
    - **Stripe Checkout (Free / Pro)**: Each workspace carries its own subscription. `createCheckoutSessionAction` (admin-only) creates or reuses the workspace's Stripe customer, then opens a hosted Checkout Session for the Pro price. The workspace id is stamped into the session metadata, the subscription metadata, and `client_reference_id`, so the payment is attributed server-side rather than from the success URL.
    - **Stripe Billing Portal**: Once a workspace has a Stripe customer, admins get a `Manage Billing` action that opens the hosted portal for card updates, invoices, and cancellation. Cancellations return as webhooks.
    - **Webhook Handler (`POST /api/webhooks/stripe`)**: Verifies the `stripe-signature` header against the raw request body (`await request.text()` — parsing first would invalidate the signature). It handles `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted`; every branch re-fetches the subscription from Stripe rather than trusting the event snapshot, so events arriving out of order cannot restore an older state, and events about a subscription the workspace has replaced are ignored. A checkout that completes while another live subscription is stored is reported for a refund instead of overwriting it. Writes are conditional (`syncSubscriptionIfCurrent`), so two concurrent events for different subscriptions cannot both win, and a stored subscription that Stripe reports as ended is downgraded before its successor is written. New checkouts are refused while a subscription is unpaid (`PAST_DUE`) or still confirming (`INCOMPLETE`), in the database or in Stripe (the row lags until the webhook lands), and any other open Checkout session of the customer is expired first; an upgrade whose charge fails stays on the old plan (`payment_behavior: pending_if_incomplete`) and reports the failure. `api/webhooks` is excluded from the `proxy.ts` matcher so Stripe is never redirected to `/login`.
    - **Verified Against Live Test-Mode Stripe**: The full lifecycle was exercised end to end — hosted Checkout paid with test card `4242…`, `checkout.session.completed` flipping the workspace to `PRO/ACTIVE`, a portal-booked cancellation landing as `customer.subscription.updated`, and an immediate cancellation landing as `customer.subscription.deleted` and dropping the workspace back to Free with the 90-day analytics range re-locked.
    - **Replay-Safe by Construction**: Every event id is claimed in the `StripeWebhookEvent` table before any work happens, so Stripe's retries become no-ops; if a handler throws, the claim is released and a 500 invites Stripe to retry.
    - **Entitlement Is Server-Resolved**: `resolveEffectivePlan()` collapses plan + status into the plan a workspace may actually use, so a `PAST_DUE` or `CANCELED` Pro workspace silently reads as Free everywhere. `getWorkspaceSubscription` re-verifies membership independently of the calling page.
    - **ECharts Analytics Dashboard**: `/[workspaceId]/analytics` renders a completion-rate gauge, a daily activity series (tasks created, tasks completed, documents, messages), a status donut, a priority bar chart, and a contributor leaderboard. ECharts is imported dynamically inside the chart host, so its ~300KB payload only loads on this route, and each chart is a `role="img"` with a summary label for assistive technology.
    - **Design-System-Driven Charts**: Chart colors are read out of the `--color-brand-chart-*` tokens at runtime via `readChartPalette()` instead of being hardcoded, so the charts follow the design system rather than duplicating it.
    - **Plan Gating on Analytics History**: Free workspaces get the 7-day window; the 30- and 90-day tabs render disabled with a `Pro` badge. A hand-typed `?range=90d` is refused on the server and falls back to 7 days, so the gate is not merely a UI affordance.
    - **E2E Test Suite**: Playwright coverage (`e2e/billing.spec.ts`) with 7 scenarios verifying the Free plan view with its upgrade path, an active Pro subscription with a portal entry point, non-admin lockout from billing settings, analytics tiles plus all five ECharts widgets reaching a ready state, Free-plan range locking with server-side fallback, the 90-day range unlocked on Pro, and the empty-activity state.

12. **Theming & Dark Mode**
    - **Three-State Preference**: A header control offers Light, Dark, and System. `system` is a first-class stored choice, not a hidden default, and follows the OS live — changing the system appearance while `system` is selected re-themes the open page without a reload.
    - **No Flash Before Hydration**: `THEME_INIT_SCRIPT` (`src/lib/theme.ts`) runs synchronously in `<head>`, reading `localStorage` and stamping `data-theme` on `<html>` before the browser paints, following the Next.js 16 [preventing-flash-before-hydration](./node_modules/next/dist/docs/01-app/02-guides/preventing-flash-before-hydration.md) guide. `<html>` carries `suppressHydrationWarning` because the script changes the attribute the server rendered.
    - **Hydration-Safe State**: `ThemeProvider` reads the preference through `useSyncExternalStore` with a server snapshot, so the hydrating render matches the server exactly and the real value is adopted immediately afterwards — no `setState` in an effect, no mismatch.
    - **Theme Applied Outside the Render Cycle**: A change writes `data-theme` to the document synchronously in the event handler before React re-renders, so consumers that read resolved tokens back out of the cascade during render (the ECharts widgets) never paint one frame behind.
    - **Charts Follow the Theme**: `readChartPalette(theme)` takes the resolved theme as an explicit input and carries a per-theme fallback set, so every chart re-derives its colours from the live tokens when the theme flips.
    - **Cross-Surface Coverage**: Sonner toasts receive the resolved theme explicitly (`AppToaster`); Kanban column tints, task priority badges, the collaborative editor, code blocks (which stay dark in both themes to match the bundled highlight.js theme), and hard-edged shadows all have dark values. Shadows are tokenised via `--color-brand-shadow` so the "Machined Precision" hard shadow stays visible on a dark ground.
    - **Cross-Tab Sync**: A change in one tab propagates through the `storage` event; other tabs re-theme without a reload.
    - **E2E Test Suite**: Playwright coverage (`e2e/theme.spec.ts`) with 6 scenarios verifying OS-default resolution in both directions, switching and persistence across a hard reload, an explicit choice overriding the OS, the init script shipping inside `<head>` ahead of any body content, returning to `system` and picking up a live OS change, and the control exposing an accessible radio group.

13. **PRD Gap Closure (Password Reset, Five-Column Board, Enterprise Billing, Analytics Export)**
    - **Password Reset (FR-3)**: `/forgot-password` emails a one-hour, single-use link to `/reset-password`. Tokens reuse the Auth.js `VerificationToken` table under a `password-reset:<email>` identifier and are stored as SHA-256 hashes, so neither a database read nor a verification token can be redeemed as a reset. The request form answers identically whether or not the address has an account and rate-limits to one email a minute; redemption deletes the token inside the transaction that sets the password, so two concurrent redemptions cannot both succeed. Following the link also verifies an unverified email. Accounts created with Google or GitHub can use it to set a first password. The development quick link is never returned in production.
    - **`APP_URL`**: links in emails and Stripe return URLs are built from `APP_URL`, never from the client-controlled `Host` header in production (it would let an attacker point a victim's reset link at another site). A production server without `APP_URL` (or Vercel's `VERCEL_URL`) refuses to build such links; development still falls back to the request host.
    - **Five Kanban Columns (FR-15)**: Backlog → To Do → In Progress → Review → Completed (`TaskStatus` gained `BACKLOG` and `REVIEW`; `DONE` keeps its value and is labelled "Completed"). Columns, status pills, the status donut and keyboard movement all derive from `COLUMN_ORDER`.
    - **Enterprise Plan & Plan Changes (FR-19, FR-21)**: Free / Pro / Enterprise. Enterprise unlocks a 12-month analytics range and is sold through `STRIPE_ENTERPRISE_PRICE_ID` (optional; without it the plan is listed but not for sale). A paying workspace switches between Pro and Enterprise in place (`changeSubscriptionPlanAction`: an upgrade is invoiced for the prorated difference immediately, a downgrade credits the next invoice) and can cancel at period end or take the cancellation back (`setCancelAtPeriodEndAction`) behind a confirmation dialog. The webhook now reads the plan off the subscription's Stripe price (`planForPriceId`), so a portal plan switch also lands correctly.
    - **Invoice & Payment History (FR-21)**: the billing page lists the workspace's last 24 invoices (number, period, amount, status, hosted page and PDF) and payments (card, amount, refunds, receipt), read live from Stripe for admins only. On analytics, the priority mix and contributor leaderboard are Pro perks (`planHasPerk` on the effective plan); a Free workspace sees which plan unlocks them (`PlanUpsell`, shared with the range lock) and the locked chart's series are not rendered. The board itself still shows every task's priority and assignee; the perk is the reporting view, not the data. In-app history is an Enterprise perk (`planHasPerk(plan, "invoiceHistory")`, checked in `getBillingHistory` against the plan being billed, so a past-due Enterprise workspace still sees what it owes); other plans see which plan unlocks it, and every paid plan has invoices in the Stripe portal. After checkout the success notice names the plan bought (`?checkout=success&plan=…`, parsed by `billingSearchParamsSchema`).
    - **Analytics Zoom, Export & User Growth (FR-17, FR-18)**: time-series charts zoom by wheel, pinch, drag or a slider; every chart has PNG and CSV download buttons (CSV cells that would run as spreadsheet formulas are neutralised); a new **Member growth** chart plots members over time from `WorkspaceMember.joinedAt`. The legend toggles series, and the date range remains the server-enforced filter.
    - **Analytics Filters & Leaderboard Zoom (FR-18)**: an assignee filter (a member, or unassigned work) and a priority filter narrow every task number on the page (totals, completion gauge, status, priority, contributors and the task lines of the activity chart). They live in the URL (`?range=…&assignee=…&priority=…`, Zod-validated in `analyticsSearchParamsSchema`, built with `analyticsHref`), so a filtered view can be shared, and the range links keep them. Documents, messages and member growth have no assignee or priority and are never filtered; the page says so, and a filter that matches no task hides only the task charts. The contributor leaderboard now lists up to 30 people and shows five at a time, zooming (scrolling) through the rest by wheel, drag or a thin slider (`categoryZoom`). The gauge, donut and four-bar priority chart have nothing to zoom into.
    - **Monitoring (FR-23)**: `@sentry/nextjs` 11 (the line whose peer range covers Next 16) tracks frontend exceptions, API failures and performance. Everything is optional: with no `NEXT_PUBLIC_SENTRY_DSN` the SDK is never initialised and the app starts, builds and runs exactly as before; without `SENTRY_AUTH_TOKEN` source-map upload is skipped silently. Browser init lives in `src/instrumentation-client.ts` (page-load and navigation spans, web vitals, optional error-only Session Replay behind `NEXT_PUBLIC_SENTRY_REPLAY`); Node and edge init run from `src/instrumentation.ts`, whose `onRequestError` captures Server Component, Route Handler and Server Action errors. The `error.tsx` boundaries (through `RouteError`) and the new `global-error.tsx` report browser errors once (errors with a digest were already captured on the server). The unexpected-failure `catch` blocks in Server Actions and route handlers call `reportError()` from `src/lib/report-error.ts`, which logs and captures; validation errors, auth refusals and "Stripe not configured" are never reported. Tracing defaults to a 10% sample (`NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`). Privacy: no cookies, headers, request bodies, query strings or automatic user fields are collected; the user is the opaque id (set by `SentryScope` in the dashboard layout) and the workspace id is a tag. Every event, transaction and breadcrumb also passes through `scrubSentryData` (`src/lib/sentry-scrub.ts`), which replaces `/invite/<token>` paths, `?token=`/`?code=` values and email addresses wherever they appear (span URLs, navigation breadcrumbs, error messages).
    - **E2E**: `e2e/password-reset.spec.ts` (3 scenarios) plus new billing/analytics scenarios for Enterprise history, plan-card actions, the cancel dialog, billing history, and CSV/PNG export. `E2E_PORT=3001 npm run test:e2e` runs the suite against a server on another port.
    - **Headless CMS Content (PRD 11)**: blog articles, product announcements, documentation and release notes are read from a Strapi v5 REST API (`src/features/cms/`), not hardcoded. Public pages: `/blog`, `/blog/[slug]`, `/announcements`, `/docs`, `/docs/[slug]` (grouped by section), `/changelog`; a latest-announcement strip appears on the landing page and dashboard, streamed behind its own Suspense boundary so a slow CMS never delays either page. Bodies are Strapi Blocks JSON rendered by React (no raw HTML; unsafe link schemes are dropped). Responses are Zod-validated, cached for five minutes and tagged `cms`; `POST /api/cms/revalidate` (shared secret `CMS_REVALIDATE_SECRET`) lets a Strapi publish webhook refresh them; it expires the `cms` tag at once (`{ expire: 0 }`), so the next visit reads the new content rather than one more stale copy. Content-type definitions and setup steps live in `cms/`.

14. **Chat File Sharing & Read Receipts (FR-11)**
    - **One File per Message**: the composer's paperclip, a file dropped on the composer, or a pasted file attaches one file; a message may be the file alone. Allowed: PNG, JPG, GIF, WebP, PDF, TXT, Markdown, CSV, ZIP, DOCX, XLSX, PPTX, up to 8 MB (`CHAT_ATTACHMENT_KINDS` / `CHAT_ATTACHMENT_MAX_BYTES` in `src/schemas/chat.ts`). SVG and HTML are refused because they can carry script. The composer checks name and size with the same Zod schema the server uses, so a refused file never uploads.
    - **Server Checks the Bytes**: `sendMessageAction` takes `FormData`, validates it with Zod, and then `sniffAttachment` checks the file's leading bytes against its extension (PNG/JPEG/GIF/WebP/PDF/ZIP signatures; text must be valid UTF-8 without NULs). The browser's MIME type is never trusted; the stored type comes from the allow-list. The file is written under `storage/uploads/chat/<workspaceId>/<uuid>.<ext>`, then the `Message` row is persisted with its `attachment*` columns, and only then fanned out on the CRDT room. If the row fails, the file is deleted.
    - **Authorised Downloads**: `/api/uploads/chat/…` serves a file only when a message row points at it and the caller can read that workspace's chat (Admin, Member or Guest). Signed-out requests get 401; anyone else gets the same 404 as a missing file. Responses are `private, no-cache`, `nosniff` and sandboxed; images are served inline, everything else as an attachment with its original name.
    - **Bubbles**: images render as a preview that opens full size; other files as a named download chip with the size.
    - **Read Receipts**: when a Member or Admin has the channel open on a visible tab and is scrolled to the newest message, `markChatReadAction` moves their `ChatReadCursor` forward to that message's own `createdAt` (the client names a message, never a time, and the cursor never moves back, even when two first reads race). A failed receipt is retried up to three times with a growing delay, and again when the tab regains focus. The persisted receipt is then written to the room's shared `Y.Map` (`receipts`), so other open clients move the "Seen by" avatars under the latest message each member has read without a reload. Readers never see their own receipt, and an author is not listed under their own message. Guests neither write a cursor nor appear in receipts, matching how they leave no presence or typing trace.
    - **Shared Upload Storage**: `src/lib/upload-storage.ts` (`saveUpload` / `readUpload` / `deleteUpload` / `deleteUploadFolder`) is now the only code that touches `storage/uploads`; profile pictures and document images use it too, and it refuses path segments that could climb out of the upload root. Only `profiles/<file>` and `documents/<file>` are public; every other path under `/api/uploads` is a 404 unless a branch of its own (chat) authorises it. Public files are also served `nosniff` and sandboxed, so an SVG document image opened directly cannot run a script, and a document image's stored extension comes from its validated type after its bytes are checked with `sniffAttachment`. `serverActions.bodySizeLimit` is raised to 9 MB, which also lets document images up to their stated 5 MB through (the 1 MB default rejected them).
    - **E2E**: `e2e/chat-files-and-receipts.spec.ts` (4 scenarios): a file and an image surviving a reload and downloading byte-for-byte; a refused SVG, an oversized PDF and a text file disguised as a PNG (rejected by the server, nothing stored); a chat file refused to a non-member (404) and to a signed-out request (401) but served to a member; and a live "Seen by" receipt in a second session that survives a reload.

15. **Zustand State Management**
    - **Kanban board store** (`src/features/task/stores/board-store.ts`): the optimistic task list, search query, open-task and create dialogs, and the drag preview (`dragItems`, `overColumn`, start snapshot) with their actions (`placeTask` / `settlePlacement` for the move and its rollback). Created per mounted board by `BoardStoreProvider` and seeded from the server-rendered tasks, so the toolbar and dialogs read it with selectors instead of receiving callbacks.
    - **Notification store** (`src/features/notification/stores/notification-store.ts`): one inbox (list, unread count, stream status) shared by the header bell and the activity feed, provided by `NotificationInboxProvider` in every layout that renders `SiteHeader` (dashboard and content pages). It holds up to 500 rows so each workspace's activity page keeps its own 50; the feed filters to its workspace before capping. The bell owns the single SSE connection and the one router refresher; the feed only reads the store. Each server render of the inbox carries when it was read (`inboxAsOf`) and whether it holds every row; the store then reconciles (`reconcileNotifications`), dropping rows the server deleted inside that window while keeping rows streamed in after the read and older rows another workspace's feed loaded.
    - **Shell UI store** (`src/stores/shell-ui-store.ts`): which header panel (notifications, account menu, workspace switcher, full-screen menu) is open, so opening one closes the others. Client-only UI state, so it is a plain module store.
    - Stores use selectors, keep their actions inside, and enable `devtools` in development only. See "State Management (Zustand)" in `AGENTS.md` for the rules.

16. **Progressive Web App (FR-22)**
    - **Installable**: `src/app/manifest.ts`, icons in `public/icons/`, and an "Install app" item in the account menu when the browser offers it (on iPhone and iPad it explains the Share menu instead).
    - **Offline Pages**: `public/sw.js` saves the dashboard, profile and workspace pages a person opens (not billing, and not single documents) and shows the saved copy when there is no connection, or when the server takes longer than five seconds. A line at the bottom of the screen says so and gives the copy's time. Pages never opened show `/offline`. Copies older than a week are not shown. API responses, event streams, sign-in pages, redirects and errors are never saved.
    - **Private to One Sign-In**: saved pages are tied to a random id given at each sign-in. They are deleted on sign-out, when a session has expired, and when anyone else signs in; a response still on its way at that moment is dropped.
    - **Background Sync**: a task created offline waits in IndexedDB, appears dashed on the board, and is created through `POST /api/sync/tasks` when the connection returns (Background Sync where the browser has it, otherwise when the app is next online or opened). A unique `Task.clientKey` makes repeats harmless. A task the server refuses stays on the board and the dashboard with its full text, the reason, and Retry and Discard; one written by another account waits for that account.
    - **Updates**: a new service worker waits until the user presses Reload in a toast.
    - **Push Notifications**: On the profile page a person can turn on system notifications for the device they are using. Every notification written by `notify()` is then also sent through Web Push (VAPID) after the response, so mentions and assignments arrive while the app is closed. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (`npx web-push generate-vapid-keys`); without them the section says push is not configured and everything else works as before. People on Do not disturb get no push. iPhone and iPad need the app installed to the Home Screen first.
    - **Development**: the worker runs in production builds only; set `NEXT_PUBLIC_PWA_DEV="true"` to use it with `next dev`. Service workers and push need HTTPS, except on `localhost`.

## CI/CD, Docker and Sonar

GitHub Actions (`ci.yml`: lint, type-check, unit tests + coverage, build, Playwright e2e on postgres, Sonar; `cd.yml`: GHCR images + SSH deploy, only after CI passes on `main`, with a pinned host key), a standalone-output `Dockerfile`, `server/Dockerfile` and `docker-compose.yml` (`docker compose up --build`). Details, required secrets/variables and honest verification limits: [docs/ci-cd.md](docs/ci-cd.md). Uploads live in `storage/` and need a volume in containers. The deploy job is unexercised scaffolding until a host exists.

## Getting Started

1. **Environment Setup**
   Copy `.env.example` to `.env` and fill in your database credentials and `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.

2. **Database Migration**

    ```bash
    npx prisma migrate deploy
    npx prisma generate
    ```

    After changing `prisma/schema.prisma`, create a migration with `npx prisma migrate dev --name <change>` and commit it; CI fails when the schema and migrations differ. Migrations use `DIRECT_URL` when it is set, else `DATABASE_URL`. A database first created with `prisma db push` needs a one-time baseline: follow [the steps in docs/ci-cd.md](docs/ci-cd.md#baseline-a-database-created-with-prisma-db-push).

3. **Run the Development & Collaboration Servers**

    `npm run dev` starts both the Next.js app and the collaboration WebSocket server (port 1234) via `concurrently`. The collaboration server backs both the document editor and workspace chat, so real-time features need it running.

    ```bash
    # Runs Next.js and the collaboration WebSocket server together
    npm run dev

    # Or run them separately
    npm run dev:next
    npm run collab:dev
    ```

    Point the browser at the collaboration server with `NEXT_PUBLIC_COLLAB_WS_URL` (defaults to `ws://<current-host>:1234` when unset).

4. **Billing (Stripe)**

    Checkout, the billing portal, and the webhook stay disabled until all three variables are set in `.env`:

    ```bash
    STRIPE_SECRET_KEY="sk_test_..."
    STRIPE_WEBHOOK_SECRET="whsec_..."   # printed by `stripe listen`
    STRIPE_PRO_PRICE_ID="price_..."     # a recurring price on the Pro product
    STRIPE_ENTERPRISE_PRICE_ID="price_..."  # optional: a recurring price for Enterprise
    ```

    Forward webhooks to the app while developing:

    ```bash
    stripe listen --forward-to localhost:3000/api/webhooks/stripe
    ```

    Without these, the billing page renders a "Stripe is not configured" notice and the upgrade button is disabled — the rest of the app is unaffected.

5. **Headless CMS (Strapi)**

    Optional. Set `CMS_API_URL` and `CMS_API_TOKEN` (and `CMS_REVALIDATE_SECRET` for the publish webhook) in `.env`; see `cms/README.md` for the content types and token. Without them the content pages show a "Content is not set up" notice and everything else works. No Strapi instance? Run the fixture: `node e2e/fixtures/cms-server.mjs` and use `CMS_API_URL="http://localhost:4103"`, `CMS_API_TOKEN="fixture-token"`. `npm run test:e2e` starts the fixture on port 4103 automatically (`E2E_CMS_PORT` overrides it).

6. **Monitoring (Sentry, optional)**

    Set `NEXT_PUBLIC_SENTRY_DSN` (see `.env.example` for the rest). To verify in development, open `/sentry-test` (404 in production) and press the buttons: a client error, a render error and a server route error each appear as an issue in your Sentry project within a minute, and page loads appear under Performance when traced. `NEXT_PUBLIC_*` values are inlined at build time, so rebuild after changing them. With `tunnelRoute` active, browser events go through `/monitoring` on this origin, which `proxy.ts` excludes from the login redirect. The Sentry plugin routes that path to `src/app/sentry-tunnel/route.ts`, which forwards only the envelope body (never the session cookie) and only for this app's DSNs.

## Testing

- **Unit tests (Jest)**: `npm test` runs them once, `npm run test:watch` re-runs on change, `npm run test:coverage` writes `coverage/lcov.info` plus a text summary and **fails below 80% statements, branches, functions and lines**. Set up with `next/jest`; no database, network or `.env` is needed (Prisma, Auth.js, Stripe, `fetch` and nodemailer are mocked, test env values come from `jest.env.ts`, and `TZ` is pinned to UTC). Tests are colocated with the code as `*.test.ts(x)`; a file that needs a DOM starts with `/** @jest-environment jsdom */`. Jest only looks under `src/`, so `e2e/`, `server/`, `.next/` and the git worktrees in `.claude/` are never picked up.
- **What the 80% measures**: the unit-testable logic, declared in `collectCoverageFrom` in `jest.config.mjs`: `src/lib`, `src/schemas`, `src/hooks`, `src/stores`, every feature's `lib/`, `schemas`, `stores/`, `hooks/` and `types.ts`, plus the Paddock and layout modules. **It excludes**, each with a comment in the config: Server Actions (`actions/`), DB queries (`queries/`), route files (`src/app/**`) and feature components (integration-shaped; Playwright covers many of them, but not all: the Stripe webhook route has no test of any kind, and `e2e/billing.spec.ts` writes subscription rows directly), the Yjs/WebSocket and EventSource hooks, Auth.js and Prisma wiring, ECharts option builders, interface-only `types.ts` files, the app-shell composites and the motion-only Paddock pieces. Not globbed at all, and so not measured either: `src/components/ui`, `src/components/theme`, `src/proxy.ts`, `src/instrumentation*.ts`, `src/sentry.*.config.ts` and the `server/` collaboration server. The number is therefore a measure of that logic, not of the whole app.
- **E2E (Playwright)**: `npm run test:e2e` (see above).

Open [http://localhost:3000](http://localhost:3000) with your browser. You will be automatically redirected to the `/login` screen due to the `proxy.ts` auth guard.

## Known Limitations (Headless CMS)

- **Verified against a fixture, not a live Strapi.** The response shape and query syntax follow Strapi's v5 REST docs (flat attributes plus `documentId`, `meta.pagination`, `sort[0]`, `pagination[page]`, `filters[slug][$eq]`), but only `e2e/fixtures/cms-server.mjs` was exercised. The Blocks list `format` values (`ordered` / `unordered`) and block field names come from `@strapi/blocks-react-renderer`, whose README does not spell them all out.
- **Unknown or malformed blocks are skipped silently** rather than failing the page.
- **Missing slugs return HTTP 200** with the not-found page, because the route group streams a loading skeleton first (the page carries `noindex`). Remove `(content)/loading.tsx` if a true 404 status matters more than the skeleton.
- **No cover images, localisation, draft preview or search.** Body images work; articles have no cover field.
- **Changes appear within five minutes** unless the revalidation webhook is wired up. The webhook invalidates every CMS response, not just the entry that changed.
- **The CMS is a single origin trusted for content**: `ctaUrl` and links are restricted to http(s), mailto and site-relative paths, but content authors are assumed to be staff.

## Known Limitations (PWA)

- **Only creating a task works offline.** Moving, editing or deleting one says it was not saved.
- **Opening a document needs a connection.** The editor saves by itself from the text in the page, so starting from an old copy would overwrite newer work. A document that is already open keeps working offline.
- **Losing access to a workspace is noticed on the next visit to it.** Until then its saved pages can be opened offline, for at most a week.
- **Two kinds of data stay on the device after sign-out**: unsent tasks (shown to and sent for their author only) and the editor's local document copies (`crdt-doc-*`), because deleting either could lose work. The app does not show them to another account, but someone with developer tools on a shared browser could read them.
- **A session that expires while the device is offline is noticed at the next connection.** Until then its saved pages can be opened, for at most a week after they were saved.
- **Saving a page costs one extra request** after in-app navigation, at most once a minute per page, because such navigation never downloads the page's HTML.
- **Pictures are not saved**: avatars and uploads are missing offline.
- **A task deleted before its lost confirmation is replayed is created again**, since its key went with it.

## Known Limitations (Monitoring)

- **Verified against a local stand-in, not a real Sentry project.** A browser error, a server route error and server/browser spans were confirmed arriving as envelopes at a local HTTP listener used as the DSN host. Issue grouping, source-map upload and the `/monitoring` tunnel rewrite (which needs a real `*.ingest.sentry.io` DSN) were not exercised.
- **The standalone collab server in `server/` is not instrumented.** It has its own package and runtime; add `@sentry/node` there if its errors matter.
- **Chat and notification code paths still use `console.error`** (`src/features/chat/**`, `notify.ts`, the notification bus): they were being edited elsewhere. Swap them to `reportError` when convenient.
- **No root `error.tsx`.** Only the `(dashboard)` and `[workspaceId]` boundaries and `global-error.tsx` exist; errors on public pages fall through to `global-error.tsx`.
- Sentry 11 has no `sendDefaultPii`; privacy is configured through `dataCollection` (`SENTRY_DATA_COLLECTION` in `src/lib/sentry-config.ts`).

## Known Limitations (PRD Gap Closure)

- **Sessions for deleted accounts end within a minute**, not instantly: the `jwt` callback re-checks the user at most once a minute to avoid a database read on every `auth()` call. Creating a workspace in that window reports "Your session has ended" and signs the session out.

- **A password reset does not sign other devices out.** Sessions are JWTs, so a token issued before the reset stays valid until it expires. Revoking them needs a per-user token version checked in the `jwt` callback.
- **Reset requests have a small timing difference.** An existing account takes longer to answer (token write and email send) than an unknown one; the copy is identical, but the timing is not padded.
- **`joinedAt` was backfilled to the date of the schema push**, so member growth is only accurate for people who joined afterwards. Members who leave disappear from the series rather than being subtracted on their leave date.
- **"Professional" is labelled "Pro"** in the product, as before.
- **Enterprise cannot be bought until `STRIPE_ENTERPRISE_PRICE_ID` is set**; no Enterprise price was created in the Stripe account.
- **Zoom is pointer-only.** The ECharts slider cannot be operated from the keyboard; the same data is available through the CSV export and each chart's text label.

## Known Limitations (Chat Files & Read Receipts)

- **Files live on the server's disk.** Like profile pictures and document images, chat files are in `storage/uploads`, so a multi-instance or serverless deployment needs object storage behind `src/lib/upload-storage.ts`.
- **Deleting a workspace removes its chat files** (`storage/uploads/chat/<workspaceId>`), but not the document images its documents used: those are stored by file name only.
- **Signature checks are shallow.** The leading bytes must match the extension; an Office file is only checked to be a ZIP, and there is no virus scanning.
- **Images are served at full size.** Previews are not thumbnailed, and they bypass the Next image optimiser because it would fetch without the reader's session.
- **A failed file message can be retried only until reload.** The `File` is held in memory for the retry button.
- **Receipts cover the loaded window.** A member whose cursor is older than the 50 messages on screen shows no receipt.
- **Members are trusted inside their room.** Rooms need a signed ticket and guests cannot write, but a member's client could still put a fake message or receipt into the chat room. Entries are parsed with Zod (attachment URLs must have the exact stored shape `/api/uploads/chat/<workspaceId>/<uuid>.<ext>`), and a reload shows only what PostgreSQL holds.
- **Tickets are checked when a socket connects.** A member removed from a workspace keeps an open connection until it drops; the next reconnect is refused.

## Known Limitations (Design System)

- **Document cards show no editors.** A document card carries no presence rail because the schema records no author or last-editor on `Document` — only `updatedAt`. Adding `lastEditedById` (written on save) would let a document wear the hues of the people who touched it, which is the one place the language is currently silent.
- **Workspace presence costs one more socket per tab.** The workspace nav keeps its own connection to the workspace's presence room on every workspace route, next to the editor's or chat's. The room holds awareness only (no document), so it is small, but it is a connection per open tab.
- **Presence is bound to the connection.** In a presence room each connection may publish awareness for one client id only: the first it announces with its own user's presence, if no other connection holds it (`createPresenceGuard`). So nobody can publish a teammate's status, take over their entry or blank it. A legitimate client that reconnects before the server has noticed its old socket die waits for that socket's timeout (up to about 30 s) before its presence shows again.
- **Public workspaces show presence to visitors.** Any signed-in visitor of a public workspace gets a presence ticket (like the read-only chat), so they can see which members are online and their status.
- **Carets are coloured on the viewer's screen.** Awareness payloads stay theme-independent (`getUserColor()`), but the editor draws each peer's caret and selection in that person's Paddock hue, looked up from the user id in the payload, so the caret matches their avatar. A payload without an id falls back to the colour it carried.

## Known Limitations (Paddock)

- Paddock has four people colours. With more than four people, two will share a colour.
- Some artboard details have no data behind them yet and were left out rather than faked: plan names and edit times on workspace cards, faces on discover-public cards, collaborators and live counts on document cards, the editor's "next deadline", the chat's "mentioned in this chat" panel and its formatting tools, and member counts on the invite card. Contributor bars on analytics are neutral because the analytics query exposes member ids, not user ids.
- The document toolbar is sticky at 89px, which assumes the header stays 81px tall.
- `/design-system/v2` is in `publicRoutes` (`src/lib/routes.ts`), so it opens without signing in. `/design-system` (v1) still needs a signed-in session.
- The word reveal starts words at 18% opacity until they scroll into view. This only happens where scroll-driven animations are supported and reduced motion is off. A contrast audit taken mid-scroll can flag those words.
- Native `<dialog>` keeps focus inside the page, but Tab can still reach the browser's own controls. This is the platform's behaviour and satisfies the WAI-ARIA dialog pattern.
- **Fixed: a second tab no longer says "taken over".** Every session starts editable for the instant before awareness reports the other tabs, and the hook used to label the switch to read-only `taken_over` for that reason alone, so a second tab showed "Editing session taken over" instead of "Read-only mode active" (the `e2e/document.spec.ts` multi-session test failed on it). The decision now lives in `resolveEditingSession` (`src/features/document/lib/editing-session.ts`, unit-tested): `taken_over` only when the editing tab took over after this one opened.
- `html` always reserves the scrollbar gutter, so a full-screen overlay leaves a paper-coloured strip where the scrollbar would be.

## Known Limitations (Theming)

- **The preference is per-browser, not per-account.** It lives in `localStorage`, so a new device or a cleared profile starts from the OS setting. Storing it on the `User` row would let the server render the right theme on the first byte, at the cost of a session read in the root layout.
- **No `prefers-color-scheme` fallback in CSS.** The dark palette is keyed entirely to `[data-theme="dark"]`, which the init script always resolves. If that script is blocked (a strict CSP without a nonce), the app stays light for a dark-mode visitor rather than degrading to their OS preference.
- **No high-contrast or dimmed variants.** Two themes only; the token layer would support more without touching components.

## Known Limitations (Phase 6)

- **Plan gating is limited to analytics history.** Pro unlocks the 30- and 90-day windows; nothing else in the product is metered. Member seats, document counts, and storage are deliberately unlimited on both plans, so the entitlement surface stays small enough to reason about.
- **`checkout.session.completed` is not the only handled event.** The phase called for one webhook, but adding the Stripe billing portal means a cancellation arrives as `customer.subscription.deleted` and a card change as `customer.subscription.updated`. All three are handled on the single endpoint; without the latter two the portal could silently desync the database from Stripe.
- **No seats or annual pricing.** One recurring price per plan, one subscription per workspace. Plan changes happen in place with proration (see FR-19/FR-21 above).
- **"Task completed" is inferred from `updatedAt`.** The schema has no completion timestamp, so a `DONE` task edited later re-dates its completion in the activity series. The completion rate and status mix, which read the current board, are exact.
- **Charts are client-rendered.** ECharts needs a DOM, so the widgets draw after hydration and are not present in the server HTML. The stat tiles above them are server-rendered and carry the same headline numbers.
- **No billing notifications.** A plan change is not announced through the `notify()` bus; adding it would mean a new `NotificationType` enum value and icon mapping, which was out of scope for this phase.

## Known Limitations (Phase 5)

Deliberate scope cuts, recorded so the trade-offs are explicit rather than accidental:

- **Single-process notification fan-out.** `src/lib/notification-bus.ts` (and `activity-bus.ts` and `board-bus.ts`, the same `KeyedBus`) is an in-memory pub/sub hub, so an SSE reader only receives events published by the _same_ Node process. Notifications are always persisted to PostgreSQL first, so nothing is lost — a reader on another instance simply sees them on next render instead of instantly. Horizontal scaling needs a shared broker (Redis pub/sub, Postgres `LISTEN/NOTIFY`) behind the same `notificationBus` interface.
- **A deploy can leave boards on the old process.** After SIGTERM, Next.js keeps open event streams until it is killed. Until then a board connected to the old process gets no updates; it catches up when it reconnects.
- **SSE needs a long-lived server.** The stream route sets `maxDuration = 300` and heartbeats every 25s, which suits a Node server. On a platform that caps request duration more aggressively, the client's auto-reconnect covers the gap but delivery becomes near-realtime rather than realtime.
- **Chat history is not paginated.** The channel loads the most recent 50 messages and the shared CRDT array is capped at 300 entries. There is no infinite scroll into older history; the full record lives in PostgreSQL.
- **`@mentions` resolve by display name, not by a picker.** Mentions match a member's display name, their name's first word, or their email's local part. There is no autocomplete UI. An exact name or email handle always beats another member's first-name alias and the longest name wins (names of up to four words); a handle two members share, exact or first-name, notifies neither, so use the full name; the author is left out of the roster first. `_` or `-` at the end of a handle is part of it (`@bob_` is not `@bob`); trailing full stops are dropped.
- **No per-user notification preferences.** Every trigger notifies every eligible member; there is no muting, digesting, or per-type opt-out.

### Resolved: the multi-session document test

`e2e/document.spec.ts` → _"should prevent simultaneous editing from multiple sessions and enforce read-only mode with takeover capability"_ failed from before Phase 5 until the read-only reason fix above. The hydration mismatch suspected here was real but separate: `useDocumentCollab` seeded `connectionStatus` and `saveState` from `provider`, which is `null` on the server and set in the browser. Both are now seeded to constants, as `useWorkspaceChat` does.
