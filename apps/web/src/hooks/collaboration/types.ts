import type { HocuspocusProvider } from "@hocuspocus/provider"
import type { ConnectionStatus } from "@workspace/canvas/types/collaboration"
import type { Edge, Node } from "@xyflow/react"
import type { Approval, Decision } from "@/lib/approvals"
import type { ElementUpdate } from "./shared-elements"

export type Awareness = NonNullable<HocuspocusProvider["awareness"]>

export interface CollaborationOptions {
  serverUrl: string
  canvasId: string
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
  awareness: Awareness | null
  approvals: Approval[]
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
  decideApproval: (id: string, decision: Decision) => Promise<void>
}
