import { createCanvasInputSchema, updateCanvasInputSchema } from "@workspace/commands"
import { eq } from "drizzle-orm"
import { Elysia } from "elysia"
import {
  CanvasCommandError,
  createCanvas,
  deleteCanvas,
  listCanvases,
  parseInput,
  readCanvasDocument,
  updateCanvas,
} from "../commands"
import { canvases, db } from "../database"
import { signedIn } from "./signed-in"

const canvasColumns = {
  id: canvases.id,
  name: canvases.name,
  description: canvases.description,
  version: canvases.version,
  isPublic: canvases.isPublic,
  nodes: canvases.nodes,
  edges: canvases.edges,
  createdAt: canvases.createdAt,
  updatedAt: canvases.updatedAt,
}

export const canvasRoutes = new Elysia({ prefix: "/api/canvases" })
  .use(signedIn)
  .get("", async ({ query }) => {
    const limit = Math.min(Number(query.limit) || 20, 100)
    const offset = Number(query.offset) || 0
    return { data: await listCanvases({ limit, offset }), pagination: { limit, offset } }
  })
  .get("/:id/document", ({ caller, params }) => readCanvasDocument(caller, params.id))
  .get("/:id", async ({ params }) => {
    const found = await db.select(canvasColumns).from(canvases).where(eq(canvases.id, params.id))
    const canvas = found.at(0)
    if (!canvas) throw new CanvasCommandError("CANVAS_NOT_FOUND", 404, "Canvas not found")
    return {
      ...canvas,
      createdAt: canvas.createdAt.toISOString(),
      updatedAt: canvas.updatedAt.toISOString(),
    }
  })
  .post("", async ({ body, status }) =>
    status(
      201,
      await createCanvas(
        parseInput(createCanvasInputSchema, body, "INVALID_REQUEST", "Invalid canvas")
      )
    )
  )
  .patch("/:id", ({ params, body }) =>
    updateCanvas(
      params.id,
      parseInput(updateCanvasInputSchema, body, "INVALID_REQUEST", "Invalid canvas change")
    )
  )
  .delete("/:id", ({ caller, params, query }) => deleteCanvas(caller, params.id, query.approval))
