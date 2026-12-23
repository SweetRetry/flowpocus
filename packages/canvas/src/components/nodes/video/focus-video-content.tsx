import { type Node, useReactFlow } from "@xyflow/react"
import { useFocusModeState } from "../../../hooks/use-focus-mode"
import type { VideoNodeData } from "../../../types/nodes"
import { VideoContent } from "./video-content"

export function FocusVideoContent() {
  const focusInfo = useFocusModeState()
  const { getNode } = useReactFlow<Node<VideoNodeData>>()

  const node = focusInfo ? getNode(focusInfo.nodeId) : null

  return <VideoContent videoUrl={node?.data.videoUrl} variant="focus" />
}
