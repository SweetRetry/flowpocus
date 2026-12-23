import type { Node, NodeProps } from "@xyflow/react"
import { useReactFlow } from "@xyflow/react"
import { memo, useCallback } from "react"
import type { TextNodeData } from "../../../types/nodes"
import { BaseNodeWrapper } from "../base-node-wrapper"
import { TextContent } from "./text-content"

function TextNodeComponent({ id, data, selected, width, height }: NodeProps<Node<TextNodeData>>) {
  const content = data.content ?? ""
  const { updateNodeData } = useReactFlow()

  const handleContentChange = useCallback(
    (newContent: string) => {
      updateNodeData(id, { content: newContent })
    },
    [id, updateNodeData]
  )

  return (
    <BaseNodeWrapper
      nodeId={id}
      selected={selected}
      label={data.label}
      width={width}
      height={height}
      containerClassName="bg-card"
    >
      <TextContent content={content} onContentChange={handleContentChange} scrollable={selected} />
    </BaseNodeWrapper>
  )
}

export const TextNode = memo(TextNodeComponent)
