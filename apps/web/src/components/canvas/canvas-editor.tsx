import {
  addEdge,
  Background,
  Controls,
  type Edge,
  type Node,
  type NodeTypes,
  type OnConnect,
  type OnEdgesChange,
  type OnNodesChange,
  PanOnScrollMode,
  ReactFlow,
  type ReactFlowInstance,
  SelectionMode,
} from "@xyflow/react"
import { lazy, Suspense, useCallback, useMemo, useRef } from "react"
import "@xyflow/react/style.css"

import { ImageNode, TextNode, VideoNode } from "@workspace/canvas/components/nodes"
import { Toolbar } from "@workspace/canvas/components/plugins"
import { useKeyboardShortcuts } from "@workspace/canvas/hooks"
import { createImageNode, createTextNode, createVideoNode } from "@workspace/canvas/lib"
import { withKnownLayout } from "@workspace/canvas/lib/node-layout"
import { createElementId } from "@workspace/commands/ids"
import { useYjsCollaboration } from "@/hooks/collaboration"
import { ApprovalCard } from "./approval-card"
import { PeerCursors, PeerMiniMap, PeopleBadge } from "./presence"

const FocusOverlay = lazy(() =>
  import("@workspace/canvas/components/plugins/focus-overlay").then(({ FocusOverlay }) => ({
    default: FocusOverlay,
  }))
)

const nodeTypes: NodeTypes = {
  image: ImageNode,
  text: TextNode,
  video: VideoNode,
}

const PAN_BUTTONS = [1, 2]
const PRO_OPTIONS = { hideAttribution: true }

interface CanvasEditorProps {
  canvasId: string
  serverUrl: string
  user?: {
    id: string
    name: string
    color?: string
  }
}

export function CanvasEditor({ canvasId, serverUrl, user }: CanvasEditorProps) {
  const reactFlowRef = useRef<ReactFlowInstance | null>(null)

  const {
    nodes,
    edges,
    status,
    self,
    awareness,
    approvals,
    error,
    canUndo,
    canRedo,
    updateNodes,
    updateEdges,
    undo,
    redo,
    updateCursor,
    updateSelection,
    decideApproval,
  } = useYjsCollaboration({ serverUrl, canvasId, user })

  const laidOutNodes = useMemo(() => nodes.map(withKnownLayout), [nodes])

  const shortcutsRef = useKeyboardShortcuts({ onUndo: undo, onRedo: redo })

  const getCenterPosition = useCallback(() => {
    if (reactFlowRef.current) {
      return reactFlowRef.current.screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      })
    }
    return { x: 100 + nodes.length * 50, y: 100 + nodes.length * 50 }
  }, [nodes.length])

  const onNodesChange: OnNodesChange = useCallback(
    (changes) => updateNodes((current) => changes.applyTo(current)),
    [updateNodes]
  )

  const onEdgesChange: OnEdgesChange = useCallback(
    (changes) => updateEdges((current) => changes.applyTo(current)),
    [updateEdges]
  )

  const onConnect: OnConnect = useCallback(
    (connection) => {
      const newEdge: Edge = {
        ...connection,
        id: createElementId(),
      }
      updateEdges((current) => addEdge(newEdge, current))
    },
    [updateEdges]
  )

  const onSelectionChange = useCallback(
    ({ nodes: selectedNodes }: { nodes: Node[] }) => {
      updateSelection(selectedNodes.map((n) => n.id))
    },
    [updateSelection]
  )

  const onMouseMove = useCallback(
    (event: React.MouseEvent) => {
      if (!reactFlowRef.current) return
      updateCursor(
        reactFlowRef.current.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      )
    },
    [updateCursor]
  )

  const onMouseLeave = useCallback(() => updateCursor(null), [updateCursor])

  const handleAddImageNode = useCallback(() => {
    const node = createImageNode({
      position: getCenterPosition(),
      label: `Image ${nodes.length + 1}`,
    })
    updateNodes((current) => [...current, node])
  }, [nodes.length, updateNodes, getCenterPosition])

  const handleAddVideoNode = useCallback(() => {
    const node = createVideoNode({
      position: getCenterPosition(),
      label: `Video ${nodes.length + 1}`,
    })
    updateNodes((current) => [...current, node])
  }, [nodes.length, updateNodes, getCenterPosition])

  const handleAddTextNode = useCallback(() => {
    const node = createTextNode({
      position: getCenterPosition(),
      label: `Text ${nodes.length + 1}`,
    })
    updateNodes((current) => [...current, node])
  }, [nodes.length, updateNodes, getCenterPosition])

  return (
    <div ref={shortcutsRef} className="relative h-full w-full">
      <div className="absolute left-4 top-4 z-10">
        <Toolbar
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onAddImageNode={handleAddImageNode}
          onAddVideoNode={handleAddVideoNode}
          onAddTextNode={handleAddTextNode}
        />
      </div>

      <div className="absolute right-4 top-4 z-10">
        <PeopleBadge awareness={awareness} self={self} status={status} error={error} />
      </div>

      <div className="absolute right-4 top-16 z-10 grid gap-3">
        {approvals.map((approval) => (
          <ApprovalCard key={approval.id} approval={approval} onDecide={decideApproval} />
        ))}
      </div>

      <ReactFlow
        nodes={laidOutNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onSelectionChange={onSelectionChange}
        onMouseMove={onMouseMove}
        onMouseLeave={onMouseLeave}
        onInit={(instance) => {
          reactFlowRef.current = instance
        }}
        fitView
        onlyRenderVisibleElements
        proOptions={PRO_OPTIONS}
        selectionOnDrag
        selectionMode={SelectionMode.Partial}
        panOnDrag={PAN_BUTTONS}
        panOnScroll
        panOnScrollMode={PanOnScrollMode.Free}
      >
        <Background />
        <Controls />
        <PeerMiniMap awareness={awareness} />
        <PeerCursors awareness={awareness} />
        <Suspense fallback={null}>
          <FocusOverlay />
        </Suspense>
      </ReactFlow>
    </div>
  )
}
