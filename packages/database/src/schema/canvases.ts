import { boolean, customType, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" })

export const canvases = pgTable("canvases", {
  id: text("id").primaryKey(),
  name: text("name").notNull().default("Untitled"),
  description: text("description"),

  nodes: jsonb("nodes").$type<CanvasNode[]>().default([]),
  edges: jsonb("edges").$type<CanvasEdge[]>().default([]),

  yjsUpdate: bytea("yjs_update"),

  version: integer("version").notNull().default(0),
  isPublic: boolean("is_public").notNull().default(true),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

export interface CanvasNode {
  id: string
  type?: string
  position: { x: number; y: number }
  data: Record<string, unknown>
  width?: number
  height?: number
  selected?: boolean
  dragging?: boolean
  parentId?: string
}

export interface CanvasEdge {
  id: string
  source: string
  target: string
  sourceHandle?: string | null
  targetHandle?: string | null
  type?: string
  animated?: boolean
  data?: Record<string, unknown>
  style?: Record<string, unknown>
  label?: string
}

export type Canvas = typeof canvases.$inferSelect
export type NewCanvas = typeof canvases.$inferInsert
