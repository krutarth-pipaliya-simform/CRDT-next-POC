import type { MetadataRoute } from "next";

import { APP_BACKGROUND, APP_NAME } from "@/features/pwa/lib/app-identity";

export default function manifest(): MetadataRoute.Manifest {
    return {
        id: "/",
        name: APP_NAME,
        short_name: APP_NAME,
        description:
            "Documents, boards and chat that merge every keystroke, so no one has to resolve a conflict by hand.",
        start_url: "/dashboard",
        scope: "/",
        display: "standalone",
        background_color: APP_BACKGROUND.light,
        theme_color: APP_BACKGROUND.light,
        categories: ["productivity", "business"],
        icons: [
            {
                src: "/icons/icon-192.png",
                sizes: "192x192",
                type: "image/png",
                purpose: "any",
            },
            {
                src: "/icons/icon-512.png",
                sizes: "512x512",
                type: "image/png",
                purpose: "any",
            },
            {
                src: "/icons/icon-maskable-512.png",
                sizes: "512x512",
                type: "image/png",
                purpose: "maskable",
            },
        ],
    };
}
