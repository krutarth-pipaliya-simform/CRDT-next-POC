import { revalidatePath } from "next/cache";

import { sendPasswordResetEmail } from "@/features/auth/lib/email";
import {
    createPasswordResetToken,
    discardPasswordResetToken,
} from "@/features/auth/lib/password-reset-tokens";
import { updateUserStatusAction } from "@/features/presence/actions/update-user-status";
import { sendSetPasswordLinkAction } from "@/features/profile/actions/send-set-password-link";
import { updatePassword } from "@/features/profile/actions/update-password";
import { updateProfile } from "@/features/profile/actions/update-profile";
import {
    removeProfilePicture,
    uploadProfilePicture,
} from "@/features/profile/actions/upload-image";
import { deleteUpload, saveUpload } from "@/lib/upload-storage";
import { formData } from "@/test/form-data";
import { signInAs, signOutSession } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));
jest.mock("@/lib/url", () => ({ getAppUrl: async () => "https://app.test" }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/features/auth/lib/email", () => ({
    sendPasswordResetEmail: jest.fn(),
}));
jest.mock("@/features/auth/lib/password-reset-tokens", () => ({
    createPasswordResetToken: jest.fn(),
    discardPasswordResetToken: jest.fn(),
}));
jest.mock("@/lib/upload-storage", () => ({
    saveUpload: jest.fn(),
    deleteUpload: jest.fn(),
}));

beforeEach(() => {
    resetDb();
    signInAs("u1");
    jest.mocked(sendPasswordResetEmail).mockReset();
    jest.mocked(saveUpload).mockReset();
});

const picture = (bytes: number[]) => {
    const data = new FormData();
    data.set(
        "file",
        new File([new Uint8Array(bytes)], "me.png", { type: "image/png" }),
    );
    return data;
};
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

it.each<[string, () => Promise<{ success: boolean }>]>([
    ["name", () => updateProfile(null, formData({ name: "Ada" }))],
    ["password", () => updatePassword(null, new FormData())],
    ["picture", () => uploadProfilePicture(null, picture(PNG))],
    ["picture removal", () => removeProfilePicture()],
    ["set-password link", () => sendSetPasswordLinkAction()],
    ["status", () => updateUserStatusAction({ status: "BUSY" })],
])("refuses a signed-out caller: %s", async (_name, act) => {
    signOutSession();
    expect(await act()).toMatchObject({
        success: false,
        error: "Unauthorized",
    });
    expect(db.user.findUnique).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
    expect(db.user.updateMany).not.toHaveBeenCalled();
});

