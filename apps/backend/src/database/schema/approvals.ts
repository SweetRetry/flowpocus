import { pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { user } from "./auth"

export const approvals = pgTable("approvals", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  agentName: text("agent_name").notNull(),
  canvasId: text("canvas_id").notNull(),
  question: text("question").notNull(),
  fingerprint: text("fingerprint").notNull(),
  status: text("status", { enum: ["pending", "approved", "declined", "used"] })
    .notNull()
    .default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
})
