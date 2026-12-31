import { createHash } from "node:crypto"
import {
  type CanvasCommandName,
  type CanvasCommandReceipt,
  type CanvasCommandRequest,
  type CreateNodeInput,
  canvasCommandDefinitions,
  createElementId,
} from "@workspace/commands"
import type * as Y from "yjs"
import type { z } from "zod"
import type { CanvasEdge, CanvasNode } from "../database"
import type { AllowLoss } from "./approvals"
import { CanvasCommandError, parseInput } from "./errors"

interface ChangedIds {
  nodeId?: string
  edgeId?: string
  nodeIds?: string[]
  edgeIds?: string[]
}

interface CommandLogEntry extends ChangedIds {
  requestHash: string
  executedAt: string
}

interface LiveCanvas {
  nodes: Y.Map<CanvasNode>
  edges: Y.Map<CanvasEdge>
}

export interface CommandFocus {
  position: { x: number; y: number }
  activity: string
}

interface CommandPlan {
  focus: CommandFocus
  loss?: { what: string; affected: unknown }
  changed: ChangedIds
  apply: () => void
}

interface PreparedInput {
  input: unknown
  plan: (canvas: LiveCanvas) => CommandPlan
}

export type PreparedCommand =
  | { kind: "replay"; receipt: CanvasCommandReceipt }
  | { kind: "run"; focus: CommandFocus; run: () => CanvasCommandReceipt }

function buildNode(input: CreateNodeInput, nodeId: string): CanvasNode {
  const baseNode = {
    id: nodeId,
    type: input.type,
    position: input.position,
  }

  switch (input.type) {
    case "text":
      return {
        ...baseNode,
        width: input.width ?? 240,
        height: input.height ?? 160,
        data: {
          label: input.label ?? "Text",
          content: input.content ?? "",
        },
      }
    case "image":
      return {
        ...baseNode,
        width: input.width ?? 200,
        height: input.height ?? 150,
        data: {
          label: input.label ?? "Image",
          imageUrl: input.imageUrl ?? `https://picsum.photos/seed/${nodeId}/400/300`,
        },
      }
    case "video":
      return {
        ...baseNode,
        width: input.width ?? 320,
        height: input.height ?? 180,
        data: {
          label: input.label ?? "Video",
          videoUrl: input.videoUrl ?? "https://www.w3schools.com/html/mov_bbb.mp4",
        },
      }
  }
}

function findAll<T>(elements: Y.Map<T>, ids: string[], kind: "Node" | "Edge"): T[] {
  const found = ids.map((id) => ({ id, element: elements.get(id) }))
  const missing = found.filter(({ element }) => element === undefined).map(({ id }) => id)
  if (missing.length > 0) {
    throw new CanvasCommandError(
      `${kind.toUpperCase()}_NOT_FOUND`,
      404,
      `${kind} ${missing.join(", ")} does not exist on this canvas`
    )
  }
  return found.flatMap(({ element }) => (element === undefined ? [] : [element]))
}

function findNode({ nodes }: LiveCanvas, id: string): CanvasNode {
  const [node] = findAll(nodes, [id], "Node")
  return node
}

function findEdge({ edges }: LiveCanvas, id: string): CanvasEdge {
  const [edge] = findAll(edges, [id], "Edge")
  return edge
}

function requireNewId<T>(elements: Y.Map<T>, id: string, kind: "Node" | "Edge") {
  if (!elements.has(id)) return
  throw new CanvasCommandError(
    `${kind.toUpperCase()}_ID_CONFLICT`,
    409,
    `${kind} ${id} already exists on this canvas`
  )
}

function requireNewConnection({ edges }: LiveCanvas, edge: CanvasEdge) {
  const twin = Array.from(edges.values()).find(
    ({ id, source, target }) => id !== edge.id && source === edge.source && target === edge.target
  )
  if (!twin) return
  throw new CanvasCommandError(
    "EDGE_EXISTS",
    409,
    `Edge ${twin.id} already connects ${edge.source} to ${edge.target}`
  )
}

