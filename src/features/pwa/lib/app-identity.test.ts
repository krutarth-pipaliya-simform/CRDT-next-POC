import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import manifest from "@/app/manifest";

import { APP_BACKGROUND } from "./app-identity";

it("repeats the paper colour of both themes", () => {
    const css = readFileSync(
        path.join(process.cwd(), "src/app/globals.css"),
        "utf8",
    );
    const values = [...css.matchAll(/--color-paddock-paper: (#\w+);/g)].map(
        ([, value]) => value,
    );
    expect(new Set(values)).toEqual(
        new Set([APP_BACKGROUND.light, APP_BACKGROUND.dark]),
    );
});

it("lists icons that exist, enough for browsers to offer installing", () => {
    const icons = manifest().icons ?? [];
    for (const { src } of icons) {
        expect(existsSync(path.join(process.cwd(), "public", src))).toBe(true);
    }
    expect(icons.map((icon) => `${icon.sizes} ${icon.purpose}`)).toEqual(
        expect.arrayContaining([
            "192x192 any",
            "512x512 any",
            "512x512 maskable",
        ]),
    );
});
