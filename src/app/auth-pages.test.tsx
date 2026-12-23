import { readFileSync } from "node:fs";
import path from "node:path";

const read = (file: string) =>
    readFileSync(path.join(process.cwd(), "src/app", file), "utf8");

// Signed-in people can open the other auth pages, and clearing their saved
// pages and stopping their outbox there would be wrong.
it.each([
    ["(auth)/login/page.tsx", true],
    ["(auth)/register/page.tsx", true],
    ["(auth)/layout.tsx", false],
    ["(auth)/forgot-password/page.tsx", false],
    ["(auth)/reset-password/page.tsx", false],
    ["(auth)/verify-email/page.tsx", false],
])("%s says nobody is signed in: %s", (file, expected) => {
    expect(read(file).includes("<PwaSignedOut />")).toBe(expected);
});
