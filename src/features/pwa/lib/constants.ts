/**
 * Names shared between the app and the service worker. `public/sw.js` is
 * served as is and cannot import this file, so it repeats them;
 * `service-worker.test.ts` fails when the two disagree.
 */

/** Response header naming the sign-in that rendered a page. */
export const SESSION_HEADER = "x-converge-session";

/** Its value on the sign-in pages: nobody is signed in. */
export const ANONYMOUS_SESSION = "none";

/** Every cache of saved pages starts with this. */
export const PAGES_CACHE_PREFIX = "converge-pages-";

export const PWA_DB_NAME = "converge-pwa";
export const PWA_DB_VERSION = 1;
export const OUTBOX_STORE = "outbox";
export const META_STORE = "meta";

/** Background Sync tag that replays the outbox. */
export const OUTBOX_SYNC_TAG = "converge-outbox";

export const SERVICE_WORKER_URL = "/sw.js";
/** The worker asks the network first for build assets, for `next dev`. */
export const SERVICE_WORKER_DEV_URL = "/sw.js?dev=1";
