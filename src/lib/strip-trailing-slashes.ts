/**
 * Removes every trailing slash, so a path can be appended to a configured
 * URL. A loop, because `/\/+$/` takes quadratic time on a long run of slashes
 * that is not at the end.
 */
export function stripTrailingSlashes(url: string): string {
    let end = url.length;
    while (end > 0 && url[end - 1] === "/") end--;
    return url.slice(0, end);
}
