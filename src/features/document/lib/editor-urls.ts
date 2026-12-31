/** Far longer than real addresses; parsing a huge one can freeze the tab. */
const MAX_LENGTH = 8_000;

const LINK_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);
const IMAGE_PROTOCOLS = new Set(["http:", "https:"]);

/** `mailto:`, `javascript:` and so on; `localhost:3000` is a host and port. */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i;
/** Stops at the first dot it can, so a long run of dots is read only once. */
const EMAIL = /^[^\s@/:?#]+@[^\s@/:?#][^\s@/:?#.]*\.[^\s@/:?#]+$/;

/** Any origin that cannot be real, to resolve site paths against. */
const PROBE_ORIGIN = "https://site-relative.invalid";

function parse(url: string, base?: string): URL | null {
    try {
        return new URL(url, base);
    } catch {
        return null;
    }
}

/** This computer, by the hostname as `URL` normalizes it. */
const LOCAL_HOST = /^(?:(?:.+\.)?localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * `example.com/a` typed without a scheme, as an https address, or as http when
 * the host is this computer: a development server rarely has a certificate.
 */
function parseBareHost(value: string): URL | null {
    if (/\s/.test(value)) return null;
    const address = value.replace(/^[/\\]+/, "");
    const url = parse(`https://${address}`);
    if (url === null) return null;
    // Parsed again, not edited: the https parse drops a typed `:443`.
    if (LOCAL_HOST.test(url.hostname)) return parse(`http://${address}`);
    // One word is a typo or a relative path, not a site.
    return url.hostname.includes(".") ? url : null;
}

/** A path or fragment that is still on this site once a browser resolves it. */
function isSitePath(value: string): boolean {
    return (
        /^[/#]/.test(value) &&
        parse(value, PROBE_ORIGIN)?.origin === PROBE_ORIGIN
    );
}

/**
 * The address to store for a link someone typed, or `null` if it is not one.
 * A bare domain gets `https://` (stored as typed it would be a path on this
 * site), this computer's own addresses get `http://`, and an email address gets
 * `mailto:`. Only web, mail and phone schemes pass, so `javascript:` never
 * becomes a link.
 */
export function normalizeLinkUrl(input: string): string | null {
    const value = input.trim();
    if (value.length > MAX_LENGTH) return null;
    if (isSitePath(value)) return value;
    if (EMAIL.test(value)) return `mailto:${value}`;

    const url = SCHEME.test(value) ? parse(value) : parseBareHost(value);
    return url && LINK_PROTOCOLS.has(url.protocol) ? url.href : null;
}

/** The same for an image address: http(s) or a path on this site only. */
export function normalizeImageUrl(input: string): string | null {
    const value = input.trim();
    if (value.length > MAX_LENGTH) return null;
    if (value.startsWith("/") && isSitePath(value)) return value;

    const url = SCHEME.test(value) ? parse(value) : parseBareHost(value);
    return url && IMAGE_PROTOCOLS.has(url.protocol) ? url.href : null;
}
