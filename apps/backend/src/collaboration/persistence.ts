import type { Document, Extension } from "@hocuspocus/server"
import { type CanvasEdge, type CanvasNode, canvases, db } from "@workspace/database"
import { and, eq, sql } from "drizzle-orm"
import * as Y from "yjs"
import { createLogger } from "../lib/logger"
import type { CanvasPlacement } from "../placement"

const logger = createLogger("persistence")

export function persistenceExtension(placement: CanvasPlacement): Extension {
  const unsaved = new WeakSet<Document>()

  return {
    async onLoadDocument({ document, documentName: canvasId }) {
      const canvas = await db.query.canvases.findFirst({
        where: eq(canvases.id, canvasId),
        columns: { yjsUpdate: true },
      })
      if (canvas?.yjsUpdate) Y.applyUpdate(document, canvas.yjsUpdate)
      document.on("update", () => unsaved.add(document))
    },

    async onStoreDocument({ document, documentName: canvasId }) {
      if (!unsaved.delete(document)) return

      try {
        const state = Y.encodeStateAsUpdate(document)
        const stored = await db
          .update(canvases)
          .set({
            nodes: Array.from(document.getMap<CanvasNode>("nodes").values()),
            edges: Array.from(document.getMap<CanvasEdge>("edges").values()),
            yjsUpdate: Buffer.from(state),
            version: sql`${canvases.version} + 1`,
            updatedAt: new Date(),
          })
          .where(and(eq(canvases.id, canvasId), placement.fence(canvasId)))
          .returning({ id: canvases.id })

        if (stored.length === 0) {
          logger.warn({ canvasId }, "Store skipped: this instance no longer owns the canvas")
          return
        }
        logger.debug({ canvasId, stateSize: state.length }, "Canvas state persisted")
      } catch (error) {
        unsaved.add(document)
        logger.error({ error, canvasId }, "Failed to store canvas")
        throw error
      }
    },
  }
}
