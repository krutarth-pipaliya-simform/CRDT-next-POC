import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PADDOCK_PRESENCE_SLOT_COUNT } from "@/components/paddock/paddock-presence";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

/** Every `--color-paddock-*` hex value in each theme's blocks. */
function readTokens(theme: "light" | "dark"): Map<string, string> {
    const selector =
        theme === "dark" ? /\[data-theme="dark"\]/ : /@theme|:root/;
    const tokens = new Map<string, string>();
    for (const [, name, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!name || !body || !selector.test(name)) continue;
        for (const [, token, hex] of body.matchAll(
            /--color-paddock-([\w-]+):\s*(#[0-9a-f]{6})/g,
        )) {
            if (token && hex) tokens.set(token, hex);
        }
    }
    return tokens;
}

function linear(hex: string): [number, number, number] {
    const channel = (start: number) => {
        const value = parseInt(hex.slice(start, start + 2), 16) / 255;
        return value <= 0.04045
            ? value / 12.92
            : ((value + 0.055) / 1.055) ** 2.4;
    };
    return [channel(1), channel(3), channel(5)];
}

/** WCAG contrast ratio. */
function contrast(a: string, b: string): number {
    const luminance = (hex: string) => {
        const [r, g, blue] = linear(hex);
        return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
    };
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return ((high ?? 0) + 0.05) / ((low ?? 0) + 0.05);
}

/** Distance in OKLab, where equal steps look about equally different. */
function difference(a: string, b: string): number {
    const lab = (hex: string) => {
        const [r, g, blue] = linear(hex);
        const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * blue);
        const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * blue);
        const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * blue);
        return [
            0.2105 * l + 0.7936 * m - 0.0041 * s,
            1.978 * l - 2.4286 * m + 0.4506 * s,
            0.0259 * l + 0.7828 * m - 0.8087 * s,
        ];
    };
    const other = lab(b);
    return Math.hypot(...lab(a).map((v, i) => v - (other[i] ?? 0)));
}

const SLOTS = Array.from(
    { length: PADDOCK_PRESENCE_SLOT_COUNT },
    (_, index) => index + 1,
);

describe.each(["light", "dark"] as const)("people colours, %s", (theme) => {
    const tokens = readTokens(theme);
    const get = (name: string) => {
        const value = tokens.get(name);
        if (!value) throw new Error(`No ${theme} value for ${name}`);
        return value;
    };

    it.each(SLOTS)("slot %i is readable as a fill and as a caret", (slot) => {
        expect(
            contrast(get(`presence-${slot}`), get("on-fill")),
        ).toBeGreaterThanOrEqual(4.5);
        expect(
            contrast(get(`caret-${slot}`), get("sheet")),
        ).toBeGreaterThanOrEqual(3);
    });

    it("keeps every pair of people, and lime, apart", () => {
        const fills = [...SLOTS.map((n) => get(`presence-${n}`)), get("lime")];
        fills.forEach((fill, index) => {
            for (const other of fills.slice(index + 1)) {
                expect(difference(fill, other)).toBeGreaterThan(0.1);
            }
        });
    });
});