describe("updateProfile", () => {
    it("saves the trimmed name of the caller", async () => {
        expect(
            (await updateProfile(null, formData({ name: " Ada " }))).success,
        ).toBe(true);
        expect(db.user.update).toHaveBeenCalledWith({
            where: { id: "u1" },
            data: { name: "Ada" },
        });
        expect(revalidatePath).toHaveBeenCalledWith("/profile");
    });

    it("keeps a refused name in the form", async () => {
        expect(await updateProfile(null, formData({ name: "A" }))).toEqual({
            success: false,
            error: "Name must be at least 2 characters",
            code: "VALIDATION_ERROR",
            name: "A",
        });
        expect(db.user.update).not.toHaveBeenCalled();
    });

    it("keeps the name when saving fails", async () => {
        db.user.update.mockRejectedValue(new Error("down"));
        expect(
            await updateProfile(null, formData({ name: "Ada" })),
        ).toMatchObject({ code: "INTERNAL_ERROR", name: "Ada" });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

describe("the profile picture", () => {
    beforeEach(() => {
        db.user.findUnique.mockResolvedValue({ image: "/api/uploads/old" });
        db.user.updateMany.mockResolvedValue({ count: 1 });
        jest.mocked(deleteUpload).mockReset();
    });

    it("deletes its own new file when another request changed the picture first", async () => {
        jest.mocked(saveUpload).mockResolvedValue("/api/uploads/new");
        db.user.updateMany.mockResolvedValue({ count: 0 });
        expect(await uploadProfilePicture(null, picture(PNG))).toMatchObject({
            code: "CONFLICT",
        });
        expect(jest.mocked(deleteUpload).mock.calls).toEqual([
            ["/api/uploads/new"],
        ]);
    });

    it("is not removed when an upload replaced it meanwhile", async () => {
        db.user.updateMany.mockResolvedValue({ count: 0 });
        expect(await removeProfilePicture()).toMatchObject({
            code: "CONFLICT",
        });
        expect(deleteUpload).not.toHaveBeenCalled();
    });

    it("deletes the old file once the new one is saved", async () => {
        jest.mocked(saveUpload).mockResolvedValue("/api/uploads/new");
        await uploadProfilePicture(null, picture(PNG));
        expect(db.user.updateMany).toHaveBeenCalledWith({
            where: { id: "u1", image: "/api/uploads/old" },
            data: { image: "/api/uploads/new" },
        });
        expect(deleteUpload).toHaveBeenCalledWith("/api/uploads/old");
        expect(revalidatePath).toHaveBeenCalledWith("/profile");
    });

    it("keeps the old file while the account still points at it", async () => {
        jest.mocked(saveUpload).mockResolvedValue("/api/uploads/new");
        db.user.updateMany.mockRejectedValue(new Error("down"));
        expect(await uploadProfilePicture(null, picture(PNG))).toMatchObject({
            code: "INTERNAL_ERROR",
        });
        expect(deleteUpload).not.toHaveBeenCalledWith("/api/uploads/old");
    });

    it("keeps the old one when storing fails", async () => {
        jest.mocked(saveUpload).mockRejectedValue(new Error("disk full"));
        expect(await uploadProfilePicture(null, picture(PNG))).toMatchObject({
            code: "INTERNAL_ERROR",
        });
        expect(db.user.updateMany).not.toHaveBeenCalled();
        expect(deleteUpload).not.toHaveBeenCalled();
    });

    it("refuses an empty form", async () => {
        expect(await uploadProfilePicture(null, new FormData())).toMatchObject({
            code: "NO_FILE",
        });
    });

    it("can be removed", async () => {
        expect((await removeProfilePicture()).success).toBe(true);
        expect(db.user.updateMany).toHaveBeenCalledWith({
            where: { id: "u1", image: "/api/uploads/old" },
            data: { image: null },
        });
        expect(deleteUpload).toHaveBeenCalledWith("/api/uploads/old");
    });

    it("keeps the file when removing it from the account fails", async () => {
        db.user.updateMany.mockRejectedValue(new Error("down"));
        expect((await removeProfilePicture()).success).toBe(false);
        expect(deleteUpload).not.toHaveBeenCalled();
    });
});

describe("sendSetPasswordLinkAction", () => {
    const token = (value: object) =>
        jest
            .mocked(createPasswordResetToken)
            .mockResolvedValue(
                value as Awaited<ReturnType<typeof createPasswordResetToken>>,
            );

    it("emails the account's own address", async () => {
        db.user.findUnique.mockResolvedValue({
            email: "ada@x.co",
            password: null,
        });
        token({ status: "created", token: "tok" });
        expect((await sendSetPasswordLinkAction()).success).toBe(true);
        expect(sendPasswordResetEmail).toHaveBeenCalledWith(
            "ada@x.co",
            "https://app.test/reset-password?token=tok",
        );
    });

    it.each([
        ["an account with a password", { email: "ada@x.co", password: "x" }],
        ["an account with no address", { email: null, password: null }],
        ["a deleted account", null],
    ])("sends nothing for %s", async (_who, user) => {
        db.user.findUnique.mockResolvedValue(user);
        expect((await sendSetPasswordLinkAction()).success).toBe(false);
        expect(createPasswordResetToken).not.toHaveBeenCalled();
    });

    it("does not send twice in a row", async () => {
        db.user.findUnique.mockResolvedValue({
            email: "ada@x.co",
            password: null,
        });
        token({ status: "cooldown" });
        expect(await sendSetPasswordLinkAction()).toMatchObject({
            message: expect.stringContaining("a moment ago"),
        });
        expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it("lets a failed send be tried again at once", async () => {
        db.user.findUnique.mockResolvedValue({
            email: "ada@x.co",
            password: null,
        });
        token({ status: "created", token: "tok" });
        jest.mocked(sendPasswordResetEmail).mockRejectedValue(new Error("x"));
        expect((await sendSetPasswordLinkAction()).success).toBe(false);
        expect(discardPasswordResetToken).toHaveBeenCalledWith("tok");
    });
});

describe("updateUserStatusAction", () => {
    it("saves the caller's status and refreshes every page", async () => {
        db.user.update.mockResolvedValue({ status: "BUSY" });
        expect(await updateUserStatusAction({ status: "BUSY" })).toEqual({
            success: true,
            data: { status: "BUSY" },
        });
        expect(db.user.update.mock.calls[0][0]).toMatchObject({
            where: { id: "u1" },
            data: { status: "BUSY", statusChangedAt: expect.any(Date) },
        });
        expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
    });

    it("refuses a status that does not exist", async () => {
        expect(
            (await updateUserStatusAction({ status: "ASLEEP" })).success,
        ).toBe(false);
        expect(db.user.update).not.toHaveBeenCalled();
    });

    it("says when saving failed", async () => {
        db.user.update.mockRejectedValue(new Error("down"));
        expect((await updateUserStatusAction({ status: "BUSY" })).success).toBe(
            false,
        );
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});
