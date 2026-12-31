# CI/CD, Docker and Sonar

Covers PRD section 13 (FR-24, SonarQube) and section 15 (CI/CD). Status: **CI
runs on GitHub** for every pull request and push to `develop` and `main`. **CD
has not run yet**, because `cd.yml` is not on `main` (see "What has and has not
been verified").

## Pipeline

```
feature/* ──PR──▶ develop ──PR──▶ main
                    │              │
   ci.yml (pull_request + push to develop/main)
   ┌───────────────┬──────────────┬────────────┬─────────────────────┐
   │ quality       │ collab-server│ build      │ e2e                 │
   │ lint          │ npm ci       │ next build │ postgres service    │
   │ type-check    │ type-check   │ (cached)   │ migrate deploy+diff │
   │ unit tests +  │ tsc build    │            │ playwright (CI=true)│
   │ coverage ─────┼──────────────┼────────────┼─ report on failure  │
   └──────┬────────┴──────────────┴────────────┴─────────────────────┘
          │        docker: app, tools, collab images in parallel (not pushed)
          ▼ coverage artifact
        sonar  (main and PRs into main only; skipped cleanly without
                SONAR_TOKEN / on fork PRs)
          scan + quality gate wait

   cd.yml (after a successful CI run for a push to main, + manual dispatch)
   images ──▶ deploy (environment: production)
   GHCR: <repo>-app, <repo>-app-tools, <repo>-collab   SSH + docker compose
   tags: <sha>, latest                                  (skipped w/o DEPLOY_*)
```

## Secrets and variables

Set under Settings > Secrets and variables > Actions. Nothing is required for CI
to be green; unset items skip the corresponding step.

| Name | Kind | Used by | Required | Purpose |
| --- | --- | --- | --- | --- |
| `SONAR_TOKEN` | secret | ci `sonar` | optional | Enables Sonar for `main` and pull requests into it. Unset (or fork PR) = job skips with a notice |
| `SONAR_HOST_URL` | variable | ci `sonar` | SonarQube Server only | e.g. `https://sonar.example.com`. Unset = `https://sonarcloud.io`, SonarQube Cloud's EU instance, which hosts this project's organization |
| `SONAR_PROJECT_KEY` | variable | ci `sonar` | optional | Defaults to the repository name |
| `SONAR_ORGANIZATION` | variable | ci `sonar` | SonarQube Cloud only | Organization key |
| `NEXT_PUBLIC_COLLAB_WS_URL` | variable | cd `images` | recommended | Public `ws(s)://` URL of the collab server. Inlined into the client bundle at build time |
| `NEXT_PUBLIC_SENTRY_DSN` | variable | cd `images` | optional | Browser monitoring. Inlined at build time; unset = browser Sentry and the `/monitoring` tunnel are off in the image (server Sentry still reads `SENTRY_DSN` at runtime). A DSN is public, so a variable, not a secret |
| `SENTRY_AUTH_TOKEN` | secret | cd `images` | optional | Source-map upload (passed as a BuildKit secret) |
| `SENTRY_ORG`, `SENTRY_PROJECT` | variables | cd `images` | optional | Sentry upload target |
| `DEPLOY_HOST` | secret | cd `deploy` | for deploy | SSH host |
| `DEPLOY_USER` | secret | cd `deploy` | for deploy | SSH user (must be able to run docker) |
| `DEPLOY_SSH_KEY` | secret | cd `deploy` | for deploy | Private key |
| `DEPLOY_PATH` | variable | cd `deploy` | for deploy | Directory on the host holding `.env` and the compose file |
| `DEPLOY_SSH_PORT` | secret | cd `deploy` | optional | Default 22 |
| `DEPLOY_KNOWN_HOSTS` | secret | cd `deploy` | required to deploy | `ssh-keyscan -p <DEPLOY_SSH_PORT> <DEPLOY_HOST>` output (same host string as `DEPLOY_HOST`; a non-22 port gives `[host]:port` entries), to pin the host key. With the other `DEPLOY_*` set but this missing, the deploy job fails instead of trusting the key on first use |
| `GHCR_PULL_TOKEN` | secret | cd `deploy` | if images are private | PAT with `read:packages` for the host to pull |

Also create the GitHub Environment `production` (add required reviewers).
Workflow `GITHUB_TOKEN` pushes to GHCR; no PAT is needed for that.

CI-only values (`DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `CI`,
`AUTH_TRUST_HOST`) are non-secret placeholders in `ci.yml`.

## Docker images in CI

The `docker` job builds the three images `cd.yml` ships (`app`, `tools`,
`collab`) in parallel, with the same contexts, targets and build-arg names, and
pushes nothing. It uses no secrets: the build args are placeholders, and without
a `SENTRY_AUTH_TOKEN` the source-map upload is skipped. When you change how
`cd.yml` builds an image, change this job too.

Layers are cached in the GitHub Actions cache, under the scopes CD uses. Only
pushes to `develop` and `main` write it; pull requests read what their base
branch or `main` saved, so the first run after `package-lock.json` changes
installs everything again. `next build` runs every time, because any source
change invalidates its layer.

## E2E in CI

`CI=true` makes `playwright.config.ts` start `npm run dev` (Next on 3000 and
the collab server on 1234) against the postgres service, 1 worker, 2 retries.
OAuth and Sentry are unconfigured. Stripe, SMTP and the CMS are local stand-ins
that the config starts itself, so the job needs no variables for them. No spec
is excluded. A production build would not do: it never uses the Stripe stub.

## Sonar

`sonar-project.properties` defines sources, tests, exclusions and
`sonar.javascript.lcov.reportPaths=coverage/lcov.info`. The job downloads the
`coverage` artifact from `quality` (produced by `npm run test:coverage`) and
runs `SonarSource/sonarqube-scan-action` with `sonar.qualitygate.wait=true`.
It covers code smells, security hotspots/vulnerabilities and coverage.

The scan runs only for `main` and for pull requests into `main`: SonarQube
Cloud's Free plan analyses nothing else. Runs for `develop` skip it with a
notice, so new findings show up on the release pull request. On a plan that
covers every branch, remove the `TARGET_BRANCH` check in the job's first step.
Turn off Automatic Analysis in the Sonar project, or the CI scan fails.

In SonarQube Server and Community Build, the default "Sonar way" gate looks at
new code only: no new issues, every new security hotspot reviewed, at least 80%
coverage and at most 3% duplication (the last two from 20 new lines on).
`server/src` files that no Jest test loads (the Express app, routes,
controllers, middleware and `config/env.ts`) count as 0%.

## Docker images

- `Dockerfile` (repo root): stages `deps`, `builder`, `tools`, `runner`.
  `runner` is `output: "standalone"` (every build except Vercel's, where
  `process.env.VERCEL` turns it off because Vercel's build adapter fails with
  it), non-root (`node`), has a HEALTHCHECK
  (`GET /login`) and `VOLUME /app/storage`.
- `server/Dockerfile`: collab server (`tsc` build, prod deps only, HEALTHCHECK `/health`).
- `NEXT_PUBLIC_COLLAB_WS_URL` and `NEXT_PUBLIC_SENTRY_DSN` are **build args**
  (inlined into the browser bundle). The collab URL must be the address the
  browser uses, not the compose service name.
- `tools` is built from `deps` (prisma CLI, schema, config), not from
  `builder`, so it never runs `next build`.
- `src/lib/env.ts` has no skip switch, so the builder stage sets placeholder
  `DATABASE_URL` / `AUTH_SECRET`. They do not reach the runner image.
- **Uploads**: avatars are written to `./storage/uploads` at runtime. Mount a
  persistent volume at `/app/storage` (compose does: named volume `uploads`),
  otherwise uploads vanish on redeploy.
- **Auth.js** in production rejects unknown hosts (`UntrustedHost`): the
  containers set `AUTH_TRUST_HOST=true`.
- **`APP_URL` is required.** In production the app builds email and Stripe
  links only from `APP_URL` (or Vercel's `VERCEL_URL`) and never from the
  request's Host header; without it registration, password reset and checkout
  fail. Compose refuses to start the app when it is unset.
- **Schema**: the one-shot `migrate` service (image target `tools`) runs
  `prisma migrate deploy`. A database created earlier with `prisma db push`
  already has the tables, so `migrate deploy` stops with P3005 until it is
  baselined once (see below).
- **First deploy with `User.sessionVersion`**: while the old and new app
  versions run together, a password changed on the old one does not end other
  sessions, and someone who logs in there may be asked to log in again.
- **First deploy with `verify_google_accounts`**: someone who signs up with
  Google on the old version after the migration ran is not marked as verified.
  Run the file again after the deploy (see the baseline steps for the command).
- **Migrations connect through `DIRECT_URL`** when it is set, else
  `DATABASE_URL` (`prisma.config.ts`). Set it when `DATABASE_URL` is a
  transaction pooler such as PgBouncer. Compose only sets `DATABASE_URL`.

### Baseline a database created with `prisma db push`

1. Check that the database already matches the schema. This must print
   "No difference detected":
   `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code`.
   If it lists differences, run `npx prisma db push` from this commit first
   (read its data-loss warnings). Baselining a database that is behind would
   mark the missing tables as created, and the app would fail at runtime.
2. For each folder in `prisma/migrations`, oldest first:
   `npx prisma migrate resolve --applied <name>`.
3. `normalize_user_email` changes rows, not tables, so marking it applied
   skips its work. Run it once by hand (it is safe to repeat):
   `npx prisma db execute --file prisma/migrations/20261222120000_normalize_user_email/migration.sql`.
4. `user_email_lower_index` adds an index that Prisma cannot describe, so
   neither `db push` nor the check in step 1 notices that it is missing. Create
   it by hand too (also safe to repeat):
   `npx prisma db execute --file prisma/migrations/20261223120000_user_email_lower_index/migration.sql`.
5. `verify_google_accounts` also changes rows only, so run it once by hand
   (also safe to repeat). Without it, people who signed up with Google are
   signed out everywhere at their next Google sign-in:
   `npx prisma db execute --file prisma/migrations/20261231090000_verify_google_accounts/migration.sql`.

Exception: if the differences in step 1 include the missing unique index on
`WorkspaceMember` (`workspaceId`, `userId`), alone or among others, do not
start with `db push`: it cannot build the index over duplicate memberships and
never merges them. First run the migration that merges the duplicates and adds
the index:
`npx prisma db execute --file prisma/migrations/20261222090000_unique_workspace_member/migration.sql`.
Then start again at step 1: `db push` can now apply whatever is left, and step
2 marks every migration as applied, this one included.

An older database can lack two columns which that migration reads, and it then
stops with `column "joinedAt" does not exist` (or `assigneeId`) and changes
nothing. Add them, then run it again:

```bash
npx prisma db execute --stdin <<'SQL'
ALTER TABLE "WorkspaceMember" ADD COLUMN IF NOT EXISTS "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "assigneeId" TEXT;
SQL
```

If `db push` then warns that `Task.status` would be dropped and recreated, do
not accept that: every task would lose its status. Convert the column in place,
as `20261218090000_sync_schema` does, and run `db push` again:

```bash
npx prisma db execute --stdin <<'SQL'
BEGIN;
CREATE TYPE "TaskStatus" AS ENUM ('BACKLOG', 'TODO', 'IN_PROGRESS', 'REVIEW', 'DONE');
ALTER TABLE "Task" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Task" ALTER COLUMN "status" TYPE "TaskStatus" USING (
    CASE WHEN "status" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'REVIEW', 'DONE')
         THEN "status"::"TaskStatus" ELSE 'TODO'::"TaskStatus" END
), ALTER COLUMN "status" SET DEFAULT 'TODO';
COMMIT;
SQL
```

On a deploy host, where Postgres is not published and there is no checkout,
run the same commands in the `migrate` container, with `APP_IMAGE` and
`APP_TAG` set to the release being deployed:
`docker compose run --rm migrate npx prisma ...` (add `-T` after `--rm` for the
commands that read SQL from standard input).

### Accounts that differ only by letter case

Email addresses are stored in lower case. The `normalize_user_email`
migration converts older rows, except where two accounts would end up with the
same address (`Ada@x.co` and `ada@x.co`): it never merges or deletes accounts.
Those keep working when the address is typed exactly as it was registered. After
the migration, list them with:

```sql
SELECT lower(btrim("email")) AS address,
       count(*) AS accounts,
       array_agg("email" || ' (' || "id" || ')' ORDER BY "email") AS spellings
