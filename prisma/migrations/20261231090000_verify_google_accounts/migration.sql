-- Mark accounts that belong to a Google user as verified. The app never did so
-- for people who signed up through a provider, and the next Google or GitHub
-- sign-in to an unverified account treats it as set up by a stranger: it removes
-- the password, sessions and other sign-ins (`claimUnverifiedAccount`).
--
-- An account counts only if everything that could ever sign in to it is a Google
-- sign-in proven to be for its own address:
--   - it has no password. No earlier version of the app removed one, so nobody
--     registered it with a password either;
--   - it has a linked sign-in, and each one is Google with a stored ID token that
--     names the account's address and says Google verified it. The address alone
--     proves nothing: linking never looked at `email_verified`, and someone
--     signed in could link a Google account with another address.
-- Left as they are: GitHub (no stored proof that the address was verified) and
-- ID tokens that are missing or unreadable.
--
-- The server got these tokens from Google itself, so their signature is not
-- checked again, and that they have expired does not matter. Safe to repeat.
DO $$
DECLARE
    linked RECORD;
    payload TEXT;
    claims JSONB;
    proven TEXT[] := '{}';
BEGIN
    FOR linked IN
        SELECT a."id", a."id_token", u."email"
        FROM "Account" AS a
        JOIN "User" AS u ON u."id" = a."userId"
        WHERE u."emailVerified" IS NULL
          AND u."password" IS NULL
          AND a."provider" = 'google'
          AND a."id_token" IS NOT NULL
    LOOP
        BEGIN
            -- The middle part of the token: base64url without padding.
            payload := translate(split_part(linked."id_token", '.', 2), '-_', '+/');
            payload := rpad(payload, (length(payload) + 3) / 4 * 4, '=');
            claims := convert_from(decode(payload, 'base64'), 'UTF8')::jsonb;
        EXCEPTION WHEN OTHERS THEN
            CONTINUE; -- Unreadable, so it proves nothing.
        END;

        IF claims -> 'email_verified' = 'true'::jsonb
            AND lower(btrim(claims ->> 'email') COLLATE "C")
                = lower(btrim(linked."email") COLLATE "C")
        THEN
            proven := proven || linked."id";
        END IF;
    END LOOP;

    UPDATE "User" AS u
    SET "emailVerified" = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    WHERE u."emailVerified" IS NULL
      AND u."password" IS NULL
      AND EXISTS (SELECT 1 FROM "Account" AS a WHERE a."userId" = u."id")
      AND NOT EXISTS (
          SELECT 1 FROM "Account" AS a
          WHERE a."userId" = u."id" AND a."id" <> ALL (proven)
      );
END
$$;
