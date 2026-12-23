import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { Elysia } from "elysia"
import { createMcpServer } from "../mcp/server"

export const mcpRoutes = new Elysia({ prefix: "/mcp" }).all(
  "",
  async ({ request }) => {
    const server = createMcpServer()
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })

    await server.connect(transport)
    return transport.handleRequest(request)
  },
  { parse: "none" }
)
