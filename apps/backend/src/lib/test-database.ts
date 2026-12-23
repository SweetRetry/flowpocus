import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/node-postgres/migrator"

export async function createTestDatabase() {
  const schema = `test_${randomUUID().replaceAll("-", "")}`
  process.env.PGOPTIONS = `-c search_path=${schema}`
  const { db, migrationsFolder } = await import("@workspace/database")
  if (db.$client.totalCount > 0) {
    throw new Error(
      "Call createTestDatabase before the first query: open connections keep their schema"
    )
  }

  await db.execute(sql.raw(`CREATE SCHEMA "${schema}"`))
  await migrate(db, { migrationsFolder, migrationsSchema: schema })

  return {
    db,
    drop: async () => {
      await db.execute(sql.raw(`DROP SCHEMA "${schema}" CASCADE`))
      await db.$client.end()
    },
  }
}
