import { type Node, Position } from "@xyflow/react"

const HANDLE_SIZE = 6

const layouts = new WeakMap<Node, Node>()

export function withKnownLayout(node: Node): Node {
  const { width, height } = node
  if (width === undefined || height === undefined) return node

  let layout = layouts.get(node)
  if (!layout) {
    const box = { width: HANDLE_SIZE, height: HANDLE_SIZE, y: (height - HANDLE_SIZE) / 2 }
    layout = {
      ...node,
      measured: node.measured ?? { width, height },
      handles: [
        { ...box, type: "target", position: Position.Left, x: -HANDLE_SIZE / 2 },
        { ...box, type: "source", position: Position.Right, x: width - HANDLE_SIZE / 2 },
      ],
    }
    layouts.set(node, layout)
  }
  return layout
}
