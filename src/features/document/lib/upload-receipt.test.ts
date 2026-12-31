import { isUploadReceipt, signUploadReceipt } from "./upload-receipt";

const url = "/api/uploads/documents/w1/doc-a.png";
const now = 1_800_000_000_000;
const receipt = signUploadReceipt(url, "u1", now);

it("accepts the uploader's receipt for that file, for five minutes", () => {
    expect(isUploadReceipt(receipt, url, "u1", now + 299_000)).toBe(true);
    expect(isUploadReceipt(receipt, url, "u1", now + 300_000)).toBe(false);
});

it("refuses another file, another person and a changed receipt", () => {
    const [expiry, signature] = receipt.split(".");
    expect(isUploadReceipt(receipt, url.replace("a", "b"), "u1", now)).toBe(
        false,
    );
    expect(isUploadReceipt(receipt, url, "ben", now)).toBe(false);
    for (const bad of [
        "",
        "x",
        `${expiry}.`,
        `${Number(expiry) + 1}.${signature}`,
        `x.${signature}`,
        `${receipt}.x`,
    ]) {
        expect(isUploadReceipt(bad, url, "u1", now)).toBe(false);
    }
});