function middleOf(canvas: LiveCanvas, { source, target }: CanvasEdge) {
  const ends = [source, target].flatMap((id) => canvas.nodes.get(id) ?? [])
  const average = (values: number[]) =>
    values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1)
  return {
    x: average(ends.map(({ position, width = 0 }) => position.x + width / 2)),
    y: average(ends.map(({ position, height = 0 }) => position.y + height / 2)),
  }
}

const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? "" : "s"}`

function nameOf({ id, data }: CanvasNode): string {
  const label = typeof data.label === "string" && data.label ? data.label : id
  return `"${label.length > 40 ? `${label.slice(0, 40)}...` : label}"`
}

function listSome(names: string[]): string {
  const shown = names.slice(0, 3).join(", ")
  return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown
}

const DATA_OWNERS = { content: "text", imageUrl: "image", videoUrl: "video" } as const

function command<Input>(
  name: CanvasCommandName,
  schema: z.ZodType<Input>,
  plan: (canvas: LiveCanvas, input: Input) => CommandPlan
) {
  return (raw: unknown): PreparedInput => {
    const input = parseInput(
      schema,
      raw,
      "INVALID_COMMAND_INPUT",
      `Invalid input for command ${name}`
    )
    return { input, plan: (canvas) => plan(canvas, input) }
  }
}

const definitions = canvasCommandDefinitions

const commands: Record<CanvasCommandName, (raw: unknown) => PreparedInput> = {
  create_node: command("create_node", definitions.create_node.inputSchema, ({ nodes }, input) => {
    const nodeId = input.id ?? createElementId()
    requireNewId(nodes, nodeId, "Node")
    return {
      focus: { position: input.position, activity: `Creating ${input.type} node` },
      changed: { nodeId },
      apply: () => nodes.set(nodeId, buildNode(input, nodeId)),
    }
  }),

  update_node: command("update_node", definitions.update_node.inputSchema, (canvas, input) => {
    const { nodeId, position, width, height, ...data } = input
    const node = findNode(canvas, nodeId)
    for (const [field, owner] of Object.entries(DATA_OWNERS)) {
      if (!(field in data) || node.type === owner) continue
      throw new CanvasCommandError(
        "INVALID_COMMAND_INPUT",
        400,
        `${field} belongs to ${owner} nodes, and ${nodeId} is a ${node.type} node`
      )
    }
    return {
      focus: { position: node.position, activity: `Editing ${node.type} node` },
      changed: { nodeId },
      apply: () =>
        canvas.nodes.set(nodeId, {
          ...node,
          position: position ?? node.position,
          width: width ?? node.width,
          height: height ?? node.height,
          data: { ...node.data, ...data },
        }),
    }
  }),

  delete_nodes: command("delete_nodes", definitions.delete_nodes.inputSchema, (canvas, input) => {
    const { nodeIds } = input
    const nodes = findAll(canvas.nodes, nodeIds, "Node")
    const edgeIds = Array.from(canvas.edges.values())
      .filter(({ source, target }) => nodeIds.includes(source) || nodeIds.includes(target))
      .map(({ id }) => id)
    const edges = edgeIds.length > 0 ? ` and ${count(edgeIds.length, "connected edge")}` : ""
    return {
      focus: {
        position: nodes[0].position,
        activity: `Deleting ${count(nodes.length, "node")}`,
      },
      loss: {
        what: `${count(nodes.length, "node")} (${listSome(nodes.map(nameOf))})${edges}`,
        affected: { nodes: nodes.map(({ id, type, data }) => ({ id, type, data })), edgeIds },
      },
      changed: { nodeIds, edgeIds },
      apply: () => {
        for (const id of edgeIds) canvas.edges.delete(id)
        for (const id of nodeIds) canvas.nodes.delete(id)
      },
    }
  }),

  create_edge: command("create_edge", definitions.create_edge.inputSchema, (canvas, input) => {
    const edge = { ...input, id: input.id ?? createElementId() }
    findAll(canvas.nodes, [edge.source, edge.target], "Node")
    requireNewId(canvas.edges, edge.id, "Edge")
    requireNewConnection(canvas, edge)
    return {
      focus: { position: middleOf(canvas, edge), activity: "Connecting nodes" },
      changed: { edgeId: edge.id },
      apply: () => canvas.edges.set(edge.id, edge),
    }
  }),

  update_edge: command("update_edge", definitions.update_edge.inputSchema, (canvas, input) => {
    const { edgeId, ...change } = input
    const edge = { ...findEdge(canvas, edgeId), ...change }
    findAll(canvas.nodes, [edge.source, edge.target], "Node")
    requireNewConnection(canvas, edge)
    return {
      focus: { position: middleOf(canvas, edge), activity: "Editing edge" },
      changed: { edgeId },
      apply: () => canvas.edges.set(edgeId, edge),
    }
  }),

  delete_edges: command("delete_edges", definitions.delete_edges.inputSchema, (canvas, input) => {
    const { edgeIds } = input
    const edges = findAll(canvas.edges, edgeIds, "Edge")
    const describe = ({ source, target }: CanvasEdge) =>
      [source, target]
        .map((id) => {
          const node = canvas.nodes.get(id)
          return node ? nameOf(node) : id
        })
        .join(" to ")
    return {
      focus: {
        position: middleOf(canvas, edges[0]),
        activity: `Deleting ${count(edges.length, "edge")}`,
      },
      loss: {
        what: `${count(edges.length, "edge")} (${listSome(edges.map(describe))})`,
        affected: edges.map(({ id, source, target, label }) => ({ id, source, target, label })),
      },
      changed: { edgeIds },
      apply: () => {
        for (const id of edgeIds) canvas.edges.delete(id)
      },
    }
  }),
}

const commandsByName = new Map(Object.entries(commands))

export function prepareCanvasCommand(
  document: Y.Doc,
  canvasId: string,
  request: CanvasCommandRequest,
  allowLoss: AllowLoss
): PreparedCommand {
  const { commandId, name } = request
  const prepare = commandsByName.get(name)
  if (!prepare) {
    throw new CanvasCommandError("COMMAND_NOT_FOUND", 404, `Unknown command: ${name}`)
  }

  const { input, plan } = prepare(request.input)
  const requestHash = createHash("sha256").update(JSON.stringify({ name, input })).digest("hex")
  const commandLog = document.getMap<CommandLogEntry>("_serverCommands")
  const canvas: LiveCanvas = {
    nodes: document.getMap<CanvasNode>("nodes"),
    edges: document.getMap<CanvasEdge>("edges"),
  }

  const receiptFor = (
    { executedAt, nodeId, edgeId, nodeIds, edgeIds }: CommandLogEntry,
    replayed: boolean
  ): CanvasCommandReceipt => ({
    commandId,
    canvasId,
    name,
    status: "completed",
    result: {
      ...(nodeId !== undefined && { nodeId, node: canvas.nodes.get(nodeId) }),
      ...(edgeId !== undefined && { edgeId, edge: canvas.edges.get(edgeId) }),
      ...(nodeIds && { nodeIds }),
      ...(edgeIds && { edgeIds }),
    },
    executedAt,
    replayed,
  })

  const existing = commandLog.get(commandId)
  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new CanvasCommandError(
        "COMMAND_ID_CONFLICT",
        409,
        `Command ID ${commandId} was already used with a different request`
      )
    }
    return { kind: "replay", receipt: receiptFor(existing, true) }
  }

  const { focus, loss, changed, apply } = plan(canvas)
  if (loss) {
    allowLoss({
      question: `Delete ${loss.what} from canvas ${canvasId}?`,
      affected: { name, ...loss },
    })
  }

  return {
    kind: "run",
    focus,
    run: () => {
      const entry = { requestHash, executedAt: new Date().toISOString(), ...changed }
      document.transact(() => {
        apply()
        commandLog.set(commandId, entry)
      }, `server-command:${commandId}`)
      return receiptFor(entry, false)
    },
  }
}

export function executeCanvasCommandInDocument(
  document: Y.Doc,
  canvasId: string,
  request: CanvasCommandRequest,
  allowLoss: AllowLoss
): CanvasCommandReceipt {
  const prepared = prepareCanvasCommand(document, canvasId, request, allowLoss)
  return prepared.kind === "replay" ? prepared.receipt : prepared.run()
}
