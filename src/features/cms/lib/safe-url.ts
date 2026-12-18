const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const IMAGE_PROTOCOLS = new Set(["http:", "https:"]);

/** Any origin that cannot be real, to resolve relative URLs against. */
const PROBE_ORIGIN = "https://site-relative.invalid";

/**
 * A path or fragment that stays on this site once a browser resolves it. The
 * check resolves the URL rather than reading its first characters, because
 * browsers treat `\` as `/` and drop tabs and newlines: `/\evil.com` and
 * `/\t/evil.com` are both protocol-relative links to evil.com.
 */
function isSiteRelative(url: string): boolean {
    if (!(url.startsWith("/") || url.startsWith("#"))) return false;
    try {
        return new URL(url, PROBE_ORIGIN).origin === PROBE_ORIGIN;
    } catch {
        return false;
    }
}

function protocolOf(url: string): string | null {
    try {
        return new URL(url).protocol;
    } catch {
        return null;
    }
}

/**
 * A link target from CMS content, or `null` when it is not safe to render.
 * Only site-relative paths and http(s)/mailto URLs pass, so a `javascript:`
 * or `data:` URL typed into the CMS never becomes a clickable link.
 */
export function safeLinkUrl(url: string): string | null {
    const trimmed = url.trim();
    if (isSiteRelative(trimmed)) return trimmed;
    const protocol = protocolOf(trimmed);
    return protocol && LINK_PROTOCOLS.has(protocol) ? trimmed : null;
}

/**
 * An image URL from CMS content. Strapi's upload provider returns paths like
 * `/uploads/a.png`, which are resolved against the CMS origin.
 */
export function safeImageUrl(url: string, cmsBaseUrl: string): string | null {
    const trimmed = url.trim();
    // Only a path is an upload; a bare `#fragment` is not an image.
    const absolute =
        trimmed.startsWith("/") && isSiteRelative(trimmed)
            ? `${cmsBaseUrl}${trimmed}`
            : trimmed;
    const protocol = protocolOf(absolute);
    return protocol && IMAGE_PROTOCOLS.has(protocol) ? absolute : null;
}
