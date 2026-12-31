import { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider"
import { getRandomUserColor } from "@workspace/canvas/lib/colors"
import type { Edge, Node } from "@xyflow/react"
import * as Y from "yjs"
import { decideApproval, listPendingApprovals } from "@/lib/approvals"
import {
  type Gestures,
  readSharedElements,
  type SharedElements,
  shareGestures,
  updateSharedElements,
} from "./shared-elements"
import type { CollaborationActions, CollaborationOptions, CollaborationState } from "./types"
import type { AwarenessState } from "./use-peers"

interface Connection {
  ydoc: Y.Doc
  nodes: SharedElements<Node>
  edges: SharedElements<Edge>
  gestures: Gestures
  undoManager: Y.UndoManager
  publish: <K extends keyof AwarenessState>(field: K, value: AwarenessState[K]) => void
  close: () => void
}

export interface CanvasSession {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => CollaborationState
  actions: CollaborationActions
}

const SEND_INTERVAL_MS = 40

export function createCanvasSession({
  serverUrl,
  canvasId,
  user,
}: CollaborationOptions): CanvasSession {
  const clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const self = {
    id: user?.id ?? clientId,
    name: user?.name ?? "Anonymous",
    color: user?.color ?? getRandomUserColor(),
  }
  const closedState: CollaborationState = {
    nodes: [],
    edges: [],
    status: "disconnected",
    self,
    awareness: null,
    approvals: [],
    canUndo: false,
    canRedo: false,
  }

  const listeners = new Set<() => void>()
  let connection: Connection | undefined
  let state = closedState

  function setState(change: Partial<CollaborationState>) {
    state = { ...state, ...change }
    for (const listener of listeners) listener()
  }

  const keepShownApprovals = () => undefined

  function showApprovals() {
    listPendingApprovals().then(
      (pending) =>
        setState({ approvals: pending.filter((approval) => approval.canvasId === canvasId) }),
      keepShownApprovals
    )
  }

  function open(): Connection {
    const ydoc = new Y.Doc()
    const nodes: SharedElements<Node> = ydoc.getMap("nodes")
    const edges: SharedElements<Edge> = ydoc.getMap("edges")

    const provider = new HocuspocusProvider({
      url: `${serverUrl}/${canvasId}`,
      name: canvasId,
      document: ydoc,
      flushDelay: SEND_INTERVAL_MS,
      onConnect: () => {
        setState({ status: "connected", error: undefined })
        showApprovals()
      },
      onStateless: showApprovals,
      onClose: () => setState({ status: "disconnected" }),
      onAuthenticationFailed: ({ reason }) => setState({ status: "error", error: reason }),
      onStatus: ({ status }) => {
        if (status === WebSocketStatus.Connecting) setState({ status: "connecting" })
      },
    })
    provider.awareness?.setLocalState({
      user: { ...self, kind: "user" },
      cursor: null,
      selection: [],
    })
    setState({ awareness: provider.awareness })

    const undoManager = new Y.UndoManager([nodes, edges], {
      trackedOrigins: new Set([clientId]),
    })
    const showUndoState = () =>
      setState({ canUndo: undoManager.canUndo(), canRedo: undoManager.canRedo() })
    undoManager.on("stack-item-added", showUndoState)
    undoManager.on("stack-item-popped", showUndoState)

    const showRemoteNodes = (event: Y.YMapEvent<Node>, { origin }: Y.Transaction) => {
      if (origin === clientId) return
      setState({ nodes: readSharedElements(nodes, state.nodes, event.keysChanged) })
    }
    const showRemoteEdges = (event: Y.YMapEvent<Edge>, { origin }: Y.Transaction) => {
      if (origin === clientId) return
      setState({ edges: readSharedElements(edges, state.edges, event.keysChanged) })
    }
    nodes.observe(showRemoteNodes)
    edges.observe(showRemoteEdges)

    return {
      ydoc,
      nodes,
      edges,
      gestures: new Map(),
      undoManager,
      publish: (field, value) => provider.awareness?.setLocalStateField(field, value),
      close: () => {
        nodes.unobserve(showRemoteNodes)
        edges.unobserve(showRemoteEdges)
        undoManager.destroy()
        provider.destroy()
        ydoc.destroy()
      },
    }
  }

  const updateNodes: CollaborationActions["updateNodes"] = (update) => {
    if (!connection) return
    const { ydoc, nodes, gestures, publish } = connection
    const wasInGesture = gestures.size > 0
    setState({ nodes: update(state.nodes) })
    ydoc.transact(() => updateSharedElements(nodes, update, gestures), clientId)
    if (wasInGesture || gestures.size > 0) publish("gestures", shareGestures(gestures))
  }

  const updateEdges: CollaborationActions["updateEdges"] = (update) => {
    if (!connection) return
    const { ydoc, edges } = connection
    setState({ edges: update(state.edges) })
    ydoc.transact(() => updateSharedElements(edges, update), clientId)
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      connection ??= open()
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        connection?.close()
        connection = undefined
        state = closedState
      }
    },
    getSnapshot: () => state,
    actions: {
      updateNodes,
      updateEdges,
      undo: () => connection?.undoManager.undo(),
      redo: () => connection?.undoManager.redo(),
      updateCursor: (position) => connection?.publish("cursor", position),
      updateSelection: (nodeIds) => connection?.publish("selection", nodeIds),
      decideApproval: async (id, decision) => {
        await decideApproval(id, decision)
        showApprovals()
      },
    },
  }
}
