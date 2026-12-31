import { z } from "zod"

const positionSchema = z.object({
  x: z.number(),
  y: z.number(),
})

const dimensionsSchema = {
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
}

export const createNodeInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    id: z.string().min(1).max(255).optional(),
    position: positionSchema,
    label: z.string().max(255).optional(),
    content: z.string().optional(),
    ...dimensionsSchema,
  }),
  z.object({
    type: z.literal("image"),
    id: z.string().min(1).max(255).optional(),
    position: positionSchema,
    label: z.string().max(255).optional(),
    imageUrl: z.url().optional(),
    ...dimensionsSchema,
  }),
  z.object({
    type: z.literal("video"),
    id: z.string().min(1).max(255).optional(),
    position: positionSchema,
    label: z.string().max(255).optional(),
    videoUrl: z.url().optional(),
    ...dimensionsSchema,
  }),
])

const elementIdSchema = z.string().min(1).max(255)
const elementIdsSchema = z
  .array(elementIdSchema)
  .min(1)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, "Each ID may appear only once")

const updateNodeInputSchema = z
  .object({
    nodeId: elementIdSchema,
    position: positionSchema.optional(),
    label: z.string().max(255).optional(),
    content: z.string().optional().describe("Markdown of a text node"),
    imageUrl: z.url().optional().describe("Only for image nodes"),
    videoUrl: z.url().optional().describe("Only for video nodes"),
    ...dimensionsSchema,
  })
  .refine((input) => Object.keys(input).length > 1, "Give at least one field to change")

const deleteNodesInputSchema = z.object({ nodeIds: elementIdsSchema })

const createEdgeInputSchema = z.object({
  id: elementIdSchema.optional(),
  source: elementIdSchema.describe("Node the edge starts from"),
  target: elementIdSchema.describe("Node the edge points to"),
  label: z.string().max(255).optional(),
})

const updateEdgeInputSchema = z
  .object({
    edgeId: elementIdSchema,
    source: elementIdSchema.optional(),
    target: elementIdSchema.optional(),
    label: z.string().max(255).optional(),
  })
  .refine((input) => Object.keys(input).length > 1, "Give at least one field to change")

const deleteEdgesInputSchema = z.object({ edgeIds: elementIdsSchema })

export const canvasCommandDefinitions = {
  create_node: {
    description: "Create a text, image, or video node on a canvas",
    destructive: false,
    inputSchema: createNodeInputSchema,
  },
  update_node: {
    description: "Move, resize, or relabel a node, or replace its content",
    destructive: false,
    inputSchema: updateNodeInputSchema,
  },
  delete_nodes: {
    description: "Delete nodes together with every edge connected to them",
    destructive: true,
    inputSchema: deleteNodesInputSchema,
  },
  create_edge: {
    description: "Connect two nodes with an edge",
    destructive: false,
    inputSchema: createEdgeInputSchema,
  },
  update_edge: {
    description: "Relabel an edge or connect it to other nodes",
    destructive: false,
    inputSchema: updateEdgeInputSchema,
  },
  delete_edges: {
    description: "Delete edges and keep the nodes they connect",
    destructive: true,
    inputSchema: deleteEdgesInputSchema,
  },
} as const

export type CanvasCommandName = keyof typeof canvasCommandDefinitions
export type CreateNodeInput = z.infer<typeof createNodeInputSchema>

export const createCanvasInputSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().optional(),
})

export const updateCanvasInputSchema = createCanvasInputSchema.partial()

export type CreateCanvasInput = z.infer<typeof createCanvasInputSchema>
export type UpdateCanvasInput = z.infer<typeof updateCanvasInputSchema>

export const APPROVAL_REQUIRED = "APPROVAL_REQUIRED"
export const APPROVAL_PENDING = "APPROVAL_PENDING"

export const approvalDetailsSchema = z.object({
  approval: z.string(),
  url: z.url(),
  next: z.string(),
})

export const canvasAgentSchema = z.object({
  name: z.string().min(1).max(40),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
  model: z.string().min(1).max(80).optional(),
  avatarUrl: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .optional(),
})

export const canvasCommandRequestSchema = z.object({
  commandId: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
  input: z.unknown(),
  approval: z.string().optional(),
  agent: canvasAgentSchema.optional(),
})

export const canvasCommandReceiptSchema = z.object({
  commandId: z.string(),
  canvasId: z.string(),
  name: z.string(),
  status: z.literal("completed"),
  result: z.record(z.string(), z.unknown()),
  executedAt: z.iso.datetime(),
  replayed: z.boolean(),
})

export type CanvasAgent = z.infer<typeof canvasAgentSchema>
export type CanvasCommandRequest = z.infer<typeof canvasCommandRequestSchema>
export type CanvasCommandReceipt = z.infer<typeof canvasCommandReceiptSchema>

const definitionsByName = new Map(Object.entries(canvasCommandDefinitions))

export function getCanvasCommandDefinition(name: string) {
  return definitionsByName.get(name)
}

export interface CanvasCommandDefinitionSummary {
  name: string
  description: string
  destructive: boolean
  inputSchema: Record<string, unknown>
}

export function listCanvasCommandDefinitions(): CanvasCommandDefinitionSummary[] {
  return Object.entries(canvasCommandDefinitions).map(([name, definition]) => ({
    name,
    description: definition.description,
    destructive: definition.destructive,
    inputSchema: z.toJSONSchema(definition.inputSchema),
  }))
}
