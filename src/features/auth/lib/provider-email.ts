import type { Profile } from "next-auth";
import { z } from "zod";

import { reportError } from "@/lib/report-error";
import { normalizeEmail } from "@/schemas/auth";

/** The address the provider says it has verified as this person's, or null. */
export function provenEmail(profile: Profile | undefined): string | null {
    return profile?.email && profile.email_verified === true
        ? normalizeEmail(profile.email)
        : null;
}

const githubUserSchema = z.looseObject({ email: z.string().nullish() });
const githubEmailsSchema = z.array(
    z.object({
        email: z.string(),
        primary: z.boolean(),
        verified: z.boolean(),
    }),
);

/**
 * The GitHub profile, with the address only if GitHub verified it. Replaces the
 * request built into Auth.js, which takes the primary address and never looks
 * at `verified`, so anyone could sign in under an address that is not theirs.
 */
export async function requestGitHubProfile(
    accessToken: string | undefined,
): Promise<Profile> {
    const get = (path: string) =>
        fetch(`https://api.github.com${path}`, {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "User-Agent": "authjs",
            },
        });

    // Without the list no address is proven, which still lets in someone whose
    // GitHub is linked already. `null` tells that from an unverified address.
    const getEmails = async () => {
        try {
            const response = await get("/user/emails");
            return response.ok
                ? githubEmailsSchema.parse(await response.json())
                : null;
        } catch (error) {
            reportError("[auth] GitHub email list failed", error);
            return null;
        }
    };

    const [userResponse, emails] = await Promise.all([
        get("/user"),
        getEmails(),
    ]);
    const user = githubUserSchema.parse(await userResponse.json());

    // The public address if there is one, as Auth.js does.
    const publicEmail = user.email && normalizeEmail(user.email);
    const chosen = emails?.find(({ email, primary }) =>
        publicEmail ? normalizeEmail(email) === publicEmail : primary,
    );
    return {
        ...user,
        email: chosen?.verified ? chosen.email : null,
        email_verified: chosen?.verified ?? false,
        email_unavailable: emails === null,
    };
}
