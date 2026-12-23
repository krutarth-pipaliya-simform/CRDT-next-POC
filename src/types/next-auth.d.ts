import type { DefaultSession } from "next-auth";

declare module "next-auth" {
    interface Session {
        /**
         * Names this sign-in (not a credential). The service worker ties its
         * saved pages to it, so they never outlive the sign-in (FR-22).
         */
        sessionId?: string;
        user: {
            id: string;
        } & DefaultSession["user"];
    }

    interface User {
        id?: string;
    }
}

declare module "next-auth/jwt" {
    interface JWT {
        id?: string;
        /** When the session last confirmed its user still exists (ms epoch). */
        userCheckedAt?: number;
        /** When this sign-in began (ms epoch); see `sign-out-marker.ts`. */
        signedInAt?: number;
        /** Random id given at sign-in; see `Session.sessionId`. */
        sessionId?: string;
    }
}

declare module "@auth/core/jwt" {
    interface JWT {
        id?: string;
        userCheckedAt?: number;
        /** When this sign-in began (ms epoch); see `sign-out-marker.ts`. */
        signedInAt?: number;
        /** Random id given at sign-in; see `Session.sessionId`. */
        sessionId?: string;
    }
}
