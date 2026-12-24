import "./load-env";

/**
 * SMTP settings for the e2e run. `playwright.config.ts` gives them to the app,
 * so its emails go to the sink in `mail-server.mjs` and never leave this machine.
 */
const SMTP_PORT = process.env.E2E_SMTP_PORT ?? "4105";
const INBOX_PORT = process.env.E2E_INBOX_PORT ?? "4106";

export const MAIL_INBOX_PORT = Number(INBOX_PORT);
export const MAIL_INBOX_URL = `http://127.0.0.1:${INBOX_PORT}`;

export const MAIL_SERVER_ENV = {
    MAIL_FIXTURE_SMTP_PORT: SMTP_PORT,
    MAIL_FIXTURE_INBOX_PORT: INBOX_PORT,
};

export const SMTP_ENV = {
    EMAIL_SERVER_HOST: "127.0.0.1",
    EMAIL_SERVER_PORT: SMTP_PORT,
    EMAIL_SERVER_USER: "fixture",
    EMAIL_SERVER_PASSWORD: "fixture",
};
