import { type CreateCanvasInput, createCanvasId, type UpdateCanvasInput } from "@workspace/commands"
import { desc, eq } from "drizzle-orm"
import { z } from "zod"
import type { Caller } from "../auth"
import { canvases, db } from "../database"
import { createLogger } from "../lib/logger"
import { withApproval } from "./approvals"
import { CanvasCommandError } from "./errors"
import { callOwner, routeOrFail } from "./service"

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

const timestampSchema = z.date().transform((date) => date.toISOString())

const summaryRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  version: z.number(),
  isPublic: z.boolean(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
})

type CanvasSummary = z.infer<typeof summaryRowSchema>

export const canvasSummarySchema = summaryRowSchema.extend({
  createdAt: z.string(),
  updatedAt: z.string(),
})

export const deletedCanvasSchema = z.object({ id: z.string(), deleted: z.literal(true) })

const notFound = () => new CanvasCommandError("CANVAS_NOT_FOUND", 404, "Canvas not found")

export async function listCanvases(page: {
  limit: number
  offset: number
}): Promise<CanvasSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(canvases)
    .orderBy(desc(canvases.updatedAt))
    .limit(page.limit)
    .offset(page.offset)
  return rows.map((row) => summaryRowSchema.parse(row))
}

export async function createCanvas(input: CreateCanvasInput): Promise<CanvasSummary> {
  const [created] = await db
    .insert(canvases)
    .values({ id: createCanvasId(), ...input })
    .returning(summaryColumns)
  logger.info({ canvasId: created.id }, "Canvas created")
  return summaryRowSchema.parse(created)
}

export async function updateCanvas(
  canvasId: string,
  input: UpdateCanvasInput
): Promise<CanvasSummary> {
  const changed = await db
    .update(canvases)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(canvases.id, canvasId))
    .returning(summaryColumns)
  const updated = changed.at(0)
  if (!updated) throw notFound()
  logger.info({ canvasId }, "Canvas metadata updated")
  return summaryRowSchema.parse(updated)
}

export async function deleteCanvas(
  caller: Caller,
  canvasId: string,
  approval?: string
): Promise<z.infer<typeof deletedCanvasSchema>> {
  const route = await routeOrFail(canvasId)
  if (route.kind === "remote") {
    const query = approval ? `?${new URLSearchParams({ approval }).toString()}` : ""
    return callOwner(
      deletedCanvasSchema,
      `${route.url}/api/canvases/${encodeURIComponent(canvasId)}${query}`,
      caller.credentials,
      { method: "DELETE" }
    )
  }

  return withApproval(caller, canvasId, approval, async (allowLoss) => {
    const canvas = await db.query.canvases.findFirst({
      where: eq(canvases.id, canvasId),
      columns: { name: true, version: true, nodes: true, edges: true },
    })
    if (!canvas) throw notFound()

    const windows = route.hocuspocus.documents.get(canvasId)?.getConnections().length ?? 0
    if (windows > 0) {
      throw new CanvasCommandError(
        "CANVAS_IN_USE",
        409,
        `Canvas ${canvasId} is open in ${windows} browser window${windows === 1 ? "" : "s"}. Ask people to close it before deleting it.`
      )
    }

    const { name, version, nodes, edges } = canvas
    allowLoss({
      question: `Delete canvas "${name}" (${canvasId}) with ${nodes?.length ?? 0} nodes and ${edges?.length ?? 0} edges? This cannot be undone.`,
      affected: { name, version },
    })

    await db.delete(canvases).where(eq(canvases.id, canvasId))
    logger.info({ canvasId }, "Canvas deleted")
    return { id: canvasId, deleted: true }
  })
}
