import fs from "fs/promises";

jest.mock("fs/promises");

afterEach(() => {
    delete process.env.BUILT_FOR_VERCEL;
    jest.restoreAllMocks();
});

/** The limits are fixed when the modules load, as they are in a build. */
async function loadLimits() {
    jest.resetModules();
    const [chat, document, picture] = await Promise.all([
        import("@/schemas/chat"),
        import("@/schemas/document"),
        import("@/features/profile/lib/picture-rules"),
    ]);
    return { chat, document, picture };
}

const MB = 1024 * 1024;

it("keeps each feature's own limit outside Vercel", async () => {
    const { chat, document, picture } = await loadLimits();
    expect(chat.CHAT_ATTACHMENT_MAX_BYTES).toBe(8 * MB);
    expect(document.DOCUMENT_IMAGE_MAX_BYTES).toBe(5 * MB);
    expect(picture.PICTURE_MAX_BYTES).toBe(5 * MB);
});

it("allows and names 4 MB on Vercel, whose requests end at 4.5 MB", async () => {
    process.env.BUILT_FOR_VERCEL = "1";
    const { chat, document, picture } = await loadLimits();
    expect(document.DOCUMENT_IMAGE_MAX_BYTES).toBe(4 * MB);

    const big = new File([new Uint8Array(4 * MB + 1)], "a.png", {
        type: "image/png",
    });
    expect(picture.findPictureProblem(big)?.error).toContain("4 MB");
    expect(
        chat.chatAttachmentSchema.safeParse(big).error?.issues[0]?.message,
    ).toBe("Files can be up to 4 MB");

    const largest = new File([new Uint8Array(4 * MB)], "a.png", {
        type: "image/png",
    });
    expect(picture.findPictureProblem(largest)).toBeNull();
    expect(chat.chatAttachmentSchema.safeParse(largest).success).toBe(true);
});

it("refuses to store on Vercel's disk, and tells the operator what to do", async () => {
    process.env.BUILT_FOR_VERCEL = "1";
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    const { saveUpload } = await import("@/lib/upload-storage");

    await expect(
        saveUpload(["profiles", "a.png"], new Uint8Array([1])),
    ).rejects.toThrow("File uploads are not set up on this server yet");
    expect(fs.writeFile).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Vercel Blob"));
});
