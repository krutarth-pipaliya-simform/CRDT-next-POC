"use client";

export interface InlineScriptProps {
    html: string;
}

/**
 * A script the browser runs while it parses the server's HTML.
 *
 * It must stay a Client Component: `type` has to be worked out again in the
 * browser, where a script React creates never runs and an executable type logs
 * an error. That happens on a 404 response, which is rendered in the browser.
 */
export function InlineScript({ html }: InlineScriptProps) {
    return (
        <script
            type={
                typeof window === "undefined" ? "text/javascript" : "text/plain"
            }
            suppressHydrationWarning
            dangerouslySetInnerHTML={{ __html: html }}
        />
    );
}
