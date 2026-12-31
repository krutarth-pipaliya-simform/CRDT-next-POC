import { uploadProfilePicture } from "@/features/profile/actions/upload-image";
import { UploadsNotConfiguredError } from "@/lib/upload-rules";
import { saveUpload } from "@/lib/upload-storage";
import { signInAs } from "@/test/mock-auth";
import { db, resetDb } from "@/test/mock-db";

jest.mock("@/lib/db", () => jest.requireActual("@/test/mock-db"));
jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/upload-storage", () => ({
    saveUpload: jest.fn(),
    deleteUpload: jest.fn(),
}));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function upload(bytes: number[]) {
    const data = new FormData();
    data.set(
        "file",
        new File([new Uint8Array(bytes)], "me.png", { type: "image/png" }),
    );
    return uploadProfilePicture(null, data);
}

beforeEach(() => {
    resetDb();
    jest.mocked(saveUpload).mockReset();
    signInAs("u1");
    db.user.updateMany.mockResolvedValue({ count: 1 });
});

describe("uploadProfilePicture", () => {
    it("refuses a file that is only named .png and stores nothing", async () => {
        await expect(upload([0x4d, 0x5a, 0x90, 0x00])).resolves.toMatchObject({
            success: false,
            code: "INVALID_CONTENT",
        });
        expect(saveUpload).not.toHaveBeenCalled();
        expect(db.user.updateMany).not.toHaveBeenCalled();
    });

    it("stores a JPEG that is named .png as a JPEG", async () => {
        await upload([0xff, 0xd8, 0xff, 0xe0]);
        expect(jest.mocked(saveUpload).mock.calls[0]?.[0][1]).toMatch(
            /\.jpeg$/,
        );
    });

    it("says so when this server has nowhere to keep files", async () => {
        jest.mocked(saveUpload).mockRejectedValue(
            new UploadsNotConfiguredError(),
        );
        await expect(upload(PNG)).resolves.toEqual({
            success: false,
            error: expect.stringContaining("not set up on this server"),
            code: "NOT_CONFIGURED",
        });
        expect(db.user.updateMany).not.toHaveBeenCalled();
    });

    it("stores a real image", async () => {
        jest.mocked(saveUpload).mockResolvedValue(
            "/api/uploads/profiles/x.png",
        );
        await expect(upload(PNG)).resolves.toMatchObject({ success: true });
        expect(db.user.updateMany).toHaveBeenCalledTimes(1);
        // A random UUID: the served address is the picture's only protection.
        expect(jest.mocked(saveUpload).mock.calls[0]?.[0][1]).toMatch(
            /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.png$/,
        );
    });
});
