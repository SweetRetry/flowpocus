import { type CallToolResult, McpServer } from "@modelcontextprotocol/server"
import {
  canvasAgentSchema,
  canvasCommandDefinitions,
  canvasCommandReceiptSchema,
  createCanvasInputSchema,
  updateCanvasInputSchema,
} from "@workspace/commands"
import { z } from "zod"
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
import { confirmWithUser, fail } from "./confirmation"

const INSTRUCTIONS = `Flowpocus is a canvas that people and agents edit together, live.
Call list_canvases to find a canvas and get_canvas to read its nodes and edges before changing it.
Coordinates are pixels, x grows to the right and y grows downwards. A text node is 240 by 160 unless you size it, so leave a gap between nodes.
Every delete is confirmed by the user. Most clients ask them directly, so a delete that succeeds was confirmed. If a tool answers CONFIRMATION_REQUIRED instead, show them its message and wait for their answer.`

const canvasIdSchema = z.string().min(1)
const confirmationSchema = z
  .string()
  .optional()
  .describe(
    "Leave this out. Set it only after a CONFIRMATION_REQUIRED error, to the value it gave you, and only once the user has agreed."
  )

interface Confirmation {
  confirmation?: string
}

const succeed = (value: Record<string, unknown>): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value,
})

export function createMcpServer(): McpServer {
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
      readCanvasDocument(canvasId)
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
        "Delete a canvas and everything on it. The user confirms first. Fails while anyone has it open.",
      inputSchema: z.object({ canvasId: canvasIdSchema, confirmation: confirmationSchema }),
      outputSchema: deletedCanvasSchema,
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ canvasId, confirmation }, context) =>
      confirmWithUser(context, confirmation, async (confirmed) =>
        succeed(await deleteCanvas(canvasId, confirmed))
      )
  )

  for (const [name, definition] of Object.entries(canvasCommandDefinitions)) {
    const { description, destructive, inputSchema } = definition
    const confirms = destructive ? " The user confirms first." : ""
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
      description: `${description}.${confirms} Retrying with the same commandId and input is safe and never applies it twice.`,
      outputSchema: canvasCommandReceiptSchema,
      annotations: { destructiveHint: destructive, idempotentHint: true, openWorldHint: false },
    }
    const run = async ({ canvasId, ...command }: z.infer<typeof request> & Confirmation) =>
      succeed(await executeCanvasCommand(canvasId, { ...command, name }))

    if (destructive) {
      server.registerTool(
        name,
        { ...tool, inputSchema: request.extend({ confirmation: confirmationSchema }) },
        (input, context) =>
          confirmWithUser(context, input.confirmation, (confirmation) =>
            run({ ...input, confirmation })
          )
      )
    } else {
      server.registerTool(name, { ...tool, inputSchema: request }, (input) =>
        run(input).catch(fail)
      )
    }
  }

  return server
}
