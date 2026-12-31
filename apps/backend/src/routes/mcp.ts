import {
  createMcpHandler,
  localhostAllowedOrigins,
  originValidationResponse,
} from "@modelcontextprotocol/server"
import { Elysia } from "elysia"
import { createMcpServer } from "../mcp/server"

const handler = createMcpHandler(createMcpServer)

export const closeMcp = () => handler.close()

export const mcpRoutes = new Elysia({ prefix: "/mcp" }).all(
  "",
  ({ request }) =>
    originValidationResponse(request, localhostAllowedOrigins()) ?? handler.fetch(request),
  { parse: "none" }
)
