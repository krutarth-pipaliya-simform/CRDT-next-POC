import fs from "fs/promises";
import path from "path";

import { reportError } from "@/lib/report-error";
import {
    deleteUpload,
    deleteUploadFolder,
    readUpload,
    resolveUploadPath,
    saveUpload,
    UPLOAD_URL_PREFIX,
} from "@/lib/upload-storage";

jest.mock("fs/promises");
jest.mock("@/lib/report-error", () => ({ reportError: jest.fn() }));

const missing = Object.assign(new Error("gone"), { code: "ENOENT" });
const refused = Object.assign(new Error("refused"), { code: "EACCES" });

const mockFs = jest.mocked(fs);
const ROOT = path.join(process.cwd(), "storage", "uploads");

describe("resolveUploadPath", () => {
    it("resolves safe segments inside the upload root", () => {
        expect(resolveUploadPath(["avatars", "u1.png"])).toBe(
            path.join(ROOT, "avatars", "u1.png"),
        );
    });

    it("refuses an empty path", () => {
        expect(resolveUploadPath([])).toBeNull();
    });

    it.each([
        [".."],
        ["."],
        ["../etc"],
        ["a/b"],
        ["a\\b"],
        [".hidden"],
        [""],
        ["a b"],
        ["%2e%2e"],
    ])("refuses the unsafe segment %j", (segment) => {
        expect(resolveUploadPath(["avatars", segment])).toBeNull();
    });
});

describe("saveUpload", () => {
    it("creates the folder, writes the bytes and returns the served URL", async () => {
        const data = new Uint8Array([1, 2, 3]);
        const url = await saveUpload(["docs", "a.png"], data);

        expect(url).toBe(`${UPLOAD_URL_PREFIX}docs/a.png`);
        expect(mockFs.mkdir).toHaveBeenCalledWith(path.join(ROOT, "docs"), {
            recursive: true,
        });
        expect(mockFs.writeFile).toHaveBeenCalledWith(
            path.join(ROOT, "docs", "a.png"),
            data,
        );
    });

    it("throws and writes nothing for a path-escape attempt", async () => {
        await expect(
            saveUpload(["..", "evil.txt"], new Uint8Array()),
        ).rejects.toThrow("Unsafe upload path");
        expect(mockFs.writeFile).not.toHaveBeenCalled();
    });
});

describe("readUpload", () => {
    it("returns the file contents", async () => {
        const buffer = Buffer.from("hi");
        mockFs.readFile.mockResolvedValue(buffer);
        await expect(readUpload(["a", "b.txt"])).resolves.toBe(buffer);
    });

    it("returns null for a missing file or unsafe path", async () => {
        mockFs.readFile.mockRejectedValue(missing);
        await expect(readUpload(["a", "b.txt"])).resolves.toBeNull();
        await expect(readUpload(["..", "x"])).resolves.toBeNull();
        expect(reportError).not.toHaveBeenCalled();
    });

    it.each([
        ["a name too long to exist", "ENAMETOOLONG"],
        ["a folder", "EISDIR"],
    ])("treats %s as missing", async (_name, code) => {
        mockFs.readFile.mockRejectedValue(
            Object.assign(new Error("no file"), { code }),
        );
        await expect(readUpload(["a", "b.txt"])).resolves.toBeNull();
        expect(reportError).not.toHaveBeenCalled();
    });

    it("reports a file that exists but cannot be read", async () => {
        mockFs.readFile.mockRejectedValue(refused);
        await expect(readUpload(["a", "b.txt"])).resolves.toBeNull();
        expect(reportError).toHaveBeenCalledTimes(1);
    });
});

describe("deleteUpload", () => {
    it("deletes a stored file by URL", async () => {
        await deleteUpload(`${UPLOAD_URL_PREFIX}avatars/u1.png`);
        expect(mockFs.unlink).toHaveBeenCalledWith(
            path.join(ROOT, "avatars", "u1.png"),
        );
    });

    it("ignores null, external URLs and escape attempts", async () => {
        await deleteUpload(null);
        await deleteUpload("https://lh3.googleusercontent.com/a.png");
        await deleteUpload(`${UPLOAD_URL_PREFIX}../../etc/passwd`);
        expect(mockFs.unlink).not.toHaveBeenCalled();
    });

    it("reports, but does not throw, when unlinking fails", async () => {
        mockFs.unlink.mockRejectedValue(refused);

        await expect(
            deleteUpload(`${UPLOAD_URL_PREFIX}a/b.png`),
        ).resolves.toBeUndefined();
        expect(reportError).toHaveBeenCalledTimes(1);
    });

    it("does not report a file that is already gone", async () => {
        mockFs.unlink.mockRejectedValue(missing);
        await deleteUpload(`${UPLOAD_URL_PREFIX}a/b.png`);
        expect(reportError).not.toHaveBeenCalled();
    });
});

describe("deleteUploadFolder", () => {
    it("removes the folder and everything in it", async () => {
        mockFs.rm.mockResolvedValue(undefined);

        await deleteUploadFolder(["chat", "w1"]);

        expect(mockFs.rm).toHaveBeenCalledWith(path.join(ROOT, "chat", "w1"), {
            recursive: true,
            force: true,
        });
    });

    it("refuses an unsafe or empty path", async () => {
        await deleteUploadFolder(["chat", ".."]);
        await deleteUploadFolder([]);

        expect(mockFs.rm).not.toHaveBeenCalled();
    });

    it("reports, but does not throw, when removal fails", async () => {
        mockFs.rm.mockRejectedValue(new Error("EACCES"));

        await expect(
            deleteUploadFolder(["chat", "w1"]),
        ).resolves.toBeUndefined();
        expect(reportError).toHaveBeenCalledTimes(1);
    });
});
