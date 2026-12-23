import { HocuspocusProvider, WebSocketStatus } from "@hocuspocus/provider"
import { getRandomUserColor } from "@workspace/canvas/lib/colors"
import type { Edge, Node } from "@xyflow/react"
import * as Y from "yjs"
import { type ElementUpdate, readSharedElements, updateSharedElements } from "./shared-elements"
import type {
  CollaborationActions,
  CollaborationOptions,
  CollaborationState,
  UserPresence,
} from "./types"

interface AwarenessState {
  user?: {
    id?: string
    name?: string
    color?: string
    kind?: "user" | "agent"
    model?: string
    avatarUrl?: string
  }
  cursor?: { x: number; y: number } | null
  selection?: string[]
  activity?: string | null
}

interface Connection {
  ydoc: Y.Doc
  provider: HocuspocusProvider
  undoManager: Y.UndoManager
  close: () => void
}

export interface CanvasSession {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => CollaborationState
  actions: CollaborationActions
}

const CURSOR_INTERVAL_MS = 40

export function createCanvasSession({
  serverUrl,
  canvasId,
  token,
  user,
}: CollaborationOptions): CanvasSession {
  const clientId = `client-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const self = {
    id: user?.id ?? clientId,
    name: user?.name ?? "Anonymous",
    color: user?.color ?? getRandomUserColor(),
  }

  const listeners = new Set<() => void>()
  let connection: Connection | undefined
  let state: CollaborationState = {
    nodes: [],
    edges: [],
    status: "disconnected",
    self,
    users: [],
    canUndo: false,
    canRedo: false,
  }

  function setState(change: Partial<CollaborationState>) {
    state = { ...state, ...change }
    for (const listener of listeners) listener()
  }

  function open(): Connection {
    const ydoc = new Y.Doc()
    const nodesMap = ydoc.getMap("nodes")
    const edgesMap = ydoc.getMap("edges")

    const showShared = () =>
      setState({
        nodes: readSharedElements<Node>(ydoc.getMap("nodes"), state.nodes),
        edges: readSharedElements<Edge>(ydoc.getMap("edges"), state.edges),
      })

    const provider = new HocuspocusProvider({
      url: `${serverUrl}/${canvasId}`,
      name: canvasId,
      document: ydoc,
      token: token ?? "",
      onConnect: () => setState({ status: "connected", error: undefined }),
      onClose: () => setState({ status: "disconnected" }),
      onSynced: showShared,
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

    const undoManager = new Y.UndoManager([nodesMap, edgesMap], {
      trackedOrigins: new Set([clientId]),
    })
    const showUndoState = () =>
      setState({ canUndo: undoManager.canUndo(), canRedo: undoManager.canRedo() })
    undoManager.on("stack-item-added", showUndoState)
    undoManager.on("stack-item-popped", showUndoState)

    const showRemoteChange = (_event: Y.YMapEvent<unknown>, transaction: Y.Transaction) => {
      if (transaction.origin !== clientId) showShared()
    }
    nodesMap.observe(showRemoteChange)
    edgesMap.observe(showRemoteChange)

    const showUsers = () => setState({ users: readOtherUsers(provider) })
    provider.awareness?.on("change", showUsers)

    return {
      ydoc,
      provider,
      undoManager,
      close: () => {
        nodesMap.unobserve(showRemoteChange)
        edgesMap.unobserve(showRemoteChange)
        provider.awareness?.off("change", showUsers)
        undoManager.destroy()
        provider.disconnect()
        provider.destroy()
        ydoc.destroy()
      },
    }
  }

  function updateNodes(update: ElementUpdate<Node>) {
    setState({ nodes: update(state.nodes) })
    const ydoc = connection?.ydoc
    ydoc?.transact(() => updateSharedElements<Node>(ydoc.getMap("nodes"), update), clientId)
  }

  function updateEdges(update: ElementUpdate<Edge>) {
    setState({ edges: update(state.edges) })
    const ydoc = connection?.ydoc
    ydoc?.transact(() => updateSharedElements<Edge>(ydoc.getMap("edges"), update), clientId)
  }

  let cursorTimer: ReturnType<typeof setTimeout> | undefined
  let cursorSentAt = 0

  function updateCursor(position: { x: number; y: number } | null) {
    const awareness = connection?.provider.awareness
    if (!awareness) return

    clearTimeout(cursorTimer)
    const send = () => {
      cursorSentAt = performance.now()
      awareness.setLocalStateField("cursor", position)
    }
    const wait = CURSOR_INTERVAL_MS - (performance.now() - cursorSentAt)
    if (!position || wait <= 0) {
      send()
    } else {
      cursorTimer = setTimeout(send, wait)
    }
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      connection ??= open()
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        clearTimeout(cursorTimer)
        connection?.close()
        connection = undefined
      }
    },
    getSnapshot: () => state,
    actions: {
      updateNodes,
      updateEdges,
      undo: () => connection?.undoManager.undo(),
      redo: () => connection?.undoManager.redo(),
      updateCursor,
      updateSelection: (nodeIds) =>
        connection?.provider.awareness?.setLocalStateField("selection", nodeIds),
    },
  }
}

function readOtherUsers({ awareness }: HocuspocusProvider): UserPresence[] {
  if (!awareness) return []
  const states: Map<number, AwarenessState> = awareness.getStates()
  return Array.from(states)
    .filter(([clientId]) => clientId !== awareness.clientID)
    .map(([clientId, { user, cursor, selection, activity }]) => ({
      clientId,
      id: user?.id ?? "unknown",
      name: user?.name ?? "Anonymous",
      color: user?.color ?? "#888",
      kind: user?.kind ?? "user",
      model: user?.model,
      avatarUrl: user?.avatarUrl,
      activity: activity ?? undefined,
      cursor: cursor ?? undefined,
      selection,
    }))
}
