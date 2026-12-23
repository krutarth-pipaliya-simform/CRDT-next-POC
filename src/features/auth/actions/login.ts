"use server";

import { AuthError } from "next-auth";
import { isRedirectError } from "next/dist/client/components/redirect-error";

import { signIn } from "@/features/auth/lib/auth";
import { DEFAULT_LOGIN_REDIRECT } from "@/lib/routes";
import { loginSchema } from "@/schemas/auth";

export type LoginActionResult =
    | {
          success: true;
          error?: never;
          unverifiedEmail?: never;
          email?: never;
      }
    /** `email` is what was typed, so the form can keep it. */
    | {
          success?: false;
          error: "unverified";
          unverifiedEmail: string;
          email: string;
      }
    | {
          success?: false;
          error: string;
          unverifiedEmail?: never;
          email: string;
      };

function getCauseErrorMessage(error: AuthError): string | undefined {
    const cause = error.cause;
    if (
        typeof cause === "object" &&
        cause !== null &&
        "err" in cause &&
        typeof cause.err === "object" &&
        cause.err !== null &&
        "message" in cause.err &&
        typeof cause.err.message === "string"
    ) {
        return cause.err.message;
    }
    return undefined;
}

export async function loginAction(
    state: unknown,
    formData: FormData,
): Promise<LoginActionResult> {
    const rawEmail = formData.get("email");
    const email = typeof rawEmail === "string" ? rawEmail : "";
    const data = Object.fromEntries(formData.entries());
    const validated = loginSchema.safeParse(data);
    if (!validated.success) {
        return {
            error: validated.error.issues[0]?.message ?? "Invalid input",
            email,
        };
    }

    // `email` goes on as typed: `authorize` normalizes it, and the exact
    // spelling tells apart old accounts that differ only by letter case.
    const { password } = validated.data;
    const rawCallbackUrl = formData.get("callbackUrl");
    const callbackUrl =
        typeof rawCallbackUrl === "string" && rawCallbackUrl
            ? rawCallbackUrl
            : DEFAULT_LOGIN_REDIRECT;

    try {
        await signIn("credentials", {
            email,
            password,
            redirectTo: callbackUrl,
        });

        return { success: true };
    } catch (error) {
        if (isRedirectError(error)) {
            throw error;
        }

        if (error instanceof AuthError) {
            const cause = getCauseErrorMessage(error);
            if (
                cause === "email_not_verified" ||
                error.message.includes("email_not_verified")
            ) {
                return { error: "unverified", unverifiedEmail: email, email };
            }

            switch (error.type) {
                case "CredentialsSignin":
                    return { error: "Invalid email or password", email };
                default:
                    return { error: "Something went wrong", email };
            }
        }

        return { error: "An unexpected error occurred", email };
    }
}
