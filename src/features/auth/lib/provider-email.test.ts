import {
    provenEmail,
    requestGitHubProfile,
} from "@/features/auth/lib/provider-email";

jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

const realFetch = global.fetch;
afterEach(() => {
    global.fetch = realFetch;
});

/** GitHub's answers; `emails` null is a refusal. */
function github(email: string | null, emails: object[] | null | "down") {
    global.fetch = jest.fn(async (url: string | URL | Request) => {
        const isEmails = String(url).endsWith("/user/emails");
        if (isEmails && emails === "down") throw new TypeError("fetch failed");
        return isEmails
            ? new Response(JSON.stringify(emails), {
                  status: emails ? 200 : 403,
              })
            : new Response(JSON.stringify({ id: 7, login: "ada", email }));
    });
    return requestGitHubProfile("token");
}
const entry = (email: string, primary: boolean, verified: boolean) => ({
    email,
    primary,
    verified,
    visibility: null,
});

it("trusts an address only when the provider says it is verified", () => {
    expect(provenEmail({ email: "Ada@x.co", email_verified: true })).toBe(
        "ada@x.co",
    );
    expect(provenEmail({ email: "a@x.co", email_verified: false })).toBeNull();
    expect(provenEmail({ email: "a@x.co" })).toBeNull();
    expect(provenEmail(undefined)).toBeNull();
});

describe("the GitHub profile", () => {
    it("uses the primary address, or the public one if there is one", async () => {
        const emails = [
            entry("old@x.co", false, true),
            entry("Ada@x.co", true, true),
        ];
        const profile = await github(null, emails);
        expect(profile).toMatchObject({ id: 7, login: "ada" });
        expect(provenEmail(profile)).toBe("ada@x.co");
        expect(provenEmail(await github("OLD@x.co", emails))).toBe("old@x.co");
    });

    it.each([
        ["is unverified", null, [entry("ada@x.co", true, false)], false],
        [
            "is not in the list",
            "ada@x.co",
            [entry("b@x.co", true, true)],
            false,
        ],
        ["list is refused", "ada@x.co", null, true],
        ["list cannot be fetched", "ada@x.co", "down" as const, true],
    ])("has no address when it %s", async (_, email, emails, unavailable) => {
        expect(await github(email, emails)).toMatchObject({
            email: null,
            email_verified: false,
            email_unavailable: unavailable,
        });
    });

    it("fails when the profile itself cannot be fetched", async () => {
        global.fetch = jest.fn().mockRejectedValue(new TypeError("down"));
        await expect(requestGitHubProfile("token")).rejects.toThrow("down");
    });
});
