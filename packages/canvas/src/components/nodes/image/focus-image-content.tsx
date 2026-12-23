import { type Node, useReactFlow } from "@xyflow/react"
import { useFocusModeState } from "../../../hooks/use-focus-mode"
import type { ImageNodeData } from "../../../types/nodes"
import { ImageContent } from "./image-content"

export function FocusImageContent() {
  const focusInfo = useFocusModeState()
  const { getNode } = useReactFlow<Node<ImageNodeData>>()

  const node = focusInfo ? getNode(focusInfo.nodeId) : null

  return <ImageContent imageUrl={node?.data.imageUrl} label={node?.data.label} variant="focus" />
}
