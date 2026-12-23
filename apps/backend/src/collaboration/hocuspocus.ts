import crypto from "node:crypto"
import { Database } from "@hocuspocus/extension-database"
import type { Extension } from "@hocuspocus/server"
import { Hocuspocus } from "@hocuspocus/server"
import { canvases, db } from "@workspace/database"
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

/**
 * Keeps this instance the single owner of every document it loads.
 * Listed before Database so a load claims the lease before fetching state.
 * Stores are fenced inside the persistence UPDATE itself.
 */
function ownershipExtension(placement: CanvasPlacement): Extension {
  return {
    async onLoadDocument({ documentName }) {
      if (!(await placement.acquire(documentName))) {
        throw new Error(`Canvas ${documentName} is owned by another instance`)
      }
    },
    async afterUnloadDocument({ instance, documentName }) {
      // A client that arrived during the unload may already be reloading the canvas
      if (instance.documents.has(documentName) || instance.loadingDocuments.has(documentName))
        return
      await placement.release(documentName)
    },
  }
}

/** One statement, so clients opening a new canvas together cannot collide on the insert. */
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

/**
 * Create Hocuspocus server instance with all extensions
 */
function createHocuspocusInstance(
  placement: CanvasPlacement,
  clusterExtensions: Extension[]
): Hocuspocus {
  const extensions: Extension[] = [ownershipExtension(placement), ...clusterExtensions]

  // Database extension for persistence with dual-write strategy
  extensions.push(
    new Database({
      /**
       * Fetch CRDT state from database
       * Returns binary Yjs update for document initialization
       */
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

      /**
       * Store CRDT state with dual-write (JSON + Binary)
       * Implements CQRS-lite pattern for read/write separation
       */
      store: async ({ documentName, state }) => {
        const canvasId = documentName
        logger.debug({ canvasId, stateSize: state.length }, "Storing canvas state")

        try {
          // Create a copy to avoid modification during processing
          const stateCopy = new Uint8Array(state)

          // Decode Yjs state to extract nodes/edges for read model
          const ydoc = new Y.Doc()
          Y.applyUpdate(ydoc, stateCopy)

          const nodesMap = ydoc.getMap("nodes")
          const edgesMap = ydoc.getMap("edges")

          // Convert YMap to array for JSON storage
          const nodes = Array.from(nodesMap.values())
          const edges = Array.from(edgesMap.values())

          // Atomic dual-write: JSON (read model) + Binary (write model)
          const stored = await db
            .update(canvases)
            .set({
              nodes: nodes as typeof canvases.$inferSelect.nodes,
              edges: edges as typeof canvases.$inferSelect.edges,
              yjsUpdate: Buffer.from(stateCopy),
              // Monotonic revision counter, not a lock: state is the full merged doc
              version: sql`${canvases.version} + 1`,
              updatedAt: new Date(),
            })
            .where(and(eq(canvases.id, canvasId), placement.fence(canvasId)))
            .returning({ id: canvases.id })

          if (stored.length === 0) {
            // Lease lost to another instance (or canvas deleted). The new owner loaded from the
            // database; clients still connected here carry these edits over when they reconnect.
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

    // Connection settings
    timeout: 30000, // 30s connection timeout

    // Debounce settings for write-behind persistence
    debounce: 3000, // Wait 3s of inactivity before persisting
    maxDebounce: 15000, // Force persist after 15s max

    onAuthenticate: async ({ token, documentName }): Promise<AuthContext> => {
      const user = authenticate(token)
      await createCanvasIfMissing(documentName)
      logger.info({ userId: user.id, canvasId: documentName }, "Authentication successful")
      return { user }
    },

    /**
     * Connection established handler
     * Useful for logging and metrics
     */
    onConnect: async ({ documentName, socketId, context }) => {
      const auth = context as AuthContext | undefined
      logger.info({ socketId, canvasId: documentName, userId: auth?.user?.id }, "Client connected")
    },

    /**
     * Disconnection handler
     * Cleanup and logging
     */
    onDisconnect: async ({ documentName, socketId }) => {
      logger.debug({ socketId, canvasId: documentName }, "Client disconnected")
    },

    /**
     * Document load handler
     * Called when a document is first loaded into memory
     */
    onLoadDocument: async ({ document, documentName }) => {
      logger.debug(
        { canvasId: documentName, clientsCount: document.getConnectionsCount() },
        "Document loaded into memory"
      )
    },

    /**
     * Document unload handler (memory cleanup)
     * Called when all clients disconnect and document is removed from memory
     */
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

/**
 * The only way to reach the Hocuspocus instance: asking for it claims the canvas first,
 * so no caller can load a second copy of a document another instance owns.
 */
export type CanvasRoute =
  | { kind: "local"; hocuspocus: Hocuspocus }
  | { kind: "remote"; url: string }
  | { kind: "unavailable" }

export async function routeCanvas(canvasId: string): Promise<CanvasRoute> {
  const location = await placement?.route(canvasId)
  if (location?.kind === "remote") return location
  return hocuspocus ? { kind: "local", hocuspocus } : { kind: "unavailable" }
}

/**
 * Graceful shutdown
 */
export async function shutdownHocuspocus(): Promise<void> {
  if (!hocuspocus) return

  logger.info("Initiating Hocuspocus shutdown...")

  try {
    // Closing the last connection stores and unloads each document; wait for that
    // before releasing leases, or the stores would find the lease gone and skip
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
