import { createCanvasId } from "@workspace/commands"
import { type Canvas, canvases, db } from "@workspace/database"
import { desc, eq } from "drizzle-orm"
import { Elysia } from "elysia"
import { z } from "zod"
import { CanvasCommandError, readCanvasDocument } from "../commands"
import { createLogger } from "../lib/logger"

const logger = createLogger("canvases")

const summaryColumns = {
  id: canvases.id,
  name: canvases.name,
  description: canvases.description,
  version: canvases.version,
  isPublic: canvases.isPublic,
  createdAt: canvases.createdAt,
  updatedAt: canvases.updatedAt,
}

const canvasColumns = { ...summaryColumns, nodes: canvases.nodes, edges: canvases.edges }

const createCanvasSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
})

const updateCanvasSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().optional(),
})

export const canvasRoutes = new Elysia({ prefix: "/api/canvases" })
  .get("", async ({ query }) => {
    const limit = Math.min(Number(query.limit) || 20, 100)
    const offset = Number(query.offset) || 0

    const results = await db
      .select(summaryColumns)
      .from(canvases)
      .orderBy(desc(canvases.updatedAt))
      .limit(limit)
      .offset(offset)

    return {
      data: results.map((canvas) => ({
        ...canvas,
        createdAt: canvas.createdAt.toISOString(),
        updatedAt: canvas.updatedAt.toISOString(),
      })),
      pagination: { limit, offset },
    }
  })

  .get("/:id/document", async ({ params, status }) => {
    try {
      return await readCanvasDocument(params.id)
    } catch (error) {
      if (error instanceof CanvasCommandError) {
        return status(error.status, { error: { code: error.code, message: error.message } })
      }
      throw error
    }
  })

  .get("/:id", async ({ params, status }) => {
    const canvasId = params.id

    const found = await db.select(canvasColumns).from(canvases).where(eq(canvases.id, canvasId))
    const canvas = found.at(0)

    if (!canvas) {
      return status(404, { error: "Canvas not found" })
    }

    return {
      ...canvas,
      createdAt: canvas.createdAt.toISOString(),
      updatedAt: canvas.updatedAt.toISOString(),
    }
  })

  .post("", async ({ body, status }) => {
    const parsed = createCanvasSchema.safeParse(body)

    if (!parsed.success) {
      return status(400, { error: "Invalid request", details: z.flattenError(parsed.error) })
    }

    const id = createCanvasId()
    const now = new Date()

    const newCanvas: Omit<Canvas, "yjsUpdate"> = {
      id,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      nodes: [],
      edges: [],
      version: 0,
      isPublic: true,
      createdAt: now,
      updatedAt: now,
    }

    await db.insert(canvases).values(newCanvas)

    logger.info({ canvasId: id }, "Canvas created")

    return status(201, {
      ...newCanvas,
      createdAt: newCanvas.createdAt.toISOString(),
      updatedAt: newCanvas.updatedAt.toISOString(),
    })
  })

  .patch("/:id", async ({ params, body, status }) => {
    const canvasId = params.id
    const parsed = updateCanvasSchema.safeParse(body)

    if (!parsed.success) {
      return status(400, { error: "Invalid request", details: z.flattenError(parsed.error) })
    }

    const changed = await db
      .update(canvases)
      .set({
        ...parsed.data,
        updatedAt: new Date(),
      })
      .where(eq(canvases.id, canvasId))
      .returning(canvasColumns)
    const updated = changed.at(0)

    if (!updated) {
      return status(404, { error: "Canvas not found" })
    }

    logger.info({ canvasId }, "Canvas metadata updated")

    return {
      ...updated,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    }
  })

  .delete("/:id", async ({ params, status }) => {
    const canvasId = params.id

    const existing = await db.query.canvases.findFirst({
      where: eq(canvases.id, canvasId),
      columns: { id: true },
    })

    if (!existing) {
      return status(404, { error: "Canvas not found" })
    }

    await db.delete(canvases).where(eq(canvases.id, canvasId))

    logger.info({ canvasId }, "Canvas deleted")

    return { success: true }
  })