FROM "User"
WHERE "email" IS NOT NULL
GROUP BY 1
HAVING count(*) > 1
ORDER BY 1;
```

No rows means nothing is left to do. Otherwise ask the owner which account to
keep and change the other one's address by hand.

### Run locally

```bash
cp .env.example .env        # set AUTH_SECRET, APP_URL and COLLAB_SECRET; DATABASE_URL in .env is ignored by compose
docker compose up --build   # app :3000, collab :1234, postgres internal
```

Optional compose variables: `APP_PORT`, `COLLAB_PORT`, `POSTGRES_*`,
`NEXT_PUBLIC_COLLAB_WS_URL`, `COLLAB_CORS_ORIGIN` (restrict it in production),
`COLLAB_ROOM_IDLE_SECONDS` (how long an empty room stays in memory, default 600),
`COLLAB_SENTRY_DSN` (error monitoring of the collab server, read at runtime from
the host's `.env`, so CD needs no variable for it).

### Deploy host prerequisites

Docker + compose plugin; `$DEPLOY_PATH/.env` with `AUTH_SECRET`, `APP_URL`,
`COLLAB_SECRET`, `POSTGRES_PASSWORD` (letters and digits only: it goes into the
database URL unescaped) and any optional integrations; a TLS reverse proxy in front
of ports 3000 and 1234 (the browser needs `wss://`). A plain Caddy
`reverse_proxy` to each port is enough: it passes on WebSockets, event streams
and the `X-Forwarded-*` headers that sign-in needs for `https`.

