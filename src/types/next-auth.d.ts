import type { DefaultSession } from "next-auth";

declare module "next-auth" {
    interface Session {
        /**
         * Names this sign-in (not a credential). The service worker ties its
         * saved pages to it, so they never outlive the sign-in (FR-22).
         */
        sessionId?: string;
        /** `User.sessionVersion` at sign-in; see `lockUserAtVersion`. */
        sessionVersion?: number;
        /** When it was last checked against its user (ms epoch). */
        checkedAt?: number;
        user: {
            id: string;
        } & DefaultSession["user"];
    }

    interface User {
        id?: string;
        /** `User.sessionVersion` as this sign-in read it. */
        sessionVersion?: number;
    }
}

declare module "next-auth/jwt" {
    interface JWT {
        id?: string;
        /** When the session was last checked against its user (ms epoch). */
        userCheckedAt?: number;
        /** `User.sessionVersion` at sign-in; see `session-check.ts`. */
        sessionVersion?: number;
        /** Random id given at sign-in; see `Session.sessionId`. */
        sessionId?: string;
        /** When this sign-in began (ms epoch); see `sign-out-marker.ts`. */
        signedInAt?: number;
    }
}

declare module "@auth/core/jwt" {
    interface JWT {
        id?: string;
        /** When the session was last checked against its user (ms epoch). */
        userCheckedAt?: number;
        /** `User.sessionVersion` at sign-in; see `session-check.ts`. */
        sessionVersion?: number;
        /** Random id given at sign-in; see `Session.sessionId`. */
        sessionId?: string;
        /** When this sign-in began (ms epoch); see `sign-out-marker.ts`. */
        signedInAt?: number;
    }
}
