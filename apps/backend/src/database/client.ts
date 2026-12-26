import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"
import * as schema from "./schema"

export const defaultDatabaseUrl = "postgres://flowpocus:flowpocus@localhost:5432/flowpocus"

const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? defaultDatabaseUrl })

export const db = drizzle(pool, { schema })

export type DatabaseClient = typeof db
