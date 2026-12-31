import type { DirectConnection, Document, Hocuspocus } from "@hocuspocus/server"
import {
  APPROVAL_REQUIRED,
  type CanvasCommandReceipt,
  type CanvasCommandRequest,
  canvasCommandReceiptSchema,
} from "@workspace/commands"
import { eq } from "drizzle-orm"
import type * as Y from "yjs"
import { z } from "zod"
import type { Caller, Credentials } from "../auth"
import { routeCanvas } from "../collaboration"
import { type CanvasEdge, type CanvasNode, canvases, db } from "../database"
import { withApproval } from "./approvals"
import { executeCanvasCommandInDocument, prepareCanvasCommand } from "./canvas-command"
import { CanvasCommandError } from "./errors"
import { openAgentPresence } from "./presence"

const DEFAULT_AGENT = { name: "Agent" }

interface CanvasDocument {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

export const canvasDocumentSchema = z.object({
  nodes: z.array(
    z.looseObject({
      id: z.string(),
      position: z.object({ x: z.number(), y: z.number() }),
      data: z.record(z.string(), z.unknown()),
    })
  ),
  edges: z.array(z.looseObject({ id: z.string(), source: z.string(), target: z.string() })),
})

const ownerFailureSchema = z.object({
  status: z.literal([400, 401, 403, 404, 409, 500, 503]).catch(500),
  error: z
    .object({ code: z.string(), message: z.string(), details: z.unknown().optional() })
    .catch({ code: "OWNER_ERROR", message: "Canvas owner failed the request" }),
})

export async function routeOrFail(canvasId: string) {
  const route = await routeCanvas(canvasId)
  if (route.kind === "unavailable") {
    throw new CanvasCommandError(
      "COLLABORATION_UNAVAILABLE",
      503,
      "Collaboration server is not initialized"
    )
  }
  return route
}

export async function callOwner<T>(
  schema: z.ZodType<T>,
  url: string,
  credentials: Credentials,
  init?: Omit<RequestInit, "headers">
): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...credentials },
    })
  } catch {
    throw new CanvasCommandError(
      "OWNER_UNREACHABLE",
      503,
      "The instance owning this canvas is unreachable"
    )
  }

  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const { status, error } = ownerFailureSchema.parse({
      ...z.looseObject({}).catch({}).parse(body),
      status: response.status,
    })
    throw new CanvasCommandError(error.code, status, error.message, error.details)
  }
  return schema.parse(body)
}

async function withCanvas<T>(
  hocuspocus: Hocuspocus,
  canvasId: string,
  actor: Record<string, unknown>,
  fn: (connection: DirectConnection, document: Document) => Promise<T>
): Promise<T> {
  const canvas = await db.query.canvases.findFirst({
    where: eq(canvases.id, canvasId),
    columns: { id: true },
  })
  if (!canvas) {
    throw new CanvasCommandError("CANVAS_NOT_FOUND", 404, "Canvas not found")
  }

  const connection = await hocuspocus.openDirectConnection(canvasId, { actor })
  try {
    const document = hocuspocus.documents.get(canvasId)
    if (!document) throw new CanvasCommandError("COMMAND_FAILED", 500, "Canvas did not load")
    return await fn(connection, document)
  } finally {
    await connection.disconnect()
  }
}

async function transactIn<T>(connection: DirectConnection, fn: (document: Y.Doc) => T): Promise<T> {
  let result: { value: T } | undefined

  await connection.transact((document) => {
    result = { value: fn(document) }
  })

  if (!result) {
    throw new CanvasCommandError("COMMAND_FAILED", 500, "Canvas transaction did not run")
  }

  return result.value
}

export async function executeCanvasCommand(
  caller: Caller,
  canvasId: string,
  request: CanvasCommandRequest
): Promise<CanvasCommandReceipt> {
  const route = await routeOrFail(canvasId)
  if (route.kind === "remote") {
    return callOwner(
      canvasCommandReceiptSchema,
      `${route.url}/api/commands/${encodeURIComponent(canvasId)}`,
      caller.credentials,
      { method: "POST", body: JSON.stringify(request) }
    )
  }

  return withCanvas(
    route.hocuspocus,
    canvasId,
    { type: "server-command", commandId: request.commandId },
    (connection, document) =>
      withApproval(caller, canvasId, request.approval, async (allowLoss) => {
        const prepared = prepareCanvasCommand(document, canvasId, request, allowLoss)
        if (prepared.kind === "replay") return prepared.receipt

        const presence = openAgentPresence(document, canvasId, request.agent ?? DEFAULT_AGENT)
        await presence?.approach(prepared.focus.position, prepared.focus.activity)

        let selection: string[] = []
        try {
          const receipt = await transactIn(connection, (live) =>
            executeCanvasCommandInDocument(live, canvasId, request, allowLoss)
          )
          const { nodeId } = receipt.result
          if (typeof nodeId === "string") selection = [nodeId]
          return receipt
        } finally {
          presence?.settle(selection)
        }
      }).catch((error: unknown) => {
        if (error instanceof CanvasCommandError && error.code === APPROVAL_REQUIRED) {
          document.broadcastStateless(APPROVAL_REQUIRED)
        }
        throw error
      })
  )
}

export async function readCanvasDocument(
  { credentials }: Caller,
  canvasId: string
): Promise<CanvasDocument> {
  const route = await routeOrFail(canvasId)
  if (route.kind === "remote") {
    return callOwner(
      canvasDocumentSchema,
      `${route.url}/api/canvases/${encodeURIComponent(canvasId)}/document`,
      credentials
    )
  }

  return withCanvas(route.hocuspocus, canvasId, { type: "server-read" }, (connection) =>
    transactIn(connection, (document) => ({
      nodes: Array.from(document.getMap<CanvasNode>("nodes").values()),
      edges: Array.from(document.getMap<CanvasEdge>("edges").values()),
    }))
  )
}
