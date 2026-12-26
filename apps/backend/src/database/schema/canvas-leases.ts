import { pgTable, text, timestamp } from "drizzle-orm/pg-core"

export const canvasLeases = pgTable("canvas_leases", {
  canvasId: text("canvas_id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  ownerUrl: text("owner_url").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})