The deploy job copies `docker-compose.yml`, then, with `APP_IMAGE`,
`COLLAB_IMAGE` and `APP_TAG` set to the pushed sha images:

1. `docker compose pull`. A missing image stops the deploy here, and nothing
   that runs is touched.
2. `docker compose run migrate`, while the old version still serves. A failed
   migration stops the deploy with the old version still up. The job log shows only
   the migration's name and the error codes; the full output, which can quote rows,
   is in `$DEPLOY_PATH/migrate.log` on the host. Prisma then refuses
   every later deploy, a rollback too (P3009), until the migration is marked:
   `docker compose run --rm migrate npx prisma migrate resolve --rolled-back <name>`.
3. `docker compose up -d --wait`. The app is away for a few seconds, and the job
   fails when it does not become healthy. It then lists the container states; read
   the log on the host with `docker compose logs app`.

The old version runs on the new schema from step 2 until step 3, and for as long
as a failed deploy stays unresolved. So a migration must keep the previous
release working: add columns and tables first, and drop or rename the old ones
in a later release.

Step 1 also refreshes `postgres:17-alpine`. When that image changed, the
database restarts during step 2.

To run compose by hand on the host, export the same three variables first.
Without them compose looks for the local image names and tries to build them.

The app's action ids change with every image built without the previous build's
`.next/cache`, as on a CI runner. A page that was open during such a release
cannot save or send until it is reloaded. Not every place says so: a chat message,
for one, only shows "Not sent". Document text typed meanwhile survives the reload.

