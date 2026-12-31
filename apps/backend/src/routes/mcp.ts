import {
  createMcpHandler,
  localhostAllowedOrigins,
  originValidationResponse,
} from "@modelcontextprotocol/server"
import { Elysia } from "elysia"
import { identifyAgent } from "../auth"
import { createMcpServer } from "../mcp/server"

async function serveAgent(request: Request): Promise<Response> {
  const foreignOrigin = originValidationResponse(request, localhostAllowedOrigins())
  if (foreignOrigin) return foreignOrigin
  const agent = await identifyAgent(request)
  if (agent instanceof Response) return agent

  return createMcpHandler(() => createMcpServer(agent)).fetch(request)
}

export const mcpRoutes = new Elysia({ prefix: "/mcp" }).all(
  "",
  ({ request }) => serveAgent(request),
  { parse: "none" }
)
