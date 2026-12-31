import { expect, type APIRequestContext } from "@playwright/test";

import { MAIL_INBOX_URL } from "./mail-config";

interface Mail {
    to: string;
    subject: string;
    body: string;
}

/** The link in the only email sent to `address` so far, as its button opens it. */
export async function emailedLink(
    request: APIRequestContext,
    address: string,
    subject: string,
): Promise<string> {
    const response = await request.get(`${MAIL_INBOX_URL}/mail`, {
        params: { to: address },
    });
    const mails: Mail[] = await response.json();
    expect(
        mails.map((mail) => mail.subject),
        "The app under test must send its email to the mail sink: stop your dev server and let Playwright start one",
    ).toEqual([subject]);

    const links = Array.from(
        mails[0].body.matchAll(/href="([^"]+)"/g),
        ([, href]) => href.replaceAll("&amp;", "&"),
    );
    // The button and the address to copy lead to the same place.
    expect(new Set(links).size).toBe(1);
    return links[0];
}
