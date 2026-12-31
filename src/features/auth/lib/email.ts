import nodemailer from "nodemailer";

import { withReturnPath } from "@/lib/return-path";

const FROM = '"Converge" <noreply@crdtnext.com>';

let testAccount: nodemailer.TestAccount | null = null;

async function getTransporter() {
    if (globalThis.nodemailerTransporter)
        return globalThis.nodemailerTransporter;

    if (process.env.EMAIL_SERVER_HOST) {
        globalThis.nodemailerTransporter = nodemailer.createTransport({
            host: process.env.EMAIL_SERVER_HOST,
            port: Number.parseInt(process.env.EMAIL_SERVER_PORT || "587"),
            auth: {
                user: process.env.EMAIL_SERVER_USER,
                pass: process.env.EMAIL_SERVER_PASSWORD,
            },
        });
        return globalThis.nodemailerTransporter;
    }

    // Ethereal is a throwaway test inbox: mail sent there never reaches the
    // user. In production that would leave every new account unverifiable
    // with no sign of why, so a missing SMTP host is an error instead.
    if (process.env.NODE_ENV === "production") {
        throw new Error(
            "EMAIL_SERVER_HOST must be set in production: verification and password-reset emails cannot be delivered without SMTP.",
        );
    }

    // Fallback to Ethereal for testing
    if (!testAccount) {
        testAccount = await nodemailer.createTestAccount();
    }

    globalThis.nodemailerTransporter = nodemailer.createTransport({
        host: "smtp.ethereal.email",
        port: 587,
        // Port 587 starts in plain text: refuse to go on without STARTTLS.
        secure: false,
        requireTLS: true,
        auth: {
            user: testAccount.user,
            pass: testAccount.pass,
        },
    });

    return globalThis.nodemailerTransporter;
}

/** `returnTo` (checked here) rides along, so the link works in any browser. */
export async function sendVerificationEmail(
    email: string,
    token: string,
    appUrl: string,
    returnTo?: unknown,
) {
    const transporter = await getTransporter();
    const verifyUrl = withReturnPath(
        `${appUrl}/verify-email?token=${token}`,
        returnTo,
    ).replaceAll("&", "&amp;");

    const info = await transporter.sendMail({
        from: FROM,
        to: email,
        subject: "Verify your email address",
        html: `
            <div style="font-family: sans-serif; padding: 20px;">
                <h2>Welcome to Converge!</h2>
                <p>Please verify your email address with the button below. You will be asked for the password you chose:</p>
                <div style="margin: 20px 0;">
                    <a href="${verifyUrl}" style="background-color: #000; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
                        Verify Email Address
                    </a>
                </div>
                <p>Or copy and paste this link into your browser:</p>
                <p><a href="${verifyUrl}">${verifyUrl}</a></p>
                <p style="color: #666; font-size: 14px;">This link will expire in 24 hours. If you did not sign up, ignore this email: nobody can log in to the account.</p>
            </div>
        `,
    });

    if (
        process.env.NODE_ENV !== "production" &&
        !process.env.EMAIL_SERVER_HOST
    ) {
        console.log(
            "📨 Test email sent! Preview URL: %s",
            nodemailer.getTestMessageUrl(info),
        );
    }
}

export async function sendPasswordResetEmail(email: string, resetUrl: string) {
    const transporter = await getTransporter();

    const info = await transporter.sendMail({
        from: FROM,
        to: email,
        subject: "Reset your password",
        html: `
            <div style="font-family: sans-serif; padding: 20px;">
                <h2>Reset your password</h2>
                <p>Someone asked to reset the password for this account. If it was you, choose a new one below:</p>
                <div style="margin: 20px 0;">
                    <a href="${resetUrl}" style="background-color: #000; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
                        Choose a new password
                    </a>
                </div>
                <p>Or copy and paste this link into your browser:</p>
                <p><a href="${resetUrl}">${resetUrl}</a></p>
                <p style="color: #666; font-size: 14px;">This link expires in 1 hour and works once. If you did not ask for it, ignore this email: your password stays the same.</p>
            </div>
        `,
    });

    if (
        process.env.NODE_ENV !== "production" &&
        !process.env.EMAIL_SERVER_HOST
    ) {
        console.log(
            "📨 Test email sent! Preview URL: %s",
            nodemailer.getTestMessageUrl(info),
        );
    }
}
