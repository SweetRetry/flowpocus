import { type Node, useReactFlow } from "@xyflow/react"
import { useCallback } from "react"
import { useFocusModeState } from "../../../hooks/use-focus-mode"
import type { TextNodeData } from "../../../types/nodes"
import { TextContent } from "./text-content"

export function FocusTextContent() {
  const focusInfo = useFocusModeState()
  const { getNode, updateNodeData } = useReactFlow<Node<TextNodeData>>()

  const node = focusInfo ? getNode(focusInfo.nodeId) : null
  const content = node?.data.content ?? ""

  const handleContentChange = useCallback(
    (newContent: string) => {
      if (focusInfo) {
        updateNodeData(focusInfo.nodeId, { content: newContent })
      }
    },
    [focusInfo, updateNodeData]
  )

  return <TextContent content={content} onContentChange={handleContentChange} variant="focus" />
}
