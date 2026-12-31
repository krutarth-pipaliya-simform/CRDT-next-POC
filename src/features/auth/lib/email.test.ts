import nodemailer from "nodemailer";

import {
    sendPasswordResetEmail,
    sendVerificationEmail,
} from "@/features/auth/lib/email";

jest.mock("nodemailer", () => {
    const sendMail = jest.fn();
    return {
        __esModule: true,
        default: {
            createTransport: jest.fn(() => ({ sendMail })),
            createTestAccount: jest.fn(),
            getTestMessageUrl: jest.fn(() => "https://preview.example/1"),
        },
    };
});

const mockNodemailer = jest.mocked(nodemailer);
// Every transport the mock hands out shares this one `sendMail`.
const sendMail = jest.mocked(nodemailer.createTransport({}).sendMail);

beforeEach(() => {
    globalThis.nodemailerTransporter = undefined;
    delete process.env.EMAIL_SERVER_HOST;
    sendMail.mockResolvedValue({
        messageId: "m1",
        envelope: { from: false, to: [] },
        accepted: [],
        rejected: [],
        pending: [],
        response: "250 OK",
    });
    mockNodemailer.createTestAccount.mockResolvedValue({
        user: "ethereal-user",
        pass: "ethereal-pass",
        smtp: { host: "smtp.ethereal.email", port: 587, secure: false },
        imap: { host: "", port: 0, secure: false },
        pop3: { host: "", port: 0, secure: false },
        web: "",
    });
    jest.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.EMAIL_SERVER_HOST;
});

describe("production without SMTP", () => {
    it("refuses to send instead of using the Ethereal test inbox", async () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "production",
        });

        await expect(
            sendVerificationEmail("a@b.co", "tok", "https://app.example.com"),
        ).rejects.toThrow("EMAIL_SERVER_HOST must be set in production");
        expect(mockNodemailer.createTestAccount).not.toHaveBeenCalled();
        expect(sendMail).not.toHaveBeenCalled();
    });

    it("refuses password-reset mail too", async () => {
        jest.replaceProperty(process, "env", {
            ...process.env,
            NODE_ENV: "production",
        });

        await expect(
            sendPasswordResetEmail("a@b.co", "https://app.example.com/r"),
        ).rejects.toThrow("EMAIL_SERVER_HOST must be set in production");
        expect(sendMail).not.toHaveBeenCalled();
    });
});

describe("sendVerificationEmail", () => {
    it("sends a link built from the app URL and token", async () => {
        await sendVerificationEmail("a@b.co", "tok", "https://app.example.com");

        const message = sendMail.mock.calls[0]?.[0];
        expect(message.to).toBe("a@b.co");
        expect(message.subject).toBe("Verify your email address");
        expect(message.html).toContain(
            "https://app.example.com/verify-email?token=tok",
        );
        // First send in this module: no SMTP host, so a test account is made.
        expect(mockNodemailer.createTestAccount).toHaveBeenCalledTimes(1);
    });

    it("carries a valid return path and drops one to another site", async () => {
        const send = async (returnTo: string) => {
            await sendVerificationEmail(
                "a@b.co",
                "t",
                "https://x.test",
                returnTo,
            );
            return sendMail.mock.lastCall?.[0].html;
        };
        expect(await send("/invite/abc")).toContain(
            'href="https://x.test/verify-email?token=t&amp;callbackUrl=%2Finvite%2Fabc"',
        );
        expect(await send("//evil.example")).not.toContain("evil");
    });

    it("falls back to Ethereal, reusing its test account, and logs the preview in dev", async () => {
        await sendVerificationEmail("a@b.co", "tok", "http://localhost:3000");

        expect(mockNodemailer.createTestAccount).not.toHaveBeenCalled();
        expect(mockNodemailer.createTransport).toHaveBeenCalledWith(
            expect.objectContaining({
                host: "smtp.ethereal.email",
                requireTLS: true,
                auth: { user: "ethereal-user", pass: "ethereal-pass" },
            }),
        );
        expect(console.log).toHaveBeenCalled();
    });

    it("uses the configured SMTP server and reuses the transporter", async () => {
        process.env.EMAIL_SERVER_HOST = "smtp.example.com";
        process.env.EMAIL_SERVER_PORT = "2525";

        await sendVerificationEmail("a@b.co", "tok", "https://x.test");
        await sendVerificationEmail("c@d.co", "tok2", "https://x.test");

        expect(mockNodemailer.createTransport).toHaveBeenCalledTimes(1);
        expect(mockNodemailer.createTransport).toHaveBeenCalledWith(
            expect.objectContaining({ host: "smtp.example.com", port: 2525 }),
        );
        // A mail server without TLS, such as a local relay, stays usable.
        expect(
            mockNodemailer.createTransport.mock.lastCall?.[0],
        ).not.toHaveProperty("requireTLS");
        expect(mockNodemailer.createTestAccount).not.toHaveBeenCalled();
        expect(console.log).not.toHaveBeenCalled();
        delete process.env.EMAIL_SERVER_PORT;
    });

    it("defaults the SMTP port to 587", async () => {
        process.env.EMAIL_SERVER_HOST = "smtp.example.com";
        await sendVerificationEmail("a@b.co", "tok", "https://x.test");
        expect(mockNodemailer.createTransport).toHaveBeenCalledWith(
            expect.objectContaining({ port: 587 }),
        );
    });
});

it("signs every email with the product's name", async () => {
    await sendVerificationEmail("a@b.co", "tok", "https://x.test");
    await sendPasswordResetEmail("a@b.co", "https://x.test/reset?t=1");
    const messages = sendMail.mock.calls.map(([message]) => message);
    expect(messages).toHaveLength(2);
    expect(messages[0].html).toContain("Welcome to Converge!");
    for (const message of messages) {
        expect(message.from).toMatch(/^"Converge" </);
        expect(message.html).not.toMatch(/crdt/i);
    }
});

describe("sendPasswordResetEmail", () => {
    it("sends the reset link it was given", async () => {
        await sendPasswordResetEmail("a@b.co", "https://x.test/reset?t=1");

        const message = sendMail.mock.calls[0]?.[0];
        expect(message.subject).toBe("Reset your password");
        expect(message.html).toContain("https://x.test/reset?t=1");
        expect(console.log).toHaveBeenCalled();
    });

    it("stays quiet about preview links with a real SMTP server", async () => {
        process.env.EMAIL_SERVER_HOST = "smtp.example.com";
        await sendPasswordResetEmail("a@b.co", "https://x.test/reset?t=1");
        expect(console.log).not.toHaveBeenCalled();
    });
});
