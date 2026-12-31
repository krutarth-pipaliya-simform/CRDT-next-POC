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
- **Uploads**: profile pictures, document images and chat files are written to
  `./storage/uploads` at runtime (unless a Blob store is set, see below). Mount a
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
  Run the file again after the deploy (see "Between the migration and the
  deployment" for the command).
- **Migrations connect through `DIRECT_URL`** when it is set, else
  `DATABASE_URL` (`prisma.config.ts`). Set it when `DATABASE_URL` is a
  transaction pooler such as PgBouncer. Compose only sets `DATABASE_URL`.

### Uploads on Vercel

A Vercel deployment cannot keep files on its disk. Until a store is connected,
uploading there fails with "File uploads are not set up on this server yet";
everything else works. Vercel Blob is on the Hobby plan too. Once:

1. In the Vercel project: **Storage**, **Create Storage**, **Blob**, access
   **Private**. A public store does not work: the app asks for private files and
   the store refuses.
2. Connect it to the project for Production. That sets `BLOB_STORE_ID`, and the
   app signs in with Vercel's own short-lived token, so there is no secret to
   copy. For Preview, connect a second store or none: a preview that shares the
   production store can delete its files.
3. Redeploy. Changed variables reach only new deployments.
4. Upload a profile picture, reload, and open a chat file in a signed-out
   window: it must answer 401.

`BLOB_READ_WRITE_TOKEN` is only for using such a store from another host. It
is a secret that can read and delete every file.

What to know:

- **Files up to 4 MB.** Vercel answers 413 to a
  [request over 4.5 MB](https://vercel.com/docs/functions/limitations#request-body-size)
  before the app runs, and uploads pass through the app, which checks them. So a
  build for Vercel lowers every upload limit to 4 MB (elsewhere 5 MB for images
  and 8 MB for chat files), and the browser refuses larger files with a message.
  Vercel's 20 MiB option needs a paid plan. Uploading straight to the store
  would show its address to the browser and skip the check of the bytes.
- **Free allowance** ([limits](https://vercel.com/docs/vercel-blob/usage-and-pricing)):
  1 GB stored, 10 GB transfer, 10,000 reads that miss Vercel's cache and 2,000
  uploads or listings a month. Over it, Hobby loses access to Blob for 30 days.
  Then uploads fail and pictures are missing; the errors are in Sentry.
  Profile pictures and document images can be requested without signing in, so
  a stranger could use the allowance up.
- **Deleted files** can stay in Vercel's cache for up to a minute. Chat files are
  not served in that time, because their message is gone.
- **Deleting a big workspace**: the store limits how fast files are deleted. The
  app waits and goes on for up to a minute per folder. What is left is reported
  as "… of … files under … were not deleted" and must be removed in the store by
  hand; document images there still open for anyone who has their address.
- **Moving from a disk**: files are not copied. Upload the contents of
  `storage/uploads` to the store under the same names before switching.
  A file over 4.5 MB cannot be served by Vercel.

### Baseline a database created with `prisma db push`

Such a database has the tables but no complete migration history, so
`prisma migrate deploy` stops with P3005 or fails. Do this once; later releases
need only `migrate deploy`. Three rules:

- **If `migrate deploy` fails or is interrupted, stop and restore the backup.**
  Do not repeat it or use `migrate resolve`: half of a migration may have stayed.
- Never run `prisma db push`, and never accept a data-loss warning.
- Rehearse all of it on a restored copy first (see "Restore").

#### 1. Prepare

You need Docker, a SQL console for the database (the provider's will do) and a
checkout, after `npm ci --legacy-peer-deps`, of the exact commit you will deploy:
the head of the release pull request until it is merged, then `main`. It must
contain `prisma/baseline`. On a deploy host, read "On a deploy host" first.

Use **one terminal** for everything: a new one has no `DIRECT_URL` and silently
uses the database in `.env`. Paste the database's direct (not pooled) address,
without `?schema=` or `?pgbouncer=`, which `pg_dump` rejects (`?sslmode=` is
fine). Nothing is shown while you paste:

```bash
read -rs DIRECT_URL && export DIRECT_URL
```

#### 2. Find out what the database has

These commands only read. The first prints the name and host: check them.

```bash
npx prisma migrate status
npx prisma migrate diff --from-config-datasource --to-schema prisma/baseline/pushed-schema.prisma --exit-code
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code
```

| `status` lists as not yet applied | "No difference detected" from | Do |
| --- | --- | --- |
| every migration | the first `diff` (what `main` pushed, commit `fc43dba`) | A |
| all but `20260821091821_init` and `20260821100500_update_auth_schema` | the first `diff` | A, with only the last command of A3 |
| every migration | the second `diff` (this checkout's schema) | B |
| anything else | | **Stop.** Do not run `migrate deploy`. Work out the steps on a restored copy |

#### 3. Back up, just before A or B

Everything written after the backup is lost if you restore it, so choose a quiet
moment. `SHOW server_version;` in the SQL console gives the server's version: use
exactly that major version in place of 17 here and under "Restore" (a newer one
writes settings that an older server rejects). Every backup gets its own file, so
a later one never replaces it; note its name:

```bash
BACKUP=~/before-baseline-$(date +%Y%m%d-%H%M%S).dump; echo "$BACKUP"
(umask 077 && docker run --rm -e DIRECT_URL postgres:17 sh -c 'pg_dump --format=custom "$DIRECT_URL"' > "$BACKUP")
docker run --rm -i postgres:17 pg_restore --list < "$BACKUP"
```

The last command must list the tables. The file holds personal data: delete it
when it is no longer needed.

#### A. The schema `main` pushed

1. A task status that the app does not know becomes `TODO`. Look in the SQL
   console (`prisma db execute` prints no rows):
   `SELECT "status", count(*) FROM "Task" GROUP BY 1;`
2. Run `npx prisma migrate status` once more, check the name **and** the host (a
   rehearsal copy can be on the same host), then upgrade:

   ```bash
   npx prisma db execute --file prisma/baseline/upgrade-pushed-schema.sql
   ```

   The file is one transaction, so an error changes nothing. **If the command was
   interrupted**, the server may still finish it. Wait until this returns no rows:
   `SELECT pid FROM pg_stat_activity WHERE query LIKE '-- One-time upgrade%' AND state <> 'idle';`
   Then run the first `diff` again. "No difference detected": repeat this step.
   Otherwise repeat it too, but expect `type "UserStatus" already exists`, which
   means that it was applied: go on with 3. Any other error: restore.
3. Mark the migrations it stands for as applied, and **only** those. P3008
   (already recorded) is fine:

   ```bash
   npx prisma migrate resolve --applied 20260821091821_init
   npx prisma migrate resolve --applied 20260821100500_update_auth_schema
   npx prisma migrate resolve --applied 20261218090000_sync_schema
   ```

4. Run all the others: `npx prisma migrate deploy`. If it does not end with "All
   migrations have been successfully applied", restore.
5. The second `diff` must now print "No difference detected". Deploy at once: see
   "Between the migration and the deployment".

#### B. The schema of this checkout

1. Mark every migration as applied. P3008 is fine:

   ```bash
   for m in prisma/migrations/*/; do npx prisma migrate resolve --applied "$(basename "$m")"; done
   ```

2. That skips what migrations do to rows, and an index that Prisma cannot see. Run
   those by hand; all are safe to repeat:
   - `npx prisma db execute --file prisma/migrations/20261222120000_normalize_user_email/migration.sql`
   - `npx prisma db execute --file prisma/migrations/20261223120000_user_email_lower_index/migration.sql`
   - `npx prisma db execute --file prisma/baseline/backfill-current-schema.sql`
     (completion dates of finished tasks, targets of document notifications)
   - `npx prisma db execute --file prisma/migrations/20261231090000_verify_google_accounts/migration.sql`
     (marks proven Google accounts as verified; without it they are signed out
     everywhere at their next Google sign-in)
3. This list ends at `20261231090000_verify_google_accounts`. Read every later
   migration, and if it changes rows, make that change by hand too.
4. `npx prisma migrate deploy` must print "No pending migrations to apply", and the
   second `diff` "No difference detected".

#### Restore

Always into a **new, empty database**, never over the old one: `pg_restore` there
fails half way and mixes old and new rows, with `--clean` too. The provider's own
snapshot or point-in-time restore to a new database or branch does the same job.

1. Create the empty database at the provider, and put its direct address in the
   same terminal: `read -rs DIRECT_URL && export DIRECT_URL`. Run
   `npx prisma migrate status` and check that it prints the name and host of the
   **new** database.
2. Restore. `echo "$BACKUP"` must print the file you want; set it if not. The
   restore must print no errors:

   ```bash
   docker run --rm -i -e DIRECT_URL postgres:17 sh -c 'pg_restore --no-owner --no-acl --dbname="$DIRECT_URL"' < "$BACKUP"
   ```

3. Repeat the checks under 2: they must give the same row of the table as before.
4. **In a rehearsal**, go on with A or B on this copy, then delete it. Before the
   real run, paste the real database's address again and repeat 2 and 3: check the
   name and host, and take a **new** backup, because the first one lacks everything
   written since.

   **In an emergency only**, point the app at it: change `DATABASE_URL` (pooled, if it was) and `DIRECT_URL`
   and redeploy the version that was running. On Vercel, changed variables reach
   only new deployments. Then find the cause, keep the dump, and start again
   from 1.

#### On a deploy host

Postgres is not published there and there is no checkout. Export `APP_IMAGE`,
`COLLAB_IMAGE` and `APP_TAG` for the release being deployed. Leave `DIRECT_URL`
out. Then:

- Every `npx prisma` command: run it in the shell that
  `docker compose run --rm migrate sh` opens.
- SQL console: `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'`
- Backup:

  ```bash
  BACKUP=before-migration-$(date +%Y%m%d-%H%M%S).dump; echo "$BACKUP"
  (umask 077 && docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" --format=custom "$POSTGRES_DB"' > "$BACKUP")
  docker compose exec -T postgres pg_restore --list < "$BACKUP"
  ```

- Restore, into a new database `restored` (take another name if it exists):

  ```bash
  docker compose exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" restored'
  docker compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" --no-owner --no-acl --dbname=restored' < "$BACKUP"
  ```

  In a rehearsal, run this first in the `migrate` shell, which otherwise works on
  the live database, and check the name that `npx prisma migrate status` prints:
  `export DATABASE_URL="${DATABASE_URL%/*}/restored"`

  **In an emergency only**, set `POSTGRES_DB=restored` in `.env`, export the three variables for the
  version that was running (`docker compose ps` shows its images), and run
  `docker compose up -d --wait`.

### Between the migration and the deployment

Migrate first, then deploy at once: the new version needs the new schema. If a
merge to `main` deploys by itself, as a connected Vercel project does, migrate
before that merge. Choose a quiet moment, because the version from before
`normalize_user_email` keeps running on the changed data until it is replaced:

- It looks an address up exactly as typed. Someone registered as `Ada@x.co` is
  now stored as `ada@x.co` and **cannot sign in with a password** by typing the
  old spelling; `ada@x.co` works. The new version accepts both.
- Someone can still register there with capitals, even for an address that already
  has an account. So after the deployment run `normalize_user_email` once more
  (`npx prisma db execute --file prisma/migrations/20261222120000_normalize_user_email/migration.sql`)
  and the query under "Accounts that differ only by letter case".
- Someone who signs up there with Google is not marked as verified. So after the
  deployment run `verify_google_accounts` once more too
  (`npx prisma db execute --file prisma/migrations/20261231090000_verify_google_accounts/migration.sql`).

Going back to that old version brings the first problem back for as long as it
runs.

**Previews must not share the production database.** A preview runs the code of
its own branch, which may expect another schema, and everything done there
changes real data. On Vercel, give the Preview environment its own `DATABASE_URL`
and `DIRECT_URL`, and set the production values for Production only.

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
   every later deploy, a rollback too (P3009). See "When a migration fails".
3. `docker compose up -d --wait`. The app is away for a few seconds, and the job
   fails when it does not become healthy. It then lists the container states; read
   the log on the host with `docker compose logs app`.

**When a migration fails** or is interrupted, part of it may have stayed: Prisma
sends its statements one by one, unless the file has its own `BEGIN` and `COMMIT`.
So restore the backup into a new database, as under "On a deploy host" above, and
fix the migration before the next deploy. The deploy job makes no backup: take one
before you release a migration. Without one, compare the database with the
migration's file by hand. Then either run what is missing and mark it with
`npx prisma migrate resolve --applied <name>`, or undo what stayed and mark it with
`--rolled-back`. Marking alone is not enough: with `--rolled-back` the next deploy
fails on what is already there, with `--applied` the rest never runs.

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

Vercel Blob was only tested against a local stand-in of its API
(`src/test/blob-stand-in.ts`), with the token and not with Vercel's own sign-in.

Not verified: uploads on a real Vercel deployment with a real store; the `docker` job and its layer cache until the first pull request
that has it; `cd.yml` on GitHub (GHCR push, SSH, a real host), because GitHub
starts a `workflow_run` workflow only from the default branch and `cd.yml` is not
on `main` yet; a complete `sonar` scan on GitHub, which only a run for `main` or
a pull request into it can show.

## How CD is gated

- `cd.yml` runs on `workflow_run` of `CI` for branch `main`; the `images` job continues only when that run concluded `success` and was triggered by a `push` (not a PR). It checks out and tags `workflow_run.head_sha`, the commit CI tested. `workflow_dispatch` runs only from `main` (dispatching from another branch skips every job) and builds `main`'s tip without waiting for CI. Re-running an older successful CI run on `main` redeploys that older commit and moves `:latest` back to it, which serves as the rollback path.
- GitHub reads a `workflow_run` workflow from the **default branch**, so this gating takes effect once `cd.yml` is on the default branch.
- `GHCR_PULL_TOKEN` reaches the host only on stdin (`docker login --password-stdin` in its own `ssh` call), never in a remote command line, where any user on the host could read it from the process list.
- SSH runs with `StrictHostKeyChecking yes` against `DEPLOY_KNOWN_HOSTS`; there is no trust-on-first-use fallback.
