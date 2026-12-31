import { defineConfig } from "@prisma/config";
import { config } from "dotenv";

config();

export default defineConfig({
    schema: "prisma/schema.prisma",
    datasource: {
        // CLI only (migrate, studio); the app connects through DATABASE_URL.
        // Migrations take a session lock, which a transaction pooler breaks.
        url: process.env.DIRECT_URL || process.env.DATABASE_URL,
    },
});
