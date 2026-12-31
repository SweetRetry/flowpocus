import crypto from "node:crypto"
import type { Extension } from "@hocuspocus/server"
import { Hocuspocus } from "@hocuspocus/server"
import { findPerson } from "../auth"
import { canvases, db } from "../database"
import { createLogger } from "../lib/logger"
import { type CanvasPlacement, createCluster } from "../placement"
import { persistenceExtension } from "./persistence"

const logger = createLogger("hocuspocus")

interface AuthContext {
  userId: string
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
  return new Hocuspocus({
    name: "flowpocus-collaboration",
    quiet: true,

    timeout: 30000,

    debounce: 3000,
    maxDebounce: 15000,

    onAuthenticate: async ({ requestHeaders, documentName }): Promise<AuthContext> => {
      const person = await findPerson(requestHeaders)
      if (!person) throw new Error("Sign in to open a canvas")
      const { userId } = person
      await createCanvasIfMissing(documentName)
      logger.info({ userId, canvasId: documentName }, "Authentication successful")
      return { userId }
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

    extensions: [
      ownershipExtension(placement),
      ...clusterExtensions,
      persistenceExtension(placement),
    ],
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
