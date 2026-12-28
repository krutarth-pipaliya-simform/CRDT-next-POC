import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const styles = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (file) => file.endsWith(".css"),
);

it.each(styles)("%s loads nothing from another host", (file) => {
    // Every visitor's browser would contact that host, and wait for it.
    expect(readFileSync(join("src", file), "utf8")).not.toMatch(
        /(?:@import\s+|url\(\s*)["']?(?:https?:)?\/\//i,
    );
});
