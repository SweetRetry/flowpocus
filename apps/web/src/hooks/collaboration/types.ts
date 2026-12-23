import type { ConnectionStatus, UserPresence } from "@workspace/canvas/types/collaboration"
import type { Edge, Node } from "@xyflow/react"
import type { ElementUpdate } from "./shared-elements"

export type { ConnectionStatus, UserPresence }

export interface CollaborationOptions {
  serverUrl: string
  canvasId: string
  token?: string
  user?: {
    id: string
    name: string
    color?: string
  }
}

export interface CollaborationState {
  nodes: Node[]
  edges: Edge[]
  status: ConnectionStatus
  self: { name: string; color: string }
  users: UserPresence[]
  error?: string
  canUndo: boolean
  canRedo: boolean
}

export interface CollaborationActions {
  updateNodes: (update: ElementUpdate<Node>) => void
  updateEdges: (update: ElementUpdate<Edge>) => void
  undo: () => void
  redo: () => void
  updateCursor: (position: { x: number; y: number } | null) => void
  updateSelection: (nodeIds: string[]) => void
}
