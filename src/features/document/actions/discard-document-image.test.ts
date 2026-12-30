import { deleteUpload } from "@/lib/upload-storage";
import { signInAs, signOutSession } from "@/test/mock-auth";

import { signUploadReceipt } from "../lib/upload-receipt";
import { discardDocumentImageAction } from "./discard-document-image";

jest.mock("@/features/auth/lib/auth", () =>
    jest.requireActual("@/test/mock-auth"),
);
jest.mock("@/lib/upload-storage", () => ({ deleteUpload: jest.fn() }));

const url = "/api/uploads/documents/w1/doc-a.png";
const input = () => ({ url, receipt: signUploadReceipt(url, "u1") });

it("deletes the uploader's own image", async () => {
    signInAs("u1");
    expect(await discardDocumentImageAction(input())).toEqual({
        success: true,
    });
    expect(deleteUpload).toHaveBeenCalledWith(url);
});

it.each([
    ["someone signed out", () => signOutSession(), input],
    ["another member with the receipt", () => signInAs("ben"), input],
    [
        "a receipt for another image",
        () => signInAs("u1"),
        () => ({ ...input(), url: "/api/uploads/documents/w1/doc-b.png" }),
    ],
    ["no receipt", () => signInAs("u1"), () => ({ url })],
])("deletes nothing for %s", async (_, arrange, given) => {
    arrange();
    expect(await discardDocumentImageAction(given())).toEqual({
        success: false,
    });
    expect(deleteUpload).not.toHaveBeenCalled();
});
