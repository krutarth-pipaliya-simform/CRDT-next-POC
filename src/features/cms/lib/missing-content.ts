import type { Metadata } from "next";

/**
 * Metadata for a slug the CMS does not have. The page then calls
 * `notFound()`, for which Next adds the `noindex` tag itself. Both the page's
 * `generateMetadata` (client-side navigation) and `not-found.tsx` (a 404
 * document) use it.
 */
export const MISSING_CONTENT_METADATA: Metadata = { title: "Page not found" };