`docker image prune -f` removes only untagged images. Every release leaves its
three sha-tagged images on the host, so remove old ones by hand from time to time.

## Recommended branch protection

For `develop` and `main`: require PRs, require status checks `Lint, type-check,
unit tests`, `Collab server build`, `Next.js build`, `Docker image (app)`,
`Docker image (tools)`, `Docker image (collab)`, `Playwright e2e` (and
`Sonar analysis` once configured), require branches up to date, block force
pushes. `main`: also require a review and restrict who can push.

## What has and has not been verified

Verified on GitHub: CI runs on pull requests and on pushes to `develop`; lint,
type-check, unit tests with coverage, both builds and the e2e run pass there.
`SONAR_TOKEN` is set, so the `sonar` job scans on `main` and on pull requests
into it; elsewhere it skips. Its first real run, on the first release pull
request, failed before analysing anything, because the unset `SONAR_HOST_URL`
reached the scanner as an empty string. The job now falls back to
`https://sonarcloud.io`.

Verified locally: all three images build with Docker; `ci.yml` and `cd.yml`
pass `actionlint`; the stack from `docker compose up --build` on one machine
(Docker 29, Compose 5.8): migrations on an empty database, non-root app and
collab server, sign-up by email, live board, document and chat, uploads,
analytics and the service worker, over http and behind Caddy with a self-signed
certificate; database and uploads after `down` and `up`; open pages after each
server restarts; the deploy job's remote script, run locally with a stand-in
registry and without its `postgres` pull and `image prune`; a Sonar scan with this
repository's properties against SonarQube Community Build 26.12.

Not verified: the `docker` job and its layer cache until the first pull request
that has it; `cd.yml` on GitHub (GHCR push, SSH, a real host), because GitHub
starts a `workflow_run` workflow only from the default branch and `cd.yml` is not
on `main` yet; a complete `sonar` scan on GitHub, which only a run for `main` or
a pull request into it can show.

## How CD is gated

- `cd.yml` runs on `workflow_run` of `CI` for branch `main`; the `images` job continues only when that run concluded `success` and was triggered by a `push` (not a PR). It checks out and tags `workflow_run.head_sha`, the commit CI tested. `workflow_dispatch` runs only from `main` (dispatching from another branch skips every job) and builds `main`'s tip without waiting for CI. Re-running an older successful CI run on `main` redeploys that older commit and moves `:latest` back to it, which serves as the rollback path.
- GitHub reads a `workflow_run` workflow from the **default branch**, so this gating takes effect once `cd.yml` is on the default branch.
- `GHCR_PULL_TOKEN` reaches the host only on stdin (`docker login --password-stdin` in its own `ssh` call), never in a remote command line, where any user on the host could read it from the process list.
- SSH runs with `StrictHostKeyChecking yes` against `DEPLOY_KNOWN_HOSTS`; there is no trust-on-first-use fallback.
