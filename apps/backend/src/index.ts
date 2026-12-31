import { cors } from "@elysiajs/cors"
import { openapi } from "@elysiajs/openapi"
import type { WebSocketLike } from "@hocuspocus/server"
import { Elysia } from "elysia"
import { z } from "zod"
import { initializeHocuspocus, routeCanvas, shutdownHocuspocus } from "./collaboration"
import { db } from "./database"
import { createLogger } from "./lib/logger"
import { canvasRoutes, closeMcp, commandRoutes, healthRoutes, mcpRoutes } from "./routes"

const logger = createLogger("server")

initializeHocuspocus()

interface Peer {
  send(data: Uint8Array): void
  close(code: number, reason: string): void
}

const UNSENDABLE_CLOSE_CODES = new Set([1005, 1006])
const SERVER_ERROR_CLOSE_CODE = 1011

const peers = new WeakMap<WebSocketLike, Promise<Peer>>()

const MIN_BYTES_WORTH_COMPRESSING = 1024

function compressing(
  socket: Pick<Bun.ServerWebSocket<unknown>, "send" | "close" | "readyState">
): WebSocketLike {
  return {
    send: (frame: Uint8Array<ArrayBuffer>) =>
      socket.send(frame, frame.byteLength >= MIN_BYTES_WORTH_COMPRESSING),
    close: (code, reason) => socket.close(code, reason),
    get readyState() {
      return socket.readyState
    },
  }
}

const dropFrameOfFailedPeer = () => undefined

function forward(socket: WebSocketLike, use: (peer: Peer) => void) {
  peers.get(socket)?.then(use, dropFrameOfFailedPeer)
}

async function openPeer(
  socket: WebSocketLike,
  request: Request,
  canvasId: string,
  token: string | undefined
): Promise<Peer> {
  const route = await routeCanvas(canvasId)
  if (route.kind === "remote") {
    return relayToOwner(socket, `${route.url}/collaboration/${encodeURIComponent(canvasId)}`, token)
  }

  if (route.kind === "unavailable") {
    socket.close(SERVER_ERROR_CLOSE_CODE, "Collaboration server not initialized")
    throw new Error("Collaboration server not initialized")
  }

  logger.debug({ canvasId }, "WebSocket connection opened")

  const connection = route.hocuspocus.handleConnection(socket, request, {
    documentName: canvasId,
    token,
  })
  return {
    send: (data) => connection.handleMessage(data),
    close: (code, reason) => connection.handleClose({ code, reason }),
  }
}

function relayToOwner(
  socket: WebSocketLike,
  ownerUrl: string,
  token: string | undefined
): Promise<Peer> {
  const target = new URL(ownerUrl.replace(/^http/, "ws"))
  if (token) target.searchParams.set("token", token)

  logger.debug({ target: target.pathname }, "Relaying WebSocket to canvas owner")
  const upstream = new WebSocket(target)
  upstream.binaryType = "arraybuffer"

  return new Promise((resolve, reject) => {
    upstream.addEventListener("open", () =>
      resolve({
        send: (data) => upstream.send(data),
        close: () => upstream.close(),
      })
    )
    upstream.addEventListener("message", (event) => {
      const frame: unknown = event.data
      if (frame instanceof ArrayBuffer) socket.send(new Uint8Array(frame))
    })
    upstream.addEventListener("close", (event) => {
      const code = UNSENDABLE_CLOSE_CODES.has(event.code) ? SERVER_ERROR_CLOSE_CODE : event.code
      socket.close(code, event.reason)
    })
    upstream.addEventListener("error", () => {
      logger.warn({ target: target.pathname }, "Canvas owner unreachable")
      socket.close(SERVER_ERROR_CLOSE_CODE, "Canvas owner unreachable")
      reject(new Error("Canvas owner unreachable"))
    })
  })
}

const app = new Elysia({ serve: { reusePort: false }, websocket: { perMessageDeflate: true } })
  .use(cors())
  .use(
    openapi({
      path: "/docs",
      specPath: "/openapi.json",
      documentation: {
        info: {
          title: "Flowpocus API",
          version: "0.0.1",
          description: "Real-time collaborative canvas API",
        },
      },
      mapJsonSchema: { zod: z.toJSONSchema },
    })
  )
  .onAfterResponse(({ request, set }) => {
    logger.info({ method: request.method, path: new URL(request.url).pathname, status: set.status })
  })
  .use(healthRoutes)
  .use(canvasRoutes)
  .use(commandRoutes)
  .use(mcpRoutes)
  .ws("/collaboration/:canvasId", {
    detail: { summary: "WebSocket endpoint for real-time collaboration" },
    open(ws) {
      const { params, request } = ws.data
      const token =
        new URL(request.url).searchParams.get("token") ??
        request.headers.get("Authorization") ??
        undefined
      const peer = openPeer(compressing(ws.raw), request, params.canvasId, token)
      peer.catch((error: unknown) => {
        logger.warn({ canvasId: params.canvasId, error: String(error) }, "Could not open canvas")
        ws.raw.close(SERVER_ERROR_CLOSE_CODE, "Could not open canvas")
      })
      peers.set(ws.raw, peer)
    },
    message(ws, message) {
      if (!(message instanceof Uint8Array)) return
      forward(ws.raw, (peer) => peer.send(message))
    },
    close(ws, code, reason) {
      forward(ws.raw, (peer) => peer.close(code, reason))
      peers.delete(ws.raw)
    },
  })
  .get("/", () => ({ message: "Flowpocus API", version: "0.0.1" }))

export type AppType = typeof app

const PORT = Number(process.env.PORT) || 3001

app.listen(PORT, (server) => {
  logger.info(`Server running at http://localhost:${server.port}`)
  logger.info(`API docs available at http://localhost:${server.port}/docs`)
  logger.info(`MCP endpoint at http://localhost:${server.port}/mcp`)
  logger.info(`WebSocket collaboration at ws://localhost:${server.port}/collaboration/{canvasId}`)
})

async function shutdown() {
  logger.info("Shutting down...")

  await closeMcp()
  await shutdownHocuspocus()
  await db.$client.end()

  await app.stop()
  logger.info("Shutdown complete")
}

function exitAfterShutdown() {
  shutdown().then(
    () => process.exit(0),
    (error: unknown) => {
      logger.error({ error: String(error) }, "Shutdown failed")
      process.exit(1)
    }
  )
}

process.on("SIGINT", exitAfterShutdown)
process.on("SIGTERM", exitAfterShutdown)
