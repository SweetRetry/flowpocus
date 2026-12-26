import { defineConfig } from "drizzle-kit"
import { defaultDatabaseUrl } from "./src/database/client"

export default defineConfig({
  schema: "./src/database/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? defaultDatabaseUrl },
})
