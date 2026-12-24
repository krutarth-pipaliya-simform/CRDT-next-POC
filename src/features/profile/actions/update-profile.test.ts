import { updateProfile } from "@/features/profile/actions/update-profile";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

it("does not claim to have saved a name that was not sent", async () => {
    resetDb();
    signInAs("u1");
    expect(await updateProfile(null, new FormData())).toEqual({
        success: false,
        error: "Enter your name",
        code: "VALIDATION_ERROR",
        name: "",
    });
    expect(db.user.update).not.toHaveBeenCalled();
});
