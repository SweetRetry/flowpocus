import { Handle, NodeResizer, type NodeResizerProps, Position } from "@xyflow/react"
import { type ReactNode, useCallback, useRef } from "react"
import { useFocusModeActions } from "../../hooks/use-focus-mode"
import { cn } from "../../lib/utils"

interface ResizeOptions extends Omit<NodeResizerProps, "isVisible"> {
  enabled?: boolean
}

interface BaseNodeWrapperProps {
  nodeId: string
  selected: boolean
  label?: string
  width?: number
  height?: number
  containerClassName?: string
  resizeOptions?: ResizeOptions | false
  children: ReactNode
}

const defaultResizeOptions: ResizeOptions = {
  enabled: true,
  minWidth: 100,
  minHeight: 50,
  lineClassName: "!border-primary",
  handleClassName: "!h-2.5 !w-2.5 !rounded-sm !border-2 !border-primary !bg-background",
}

export function BaseNodeWrapper({
  nodeId,
  selected,
  label,
  width,
  height,
  containerClassName,
  resizeOptions = defaultResizeOptions,
  children,
}: BaseNodeWrapperProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { enterFocusMode } = useFocusModeActions()

  const mergedResizeOptions =
    resizeOptions === false ? null : { ...defaultResizeOptions, ...resizeOptions }

  const handleDoubleClick = useCallback(() => {
    if (!containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    enterFocusMode({
      nodeId,
      startX: rect.left + rect.width / 2,
      startY: rect.top + rect.height / 2,
    })
  }, [nodeId, enterFocusMode])

  return (
    <div className="relative h-full w-full">
      {mergedResizeOptions?.enabled && (
        <NodeResizer isVisible={selected} {...mergedResizeOptions} />
      )}

      {label && (
        <div className="absolute -top-6 left-0 truncate text-xs text-muted-foreground">{label}</div>
      )}

      <div
        ref={containerRef}
        onDoubleClick={handleDoubleClick}
        className={cn(
          "overflow-hidden rounded-lg border-2 shadow-sm transition-shadow cursor-pointer",
          selected ? "border-ring shadow-md" : "border-border",
          containerClassName
        )}
        style={{
          width: width ?? "100%",
          height: height ?? "100%",
        }}
      >
        <Handle type="target" position={Position.Left} className="!bg-muted-foreground" />

        {children}

        <Handle type="source" position={Position.Right} className="!bg-muted-foreground" />
      </div>
    </div>
  )
}
