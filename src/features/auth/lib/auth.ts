import { PrismaAdapter } from "@auth/prisma-adapter";
import bcrypt from "bcryptjs";
import NextAuth from "next-auth";
import { decode } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";

import { findUserByEmail } from "@/features/auth/lib/find-user";
import { db } from "@/lib/db";
import { loginSchema } from "@/schemas/auth";

import { sessionIdOf, startSession } from "./session-id";
import { beginSignIn, isSignedOut, markSignedOut } from "./sign-out-marker";

/**
 * How long a session may go between checks that its user still exists. A JWT
 * is never looked up on its own, so without this a deleted user stays signed
 * in until the token expires; with it they are signed out within a minute.
 */
const USER_RECHECK_MS = 60_000;

type SessionUserCheck = "exists" | "gone" | "unknown";

export const { handlers, auth, signIn, signOut } = NextAuth({
    adapter: {
        ...PrismaAdapter(db),
        // Links a Google or GitHub sign-in to the account with that address
        // whatever its letter case. Auth.js lower-cases the provider's address
        // before asking, and before creating a new user.
        async getUserByEmail(email) {
            const user = await findUserByEmail(email);
            return user?.email ? { ...user, email: user.email } : null;
        },
    },
    pages: {
        signIn: "/login",
    },
    providers: [
        Google({
            clientId: process.env.AUTH_GOOGLE_ID,
            clientSecret: process.env.AUTH_GOOGLE_SECRET,
            allowDangerousEmailAccountLinking: true,
            authorization: {
                params: {
                    prompt: "select_account",
                },
            },
        }),
        GitHub({
            clientId: process.env.AUTH_GITHUB_ID,
            clientSecret: process.env.AUTH_GITHUB_SECRET,
            allowDangerousEmailAccountLinking: true,
        }),
        Credentials({
            name: "Credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" },
            },
            async authorize(credentials) {
                const validated = loginSchema.safeParse(credentials);
                if (!validated.success) {
                    return null;
                }

                const { email, password } = validated.data;
                // As typed: it tells apart two old accounts whose addresses
                // differ only by letter case (see `findUserByEmail`).
                const user = await findUserByEmail(
                    typeof credentials.email === "string"
                        ? credentials.email
                        : email,
                );

                if (!user) {
                    return null;
                }

                // The only place that needs the hash, so it is read only here.
                const stored = await db.user.findUnique({
                    where: { id: user.id },
                    select: { password: true },
                });
                if (!stored?.password) {
                    return null;
                }

                const isValid = await bcrypt.compare(password, stored.password);

                if (!isValid) {
                    return null;
                }

                if (!user.emailVerified) {
                    throw new Error("email_not_verified");
                }

                return user;
            },
        }),
    ],
    session: {
        strategy: "jwt",
    },
    jwt: {
        // Auth.js also reads the cookie without the `jwt` callback: an OAuth
        // sign-in links the new account to the user it names. A signed-out
        // session therefore decodes to a token that names nobody.
        async decode(params) {
            const token = await decode(params);
            return token && (await isSignedOut(token)) ? {} : token;
        },
    },
    callbacks: {
        async jwt({ token, user }) {
            if (user?.id) {
                token.signedInAt = await beginSignIn();
                return startSession(token, user.id);
            }

            // A late response can bring back the cookie of a session that
            // signed out; it must not count, wherever the session is read.
            if (await isSignedOut(token)) {
                return null;
            }

            const userId = token.id ?? token.sub;
            if (
                userId &&
                Date.now() - (token.userCheckedAt ?? 0) > USER_RECHECK_MS
            ) {
                // A failed lookup keeps the session and retries next request:
                // a thrown error here would make Auth.js clear the cookie and
                // sign everyone out during a database blip.
                const check = await db.user
                    .findUnique({ where: { id: userId }, select: { id: true } })
                    .then((found): SessionUserCheck =>
                        found ? "exists" : "gone",
                    )
                    .catch((error: unknown): SessionUserCheck => {
                        console.error(
                            "[auth] session user check failed",
                            error,
                        );
                        return "unknown";
                    });
                // Returning null makes Auth.js clear the session cookie, so
                // every later check (proxy, pages, actions) sees no session.
                if (check === "gone") {
                    return null;
                }
                if (check === "exists") {
                    token.userCheckedAt = Date.now();
                }
            }

            return token;
        },
        async session({ session, token }) {
            if (session.user) {
                const userId =
                    typeof token.id === "string"
                        ? token.id
                        : typeof token.sub === "string"
                          ? token.sub
                          : session.user.id;
                if (userId) {
                    session.user.id = userId;
                    session.sessionId = sessionIdOf(token, userId);
                }
            }
            return session;
        },
    },
    events: {
        // Runs on every sign-out, before the session cookie is cleared.
        async signOut(message) {
            await markSignedOut("token" in message ? message.token : null);
        },
    },
});
