import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import * as schema from "./schema/index.ts"

export const defaultDatabaseUrl = "postgres://flowpocus:flowpocus@localhost:5432/flowpocus"

const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? defaultDatabaseUrl })

export const db = drizzle(pool, { schema })

export const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "../drizzle")

export type DatabaseClient = typeof db
