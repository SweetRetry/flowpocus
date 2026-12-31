import { type CallToolResult, McpServer } from "@modelcontextprotocol/server"
import {
  canvasAgentSchema,
  canvasCommandDefinitions,
  canvasCommandReceiptSchema,
  createCanvasInputSchema,
  updateCanvasInputSchema,
} from "@workspace/commands"
import { z } from "zod"
import type { Agent } from "../auth"
import {
  canvasDocumentSchema,
  canvasSummarySchema,
  createCanvas,
  deleteCanvas,
  deletedCanvasSchema,
  executeCanvasCommand,
  listCanvases,
  readCanvasDocument,
  updateCanvas,
} from "../commands"
import { askInBrowser, fail } from "./approval"

const INSTRUCTIONS = `Flowpocus is a canvas that people and agents edit together, live.
Call list_canvases to find a canvas and get_canvas to read its nodes and edges before changing it.
Coordinates are pixels, x grows to the right and y grows downwards. A text node is 240 by 160 unless you size it, so leave a gap between nodes.
The user approves every delete on a page in their browser. If a tool answers APPROVAL_REQUIRED or APPROVAL_PENDING, give them its question and URL, wait until they say they decided, then call the tool again with the approval it gave you.`

const canvasIdSchema = z.string().min(1)
const approvalSchema = z
  .string()
  .optional()
  .describe("Only after an APPROVAL_REQUIRED or APPROVAL_PENDING error: the approval it gave you.")

interface Approval {
  approval?: string
}

const succeed = (value: Record<string, unknown>): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value,
})

export function createMcpServer(agent: Agent): McpServer {
  const server = new McpServer(
    { name: "flowpocus", title: "Flowpocus", version: "0.0.1" },
    { instructions: INSTRUCTIONS }
  )

  server.registerTool(
    "list_canvases",
    {
      description: "List canvases, most recently updated first",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).default(20),
        offset: z.number().int().min(0).default(0),
      }),
      outputSchema: z.object({ canvases: z.array(canvasSummarySchema) }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (page) => succeed({ canvases: await listCanvases(page) })
  )

  server.registerTool(
    "get_canvas",
    {
      description: "Read the live nodes and edges of a canvas",
      inputSchema: z.object({ canvasId: canvasIdSchema }),
      outputSchema: canvasDocumentSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ canvasId }) =>
      readCanvasDocument(agent, canvasId)
        .then(({ nodes, edges }) => succeed({ nodes, edges }))
        .catch(fail)
  )

  server.registerTool(
    "create_canvas",
    {
      description: "Create an empty canvas",
      inputSchema: createCanvasInputSchema,
      outputSchema: canvasSummarySchema,
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) => succeed(await createCanvas(input))
  )

  server.registerTool(
    "update_canvas",
    {
      description: "Rename a canvas or change its description",
      inputSchema: updateCanvasInputSchema.extend({ canvasId: canvasIdSchema }),
      outputSchema: canvasSummarySchema,
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId, ...input }) => updateCanvas(canvasId, input).then(succeed).catch(fail)
  )

  server.registerTool(
    "delete_canvas",
    {
      description:
        "Delete a canvas and everything on it. The user approves it first. Fails while anyone has it open.",
      inputSchema: z.object({ canvasId: canvasIdSchema, approval: approvalSchema }),
      outputSchema: deletedCanvasSchema,
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId, approval }, context) =>
      askInBrowser(context, agent, approval, async (approved) =>
        succeed(await deleteCanvas(agent, canvasId, approved))
      )
  )

  for (const [name, definition] of Object.entries(canvasCommandDefinitions)) {
    const { description, destructive, inputSchema } = definition
    const approves = destructive ? " The user approves it first." : ""
    const request = z.object({
      canvasId: canvasIdSchema,
      commandId: z.string().min(1).max(128).describe("Stable idempotency key for this change"),
      input: inputSchema,
      agent: canvasAgentSchema
        .optional()
        .describe(
          "Who you are, shown as your cursor to people watching the canvas. Set name and model to your own (for example DeepSeek and deepseek-v4); add avatarUrl (https) to claim an avatar."
        ),
    })
    const tool = {
      description: `${description}.${approves} Retrying with the same commandId and input is safe and never applies it twice.`,
      outputSchema: canvasCommandReceiptSchema,
      annotations: { destructiveHint: destructive, idempotentHint: true, openWorldHint: false },
    }
    const run = async ({ canvasId, ...command }: z.infer<typeof request> & Approval) =>
      succeed(await executeCanvasCommand(agent, canvasId, { ...command, name }))

    if (destructive) {
      server.registerTool(
        name,
        { ...tool, inputSchema: request.extend({ approval: approvalSchema }) },
        (input, context) =>
          askInBrowser(context, agent, input.approval, (approval) => run({ ...input, approval }))
      )
    } else {
      server.registerTool(name, { ...tool, inputSchema: request }, (input) =>
        run(input).catch(fail)
      )
    }
  }

  return server
}
