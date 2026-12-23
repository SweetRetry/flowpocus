import crypto from "node:crypto"
import { Database } from "@hocuspocus/extension-database"
import type { Extension } from "@hocuspocus/server"
import { Hocuspocus } from "@hocuspocus/server"
import { type CanvasEdge, type CanvasNode, canvases, db } from "@workspace/database"
import { and, eq, sql } from "drizzle-orm"
import * as Y from "yjs"
import { createLogger } from "../lib/logger"
import { type CanvasPlacement, createCluster } from "../placement"
import { type AuthenticatedUser, authenticate } from "./authentication"

const logger = createLogger("hocuspocus")

interface AuthContext {
  user: AuthenticatedUser
}

const instanceId = process.env.INSTANCE_ID ?? crypto.randomUUID()
const instanceUrl =
  process.env.INSTANCE_URL ?? `http://localhost:${Number(process.env.PORT) || 3001}`

let hocuspocus: Hocuspocus | null = null
let placement: CanvasPlacement | null = null

function ownershipExtension(placement: CanvasPlacement): Extension {
  return {
    async onLoadDocument({ documentName }) {
      if (!(await placement.acquire(documentName))) {
        throw new Error(`Canvas ${documentName} is owned by another instance`)
      }
    },
    async afterUnloadDocument({ instance, documentName }) {
      const isReopened =
        instance.documents.has(documentName) || instance.loadingDocuments.has(documentName)
      if (isReopened) return
      await placement.release(documentName)
    },
  }
}

async function createCanvasIfMissing(canvasId: string) {
  try {
    const created = await db
      .insert(canvases)
      .values({ id: canvasId })
      .onConflictDoNothing()
      .returning({ id: canvases.id })
    if (created.length > 0) logger.info({ canvasId }, "Auto-created canvas")
  } catch (error) {
    logger.error({ error, canvasId }, "Failed to create canvas")
    throw error
  }
}

function createHocuspocusInstance(
  placement: CanvasPlacement,
  clusterExtensions: Extension[]
): Hocuspocus {
  const extensions: Extension[] = [ownershipExtension(placement), ...clusterExtensions]

  extensions.push(
    new Database({
      fetch: async ({ documentName }) => {
        const canvasId = documentName
        logger.debug({ canvasId }, "Fetching canvas state")

        try {
          const canvas = await db.query.canvases.findFirst({
            where: eq(canvases.id, canvasId),
            columns: { yjsUpdate: true },
          })

          if (!canvas?.yjsUpdate) {
            logger.debug({ canvasId }, "No existing state found, starting fresh")
            return null
          }

          return canvas.yjsUpdate
        } catch (error) {
          logger.error({ error, canvasId }, "Failed to fetch canvas")
          throw error
        }
      },

      store: async ({ documentName, state }) => {
        const canvasId = documentName
        logger.debug({ canvasId, stateSize: state.length }, "Storing canvas state")

        try {
          const stateCopy = new Uint8Array(state)

          const ydoc = new Y.Doc()
          Y.applyUpdate(ydoc, stateCopy)

          const nodesMap = ydoc.getMap<CanvasNode>("nodes")
          const edgesMap = ydoc.getMap<CanvasEdge>("edges")

          const nodes = Array.from(nodesMap.values())
          const edges = Array.from(edgesMap.values())

          const stored = await db
            .update(canvases)
            .set({
              nodes,
              edges,
              yjsUpdate: Buffer.from(stateCopy),
              version: sql`${canvases.version} + 1`,
              updatedAt: new Date(),
            })
            .where(and(eq(canvases.id, canvasId), placement.fence(canvasId)))
            .returning({ id: canvases.id })

          if (stored.length === 0) {
            logger.warn(
              { canvasId, instanceId },
              "Store skipped: this instance no longer owns the canvas"
            )
            return
          }

          logger.debug(
            { canvasId, nodeCount: nodes.length, edgeCount: edges.length },
            "Canvas state persisted"
          )
        } catch (error) {
          logger.error({ error, canvasId }, "Failed to store canvas")
          throw error
        }
      },
    })
  )

  return new Hocuspocus({
    name: "flowpocus-collaboration",
    quiet: true,

    timeout: 30000,

    debounce: 3000,
    maxDebounce: 15000,

    onAuthenticate: async ({ token, documentName }): Promise<AuthContext> => {
      const user = authenticate(token)
      await createCanvasIfMissing(documentName)
      logger.info({ userId: user.id, canvasId: documentName }, "Authentication successful")
      return { user }
    },

    onConnect: async ({ documentName, socketId }) => {
      logger.info({ socketId, canvasId: documentName }, "Client connected")
    },

    onDisconnect: async ({ documentName, socketId }) => {
      logger.debug({ socketId, canvasId: documentName }, "Client disconnected")
    },

    onLoadDocument: async ({ document, documentName }) => {
      logger.debug(
        { canvasId: documentName, clientsCount: document.getConnectionsCount() },
        "Document loaded into memory"
      )
    },

    afterUnloadDocument: async ({ documentName }) => {
      logger.debug({ canvasId: documentName }, "Document unloaded from memory")
    },

    extensions,
  })
}

export function initializeHocuspocus(): void {
  if (hocuspocus) return

  const mode = process.env.CLUSTER_MODE ?? "owner"
  const cluster = createCluster({
    mode,
    redisUrl: process.env.REDIS_URL,
    db,
    instanceId,
    instanceUrl,
    onLost: (canvasId) => hocuspocus?.closeConnections(canvasId),
  })
  placement = cluster.placement
  hocuspocus = createHocuspocusInstance(placement, cluster.extensions)
  logger.info({ mode, instanceId, instanceUrl }, "Hocuspocus server initialized")
}

export type CanvasRoute =
  | { kind: "local"; hocuspocus: Hocuspocus }
  | { kind: "remote"; url: string }
  | { kind: "unavailable" }

export async function routeCanvas(canvasId: string): Promise<CanvasRoute> {
  const location = await placement?.route(canvasId)
  if (location?.kind === "remote") return location
  return hocuspocus ? { kind: "local", hocuspocus } : { kind: "unavailable" }
}

export async function shutdownHocuspocus(): Promise<void> {
  if (!hocuspocus) return

  logger.info("Initiating Hocuspocus shutdown...")

  try {
    hocuspocus.closeConnections()
    hocuspocus.flushPendingStores()
    const deadline = Date.now() + 5000
    while (hocuspocus.getDocumentsCount() > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    logger.info({ remaining: hocuspocus.getDocumentsCount() }, "All connections closed")
    await placement?.close()
  } catch (error) {
    logger.error({ error }, "Error during Hocuspocus shutdown")
  } finally {
    hocuspocus = null
    placement = null
  }
}
