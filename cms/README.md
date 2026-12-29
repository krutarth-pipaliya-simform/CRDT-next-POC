# Headless CMS setup (Strapi v5)

Converge reads its blog, product announcements, documentation and release notes
from a headless CMS over Strapi v5's REST Content API. This folder holds the
content-type definitions and the setup steps. It is **not** a Strapi project:
nothing here is installed or run by the app.

> Status: run by hand against a local Strapi 5.68.0 (Community, SQLite,
> `strapi develop`): these content types, the token, every content page, uploaded
> images and the webhook. The automated browser tests use the fixture server in
> `e2e/fixtures/cms-server.mjs`, which mimics Strapi's REST responses. Not tried:
> Strapi in production mode, other databases, or a cloud upload provider.

## Content types

| Folder                  | Plural API id   | Page in the app                              |
| ----------------------- | --------------- | -------------------------------------------- |
| `schemas/article/`      | `articles`      | `/blog`, `/blog/[slug]`                      |
| `schemas/announcement/` | `announcements` | `/announcements`, strip on `/` and dashboard |
| `schemas/doc/`          | `docs`          | `/docs`, `/docs/[slug]` (grouped by section) |
| `schemas/release-note/` | `release-notes` | `/changelog`                                 |

All four use Draft & Publish. The app only ever receives published entries
(Strapi's REST API returns `status=published` by default). Rich text is a
Strapi **Blocks** field named `body`.

Blog articles and announcements are ordered and dated by `publishedAt`, which
Strapi sets again on **every** publish. Correcting an old entry and publishing it
moves it to the top with today's date. Release notes use their own `releaseDate`.

## Create them in a Strapi project

1. Create or open a Strapi v5 project (`npx create-strapi@latest`).
2. For each type (`article`, `announcement`, `doc`, `release-note`), copy
   `schemas/<name>/schema.json` to
   `src/api/<name>/content-types/<name>/schema.json` in the Strapi project.
3. Give each type a controller, a service and a router. Without them its API
   answers 404. In a TypeScript project they are three short files:

    ```ts
    // src/api/<name>/controllers/<name>.ts
    import { factories } from "@strapi/strapi";
    export default factories.createCoreController("api::<name>.<name>");

    // src/api/<name>/services/<name>.ts
    import { factories } from "@strapi/strapi";
    export default factories.createCoreService("api::<name>.<name>");

    // src/api/<name>/routes/<name>.ts   (the folder is `routes`)
    import { factories } from "@strapi/strapi";
    export default factories.createCoreRouter("api::<name>.<name>");
    ```

    Or do it the other way round: create the type in the Content-Type Builder
    first, with the same singular and plural names and any one field, which
    writes these files, then overwrite the `schema.json` it generated. The
    builder refuses a name whose schema is already in the project.

4. Stop and start Strapi, even under `strapi develop`, so it registers the types.
   Each `/api/<plural id>` then answers 403 without a token, not 404.

## Token and permissions

1. Settings > API Tokens > Create new API Token, type **Read-only** (or
   **Custom** with `find` on all four types; the app uses nothing else).
2. Put it in the app's `.env`:

    ```bash
    CMS_API_URL="https://cms.example.com"   # origin only, no /api
    CMS_API_TOKEN="<the token>"
    ```

The token is only used by server code (`server-only`); it never reaches the
browser. Leave both unset and the content pages show a "Content is not set up"
notice instead of failing.

Images in the text load in the visitor's browser from the address Strapi saved
when the image was inserted: the one the admin panel was opened on, or Strapi's
`server.url` when the admin is hosted elsewhere. Insert images while using
Strapi's public address; changing `CMS_API_URL` later does not change them.

## Publish webhook (cache revalidation)

Responses are cached by Next for five minutes. To refresh sooner when someone
publishes:

1. Set `CMS_REVALIDATE_SECRET="<long random string>"` in the app's `.env`.
2. Settings > Webhooks > Create new webhook:
    - URL: `https://<app>/api/cms/revalidate`
    - Header: `Authorization` = `Bearer <the same secret>` (or `X-Cms-Secret`)
    - Events: Entry publish, unpublish, update (and delete)

The route expires every CMS response (`revalidateTag("cms", { expire: 0 })`);
the next visit refetches. **Trigger** on the webhook's page should report 200.
`api/cms` is excluded from the auth proxy so Strapi is not redirected to
`/login`.

## Local development without Strapi

```bash
node e2e/fixtures/cms-server.mjs        # listens on :4103
```

and in `.env`:

```bash
CMS_API_URL="http://localhost:4103"
CMS_API_TOKEN="fixture-token"
```

Playwright starts the same server automatically (see `playwright.config.ts`).
